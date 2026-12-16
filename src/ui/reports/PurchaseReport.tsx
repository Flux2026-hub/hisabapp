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
  fmtDate,
  localDateStr,
  num,
} from "./reportUtils";

type PurchaseRow = {
  id: string;
  kind: "invoice" | "return";
  ref: string;
  party_name: string;
  payment_type: string;
  total: number;
  discount: number;
  currency_code: string;
  exchange_rate: number;
  base_total: number;
  base_discount: number;
  created_at: number;
};

export default function PurchaseReport({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme() as any;
  const [from, setFrom] = useState(firstOfMonthStr());
  const [to, setTo] = useState(localDateStr());
  const [payFilter, setPayFilter] = useState<"all" | "cash" | "credit" | "return">("all");
  const [baseCode, setBaseCode] = useState("YER");
  const [baseSymbol, setBaseSymbol] = useState("ر.ي");
  const [rows, setRows] = useState<PurchaseRow[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      if (from > to) throw new Error("تاريخ البداية يجب أن يكون قبل تاريخ النهاية");
      const base: any = await sqlite.getFirstAsync("SELECT symbol, code FROM currencies WHERE is_base = 1 LIMIT 1");
      const curBase = String(base?.code || "YER");
      const curSym = String(base?.symbol || curBase);
      setBaseCode(curBase);
      setBaseSymbol(curSym);

      const s = dayStartMs(from);
      const e = dayEndMs(to);

      const [invRows, retRows]: any[] = await Promise.all([
        sqlite.getAllAsync(
          `SELECT i.* FROM invoices i
           WHERE i.invoice_type = 'purchase'
             AND COALESCE(i.status, 'posted') NOT IN ('cancelled', 'draft')
             AND i.created_at >= ? AND i.created_at <= ?
           ORDER BY i.created_at DESC, i.id DESC`,
          [s, e]
        ),
        sqlite.getAllAsync(
          `SELECT r.* FROM purchase_returns r
           WHERE r.created_at >= ? AND r.created_at <= ?
           ORDER BY r.created_at DESC, r.id DESC`,
          [s, e]
        ),
      ]);

      const mapRow = (r: any, kind: "invoice" | "return"): PurchaseRow => {
        const cur = String(r.currency_code || curBase);
        const rate = cur === curBase ? 1 : num(r.exchange_rate, 1) || 1;
        const total = num(r.total);
        const discount = kind === "invoice" ? num(r.discount_amount ?? r.discount ?? 0) : 0;
        return {
          id: String(r.id),
          kind,
          ref: String(kind === "invoice" ? r.invoice_no || "" : r.return_no || ""),
          party_name: String(kind === "invoice" ? r.party_name || "مورد نقدي" : r.supplier_name || "مورد نقدي"),
          payment_type: String(kind === "invoice" ? r.payment_type || "credit" : r.refund_type || "credit"),
          total,
          discount,
          currency_code: cur,
          exchange_rate: rate,
          base_total: total * rate,
          base_discount: discount * rate,
          created_at: num(r.created_at),
        };
      };

      const merged = [
        ...(invRows || []).map((r: any) => mapRow(r, "invoice")),
        ...(retRows || []).map((r: any) => mapRow(r, "return")),
      ].sort((a, b) => b.created_at - a.created_at);

      setRows(merged);
    } catch (e) {
      Alert.alert("تعذر تحميل تقرير المشتريات", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [from, to]);

  const filtered = useMemo(() => {
    if (payFilter === "all") return rows;
    if (payFilter === "return") return rows.filter((r) => r.kind === "return");
    return rows.filter((r) => r.kind === "invoice" && r.payment_type === payFilter);
  }, [rows, payFilter]);

  const stats = useMemo(() => {
    let grossBase = 0;
    let returnsBase = 0;
    let discountBase = 0;
    let invCount = 0;
    let retCount = 0;
    let cashCount = 0;
    let creditCount = 0;
    const byCur: Record<string, { purchases: number; returns: number }> = {};

    for (const r of filtered) {
      if (!byCur[r.currency_code]) byCur[r.currency_code] = { purchases: 0, returns: 0 };
      if (r.kind === "invoice") {
        grossBase += r.base_total;
        discountBase += r.base_discount;
        invCount += 1;
        if (r.payment_type === "cash") cashCount += 1;
        else creditCount += 1;
        byCur[r.currency_code].purchases += r.total;
      } else {
        returnsBase += r.base_total;
        retCount += 1;
        byCur[r.currency_code].returns += r.total;
      }
    }
    const netBase = grossBase - returnsBase;
    const avgInvoice = invCount > 0 ? grossBase / invCount : 0;
    return { grossBase, returnsBase, discountBase, netBase, invCount, retCount, cashCount, creditCount, avgInvoice, byCur };
  }, [filtered]);

  const curBreakdown = useMemo(
    () =>
      Object.entries(stats.byCur).map(([cur, v]) => ({
        cur,
        purchases: v.purchases,
        returns: v.returns,
        net: v.purchases - v.returns,
      })),
    [stats.byCur]
  );

  const handleExportPdf = async () => {
    try {
      const html = await buildReportPdfHtml({
        title: "تقرير المشتريات والمرتجعات",
        subtitle: `الفواتير: ${stats.invCount} (نقدي: ${stats.cashCount} · آجل: ${stats.creditCount}) · المرتجعات: ${stats.retCount}`,
        periodText: `${from} إلى ${to}`,
        currencyText: `${baseCode} (${baseSymbol})`,
        kpis: [
          { label: "إجمالي المشتريات", value: `${fmt(stats.grossBase)} ${baseCode}` },
          { label: "إجمالي المرتجعات", value: `${fmt(stats.returnsBase)} ${baseCode}`, tone: "success" },
          { label: "صافي المشتريات", value: `${fmt(stats.netBase)} ${baseCode}`, tone: "accent" },
          { label: "إجمالي الخصومات", value: `${fmt(stats.discountBase)} ${baseCode}` },
          { label: "متوسط الفاتورة", value: `${fmt(stats.avgInvoice)} ${baseCode}` },
        ],
        sections: [
          ...(curBreakdown.length > 0
            ? [
                {
                  title: "الملخص حسب العملة الأصلية",
                  columns: [
                    { label: "العملة", align: "center" as const },
                    { label: "إجمالي المشتريات", align: "left" as const },
                    { label: "إجمالي المرتجعات", align: "left" as const },
                    { label: "الصافي بالعملة", align: "left" as const },
                  ],
                  rows: curBreakdown.map((c) => [c.cur, fmt(c.purchases), fmt(c.returns), fmt(c.net)]),
                },
              ]
            : []),
          {
            title: "تفاصيل الفواتير والمرتجعات",
            columns: [
              { label: "التاريخ", align: "center" },
              { label: "النوع", align: "center" },
              { label: "المرجع", align: "center" },
              { label: "المورد" },
              { label: "الدفع", align: "center" },
              { label: "المبلغ الأصلي", align: "left" },
              { label: "الخصم", align: "left" },
              { label: `المعادل (${baseCode})`, align: "left" },
            ],
            rows: filtered.map((r) => [
              fmtDate(r.created_at),
              r.kind === "invoice" ? "فاتورة" : "مرتجع",
              r.ref || "—",
              r.party_name,
              r.payment_type === "cash" ? "نقدي" : "آجل",
              `${r.kind === "return" ? "-" : ""}${fmt(r.total)} ${r.currency_code}`,
              r.discount > 0 ? fmt(r.discount) : "0.00",
              `${r.kind === "return" ? "-" : ""}${fmt(r.base_total)}`,
            ]),
            footerRow: ["", "الصافي", `${stats.invCount} ف / ${stats.retCount} م`, "", "", "", fmt(stats.discountBase), fmt(stats.netBase)],
          },
        ],
      });
      await exportPdf(html, `تقرير-المشتريات-${from}-${to}.pdf`);
    } catch (e) {
      Alert.alert("تعذر التصدير", String(e));
    }
  };

  const handleExportCsv = () => {
    const content = buildCsv(
      ["التاريخ", "النوع", "المرجع", "المورد", "طريقة الدفع", "المبلغ الأصلي", "العملة", "سعر الصرف", "الخصم", `المعادل (${baseCode})`],
      filtered.map((r) => [
        fmtDate(r.created_at),
        r.kind === "invoice" ? "فاتورة مشتريات" : "مرتجع مشتريات",
        r.ref,
        r.party_name,
        r.payment_type === "cash" ? "نقدي" : "آجل",
        r.kind === "return" ? -r.total : r.total,
        r.currency_code,
        r.exchange_rate,
        r.discount,
        r.kind === "return" ? -r.base_total : r.base_total,
      ])
    );
    void exportCsv(content, `تقرير-المشتريات-${from}-${to}.csv`);
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.container}>
      <Pressable onPress={onBack} style={styles.backWrap}>
        <Text style={[styles.back, { color: colors.blue }]}>‹ العودة إلى التقارير</Text>
      </Pressable>

      <ReportHeader
        title="تقرير المشتريات"
        subtitle={`فواتير: ${stats.invCount} (نقدي: ${stats.cashCount} · آجل: ${stats.creditCount}) · مرتجعات: ${stats.retCount}`}
        from={from}
        to={to}
        currencySymbol={baseCode}
      />

      <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />

      <View style={styles.filters}>
        {(
          [
            ["all", "الكل"],
            ["cash", "نقدي"],
            ["credit", "آجل"],
            ["return", "المرتجعات"],
          ] as const
        ).map(([k, label]) => (
          <Pressable
            key={k}
            onPress={() => setPayFilter(k)}
            style={[
              styles.chip,
              {
                backgroundColor: payFilter === k ? colors.blue : colors.surface,
                borderColor: payFilter === k ? colors.blue : colors.border,
              },
            ]}
          >
            <Text style={{ color: payFilter === k ? "#FFFFFF" : colors.text, fontSize: 12, fontWeight: "700" }}>{label}</Text>
          </Pressable>
        ))}
      </View>

      <ReportActions loading={loading} onRefresh={load} onExportPdf={handleExportPdf} onExportCsv={handleExportCsv} />

      <ReportSummary
        items={[
          { label: "إجمالي المشتريات", value: `${fmt(stats.grossBase)} ${baseCode}`, color: colors.blue },
          { label: "المرتجعات", value: `${fmt(stats.returnsBase)} ${baseCode}`, color: colors.success },
          { label: "صافي المشتريات", value: `${fmt(stats.netBase)} ${baseCode}`, color: "#F97316" },
          { label: "إجمالي الخصومات", value: `${fmt(stats.discountBase)} ${baseCode}`, color: colors.text },
          { label: "متوسط الفاتورة", value: `${fmt(stats.avgInvoice)} ${baseCode}`, color: colors.text },
        ]}
      />

      {curBreakdown.length > 0 ? (
        <View style={[styles.curCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.curHeading, { color: colors.text }]}>تفصيل حسب العملة</Text>
          {curBreakdown.map((c) => (
            <View key={c.cur} style={styles.curRow}>
              <Text style={[styles.curCode, { color: colors.blue }]}>{c.cur}</Text>
              <Text style={[styles.curVals, { color: colors.textMuted }]}>
                شراء: {fmt(c.purchases)} · مرتجع: {fmt(c.returns)} · صافي: {fmt(c.net)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <Text style={[styles.section, { color: colors.text }]}>السجلات ({filtered.length})</Text>
      {filtered.length === 0 ? (
        <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد حركات مشتريات في هذه الفترة</Text>
      ) : (
        filtered.map((r) => {
          const isRet = r.kind === "return";
          return (
            <View key={`${r.kind}-${r.id}`} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <View style={styles.rowRight}>
                <View style={styles.titleLine}>
                  <Text style={[styles.name, { color: colors.text }]}>{r.party_name}</Text>
                  <View style={[styles.badge, { backgroundColor: isRet ? "#DCFCE7" : r.payment_type === "cash" ? "#FEF3C7" : "#DBEAFE" }]}>
                    <Text style={[styles.badgeText, { color: isRet ? "#059669" : r.payment_type === "cash" ? "#B45309" : "#1E40AF" }]}>
                      {isRet ? "مرتجع" : r.payment_type === "cash" ? "نقدي" : "آجل"}
                    </Text>
                  </View>
                </View>
                <Text style={[styles.meta, { color: colors.textMuted }]}>
                  {r.ref || "—"} · {fmtDate(r.created_at)}
                  {r.discount > 0 ? ` · خصم: ${fmt(r.discount)}` : ""}
                </Text>
              </View>
              <View style={styles.rowLeft}>
                <Text style={[styles.amount, { color: isRet ? colors.success : colors.text }]}>
                  {isRet ? "−" : ""}{fmt(r.total)} {r.currency_code}
                </Text>
                {r.currency_code !== baseCode ? (
                  <Text style={[styles.subAmount, { color: colors.textMuted }]}>
                    ≈ {fmt(r.base_total)} {baseCode}
                  </Text>
                ) : null}
              </View>
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 8, paddingTop: 12, paddingBottom: 40 },
  backWrap: { paddingVertical: 8, alignSelf: "flex-end" },
  back: { fontWeight: "700", fontSize: 13 },
  filters: { flexDirection: "row-reverse", gap: 6, flexWrap: "wrap", marginTop: 4 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1, borderRadius: 8 },
  curCard: { borderWidth: 1, borderRadius: 10, padding: 10, marginTop: 4, marginBottom: 6 },
  curHeading: { fontSize: 13, fontFamily: "CodecBold", textAlign: "right", marginBottom: 6 },
  curRow: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", paddingVertical: 3 },
  curCode: { fontWeight: "800", fontSize: 12 },
  curVals: { fontSize: 11, fontWeight: "600" },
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
  name: { fontWeight: "700", fontSize: 14, textAlign: "right" },
  meta: { fontSize: 11, marginTop: 3, textAlign: "right" },
  badge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5 },
  badgeText: { fontSize: 10, fontWeight: "800" },
  amount: { fontWeight: "800", fontSize: 14, textAlign: "left" },
  subAmount: { fontSize: 11, fontWeight: "600", marginTop: 2, textAlign: "left" },
});
