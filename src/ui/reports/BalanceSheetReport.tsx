import { useEffect, useMemo, useState } from "react";
import { Alert, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/AutoGradient";
import DateTimePicker from "@react-native-community/datetimepicker";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { sqlite } from "../../db/local";
import ReportHeader from "./components/ReportHeader";
import ReportSummary from "./components/ReportSummary";
import ReportActions, { exportCsv, exportPdf } from "./components/ReportActions";
import { useTheme } from "../ThemeContext";
import {
  buildCsv,
  buildReportPdfHtml,
  dayEndMs,
  fmt,
  lastOfLastMonthStr,
  localDateStr,
  num,
  parseLocalDate,
} from "./reportUtils";

type BSLine = {
  code: string;
  name: string;
  amount: number;
  group: "current_asset" | "fixed_asset" | "current_liability" | "long_liability" | "equity";
};

const endOfLastYearStr = () => `${new Date().getFullYear() - 1}-12-31`;

export default function BalanceSheetReport({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme() as any;
  const [asOf, setAsOf] = useState(localDateStr());
  const [showPicker, setShowPicker] = useState(false);
  const [hideZero, setHideZero] = useState(true);
  const [baseCode, setBaseCode] = useState("YER");
  const [lines, setLines] = useState<BSLine[]>([]);
  const [unclosedNetProfit, setUnclosedNetProfit] = useState(0);
  const [orphanDiff, setOrphanDiff] = useState(0);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const base: any = await sqlite.getFirstAsync("SELECT code FROM currencies WHERE is_base = 1 LIMIT 1");
      setBaseCode(String(base?.code || "YER"));

      const endMs = dayEndMs(asOf);

      const [accs, aggRows]: any[] = await Promise.all([
        sqlite.getAllAsync("SELECT code, name, account_type, parent_code FROM accounts ORDER BY code"),
        sqlite.getAllAsync(
          `SELECT jl.account_code,
                  MAX(jl.account_name) fallback_name,
                  COALESCE(SUM(jl.debit), 0) sum_d,
                  COALESCE(SUM(jl.credit), 0) sum_c
           FROM journal_lines jl
           JOIN journal_entries je ON je.id = jl.entry_id
           WHERE je.created_at <= ?
           GROUP BY jl.account_code`,
          [endMs]
        ),
      ]);

      const parentCodes = new Set<string>();
      const accMap: Record<string, { name: string; account_type: string }> = {};
      for (const a of accs || []) {
        const code = String(a.code || "");
        accMap[code] = { name: String(a.name || ""), account_type: String(a.account_type || "").toLowerCase() };
        if (a.parent_code) parentCodes.add(String(a.parent_code));
      }

      const aggMap: Record<string, { d: number; c: number; fallback: string }> = {};
      for (const r of aggRows || []) {
        aggMap[String(r.account_code || "")] = {
          d: num(r.sum_d),
          c: num(r.sum_c),
          fallback: String(r.fallback_name || ""),
        };
      }

      const allCodes = Array.from(new Set([...Object.keys(accMap), ...Object.keys(aggMap)])).sort();

      const built: BSLine[] = [];
      let revNet = 0;
      let expNet = 0;
      let unknownNet = 0;

      for (const code of allCodes) {
        const meta = accMap[code];
        const a = aggMap[code];
        const d = a ? a.d : 0;
        const c = a ? a.c : 0;
        if (parentCodes.has(code) && Math.abs(d) < 0.004 && Math.abs(c) < 0.004) continue;

        let t = meta?.account_type || "";
        if (!t) {
          if (code.startsWith("1")) t = "asset";
          else if (code.startsWith("2")) t = "liability";
          else if (code.startsWith("3")) t = "equity";
          else if (code.startsWith("4")) t = "revenue";
          else if (code.startsWith("5")) t = "expense";
        }

        const name = meta?.name || a?.fallback || "حساب غير مسجل";

        if (t === "asset") {
          const amt = d - c;
          built.push({
            code,
            name,
            amount: amt,
            group: code.startsWith("12") ? "fixed_asset" : "current_asset",
          });
        } else if (t === "liability") {
          const amt = c - d;
          built.push({
            code,
            name,
            amount: amt,
            group: code.startsWith("22") ? "long_liability" : "current_liability",
          });
        } else if (t === "equity") {
          const amt = c - d;
          built.push({ code, name, amount: amt, group: "equity" });
        } else if (t === "revenue" || t === "income") {
          revNet += c - d;
        } else if (t === "expense") {
          expNet += d - c;
        } else {
          unknownNet += d - c;
        }
      }

      setLines(built);
      setUnclosedNetProfit(revNet - expNet);
      setOrphanDiff(unknownNet);
    } catch (e) {
      Alert.alert("تعذر تحميل الميزانية العمومية", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [asOf]);

  const filterFn = (arr: BSLine[]) => (hideZero ? arr.filter((x) => Math.abs(x.amount) >= 0.005) : arr);

  const grouped = useMemo(() => {
    const currentAssets = filterFn(lines.filter((l) => l.group === "current_asset"));
    const fixedAssets = filterFn(lines.filter((l) => l.group === "fixed_asset"));
    const currentLiabilities = filterFn(lines.filter((l) => l.group === "current_liability"));
    const longLiabilities = filterFn(lines.filter((l) => l.group === "long_liability"));
    const equity = filterFn(lines.filter((l) => l.group === "equity"));

    const sum = (arr: BSLine[]) => arr.reduce((s, r) => s + r.amount, 0);
    const totalCurrentAssets = sum(lines.filter((l) => l.group === "current_asset"));
    const totalFixedAssets = sum(lines.filter((l) => l.group === "fixed_asset"));
    const totalAssets = totalCurrentAssets + totalFixedAssets;

    const totalCurrentLiab = sum(lines.filter((l) => l.group === "current_liability"));
    const totalLongLiab = sum(lines.filter((l) => l.group === "long_liability"));
    const totalLiabilities = totalCurrentLiab + totalLongLiab;

    const totalEquityAccounts = sum(lines.filter((l) => l.group === "equity"));
    const totalEquityWithProfit = totalEquityAccounts + unclosedNetProfit;
    const totalLiabAndEquity = totalLiabilities + totalEquityWithProfit;

    const diff = totalAssets - totalLiabAndEquity;
    const balanced = Math.abs(diff) < 0.02;

    return {
      currentAssets,
      fixedAssets,
      currentLiabilities,
      longLiabilities,
      equity,
      totalCurrentAssets,
      totalFixedAssets,
      totalAssets,
      totalCurrentLiab,
      totalLongLiab,
      totalLiabilities,
      totalEquityAccounts,
      totalEquityWithProfit,
      totalLiabAndEquity,
      diff,
      balanced,
    };
  }, [lines, hideZero, unclosedNetProfit]);

  const handleExportPdf = async () => {
    try {
      const notes: string[] = [];
      if (!grouped.balanced) {
        notes.push(`تنبيه: يوجد فرق توازن في الميزانية بمقدار ${fmt(Math.abs(grouped.diff))} ${baseCode}.`);
      }
      if (Math.abs(orphanDiff) >= 0.01) {
        notes.push(`يوجد رصيد على حسابات غير مصنفة بقيمة ${fmt(orphanDiff)} ${baseCode}.`);
      }

      const html = await buildReportPdfHtml({
        title: "الميزانية العمومية (قائمة المركز المالي)",
        subtitle: `كما في تاريخ ${asOf} · ${grouped.balanced ? "متوازنة ✓" : `فرق توازن ${fmt(Math.abs(grouped.diff))} ${baseCode}`}${notes.length ? ` · ${notes.join(" · ")}` : ""}`,
        currencyText: baseCode,
        kpis: [
          { label: "إجمالي الأصول", value: `${fmt(grouped.totalAssets)} ${baseCode}`, tone: "accent" },
          { label: "إجمالي الخصوم", value: `${fmt(grouped.totalLiabilities)} ${baseCode}`, tone: "danger" },
          { label: "حقوق الملكية وصافي الربح", value: `${fmt(grouped.totalEquityWithProfit)} ${baseCode}`, tone: "success" },
          { label: "الخصوم + حقوق الملكية", value: `${fmt(grouped.totalLiabAndEquity)} ${baseCode}` },
        ],
        sections: [
          {
            title: "أولاً: الأصول (Assets)",
            columns: [
              { label: "الرمز", align: "center" },
              { label: "الحساب" },
              { label: "التصنيف", align: "center" },
              { label: `الرصيد (${baseCode})`, align: "left" },
            ],
            rows: [
              ...grouped.currentAssets.map((r) => [r.code, r.name, "أصول متداولة", fmt(r.amount)]),
              ...grouped.fixedAssets.map((r) => [r.code, r.name, "أصول ثابتة", fmt(r.amount)]),
            ],
            footerRow: ["", "إجمالي الأصول", "", fmt(grouped.totalAssets)],
          },
          {
            title: "ثانياً: الخصوم (Liabilities)",
            columns: [
              { label: "الرمز", align: "center" },
              { label: "الحساب" },
              { label: "التصنيف", align: "center" },
              { label: `الرصيد (${baseCode})`, align: "left" },
            ],
            rows: [
              ...grouped.currentLiabilities.map((r) => [r.code, r.name, "خصوم متداولة", fmt(r.amount)]),
              ...grouped.longLiabilities.map((r) => [r.code, r.name, "خصوم طويلة الأجل", fmt(r.amount)]),
            ],
            footerRow: ["", "إجمالي الخصوم", "", fmt(grouped.totalLiabilities)],
          },
          {
            title: "ثالثاً: حقوق الملكية (Equity)",
            columns: [
              { label: "الرمز", align: "center" },
              { label: "الحساب" },
              { label: "البيان", align: "center" },
              { label: `الرصيد (${baseCode})`, align: "left" },
            ],
            rows: [
              ...grouped.equity.map((r) => [r.code, r.name, "حقوق ملكية", fmt(r.amount)]),
              ["—", unclosedNetProfit >= 0 ? "صافي ربح الفترة غير المرحّل" : "صافي خسارة الفترة غير المرحّل", "أرباح وخسائر", fmt(unclosedNetProfit)],
            ],
            footerRow: ["", "إجمالي الخصوم وحقوق الملكية", "", fmt(grouped.totalLiabAndEquity)],
          },
        ],
      });
      await exportPdf(html, `الميزانية-العمومية-${asOf}.pdf`);
    } catch (e) {
      Alert.alert("تعذر التصدير", String(e));
    }
  };

  const handleExportCsv = () => {
    const rows: unknown[][] = [
      ...grouped.currentAssets.map((r) => ["أصول متداولة", r.code, r.name, fmt(r.amount)]),
      ...grouped.fixedAssets.map((r) => ["أصول ثابتة", r.code, r.name, fmt(r.amount)]),
      ["الإجمالي", "", "إجمالي الأصول", fmt(grouped.totalAssets)],
      ...grouped.currentLiabilities.map((r) => ["خصوم متداولة", r.code, r.name, fmt(r.amount)]),
      ...grouped.longLiabilities.map((r) => ["خصوم طويلة الأجل", r.code, r.name, fmt(r.amount)]),
      ["الإجمالي", "", "إجمالي الخصوم", fmt(grouped.totalLiabilities)],
      ...grouped.equity.map((r) => ["حقوق ملكية", r.code, r.name, fmt(r.amount)]),
      ["أرباح وخسائر", "", "صافي ربح/خسارة الفترة غير المرحّل", fmt(unclosedNetProfit)],
      ["الإجمالي", "", "إجمالي الخصوم وحقوق الملكية", fmt(grouped.totalLiabAndEquity)],
    ];
    const content = buildCsv(["القسم", "الرمز", "الحساب", `الرصيد (${baseCode})`], rows);
    void exportCsv(content, `الميزانية-العمومية-${asOf}.csv`);
  };

  const today = localDateStr();
  const presets = [
    { label: "اليوم", date: today },
    { label: "نهاية الشهر الماضي", date: lastOfLastMonthStr() },
    { label: "نهاية العام الماضي", date: endOfLastYearStr() },
  ];

  const renderGroup = (title: string, items: BSLine[], subtotal: number, accent: string) => (
    <View style={[styles.block, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={[styles.blockHead, { borderBottomColor: colors.border }]}>
        <Text style={[styles.blockTitle, { color: accent }]}>{title}</Text>
        <Text style={[styles.blockTotal, { color: accent }]}>{fmt(subtotal)} {baseCode}</Text>
      </View>
      {items.length === 0 ? (
        <Text style={[styles.emptyLine, { color: colors.textMuted }]}>لا توجد أرصدة في هذا القسم</Text>
      ) : (
        items.map((r) => (
          <View key={r.code} style={[styles.accRow, { borderBottomColor: colors.isDark ? "rgba(148,163,184,0.12)" : "#F1F5F9" }]}>
            <View style={{ flex: 1, alignItems: "flex-end" }}>
              <Text style={[styles.accName, { color: colors.text }]}>{r.name}</Text>
              <Text style={[styles.accCode, { color: colors.textMuted }]}>{r.code}</Text>
            </View>
            <Text style={[styles.accVal, { color: r.amount < 0 ? colors.danger : colors.text }]}>
              {fmt(r.amount)} {baseCode}
            </Text>
          </View>
        ))
      )}
    </View>
  );

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.container}>
      <Pressable onPress={onBack} style={styles.backWrap}>
        <Text style={[styles.back, { color: colors.blue }]}>‹ العودة إلى التقارير</Text>
      </Pressable>

      <ReportHeader
        title="الميزانية العمومية (المركز المالي)"
        subtitle={`كما في تاريخ ${asOf} · الأصول = الخصوم + حقوق الملكية`}
        currencySymbol={baseCode}
      />

      <View style={styles.quickRow}>
        {presets.map((p) => {
          const active = asOf === p.date;
          return (
            <Pressable
              key={p.label}
              onPress={() => setAsOf(p.date)}
              style={[
                styles.quickBtn,
                { backgroundColor: active ? colors.blue : colors.surface, borderColor: active ? colors.blue : colors.border },
              ]}
            >
              <Text style={{ fontSize: 11.5, fontWeight: "700", color: active ? "#FFFFFF" : colors.text }}>{p.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <Pressable
        onPress={() => setShowPicker(true)}
        style={[styles.dateInput, { backgroundColor: colors.surface, borderColor: colors.border }]}
      >
        <Text style={{ fontSize: 12, color: colors.textMuted, fontWeight: "700" }}>المركز المالي حتى تاريخ:</Text>
        <View style={{ flexDirection: "row-reverse", alignItems: "center", gap: 6 }}>
          <MaterialCommunityIcons name="calendar-outline" size={16} color={colors.blue} />
          <Text style={{ fontSize: 13.5, fontWeight: "800", color: colors.text }}>{asOf}</Text>
        </View>
      </Pressable>
      {showPicker && (
        <DateTimePicker
          value={parseLocalDate(asOf)}
          mode="date"
          display="default"
          onChange={(e, d) => {
            if (Platform.OS === "android") setShowPicker(false);
            if (e?.type === "set" && d) setAsOf(localDateStr(d));
          }}
        />
      )}

      <Pressable
        onPress={() => setHideZero((v) => !v)}
        style={[styles.toggleBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
      >
        <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>
          {hideZero ? "✓ إخفاء الحسابات الصفرية" : "عرض جميع الحسابات بما فيها الصفرية"}
        </Text>
      </Pressable>

      <ReportActions loading={loading} onRefresh={load} onExportPdf={handleExportPdf} onExportCsv={handleExportCsv} />

      <View
        style={[
          styles.statusBanner,
          {
            backgroundColor: grouped.balanced
              ? colors.isDark ? "#064E3B" : "#DCFCE7"
              : colors.isDark ? "#7F1D1D" : "#FEE2E2",
            borderColor: grouped.balanced ? "#86EFAC" : "#FCA5A5",
          },
        ]}
      >
        <Text style={{ fontSize: 13, fontWeight: "800", textAlign: "center", color: grouped.balanced ? (colors.isDark ? "#6EE7B7" : "#166534") : (colors.isDark ? "#FCA5A5" : "#991B1B") }}>
          {grouped.balanced
            ? `الميزانية متوازنة تماماً ✓ (${fmt(grouped.totalAssets)} ${baseCode})`
            : `⚠️ فرق توازن في الميزانية: ${fmt(Math.abs(grouped.diff))} ${baseCode}`}
        </Text>
      </View>

      <ReportSummary
        items={[
          { label: "إجمالي الأصول", value: `${fmt(grouped.totalAssets)} ${baseCode}`, color: colors.blue },
          { label: "إجمالي الخصوم", value: `${fmt(grouped.totalLiabilities)} ${baseCode}`, color: colors.danger },
          { label: "حقوق الملكية + الربح", value: `${fmt(grouped.totalEquityWithProfit)} ${baseCode}`, color: colors.success },
          { label: "الخصوم + الملكية", value: `${fmt(grouped.totalLiabAndEquity)} ${baseCode}`, color: "#F97316" },
        ]}
      />

      <Text style={[styles.section, { color: colors.text }]}>أولاً: الأصول</Text>
      {renderGroup("الأصول المتداولة", grouped.currentAssets, grouped.totalCurrentAssets, colors.blue)}
      {renderGroup("الأصول الثابتة", grouped.fixedAssets, grouped.totalFixedAssets, "#0284C7")}

      <Text style={[styles.section, { color: colors.text }]}>ثانياً: الخصوم</Text>
      {renderGroup("الخصوم المتداولة", grouped.currentLiabilities, grouped.totalCurrentLiab, colors.danger)}
      {grouped.longLiabilities.length > 0 || !hideZero
        ? renderGroup("الخصوم طويلة الأجل", grouped.longLiabilities, grouped.totalLongLiab, "#B91C1C")
        : null}

      <Text style={[styles.section, { color: colors.text }]}>ثالثاً: حقوق الملكية</Text>
      <View style={[styles.block, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={[styles.blockHead, { borderBottomColor: colors.border }]}>
          <Text style={[styles.blockTitle, { color: colors.success }]}>حقوق الملكية وصافي الفترة</Text>
          <Text style={[styles.blockTotal, { color: colors.success }]}>{fmt(grouped.totalEquityWithProfit)} {baseCode}</Text>
        </View>
        {grouped.equity.map((r) => (
          <View key={r.code} style={[styles.accRow, { borderBottomColor: colors.isDark ? "rgba(148,163,184,0.12)" : "#F1F5F9" }]}>
            <View style={{ flex: 1, alignItems: "flex-end" }}>
              <Text style={[styles.accName, { color: colors.text }]}>{r.name}</Text>
              <Text style={[styles.accCode, { color: colors.textMuted }]}>{r.code}</Text>
            </View>
            <Text style={[styles.accVal, { color: r.amount < 0 ? colors.danger : colors.text }]}>
              {fmt(r.amount)} {baseCode}
            </Text>
          </View>
        ))}
        <View style={[styles.accRow, { borderBottomWidth: 0, backgroundColor: colors.isDark ? "#0F172A" : "#F8FAFC" }]}>
          <View style={{ flex: 1, alignItems: "flex-end" }}>
            <Text style={[styles.accName, { color: unclosedNetProfit >= 0 ? colors.success : colors.danger }]}>
              {unclosedNetProfit >= 0 ? "صافي ربح الفترة (غير مرحّل)" : "صافي خسارة الفترة (غير مرحّل)"}
            </Text>
            <Text style={[styles.accCode, { color: colors.textMuted }]}>
              {Math.abs(unclosedNetProfit) < 0.005 ? "مُقفل / صفر" : "الإيرادات − المصروفات المفتوحة"}
            </Text>
          </View>
          <Text style={[styles.accVal, { color: unclosedNetProfit >= 0 ? colors.success : colors.danger }]}>
            {fmt(unclosedNetProfit)} {baseCode}
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 8, paddingTop: 12, paddingBottom: 40 },
  backWrap: { paddingVertical: 8, alignSelf: "flex-end" },
  back: { fontWeight: "700", fontSize: 13 },
  quickRow: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 6, marginBottom: 8 },
  quickBtn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 11, paddingVertical: 7 },
  dateInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", marginBottom: 8 },
  toggleBtn: { borderWidth: 1, borderRadius: 10, paddingVertical: 9, alignItems: "center", marginBottom: 4 },
  statusBanner: { borderWidth: 1, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12, marginVertical: 6 },
  section: { fontSize: 15, fontFamily: "CodecBold", marginTop: 14, marginBottom: 8, textAlign: "right", width: "100%" },
  block: { borderWidth: 1, borderRadius: 12, overflow: "hidden", marginBottom: 10 },
  blockHead: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1 },
  blockTitle: { fontSize: 13.5, fontWeight: "800" },
  blockTotal: { fontSize: 13.5, fontWeight: "800" },
  emptyLine: { padding: 12, textAlign: "center", fontSize: 12 },
  accRow: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 12, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, gap: 10 },
  accName: { fontSize: 13, fontWeight: "700", textAlign: "right" },
  accCode: { fontSize: 10.5, marginTop: 2, textAlign: "right" },
  accVal: { fontSize: 13, fontWeight: "800", textAlign: "left" },
});
