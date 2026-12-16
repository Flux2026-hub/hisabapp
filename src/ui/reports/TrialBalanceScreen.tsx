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
  firstOfYearStr,
  fmt,
  localDateStr,
  num,
} from "./reportUtils";

type TBRow = {
  code: string;
  name: string;
  account_type: string;
  isOrphan: boolean;
  openDebit: number;
  openCredit: number;
  moveDebit: number;
  moveCredit: number;
  closeDebit: number;
  closeCredit: number;
};

export default function TrialBalanceScreen({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme() as any;
  const [from, setFrom] = useState(firstOfYearStr());
  const [to, setTo] = useState(localDateStr());
  const [hideZero, setHideZero] = useState(true);
  const [baseCode, setBaseCode] = useState("YER");
  const [rows, setRows] = useState<TBRow[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      if (from > to) throw new Error("تاريخ البداية يجب أن يكون قبل تاريخ النهاية");
      const base: any = await sqlite.getFirstAsync("SELECT code FROM currencies WHERE is_base = 1 LIMIT 1");
      setBaseCode(String(base?.code || "YER"));

      const s = dayStartMs(from);
      const e = dayEndMs(to);

      const [accs, aggRows]: any[] = await Promise.all([
        sqlite.getAllAsync("SELECT code, name, account_type FROM accounts ORDER BY code"),
        sqlite.getAllAsync(
          `SELECT jl.account_code,
                  MAX(jl.account_name) fallback_name,
                  COALESCE(SUM(CASE WHEN je.created_at < ? THEN jl.debit ELSE 0 END), 0) open_d,
                  COALESCE(SUM(CASE WHEN je.created_at < ? THEN jl.credit ELSE 0 END), 0) open_c,
                  COALESCE(SUM(CASE WHEN je.created_at >= ? AND je.created_at <= ? THEN jl.debit ELSE 0 END), 0) move_d,
                  COALESCE(SUM(CASE WHEN je.created_at >= ? AND je.created_at <= ? THEN jl.credit ELSE 0 END), 0) move_c
           FROM journal_lines jl
           JOIN journal_entries je ON je.id = jl.entry_id
           GROUP BY jl.account_code`,
          [s, s, s, e, s, e]
        ),
      ]);

      const accMap: Record<string, { name: string; account_type: string }> = {};
      (accs || []).forEach((a: any) => {
        accMap[String(a.code)] = { name: String(a.name || ""), account_type: String(a.account_type || "") };
      });

      const aggMap: Record<string, any> = {};
      (aggRows || []).forEach((r: any) => {
        aggMap[String(r.account_code)] = r;
      });

      const allCodes = Array.from(new Set([...Object.keys(accMap), ...Object.keys(aggMap)])).sort();

      const built: TBRow[] = allCodes.map((code) => {
        const meta = accMap[code];
        const a = aggMap[code];
        const openNet = num(a?.open_d) - num(a?.open_c);
        const openDebit = openNet > 0 ? openNet : 0;
        const openCredit = openNet < 0 ? -openNet : 0;
        const moveDebit = num(a?.move_d);
        const moveCredit = num(a?.move_c);
        const closeNet = openNet + moveDebit - moveCredit;
        const closeDebit = closeNet > 0 ? closeNet : 0;
        const closeCredit = closeNet < 0 ? -closeNet : 0;

        return {
          code,
          name: meta?.name || String(a?.fallback_name || "حساب غير مسجل في الدليل"),
          account_type: meta?.account_type || "unknown",
          isOrphan: !meta,
          openDebit,
          openCredit,
          moveDebit,
          moveCredit,
          closeDebit,
          closeCredit,
        };
      });

      setRows(built);
    } catch (e) {
      Alert.alert("تعذر تحميل ميزان المراجعة", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [from, to]);

  const visible = useMemo(() => {
    if (!hideZero) return rows;
    return rows.filter(
      (r) =>
        r.openDebit > 0.004 ||
        r.openCredit > 0.004 ||
        r.moveDebit > 0.004 ||
        r.moveCredit > 0.004 ||
        r.closeDebit > 0.004 ||
        r.closeCredit > 0.004
    );
  }, [rows, hideZero]);

  const totals = useMemo(() => {
    let openD = 0, openC = 0, moveD = 0, moveC = 0, closeD = 0, closeC = 0, orphans = 0;
    for (const r of rows) {
      openD += r.openDebit;
      openC += r.openCredit;
      moveD += r.moveDebit;
      moveC += r.moveCredit;
      closeD += r.closeDebit;
      closeC += r.closeCredit;
      if (r.isOrphan) orphans += 1;
    }
    const diff = Math.abs(closeD - closeC);
    const balanced = diff < 0.01 && Math.abs(moveD - moveC) < 0.01;
    return { openD, openC, moveD, moveC, closeD, closeC, diff, balanced, orphans };
  }, [rows]);

  const handleExportPdf = async () => {
    try {
      const notes: string[] = [];
      if (!totals.balanced) notes.push(`تنبيه: الميزان غير متوازن بفارق ${fmt(totals.diff)} ${baseCode}.`);
      if (totals.orphans > 0) notes.push(`يوجد ${totals.orphans} رمز حساب في القيود غير مسجل في دليل الحسابات.`);

      const html = await buildReportPdfHtml({
        title: "ميزان المراجعة",
        subtitle: totals.balanced ? "الحالة: متوازن ✓" : `الحالة: غير متوازن (الفرق: ${fmt(totals.diff)} ${baseCode})`,
        periodText: `${from} إلى ${to}`,
        currencyText: baseCode,
        kpis: [
          { label: "إجمالي المدين الختامي", value: `${fmt(totals.closeD)} ${baseCode}` },
          { label: "إجمالي الدائن الختامي", value: `${fmt(totals.closeC)} ${baseCode}` },
          { label: "حالة التوازن", value: totals.balanced ? "متوازن ✓" : `فرق ${fmt(totals.diff)}`, tone: totals.balanced ? "success" : "danger" },
        ],
        sections: [
          {
            title: "تفاصيل ميزان المراجعة بالأرصدة والحركات",
            columns: [
              { label: "الرمز", align: "center" },
              { label: "اسم الحساب" },
              { label: "افتتاحي مدين", align: "left" },
              { label: "افتتاحي دائن", align: "left" },
              { label: "حركة مدين", align: "left" },
              { label: "حركة دائن", align: "left" },
              { label: "ختامي مدين", align: "left" },
              { label: "ختامي دائن", align: "left" },
            ],
            rows: visible.map((r) => [
              r.code,
              r.isOrphan ? `${r.name} [غير مسجل]` : r.name,
              fmt(r.openDebit),
              fmt(r.openCredit),
              fmt(r.moveDebit),
              fmt(r.moveCredit),
              fmt(r.closeDebit),
              fmt(r.closeCredit),
            ]),
            footerRow: [
              "",
              "الإجمالي",
              fmt(totals.openD),
              fmt(totals.openC),
              fmt(totals.moveD),
              fmt(totals.moveC),
              fmt(totals.closeD),
              fmt(totals.closeC),
            ],
          },
        ],
        footerNote: notes.length ? notes.join(" ") : undefined,
      });
      await exportPdf(html, `ميزان-المراجعة-${from}-${to}.pdf`);
    } catch (e) {
      Alert.alert("تعذر التصدير", String(e));
    }
  };

  const handleExportCsv = () => {
    const content = buildCsv(
      ["الرمز", "الحساب", "افتتاحي مدين", "افتتاحي دائن", "حركة مدين", "حركة دائن", "ختامي مدين", "ختامي دائن"],
      [
        ...visible.map((r) => [
          r.code,
          r.isOrphan ? `${r.name} [غير مسجل]` : r.name,
          fmt(r.openDebit),
          fmt(r.openCredit),
          fmt(r.moveDebit),
          fmt(r.moveCredit),
          fmt(r.closeDebit),
          fmt(r.closeCredit),
        ]),
        ["", "الإجمالي", fmt(totals.openD), fmt(totals.openC), fmt(totals.moveD), fmt(totals.moveC), fmt(totals.closeD), fmt(totals.closeC)],
      ]
    );
    void exportCsv(content, `ميزان-المراجعة-${from}-${to}.csv`);
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.container}>
      <Pressable onPress={onBack} style={styles.backWrap}>
        <Text style={[styles.back, { color: colors.blue }]}>‹ العودة إلى التقارير</Text>
      </Pressable>

      <ReportHeader
        title="ميزان المراجعة"
        subtitle="الرصيد الافتتاحي وحركة الفترة والرصيد الختامي مع كشف القيود اليتيمة"
        from={from}
        to={to}
        currencySymbol={baseCode}
      />

      <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />

      <Pressable
        onPress={() => setHideZero((v) => !v)}
        style={[styles.toggleBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
      >
        <Text style={[styles.toggleText, { color: colors.text }]}>
          {hideZero ? "إظهار الحسابات الصفرية أيضاً" : "إخفاء الحسابات الصفرية"}
        </Text>
      </Pressable>

      <ReportActions loading={loading} onRefresh={load} onExportPdf={handleExportPdf} onExportCsv={handleExportCsv} />

      <View
        style={[
          styles.statusBanner,
          {
            backgroundColor: totals.balanced ? "#DCFCE7" : "#FEE2E2",
            borderColor: totals.balanced ? "#86EFAC" : "#FCA5A5",
          },
        ]}
      >
        <Text style={[styles.statusText, { color: totals.balanced ? "#166534" : "#991B1B" }]}>
          {totals.balanced
            ? "✓ ميزان المراجعة متوازن تماماً"
            : `⚠ الميزان غير متوازن — مقدار الفرق: ${fmt(totals.diff)} ${baseCode}`}
        </Text>
        {totals.orphans > 0 ? (
          <Text style={[styles.statusSub, { color: "#991B1B" }]}>
            يوجد {totals.orphans} حساب في القيود غير موجود في دليل الحسابات (مميز باللون الأحمر).
          </Text>
        ) : null}
      </View>

      <ReportSummary
        items={[
          { label: "حركة مدين", value: `${fmt(totals.moveD)} ${baseCode}`, color: colors.blue },
          { label: "حركة دائن", value: `${fmt(totals.moveC)} ${baseCode}`, color: "#F97316" },
          { label: "ختامي مدين", value: `${fmt(totals.closeD)} ${baseCode}`, color: colors.success },
          { label: "ختامي دائن", value: `${fmt(totals.closeC)} ${baseCode}`, color: colors.text },
        ]}
      />

      <Text style={[styles.section, { color: colors.text }]}>الحسابات ({visible.length})</Text>
      {visible.length === 0 ? (
        <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد أرصدة أو حركات</Text>
      ) : (
        visible.map((r) => (
          <View
            key={r.code}
            style={[
              styles.card,
              {
                backgroundColor: colors.surface,
                borderColor: r.isOrphan ? colors.danger : colors.border,
              },
            ]}
          >
            <View style={styles.cardTop}>
              <Text style={[styles.accName, { color: r.isOrphan ? colors.danger : colors.text }]}>
                {r.name}
              </Text>
              <Text style={[styles.accCode, { color: colors.blue }]}>{r.code}</Text>
            </View>
            <View style={styles.gridRow}>
              <View style={styles.col}>
                <Text style={[styles.colLabel, { color: colors.textMuted }]}>افتتاحي</Text>
                <Text style={[styles.colVal, { color: colors.text }]}>م: {fmt(r.openDebit)}</Text>
                <Text style={[styles.colVal, { color: colors.textMuted }]}>د: {fmt(r.openCredit)}</Text>
              </View>
              <View style={styles.col}>
                <Text style={[styles.colLabel, { color: colors.textMuted }]}>حركة الفترة</Text>
                <Text style={[styles.colVal, { color: colors.blue }]}>م: {fmt(r.moveDebit)}</Text>
                <Text style={[styles.colVal, { color: "#F97316" }]}>د: {fmt(r.moveCredit)}</Text>
              </View>
              <View style={styles.col}>
                <Text style={[styles.colLabel, { color: colors.textMuted }]}>ختامي</Text>
                <Text style={[styles.colVal, { color: colors.success, fontWeight: "800" }]}>م: {fmt(r.closeDebit)}</Text>
                <Text style={[styles.colVal, { color: colors.danger, fontWeight: "800" }]}>د: {fmt(r.closeCredit)}</Text>
              </View>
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
  toggleBtn: { borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, alignSelf: "flex-end", marginTop: 4 },
  toggleText: { fontSize: 12, fontWeight: "700" },
  statusBanner: { borderWidth: 1, borderRadius: 10, padding: 10, marginVertical: 6 },
  statusText: { fontSize: 13, fontWeight: "800", textAlign: "right" },
  statusSub: { fontSize: 11, fontWeight: "600", textAlign: "right", marginTop: 3 },
  section: { fontSize: 15, fontFamily: "CodecBold", marginTop: 10, marginBottom: 8, textAlign: "right", width: "100%" },
  empty: { textAlign: "center", fontSize: 12, paddingVertical: 16 },
  card: { borderWidth: 1, borderRadius: 10, padding: 11, marginBottom: 8 },
  cardTop: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", marginBottom: 8 },
  accName: { fontSize: 14, fontWeight: "700", flex: 1, textAlign: "right" },
  accCode: { fontSize: 12, fontWeight: "800", marginRight: 8 },
  gridRow: { flexDirection: "row-reverse", gap: 6 },
  col: { flex: 1, alignItems: "flex-end" },
  colLabel: { fontSize: 10, fontWeight: "700", marginBottom: 2 },
  colVal: { fontSize: 11, fontWeight: "600" },
});
