import { useEffect, useMemo, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/AutoGradient";
import { sqlite } from "../../db/local";
import ReportHeader from "./components/ReportHeader";
import ReportSummary from "./components/ReportSummary";
import DateRangePicker from "./components/DateRangePicker";
import ReportActions, { exportCsv, exportPdf } from "./components/ReportActions";
import { useTheme } from "../ThemeContext";
import {
  buildCsv,
  buildReportPdfHtml,
  dayEndMs,
  dayStartMs,
  firstOfMonthStr,
  fmt,
  localDateStr,
  num,
} from "./reportUtils";

type PLItem = {
  code: string;
  name: string;
  account_type: "revenue" | "expense";
  amount: number;
  isContra: boolean;
  isCogs: boolean;
};

const isCogsAccount = (code: string, name: string, configuredCogsCode?: string | null): boolean => {
  const c = String(code || "").trim();
  const cfg = String(configuredCogsCode || "").trim();
  const n = String(name || "").toLowerCase();
  if (cfg && (c === cfg || (cfg.length >= 4 && c.startsWith(cfg)))) {
    return true;
  }
  return (
    c === "5101" ||
    c.startsWith("5101") ||
    n.includes("تكلفة المبيعات") ||
    n.includes("تكلفة البضاعة") ||
    n.includes("تكلفة الإنتاج") ||
    n.includes("تكلفة الانتاج") ||
    n.includes("cogs")
  );
};

export default function ProfitLossReport({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme() as any;
  const [from, setFrom] = useState(firstOfMonthStr());
  const [to, setTo] = useState(localDateStr());
  const [baseCode, setBaseCode] = useState("YER");
  const [items, setItems] = useState<PLItem[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      if (from > to) throw new Error("تاريخ البداية يجب أن يكون قبل تاريخ النهاية");
      const base: any = await sqlite.getFirstAsync("SELECT code, symbol FROM currencies WHERE is_base = 1 LIMIT 1");
      setBaseCode(String(base?.code || base?.symbol || "YER"));
      const defAcc: any = await sqlite.getFirstAsync("SELECT cogs_account FROM default_accounts WHERE id = 'default' LIMIT 1");
      const configuredCogsCode = defAcc?.cogs_account ? String(defAcc.cogs_account).trim() : null;

      const rows: any[] = await sqlite.getAllAsync(
        `SELECT a.code, a.name, a.account_type,
                COALESCE(SUM(jl.debit), 0) total_debit,
                COALESCE(SUM(jl.credit), 0) total_credit
         FROM journal_lines jl
         JOIN journal_entries je ON je.id = jl.entry_id
         JOIN accounts a ON a.code = jl.account_code
         WHERE LOWER(a.account_type) IN ('revenue', 'income', 'expense')
           AND je.created_at >= ? AND je.created_at <= ?
         GROUP BY a.code, a.name, a.account_type
         ORDER BY a.code`,
        [dayStartMs(from), dayEndMs(to)]
      );

      const mapped: PLItem[] = (rows || [])
        .map((r) => {
          const isRev = String(r.account_type || "").toLowerCase() !== "expense";
          const amount = isRev
            ? num(r.total_credit) - num(r.total_debit)
            : num(r.total_debit) - num(r.total_credit);
          return {
            code: String(r.code),
            name: String(r.name || ""),
            account_type: (isRev ? "revenue" : "expense") as "revenue" | "expense",
            amount,
            isContra: amount < -0.005,
            isCogs: !isRev && isCogsAccount(String(r.code), String(r.name || ""), configuredCogsCode),
          };
        })
        .filter((it) => Math.abs(it.amount) > 0.004);

      setItems(mapped);
    } catch (e) {
      Alert.alert("تعذر تحميل الأرباح والخسائر", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [from, to]);

  const calc = useMemo(() => {
    const revenues = items.filter((i) => i.account_type === "revenue");
    const cogs = items.filter((i) => i.account_type === "expense" && i.isCogs);
    const opex = items.filter((i) => i.account_type === "expense" && !i.isCogs);

    const netRevenue = revenues.reduce((s, i) => s + i.amount, 0);
    const totalCogs = cogs.reduce((s, i) => s + i.amount, 0);
    const grossProfit = netRevenue - totalCogs;
    const totalOpex = opex.reduce((s, i) => s + i.amount, 0);
    const netProfit = grossProfit - totalOpex;

    const grossMargin = netRevenue > 0.005 ? (grossProfit / netRevenue) * 100 : 0;
    const netMargin = netRevenue > 0.005 ? (netProfit / netRevenue) * 100 : 0;

    return { revenues, cogs, opex, netRevenue, totalCogs, grossProfit, totalOpex, netProfit, grossMargin, netMargin };
  }, [items]);

  const handleExportPdf = async () => {
    try {
      const html = await buildReportPdfHtml({
        title: "قائمة الأرباح والخسائر (قائمة الدخل)",
        subtitle: `هامش مجمل الربح: ${fmt(calc.grossMargin, 1)}% · هامش صافي الربح: ${fmt(calc.netMargin, 1)}%`,
        periodText: `${from} إلى ${to}`,
        currencyText: baseCode,
        kpis: [
          { label: "صافي الإيرادات", value: `${fmt(calc.netRevenue)} ${baseCode}` },
          { label: "تكلفة المبيعات (COGS)", value: `${fmt(calc.totalCogs)} ${baseCode}`, tone: "accent" },
          { label: `مجمل الربح (${fmt(calc.grossMargin, 1)}%)`, value: `${fmt(calc.grossProfit)} ${baseCode}`, tone: calc.grossProfit >= 0 ? "success" : "danger" },
          { label: "المصروفات التشغيلية", value: `${fmt(calc.totalOpex)} ${baseCode}`, tone: "danger" },
          { label: `صافي الربح (${fmt(calc.netMargin, 1)}%)`, value: `${fmt(calc.netProfit)} ${baseCode}`, tone: calc.netProfit >= 0 ? "success" : "danger" },
        ],
        sections: [
          {
            title: "أولاً: الإيرادات (شامل الحسابات العكسية كالخصم والمردودات)",
            columns: [
              { label: "الرمز", align: "center" },
              { label: "اسم الحساب" },
              { label: `المبلغ (${baseCode})`, align: "left" },
            ],
            rows: calc.revenues.map((r) => [r.code, r.isContra ? `${r.name} (حساب عكسي)` : r.name, fmt(r.amount)]),
            footerRow: ["", "صافي الإيرادات", fmt(calc.netRevenue)],
          },
          {
            title: "ثانياً: تكلفة المبيعات والإنتاج (COGS)",
            columns: [
              { label: "الرمز", align: "center" },
              { label: "اسم الحساب" },
              { label: `المبلغ (${baseCode})`, align: "left" },
            ],
            rows: calc.cogs.map((r) => [r.code, r.name, fmt(r.amount)]),
            footerRow: ["", `إجمالي التكلفة | مجمل الربح: ${fmt(calc.grossProfit)}`, fmt(calc.totalCogs)],
          },
          {
            title: "ثالثاً: المصروفات التشغيلية والإدارية",
            columns: [
              { label: "الرمز", align: "center" },
              { label: "اسم الحساب" },
              { label: `المبلغ (${baseCode})`, align: "left" },
            ],
            rows: calc.opex.map((r) => [r.code, r.name, fmt(r.amount)]),
            footerRow: ["", `إجمالي المصروفات | صافي الربح: ${fmt(calc.netProfit)}`, fmt(calc.totalOpex)],
          },
        ],
      });
      await exportPdf(html, `الأرباح-والخسائر-${from}-${to}.pdf`);
    } catch (e) {
      Alert.alert("تعذر التصدير", String(e));
    }
  };

  const handleExportCsv = () => {
    const rows: unknown[][] = [
      ...calc.revenues.map((r) => ["إيرادات", r.code, r.name, fmt(r.amount)]),
      ["ملخص", "", "صافي الإيرادات", fmt(calc.netRevenue)],
      ...calc.cogs.map((r) => ["تكلفة المبيعات", r.code, r.name, fmt(r.amount)]),
      ["ملخص", "", "إجمالي تكلفة المبيعات", fmt(calc.totalCogs)],
      ["ملخص", "", `مجمل الربح (${fmt(calc.grossMargin, 1)}%)`, fmt(calc.grossProfit)],
      ...calc.opex.map((r) => ["مصروفات تشغيلية", r.code, r.name, fmt(r.amount)]),
      ["ملخص", "", "إجمالي المصروفات التشغيلية", fmt(calc.totalOpex)],
      ["ملخص", "", `صافي الربح/الخسارة (${fmt(calc.netMargin, 1)}%)`, fmt(calc.netProfit)],
    ];
    const content = buildCsv(["البند", "الرمز", "اسم الحساب", `المبلغ (${baseCode})`], rows);
    void exportCsv(content, `الأرباح-والخسائر-${from}-${to}.csv`);
  };

  const renderSection = (title: string, list: PLItem[], accentColor: string) => (
    <View style={styles.secWrap}>
      <Text style={[styles.section, { color: colors.text }]}>{title}</Text>
      {list.length === 0 ? (
        <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد قيود في هذا القسم</Text>
      ) : (
        list.map((r) => (
          <View key={r.code} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={styles.rowRight}>
              <View style={styles.titleLine}>
                <Text style={[styles.name, { color: colors.text }]}>{r.name}</Text>
                {r.isContra ? (
                  <View style={[styles.badge, { backgroundColor: "#FEF3C7" }]}>
                    <Text style={[styles.badgeText, { color: "#B45309" }]}>عكسي</Text>
                  </View>
                ) : null}
              </View>
              <Text style={[styles.meta, { color: colors.textMuted }]}>{r.code}</Text>
            </View>
            <Text style={[styles.amount, { color: r.isContra ? colors.danger : accentColor }]}>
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
        title="قائمة الأرباح والخسائر"
        subtitle="فصل مجمل الربح (بعد تكلفة المبيعات) عن صافي الربح مع نسب الهوامش"
        from={from}
        to={to}
        currencySymbol={baseCode}
      />

      <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />

      <ReportActions loading={loading} onRefresh={load} onExportPdf={handleExportPdf} onExportCsv={handleExportCsv} />

      <ReportSummary
        items={[
          { label: "صافي الإيرادات", value: `${fmt(calc.netRevenue)} ${baseCode}`, color: colors.blue },
          { label: "تكلفة المبيعات", value: `${fmt(calc.totalCogs)} ${baseCode}`, color: "#F97316" },
          { label: `مجمل الربح (${fmt(calc.grossMargin, 1)}%)`, value: `${fmt(calc.grossProfit)} ${baseCode}`, color: calc.grossProfit >= 0 ? colors.success : colors.danger },
          { label: "المصروفات التشغيلية", value: `${fmt(calc.totalOpex)} ${baseCode}`, color: colors.danger },
        ]}
      />

      <View
        style={[
          styles.netBanner,
          {
            backgroundColor: calc.netProfit >= 0 ? "#DCFCE7" : "#FEE2E2",
            borderColor: calc.netProfit >= 0 ? "#86EFAC" : "#FCA5A5",
          },
        ]}
      >
        <Text style={[styles.netLabel, { color: calc.netProfit >= 0 ? "#166534" : "#991B1B" }]}>
          {calc.netProfit >= 0 ? "صافي الربح" : "صافي الخسارة"} (هامش {fmt(calc.netMargin, 1)}%)
        </Text>
        <Text style={[styles.netVal, { color: calc.netProfit >= 0 ? "#166534" : "#991B1B" }]}>
          {fmt(calc.netProfit)} {baseCode}
        </Text>
      </View>

      {renderSection("أولاً: الإيرادات", calc.revenues, colors.success)}
      {renderSection("ثانياً: تكلفة المبيعات (COGS)", calc.cogs, "#F97316")}
      {renderSection("ثالثاً: المصروفات التشغيلية والإدارية", calc.opex, colors.danger)}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 8, paddingTop: 12, paddingBottom: 40 },
  backWrap: { paddingVertical: 8, alignSelf: "flex-end" },
  back: { fontWeight: "700", fontSize: 13 },
  netBanner: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginVertical: 6,
    flexDirection: "row-reverse",
    justifyContent: "space-between",
    alignItems: "center",
  },
  netLabel: { fontSize: 14, fontFamily: "CodecBold" },
  netVal: { fontSize: 17, fontWeight: "800" },
  secWrap: { marginTop: 8 },
  section: { fontSize: 15, fontFamily: "CodecBold", marginBottom: 8, textAlign: "right", width: "100%" },
  empty: { textAlign: "center", fontSize: 12, paddingVertical: 12 },
  row: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    flexDirection: "row-reverse",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
    gap: 10,
  },
  rowRight: { flex: 1, alignItems: "flex-end" },
  titleLine: { flexDirection: "row-reverse", alignItems: "center", gap: 6 },
  name: { fontWeight: "700", fontSize: 14, textAlign: "right" },
  meta: { fontSize: 11, marginTop: 2, textAlign: "right" },
  badge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5 },
  badgeText: { fontSize: 10, fontWeight: "800" },
  amount: { fontWeight: "800", fontSize: 14, textAlign: "left" },
});
