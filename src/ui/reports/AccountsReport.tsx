import { useEffect, useMemo, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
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
  firstOfYearStr,
  fmt,
  localDateStr,
  num,
} from "./reportUtils";

type AccType = "asset" | "liability" | "equity" | "revenue" | "expense";

type AccountRow = {
  code: string;
  name: string;
  account_type: AccType;
  parent_code: string;
  isParent: boolean;
  directDebit: number;
  directCredit: number;
  totalDebit: number;
  totalCredit: number;
  balance: number;
};

const TYPE_AR: Record<AccType, string> = {
  asset: "أصول",
  liability: "خصوم",
  equity: "حقوق ملكية",
  revenue: "إيرادات",
  expense: "مصروفات",
};

const normalizeType = (t: string): AccType => {
  const v = String(t || "").toLowerCase();
  if (v === "income" || v === "revenue") return "revenue";
  if (v === "liability" || v === "liabilities") return "liability";
  if (v === "equity") return "equity";
  if (v === "expense" || v === "expenses") return "expense";
  return "asset";
};

const isDebitNormal = (t: AccType) => t === "asset" || t === "expense";

export default function AccountsReport({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme() as any;
  const [from, setFrom] = useState(firstOfYearStr());
  const [to, setTo] = useState(localDateStr());
  const [usePeriod, setUsePeriod] = useState(false);
  const [typeFilter, setTypeFilter] = useState<"all" | AccType>("all");
  const [search, setSearch] = useState("");
  const [baseCode, setBaseCode] = useState("YER");
  const [rows, setRows] = useState<AccountRow[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      if (usePeriod && from > to) throw new Error("تاريخ البداية يجب أن يكون قبل تاريخ النهاية");
      const base: any = await sqlite.getFirstAsync("SELECT code FROM currencies WHERE is_base = 1 LIMIT 1");
      setBaseCode(String(base?.code || "YER"));

      const accs: any[] = await sqlite.getAllAsync("SELECT * FROM accounts ORDER BY code");
      const jlRows: any[] = usePeriod
        ? await sqlite.getAllAsync(
            `SELECT jl.account_code, COALESCE(SUM(jl.debit), 0) debit, COALESCE(SUM(jl.credit), 0) credit
             FROM journal_lines jl
             JOIN journal_entries je ON je.id = jl.entry_id
             WHERE je.created_at >= ? AND je.created_at <= ?
             GROUP BY jl.account_code`,
            [dayStartMs(from), dayEndMs(to)]
          )
        : await sqlite.getAllAsync(
            `SELECT account_code, COALESCE(SUM(debit), 0) debit, COALESCE(SUM(credit), 0) credit
             FROM journal_lines
             GROUP BY account_code`
          );

      const moveMap: Record<string, { d: number; c: number }> = {};
      (jlRows || []).forEach((r) => {
        moveMap[String(r.account_code)] = { d: num(r.debit), c: num(r.credit) };
      });

      const allCodes = (accs || []).map((a) => String(a.code));
      const byParent = new Set<string>();
      (accs || []).forEach((a) => {
        if (a.parent_code) byParent.add(String(a.parent_code));
      });

      const list: AccountRow[] = (accs || []).map((a) => {
        const code = String(a.code);
        const type = normalizeType(a.account_type);
        const direct = moveMap[code] || { d: 0, c: 0 };

        // Roll up descendant accounts (by parent_code chain or code prefix)
        let aggD = direct.d;
        let aggC = direct.c;
        let hasChild = byParent.has(code);

        for (const otherCode of allCodes) {
          if (otherCode !== code && otherCode.startsWith(code)) {
            hasChild = true;
            const m = moveMap[otherCode];
            if (m) {
              aggD += m.d;
              aggC += m.c;
            }
          }
        }

        const totalDebit = hasChild ? aggD : direct.d;
        const totalCredit = hasChild ? aggC : direct.c;
        const balance = isDebitNormal(type) ? totalDebit - totalCredit : totalCredit - totalDebit;

        return {
          code,
          name: String(a.name || ""),
          account_type: type,
          parent_code: String(a.parent_code || ""),
          isParent: hasChild,
          directDebit: direct.d,
          directCredit: direct.c,
          totalDebit,
          totalCredit,
          balance,
        };
      });

      setRows(list);
    } catch (e) {
      Alert.alert("تعذر تحميل دليل الحسابات", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [usePeriod, from, to]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (typeFilter !== "all" && r.account_type !== typeFilter) return false;
      if (q && !`${r.code} ${r.name} ${TYPE_AR[r.account_type]}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, typeFilter, search]);

  const categoryTotals = useMemo(() => {
    const sums: Record<AccType, number> = { asset: 0, liability: 0, equity: 0, revenue: 0, expense: 0 };
    // Sum direct movements only so parent/child rollup is not double-counted
    for (const r of rows) {
      const bal = isDebitNormal(r.account_type)
        ? r.directDebit - r.directCredit
        : r.directCredit - r.directDebit;
      sums[r.account_type] += bal;
    }
    return sums;
  }, [rows]);

  const handleExportPdf = async () => {
    try {
      const html = await buildReportPdfHtml({
        title: "تقرير أرصدة دليل الحسابات",
        subtitle: usePeriod ? `خلال الفترة: ${from} إلى ${to}` : "الأرصدة التراكمية الكاملة",
        periodText: usePeriod ? `${from} إلى ${to}` : `حتى ${localDateStr()}`,
        currencyText: baseCode,
        kpis: [
          { label: "الأصول", value: `${fmt(categoryTotals.asset)} ${baseCode}` },
          { label: "الخصوم", value: `${fmt(categoryTotals.liability)} ${baseCode}` },
          { label: "حقوق الملكية", value: `${fmt(categoryTotals.equity)} ${baseCode}` },
          { label: "الإيرادات", value: `${fmt(categoryTotals.revenue)} ${baseCode}`, tone: "success" },
          { label: "المصروفات", value: `${fmt(categoryTotals.expense)} ${baseCode}`, tone: "danger" },
        ],
        sections: [
          {
            title: `الحسابات (${filtered.length})`,
            columns: [
              { label: "الرمز", align: "center" },
              { label: "اسم الحساب" },
              { label: "الفئة", align: "center" },
              { label: "المستوى", align: "center" },
              { label: "إجمالي المدين", align: "left" },
              { label: "إجمالي الدائن", align: "left" },
              { label: `الرصيد (${baseCode})`, align: "left" },
            ],
            rows: filtered.map((r) => [
              r.code,
              r.name,
              TYPE_AR[r.account_type],
              r.isParent ? "تجميعي" : "فرعي",
              fmt(r.totalDebit),
              fmt(r.totalCredit),
              fmt(r.balance),
            ]),
          },
        ],
      });
      await exportPdf(html, `دليل-الحسابات-${localDateStr()}.pdf`);
    } catch (e) {
      Alert.alert("تعذر التصدير", String(e));
    }
  };

  const handleExportCsv = () => {
    const content = buildCsv(
      ["الرمز", "اسم الحساب", "الفئة", "المستوى", "مدين", "دائن", `الرصيد (${baseCode})`],
      filtered.map((r) => [
        r.code,
        r.name,
        TYPE_AR[r.account_type],
        r.isParent ? "تجميعي" : "فرعي",
        fmt(r.totalDebit),
        fmt(r.totalCredit),
        fmt(r.balance),
      ])
    );
    void exportCsv(content, `دليل-الحسابات-${localDateStr()}.csv`);
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.container}>
      <Pressable onPress={onBack} style={styles.backWrap}>
        <Text style={[styles.back, { color: colors.blue }]}>‹ العودة إلى التقارير</Text>
      </Pressable>

      <ReportHeader
        title="تقرير أرصدة الحسابات"
        subtitle="يشمل تجميع أرصدة الحسابات الأب والفرعية لكل الفئات الخمس"
        from={usePeriod ? from : undefined}
        to={usePeriod ? to : undefined}
        currencySymbol={baseCode}
      />

      <View style={styles.modeRow}>
        <Pressable
          onPress={() => setUsePeriod(false)}
          style={[
            styles.modeBtn,
            { backgroundColor: !usePeriod ? colors.blue : colors.surface, borderColor: !usePeriod ? colors.blue : colors.border },
          ]}
        >
          <Text style={{ color: !usePeriod ? "#FFFFFF" : colors.text, fontSize: 12, fontWeight: "700" }}>كامل الأرصدة</Text>
        </Pressable>
        <Pressable
          onPress={() => setUsePeriod(true)}
          style={[
            styles.modeBtn,
            { backgroundColor: usePeriod ? colors.blue : colors.surface, borderColor: usePeriod ? colors.blue : colors.border },
          ]}
        >
          <Text style={{ color: usePeriod ? "#FFFFFF" : colors.text, fontSize: 12, fontWeight: "700" }}>حركة فترة محددة</Text>
        </Pressable>
      </View>

      {usePeriod ? <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} /> : null}

      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="ابحث برمز أو اسم الحساب..."
        placeholderTextColor={colors.textMuted}
        textAlign="right"
        style={[styles.searchInput, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
      />

      <View style={styles.filters}>
        {(
          [
            ["all", "الكل"],
            ["asset", "أصول"],
            ["liability", "خصوم"],
            ["equity", "حقوق ملكية"],
            ["revenue", "إيرادات"],
            ["expense", "مصروفات"],
          ] as const
        ).map(([k, label]) => (
          <Pressable
            key={k}
            onPress={() => setTypeFilter(k)}
            style={[
              styles.chip,
              {
                backgroundColor: typeFilter === k ? colors.blue : colors.surface,
                borderColor: typeFilter === k ? colors.blue : colors.border,
              },
            ]}
          >
            <Text style={{ color: typeFilter === k ? "#FFFFFF" : colors.text, fontSize: 12, fontWeight: "700" }}>{label}</Text>
          </Pressable>
        ))}
      </View>

      <ReportActions loading={loading} onRefresh={load} onExportPdf={handleExportPdf} onExportCsv={handleExportCsv} />

      <ReportSummary
        items={[
          { label: "الأصول", value: `${fmt(categoryTotals.asset)} ${baseCode}`, color: colors.blue },
          { label: "الخصوم", value: `${fmt(categoryTotals.liability)} ${baseCode}`, color: "#F97316" },
          { label: "حقوق الملكية", value: `${fmt(categoryTotals.equity)} ${baseCode}`, color: colors.text },
          { label: "الإيرادات", value: `${fmt(categoryTotals.revenue)} ${baseCode}`, color: colors.success },
          { label: "المصروفات", value: `${fmt(categoryTotals.expense)} ${baseCode}`, color: colors.danger },
        ]}
      />

      <Text style={[styles.section, { color: colors.text }]}>الحسابات ({filtered.length})</Text>
      {filtered.length === 0 ? (
        <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد حسابات مطابقة</Text>
      ) : (
        filtered.map((r) => (
          <View
            key={r.code}
            style={[
              styles.row,
              {
                backgroundColor: r.isParent ? (colors.isDark ? "#1E293B" : "#F8FAFC") : colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <View style={styles.rowRight}>
              <View style={styles.titleLine}>
                <Text style={[styles.name, { color: colors.text, fontWeight: r.isParent ? "800" : "700" }]}>
                  {r.name}
                </Text>
                {r.isParent ? (
                  <View style={[styles.badge, { backgroundColor: "#DBEAFE" }]}>
                    <Text style={[styles.badgeText, { color: "#1E40AF" }]}>تجميعي</Text>
                  </View>
                ) : null}
              </View>
              <Text style={[styles.meta, { color: colors.textMuted }]}>
                {r.code} · {TYPE_AR[r.account_type]} · مدين: {fmt(r.totalDebit)} · دائن: {fmt(r.totalCredit)}
              </Text>
            </View>
            <View style={styles.rowLeft}>
              <Text style={[styles.amount, { color: r.balance < -0.005 ? colors.danger : r.balance > 0.005 ? colors.text : colors.textMuted }]}>
                {fmt(r.balance)} {baseCode}
              </Text>
            </View>
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 8, paddingTop: 12, paddingBottom: 40 },
  backWrap: { paddingVertical: 8, alignSelf: "flex-end" },
  back: { fontWeight: "700", fontSize: 13 },
  modeRow: { flexDirection: "row-reverse", gap: 8, marginBottom: 8 },
  modeBtn: { flex: 1, borderWidth: 1, borderRadius: 10, paddingVertical: 9, alignItems: "center" },
  searchInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 13, marginBottom: 8 },
  filters: { flexDirection: "row-reverse", gap: 6, flexWrap: "wrap", marginBottom: 4 },
  chip: { paddingHorizontal: 11, paddingVertical: 6, borderWidth: 1, borderRadius: 8 },
  section: { fontSize: 15, fontFamily: "CodecBold", marginTop: 10, marginBottom: 8, textAlign: "right", width: "100%" },
  empty: { textAlign: "center", fontSize: 12, paddingVertical: 16 },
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
  rowLeft: { alignItems: "flex-start" },
  titleLine: { flexDirection: "row-reverse", alignItems: "center", gap: 6 },
  name: { fontSize: 14, textAlign: "right" },
  meta: { fontSize: 11, marginTop: 3, textAlign: "right" },
  badge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5 },
  badgeText: { fontSize: 10, fontWeight: "800" },
  amount: { fontWeight: "800", fontSize: 14, textAlign: "left" },
});
