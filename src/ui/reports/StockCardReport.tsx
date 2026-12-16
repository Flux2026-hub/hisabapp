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
  fmtDate,
  localDateStr,
  num,
} from "./reportUtils";

type ItemInfo = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  item_type: string;
  stock_quantity: number;
  average_cost: number;
};

type CardMove = {
  id: string;
  created_at: number;
  movement_type: string;
  source_type: string;
  label: string;
  qtyIn: number;
  qtyOut: number;
  unitCost: number;
  runningQty: number;
  value: number;
};

const MOVE_LABELS: Record<string, string> = {
  purchase_in: "فاتورة مشتريات",
  sale_out: "فاتورة مبيعات",
  return_in: "مرتجع مبيعات",
  return_out: "مرتجع مشتريات",
  production_consumption: "استهلاك أمر إنتاج",
  production_output: "إنتاج تام",
  opening_balance: "رصيد افتتاحي",
  adjustment_in: "تسوية جردية (زيادة)",
  adjustment_out: "تسوية جردية (عجز)",
  adjustment_damage: "إتلاف / بضاعة تالفة",
  adjustment_sample: "عينات مجانية",
  receipt_pending: "استلام مخزني",
  issue_pending: "صرف إنتاج",
};

export default function StockCardReport({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme() as any;
  const [items, setItems] = useState<ItemInfo[]>([]);
  const [selected, setSelected] = useState<ItemInfo | null>(null);
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState(firstOfYearStr());
  const [to, setTo] = useState(localDateStr());
  const [baseCode, setBaseCode] = useState("YER");
  const [openingQty, setOpeningQty] = useState(0);
  const [moves, setMoves] = useState<CardMove[]>([]);
  const [loading, setLoading] = useState(false);

  const loadItems = async () => {
    setLoading(true);
    try {
      const base: any = await sqlite.getFirstAsync("SELECT code FROM currencies WHERE is_base = 1 LIMIT 1");
      if (base?.code) setBaseCode(String(base.code));
      const rows: any[] = (await sqlite.getAllAsync(
        "SELECT id, sku, name, COALESCE(unit,'') unit, COALESCE(item_type,'') item_type, COALESCE(stock_quantity,0) stock_quantity, COALESCE(average_cost,0) average_cost FROM items ORDER BY name"
      )) || [];
      setItems(rows as ItemInfo[]);
    } catch (e) {
      Alert.alert("تعذر التحميل", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadItems();
  }, []);

  const loadCard = async (item: ItemInfo) => {
    setLoading(true);
    setSelected(item);
    try {
      if (from > to) throw new Error("تاريخ البداية يجب أن يكون قبل تاريخ النهاية");
      const s = dayStartMs(from);
      const e = dayEndMs(to);

      const [beforeRow, periodRows, freshItem]: any[] = await Promise.all([
        sqlite.getFirstAsync(
          "SELECT COALESCE(SUM(quantity_in - quantity_out), 0) qty FROM stock_movements WHERE item_id = ? AND created_at < ?",
          [item.id, s]
        ),
        sqlite.getAllAsync(
          `SELECT id, source_type, source_id, movement_type, COALESCE(quantity_in,0) quantity_in,
                  COALESCE(quantity_out,0) quantity_out, COALESCE(unit_cost,0) unit_cost, created_at
           FROM stock_movements
           WHERE item_id = ? AND created_at >= ? AND created_at <= ?
           ORDER BY created_at ASC, id ASC`,
          [item.id, s, e]
        ),
        sqlite.getFirstAsync(
          "SELECT COALESCE(stock_quantity,0) stock_quantity, COALESCE(average_cost,0) average_cost FROM items WHERE id = ?",
          [item.id]
        ),
      ]);

      if (freshItem) {
        setSelected({
          ...item,
          stock_quantity: num(freshItem.stock_quantity),
          average_cost: num(freshItem.average_cost),
        });
      }

      const openQ = num(beforeRow?.qty);
      setOpeningQty(openQ);

      let running = openQ;
      const built: CardMove[] = (periodRows || []).map((r: any) => {
        const qIn = num(r.quantity_in);
        const qOut = num(r.quantity_out);
        const cost = num(r.unit_cost);
        running += qIn - qOut;
        const mType = String(r.movement_type || "");
        return {
          id: String(r.id),
          created_at: num(r.created_at),
          movement_type: mType,
          source_type: String(r.source_type || ""),
          label: MOVE_LABELS[mType] || mType || "حركة مخزون",
          qtyIn: qIn,
          qtyOut: qOut,
          unitCost: cost,
          runningQty: running,
          value: (qIn > 0 ? qIn : qOut) * cost,
        };
      });
      setMoves(built);
    } catch (e) {
      Alert.alert("تعذر تحميل بطاقة الصنف", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selected) void loadCard(selected);
  }, [from, to]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => `${i.name} ${i.sku}`.toLowerCase().includes(q));
  }, [items, search]);

  const summary = useMemo(() => {
    const totalIn = moves.reduce((s, m) => s + m.qtyIn, 0);
    const totalOut = moves.reduce((s, m) => s + m.qtyOut, 0);
    const closing = openingQty + totalIn - totalOut;
    return { totalIn, totalOut, closing };
  }, [moves, openingQty]);

  const handleExportPdf = async () => {
    if (!selected) return Alert.alert("تنبيه", "اختر صنفاً أولاً لعرض وتصدير بطاقة حركته.");
    try {
      const html = await buildReportPdfHtml({
        title: `بطاقة حركة صنف: ${selected.name}`,
        subtitle: `الرمز: ${selected.sku} · الوحدة: ${selected.unit} · الرصيد الحالي: ${fmt(selected.stock_quantity)} · متوسط التكلفة: ${fmt(selected.average_cost)} ${baseCode}`,
        periodText: `${from} إلى ${to}`,
        currencyText: baseCode,
        kpis: [
          { label: "رصيد افتتاحي", value: `${fmt(openingQty)} ${selected.unit}` },
          { label: "إجمالي الوارد", value: `+${fmt(summary.totalIn)} ${selected.unit}`, tone: "success" },
          { label: "إجمالي الصادر", value: `-${fmt(summary.totalOut)} ${selected.unit}`, tone: "danger" },
          { label: "الرصيد الختامي", value: `${fmt(summary.closing)} ${selected.unit}`, tone: "accent" },
        ],
        sections: [
          {
            title: "حركات الصنف التفصيلية",
            columns: [
              { label: "التاريخ", align: "center" },
              { label: "نوع الحركة" },
              { label: "وارد", align: "left" },
              { label: "صادر", align: "left" },
              { label: `التكلفة (${baseCode})`, align: "left" },
              { label: "الرصيد", align: "left" },
            ],
            rows: [
              [from, "رصيد افتتاحي للفترة", "", "", "", fmt(openingQty)],
              ...moves.map((m) => [
                fmtDate(m.created_at),
                m.label,
                m.qtyIn > 0 ? fmt(m.qtyIn) : "",
                m.qtyOut > 0 ? fmt(m.qtyOut) : "",
                fmt(m.unitCost),
                fmt(m.runningQty),
              ]),
            ],
            footerRow: ["", "الإجمالي", fmt(summary.totalIn), fmt(summary.totalOut), "", fmt(summary.closing)],
          },
        ],
      });
      await exportPdf(html, `بطاقة-صنف-${selected.sku}-${from}.pdf`);
    } catch (e) {
      Alert.alert("تعذر التصدير", String(e));
    }
  };

  const handleExportCsv = () => {
    if (!selected) return Alert.alert("تنبيه", "اختر صنفاً أولاً.");
    const content = buildCsv(
      ["التاريخ", "نوع الحركة", "وارد", "صادر", `التكلفة (${baseCode})`, "الرصيد التراكمي"],
      [
        [from, "رصيد افتتاحي", "", "", "", fmt(openingQty)],
        ...moves.map((m) => [fmtDate(m.created_at), m.label, fmt(m.qtyIn), fmt(m.qtyOut), fmt(m.unitCost), fmt(m.runningQty)]),
      ]
    );
    void exportCsv(content, `بطاقة-صنف-${selected.sku}-${from}.csv`);
  };

  const back = () => {
    if (selected) {
      setSelected(null);
      setMoves([]);
    } else {
      onBack();
    }
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.container}>
      <Pressable onPress={back} style={styles.backWrap}>
        <Text style={[styles.back, { color: colors.blue }]}>
          {selected ? "‹ العودة لقائمة الأصناف" : "‹ العودة إلى التقارير"}
        </Text>
      </Pressable>

      <ReportHeader
        title={selected ? `بطاقة الصنف: ${selected.name}` : "بطاقة حركة الصنف (Stock Card)"}
        subtitle={
          selected
            ? `${selected.sku} · الرصيد الدفتري الحالي: ${fmt(selected.stock_quantity)} ${selected.unit} · التكلفة: ${fmt(selected.average_cost)} ${baseCode}`
            : "اختر أي صنف لاستعراض جميع حركات الدخول والخروج والرصيد التراكمي"
        }
        from={selected ? from : undefined}
        to={selected ? to : undefined}
        currencySymbol={baseCode}
      />

      {!selected ? (
        <>
          <TextInput
            style={[styles.search, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
            value={search}
            onChangeText={setSearch}
            placeholder="ابحث بالاسم أو الرمز (SKU)..."
            placeholderTextColor={colors.textMuted}
            textAlign="right"
          />
          <Text style={[styles.section, { color: colors.text }]}>الأصناف ({filteredItems.length})</Text>
          {filteredItems.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد أصناف مطابقة</Text>
          ) : (
            filteredItems.map((it) => (
              <Pressable
                key={it.id}
                onPress={() => void loadCard(it)}
                style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}
              >
                <View style={styles.rowRight}>
                  <Text style={[styles.name, { color: colors.text }]}>{it.name}</Text>
                  <Text style={[styles.meta, { color: colors.textMuted }]}>
                    {it.sku} · التكلفة: {fmt(it.average_cost)} {baseCode}
                  </Text>
                </View>
                <Text style={[styles.amount, { color: num(it.stock_quantity) <= 5 ? colors.danger : colors.blue }]}>
                  {fmt(it.stock_quantity)} {it.unit}
                </Text>
              </Pressable>
            ))
          )}
        </>
      ) : (
        <>
          <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
          <ReportActions
            loading={loading}
            onRefresh={() => void loadCard(selected)}
            onExportPdf={handleExportPdf}
            onExportCsv={handleExportCsv}
          />
          <ReportSummary
            items={[
              { label: "افتتاحي الفترة", value: `${fmt(openingQty)} ${selected.unit}`, color: colors.text },
              { label: "إجمالي الوارد", value: `+${fmt(summary.totalIn)}`, color: colors.success },
              { label: "إجمالي الصادر", value: `-${fmt(summary.totalOut)}`, color: colors.danger },
              { label: "ختامي الحركات", value: `${fmt(summary.closing)} ${selected.unit}`, color: colors.blue },
            ]}
          />

          {Math.abs(summary.closing - num(selected.stock_quantity)) > 0.01 && to >= localDateStr() && (
            <View style={[styles.warnBox, { backgroundColor: colors.isDark ? "#431407" : "#FFF7ED", borderColor: colors.orange }]}>
              <Text style={{ fontSize: 11.5, color: colors.orange, textAlign: "right", fontWeight: "700" }}>
                ℹ️ الرصيد الحالي في بطاقة الصنف ({fmt(selected.stock_quantity)}) يختلف عن مجموع الحركات المسجلة ({fmt(summary.closing)}) بسبب رصيد سابق أُدخل يدوياً دون حركة افتتاحية.
              </Text>
            </View>
          )}

          <Text style={[styles.section, { color: colors.text }]}>الحركات ({moves.length})</Text>
          {moves.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد حركات لهذا الصنف خلال الفترة المحددة</Text>
          ) : (
            moves.map((m) => {
              const isIn = m.qtyIn >= m.qtyOut;
              return (
                <View key={m.id} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <View style={styles.rowRight}>
                    <View style={styles.titleLine}>
                      <Text style={[styles.name, { color: colors.text }]}>{m.label}</Text>
                      <View style={[styles.badge, { backgroundColor: isIn ? "#DCFCE7" : "#FEE2E2" }]}>
                        <Text style={{ fontSize: 10, fontWeight: "800", color: isIn ? "#059669" : "#DC2626" }}>
                          {isIn ? "وارد" : "صادر"}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.meta, { color: colors.textMuted }]}>
                      {fmtDate(m.created_at)} · تكلفة الوحدة: {fmt(m.unitCost)} {baseCode}
                    </Text>
                  </View>
                  <View style={{ alignItems: "flex-start" }}>
                    <Text style={[styles.amount, { color: isIn ? colors.success : colors.danger }]}>
                      {isIn ? `+${fmt(m.qtyIn)}` : `-${fmt(m.qtyOut)}`} {selected.unit}
                    </Text>
                    <Text style={{ fontSize: 11, fontWeight: "700", color: colors.textMuted, marginTop: 2 }}>
                      الرصيد: {fmt(m.runningQty)}
                    </Text>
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
  search: { borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 14, marginBottom: 10 },
  section: { fontSize: 15, fontFamily: "CodecBold", marginTop: 10, marginBottom: 8, textAlign: "right", width: "100%" },
  empty: { textAlign: "center", fontSize: 12, paddingVertical: 18 },
  warnBox: { borderWidth: 1, borderRadius: 10, padding: 10, marginVertical: 6 },
  row: { borderWidth: 1, borderRadius: 10, padding: 12, flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 10 },
  rowRight: { flex: 1, alignItems: "flex-end" },
  titleLine: { flexDirection: "row-reverse", alignItems: "center", gap: 6 },
  badge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5 },
  name: { fontWeight: "700", fontSize: 14, textAlign: "right" },
  meta: { fontSize: 11, marginTop: 3, textAlign: "right" },
  amount: { fontWeight: "800", fontSize: 14, textAlign: "left" },
});
