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

type RepSummary = {
  id: string;
  code: string;
  name: string;
  commission_rate: number;
  invoicesCount: number;
  returnsCount: number;
  grossSales: number;
  returnsTotal: number;
  netSales: number;
  grossCommission: number;
  returnsCommission: number;
  netCommission: number;
};

type RepDetailRow = {
  id: string;
  kind: "invoice" | "return";
  ref: string;
  party_name: string;
  total: number;
  currency_code: string;
  exchange_rate: number;
  base_total: number;
  commission_orig: number;
  commission_base: number;
  created_at: number;
};

export default function CommissionsReport({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme() as any;
  const [from, setFrom] = useState(firstOfMonthStr());
  const [to, setTo] = useState(localDateStr());
  const [baseCode, setBaseCode] = useState("YER");
  const [reps, setReps] = useState<RepSummary[]>([]);
  const [selected, setSelected] = useState<RepSummary | null>(null);
  const [details, setDetails] = useState<RepDetailRow[]>([]);
  const [loading, setLoading] = useState(false);

  const detectCols = async () => {
    const [invCols, retCols]: any[] = await Promise.all([
      sqlite.getAllAsync("PRAGMA table_info(invoices)"),
      sqlite.getAllAsync("PRAGMA table_info(sales_returns)"),
    ]);
    const invSet = new Set((invCols || []).map((c: any) => String(c.name)));
    const retSet = new Set((retCols || []).map((c: any) => String(c.name)));

    const invRepCol = invSet.has("sales_rep_id") ? "sales_rep_id" : invSet.has("rep_id") ? "rep_id" : "";
    const retRepCol = retSet.has("sales_rep_id") ? "sales_rep_id" : retSet.has("rep_id") ? "rep_id" : "";
    const retInvCol = retSet.has("invoice_id")
      ? "invoice_id"
      : retSet.has("original_invoice_id")
      ? "original_invoice_id"
      : "";
    return { invRepCol, retRepCol, retInvCol };
  };

  const loadData = async (keepSelectedId?: string) => {
    setLoading(true);
    try {
      if (from > to) throw new Error("تاريخ البداية يجب أن يكون قبل تاريخ النهاية");
      const base: any = await sqlite.getFirstAsync("SELECT code, symbol FROM currencies WHERE is_base = 1 LIMIT 1");
      const curBase = String(base?.code || "YER");
      setBaseCode(curBase);

      const s = dayStartMs(from);
      const e = dayEndMs(to);
      const { invRepCol, retRepCol, retInvCol } = await detectCols();

      const [repRows, invRows, retRows]: any[] = await Promise.all([
        sqlite.getAllAsync("SELECT id, code, name, COALESCE(commission_rate, 0) commission_rate FROM sales_reps ORDER BY name"),
        invRepCol
          ? sqlite.getAllAsync(
              `SELECT i.*, i.${invRepCol} AS _rep_id
               FROM invoices i
               WHERE i.invoice_type = 'sales'
                 AND COALESCE(i.status, 'posted') NOT IN ('cancelled', 'draft')
                 AND i.${invRepCol} IS NOT NULL AND i.${invRepCol} <> ''
                 AND i.created_at >= ? AND i.created_at <= ?
               ORDER BY i.created_at DESC`,
              [s, e]
            )
          : Promise.resolve([]),
        retRepCol
          ? sqlite.getAllAsync(
              `SELECT r.*, r.${retRepCol} AS _rep_id, NULL AS _inv_total, NULL AS _inv_comm
               FROM sales_returns r
               WHERE r.${retRepCol} IS NOT NULL AND r.${retRepCol} <> ''
                 AND r.created_at >= ? AND r.created_at <= ?
               ORDER BY r.created_at DESC`,
              [s, e]
            )
          : retInvCol && invRepCol
          ? sqlite.getAllAsync(
              `SELECT r.*, i.${invRepCol} AS _rep_id, i.total AS _inv_total, i.commission_amount AS _inv_comm
               FROM sales_returns r
               JOIN invoices i ON i.id = r.${retInvCol}
               WHERE i.${invRepCol} IS NOT NULL AND i.${invRepCol} <> ''
                 AND r.created_at >= ? AND r.created_at <= ?
               ORDER BY r.created_at DESC`,
              [s, e]
            )
          : Promise.resolve([]),
      ]);

      const repById: Record<string, RepSummary> = {};
      const detailsByRep: Record<string, RepDetailRow[]> = {};

      (repRows || []).forEach((r: any) => {
        const id = String(r.id);
        repById[id] = {
          id,
          code: String(r.code || ""),
          name: String(r.name || ""),
          commission_rate: num(r.commission_rate),
          invoicesCount: 0,
          returnsCount: 0,
          grossSales: 0,
          returnsTotal: 0,
          netSales: 0,
          grossCommission: 0,
          returnsCommission: 0,
          netCommission: 0,
        };
        detailsByRep[id] = [];
      });

      (invRows || []).forEach((i: any) => {
        const repId = String(i._rep_id || "");
        const rep = repById[repId];
        if (!rep) return;
        const cur = String(i.currency_code || curBase);
        const rate = cur === curBase ? 1 : num(i.exchange_rate, 1) || 1;
        const total = num(i.total);
        const baseTotal = total * rate;
        const commOrig = num(i.commission_amount);
        const commBase = commOrig * rate;

        rep.invoicesCount += 1;
        rep.grossSales += baseTotal;
        rep.grossCommission += commBase;

        detailsByRep[repId].push({
          id: String(i.id),
          kind: "invoice",
          ref: String(i.invoice_no || ""),
          party_name: String(i.party_name || "عميل"),
          total,
          currency_code: cur,
          exchange_rate: rate,
          base_total: baseTotal,
          commission_orig: commOrig,
          commission_base: commBase,
          created_at: num(i.created_at),
        });
      });

      (retRows || []).forEach((r: any) => {
        const repId = String(r._rep_id || "");
        const rep = repById[repId];
        if (!rep) return;
        const cur = String(r.currency_code || curBase);
        const rate = cur === curBase ? 1 : num(r.exchange_rate, 1) || 1;
        const total = num(r.total);
        const baseTotal = total * rate;

        // Calculate proportional commission deduction from original invoice or rep's rate
        let commOrig = 0;
        const invTotal = num(r._inv_total);
        const invComm = num(r._inv_comm);
        if (invTotal > 0 && invComm > 0) {
          commOrig = (total / invTotal) * invComm;
        } else {
          commOrig = (total * rep.commission_rate) / 100;
        }
        const commBase = commOrig * rate;

        rep.returnsCount += 1;
        rep.returnsTotal += baseTotal;
        rep.returnsCommission += commBase;

        detailsByRep[repId].push({
          id: String(r.id),
          kind: "return",
          ref: String(r.return_no || ""),
          party_name: String(r.customer_name || "عميل"),
          total,
          currency_code: cur,
          exchange_rate: rate,
          base_total: baseTotal,
          commission_orig: commOrig,
          commission_base: commBase,
          created_at: num(r.created_at),
        });
      });

      const list = Object.values(repById).map((r) => ({
        ...r,
        netSales: r.grossSales - r.returnsTotal,
        netCommission: Math.max(0, r.grossCommission - r.returnsCommission),
      }));

      setReps(list);

      const activeId = keepSelectedId || selected?.id;
      if (activeId) {
        const found = list.find((x) => x.id === activeId) || null;
        setSelected(found);
        setDetails(
          found
            ? (detailsByRep[found.id] || []).sort((a, b) => b.created_at - a.created_at)
            : []
        );
      } else {
        setDetails([]);
      }
    } catch (e) {
      Alert.alert("تعذر تحميل تقرير العمولات", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData(selected?.id);
  }, [from, to]);

  const openRep = (rep: RepSummary) => {
    setSelected(rep);
    void loadData(rep.id);
  };

  const totals = useMemo(() => {
    return reps.reduce(
      (acc, r) => ({
        grossSales: acc.grossSales + r.grossSales,
        returnsTotal: acc.returnsTotal + r.returnsTotal,
        netSales: acc.netSales + r.netSales,
        netCommission: acc.netCommission + r.netCommission,
      }),
      { grossSales: 0, returnsTotal: 0, netSales: 0, netCommission: 0 }
    );
  }, [reps]);

  const handleExportPdf = async () => {
    try {
      if (!selected) {
        const html = await buildReportPdfHtml({
          title: "تقرير عمولات المناديب",
          subtitle: "صافي المبيعات والعمولة المستحقة بعد خصم المرتجعات",
          periodText: `${from} إلى ${to}`,
          currencyText: baseCode,
          kpis: [
            { label: "إجمالي المبيعات", value: `${fmt(totals.grossSales)} ${baseCode}` },
            { label: "إجمالي المرتجعات", value: `${fmt(totals.returnsTotal)} ${baseCode}`, tone: "danger" },
            { label: "صافي المبيعات", value: `${fmt(totals.netSales)} ${baseCode}`, tone: "accent" },
            { label: "صافي العمولات", value: `${fmt(totals.netCommission)} ${baseCode}`, tone: "success" },
          ],
          sections: [
            {
              title: "ملخص المناديب",
              columns: [
                { label: "الرمز", align: "center" },
                { label: "المندوب" },
                { label: "النسبة %", align: "center" },
                { label: "فواتير / مرتجعات", align: "center" },
                { label: "إجمالي البيع", align: "left" },
                { label: "المرتجعات", align: "left" },
                { label: "صافي المبيعات", align: "left" },
                { label: `صافي العمولة (${baseCode})`, align: "left" },
              ],
              rows: reps.map((r) => [
                r.code || "—",
                r.name,
                `${fmt(r.commission_rate, 1)}%`,
                `${r.invoicesCount} / ${r.returnsCount}`,
                fmt(r.grossSales),
                fmt(r.returnsTotal),
                fmt(r.netSales),
                fmt(r.netCommission),
              ]),
              footerRow: ["", "الإجمالي", "", "", fmt(totals.grossSales), fmt(totals.returnsTotal), fmt(totals.netSales), fmt(totals.netCommission)],
            },
          ],
        });
        await exportPdf(html, `عمولات-المناديب-${from}-${to}.pdf`);
        return;
      }

      const html = await buildReportPdfHtml({
        title: `كشف عمولات المندوب: ${selected.name}`,
        subtitle: `الرمز: ${selected.code || "—"} · النسبة: ${fmt(selected.commission_rate, 1)}%`,
        periodText: `${from} إلى ${to}`,
        currencyText: baseCode,
        kpis: [
          { label: "إجمالي البيع", value: `${fmt(selected.grossSales)} ${baseCode}` },
          { label: "المرتجعات", value: `${fmt(selected.returnsTotal)} ${baseCode}`, tone: "danger" },
          { label: "صافي المبيعات", value: `${fmt(selected.netSales)} ${baseCode}` },
          { label: "صافي العمولة", value: `${fmt(selected.netCommission)} ${baseCode}`, tone: "success" },
        ],
        sections: [
          {
            title: "تفاصيل الفواتير والمرتجعات",
            columns: [
              { label: "التاريخ", align: "center" },
              { label: "النوع", align: "center" },
              { label: "المرجع", align: "center" },
              { label: "العميل" },
              { label: "المبلغ الأصلي", align: "left" },
              { label: "سعر الصرف", align: "center" },
              { label: `المعادل (${baseCode})`, align: "left" },
              { label: `العمولة (${baseCode})`, align: "left" },
            ],
            rows: details.map((d) => [
              fmtDate(d.created_at),
              d.kind === "invoice" ? "فاتورة" : "مرتجع",
              d.ref || "—",
              d.party_name,
              `${d.kind === "return" ? "-" : ""}${fmt(d.total)} ${d.currency_code}`,
              fmt(d.exchange_rate, 2),
              `${d.kind === "return" ? "-" : ""}${fmt(d.base_total)}`,
              `${d.kind === "return" ? "-" : ""}${fmt(d.commission_base)}`,
            ]),
            footerRow: ["", "الصافي", "", "", "", "", fmt(selected.netSales), fmt(selected.netCommission)],
          },
        ],
      });
      await exportPdf(html, `عمولة-${selected.name}-${from}-${to}.pdf`);
    } catch (e) {
      Alert.alert("تعذر التصدير", String(e));
    }
  };

  const handleExportCsv = () => {
    if (!selected) {
      const content = buildCsv(
        ["الرمز", "المندوب", "نسبة العمولة %", "عدد الفواتير", "عدد المرتجعات", "إجمالي المبيعات", "المرتجعات", "صافي المبيعات", `صافي العمولة (${baseCode})`],
        reps.map((r) => [
          r.code,
          r.name,
          r.commission_rate,
          r.invoicesCount,
          r.returnsCount,
          fmt(r.grossSales),
          fmt(r.returnsTotal),
          fmt(r.netSales),
          fmt(r.netCommission),
        ])
      );
      void exportCsv(content, `عمولات-المناديب-${from}-${to}.csv`);
      return;
    }

    const content = buildCsv(
      ["التاريخ", "النوع", "المرجع", "العميل", "المبلغ الأصلي", "العملة", "سعر الصرف", `المعادل (${baseCode})`, "العمولة بالعملة", `العمولة (${baseCode})`],
      details.map((d) => [
        fmtDate(d.created_at),
        d.kind === "invoice" ? "فاتورة" : "مرتجع",
        d.ref,
        d.party_name,
        d.kind === "return" ? -d.total : d.total,
        d.currency_code,
        d.exchange_rate,
        d.kind === "return" ? -d.base_total : d.base_total,
        d.kind === "return" ? -d.commission_orig : d.commission_orig,
        d.kind === "return" ? -d.commission_base : d.commission_base,
      ])
    );
    void exportCsv(content, `عمولة-${selected.name}-${from}-${to}.csv`);
  };

  const back = () => {
    if (selected) {
      setSelected(null);
      setDetails([]);
    } else {
      onBack();
    }
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.container}>
      <Pressable onPress={back} style={styles.backWrap}>
        <Text style={[styles.back, { color: colors.blue }]}>
          ‹ {selected ? "العودة إلى قائمة المناديب" : "العودة إلى التقارير"}
        </Text>
      </Pressable>

      <ReportHeader
        title={selected ? `عمولات المندوب: ${selected.name}` : "تقرير عمولات المناديب"}
        subtitle={selected ? `النسبة: ${fmt(selected.commission_rate, 1)}% · مع خصم عمولة المرتجعات` : "اضغط على أي مندوب لعرض تفاصيل فواتيره ومرتجعاته"}
        from={from}
        to={to}
        currencySymbol={baseCode}
      />

      <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />

      <ReportActions
        loading={loading}
        onRefresh={() => loadData(selected?.id)}
        onExportPdf={handleExportPdf}
        onExportCsv={handleExportCsv}
      />

      {!selected ? (
        <>
          <ReportSummary
            items={[
              { label: "إجمالي المبيعات", value: `${fmt(totals.grossSales)} ${baseCode}`, color: colors.blue },
              { label: "المرتجعات", value: `${fmt(totals.returnsTotal)} ${baseCode}`, color: colors.danger },
              { label: "صافي المبيعات", value: `${fmt(totals.netSales)} ${baseCode}`, color: "#F97316" },
              { label: "صافي العمولات", value: `${fmt(totals.netCommission)} ${baseCode}`, color: colors.success },
            ]}
          />

          <Text style={[styles.section, { color: colors.text }]}>المناديب ({reps.length})</Text>
          {reps.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لا يوجد مناديب مسجلون</Text>
          ) : (
            reps.map((r) => (
              <Pressable
                key={r.id}
                onPress={() => openRep(r)}
                style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}
              >
                <View style={styles.rowRight}>
                  <Text style={[styles.name, { color: colors.text }]}>{r.name}</Text>
                  <Text style={[styles.meta, { color: colors.textMuted }]}>
                    {r.code || "—"} · نسبة {fmt(r.commission_rate, 1)}% · {r.invoicesCount} فاتورة / {r.returnsCount} مرتجع
                  </Text>
                  <Text style={[styles.meta, { color: colors.textMuted }]}>
                    صافي البيع: {fmt(r.netSales)} {baseCode}
                  </Text>
                </View>
                <View style={styles.rowLeft}>
                  <Text style={[styles.amount, { color: colors.success }]}>
                    {fmt(r.netCommission)} {baseCode}
                  </Text>
                  <Text style={[styles.subAmount, { color: colors.textMuted }]}>صافي العمولة</Text>
                </View>
              </Pressable>
            ))
          )}
        </>
      ) : (
        <>
          <ReportSummary
            items={[
              { label: "إجمالي المبيعات", value: `${fmt(selected.grossSales)} ${baseCode}`, color: colors.blue },
              { label: "المرتجعات", value: `${fmt(selected.returnsTotal)} ${baseCode}`, color: colors.danger },
              { label: "صافي المبيعات", value: `${fmt(selected.netSales)} ${baseCode}`, color: "#F97316" },
              { label: "صافي العمولة", value: `${fmt(selected.netCommission)} ${baseCode}`, color: colors.success },
            ]}
          />

          <Text style={[styles.section, { color: colors.text }]}>تفاصيل الحركات ({details.length})</Text>
          {details.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد فواتير أو مرتجعات لهذا المندوب في الفترة</Text>
          ) : (
            details.map((d) => {
              const isRet = d.kind === "return";
              return (
                <View key={`${d.kind}-${d.id}`} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <View style={styles.rowRight}>
                    <View style={styles.titleLine}>
                      <Text style={[styles.name, { color: colors.text }]}>{d.party_name}</Text>
                      <View style={[styles.badge, { backgroundColor: isRet ? "#FEE2E2" : "#DBEAFE" }]}>
                        <Text style={[styles.badgeText, { color: isRet ? "#DC2626" : "#1E40AF" }]}>
                          {isRet ? "مرتجع" : "فاتورة"}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.meta, { color: colors.textMuted }]}>
                      {d.ref || "—"} · {fmtDate(d.created_at)}
                    </Text>
                    <Text style={[styles.meta, { color: colors.textMuted }]}>
                      المبلغ: {fmt(d.total)} {d.currency_code}
                      {d.currency_code !== baseCode ? ` (صرف ${fmt(d.exchange_rate)} = ${fmt(d.base_total)} ${baseCode})` : ""}
                    </Text>
                  </View>
                  <View style={styles.rowLeft}>
                    <Text style={[styles.amount, { color: isRet ? colors.danger : colors.success }]}>
                      {isRet ? "−" : "+"}{fmt(d.commission_base)} {baseCode}
                    </Text>
                    {d.currency_code !== baseCode ? (
                      <Text style={[styles.subAmount, { color: colors.textMuted }]}>
                        {fmt(d.commission_orig)} {d.currency_code}
                      </Text>
                    ) : null}
                  </View>
                </View>
              );
            })
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 8, paddingTop: 12, paddingBottom: 40 },
  backWrap: { paddingVertical: 8, alignSelf: "flex-end" },
  back: { fontWeight: "700", fontSize: 13 },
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
  meta: { fontSize: 11, marginTop: 2, textAlign: "right" },
  badge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5 },
  badgeText: { fontSize: 10, fontWeight: "800" },
  amount: { fontWeight: "800", fontSize: 14, textAlign: "left" },
  subAmount: { fontSize: 11, fontWeight: "600", marginTop: 2, textAlign: "left" },
});
