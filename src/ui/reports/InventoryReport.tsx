import { useEffect, useMemo, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "../components/AutoGradient";
import { sqlite } from "../../db/local";
import ReportHeader from "./components/ReportHeader";
import ReportSummary from "./components/ReportSummary";
import ReportActions, { exportCsv, exportPdf } from "./components/ReportActions";
import { useTheme } from "../ThemeContext";
import { buildCsv, buildReportPdfHtml, fmt, localDateStr, num } from "./reportUtils";

type ItemRow = {
  id: string;
  sku: string;
  name: string;
  item_type: string;
  unit: string;
  stock_quantity: number;
  average_cost: number;
};

const TYPE_LABELS: Record<string, string> = {
  raw_material: "مواد خام",
  raw: "مواد خام",
  production_material: "مواد إنتاج",
  packaging: "عبوات وتغليف",
  finished_product: "منتجات نهائية",
  finished: "منتجات نهائية",
  composite_product: "منتجات مركبة",
  composite: "منتجات مركبة",
  product: "منتجات",
  trading: "بضاعة تجارية",
};

const labelForType = (t: string): string => TYPE_LABELS[t] || t || "أخرى";

export default function InventoryReport({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme() as any;
  const [items, setItems] = useState<ItemRow[]>([]);
  const [baseCode, setBaseCode] = useState("YER");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "negative" | "out" | "low" | "zeroCost">("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const base: any = await sqlite.getFirstAsync("SELECT symbol, code FROM currencies WHERE is_base = 1 LIMIT 1");
      setBaseCode(String(base?.code || "YER"));
      const rows: any[] = await sqlite.getAllAsync(
        "SELECT id, sku, name, COALESCE(item_type,'') item_type, COALESCE(unit,'') unit, COALESCE(stock_quantity,0) stock_quantity, COALESCE(average_cost,0) average_cost FROM items ORDER BY item_type, name"
      );
      setItems((rows || []) as ItemRow[]);
    } catch (e) {
      Alert.alert("تعذر تحميل تقرير المخزون", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const availableTypes = useMemo(() => {
    const set = new Set<string>();
    items.forEach((it) => {
      if (it.item_type) set.add(it.item_type);
    });
    return Array.from(set);
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      const qty = num(it.stock_quantity);
      const cost = num(it.average_cost);
      if (typeFilter !== "all" && it.item_type !== typeFilter) return false;
      if (statusFilter === "negative" && !(qty < 0)) return false;
      if (statusFilter === "out" && !(qty === 0)) return false;
      if (statusFilter === "low" && !(qty > 0 && qty < 10)) return false;
      if (statusFilter === "zeroCost" && !(qty > 0 && cost <= 0)) return false;
      if (q && !`${it.name} ${it.sku} ${labelForType(it.item_type)}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, typeFilter, statusFilter, search]);

  const stats = useMemo(() => {
    let positiveValue = 0;
    let netValue = 0;
    let negCount = 0;
    let outCount = 0;
    let lowCount = 0;
    let zeroCostCount = 0;

    for (const it of filtered) {
      const qty = num(it.stock_quantity);
      const cost = num(it.average_cost);
      const val = qty * cost;
      netValue += val;
      if (qty > 0) positiveValue += val;
      if (qty < 0) negCount += 1;
      else if (qty === 0) outCount += 1;
      else if (qty < 10) lowCount += 1;
      if (qty > 0 && cost <= 0) zeroCostCount += 1;
    }
    return { positiveValue, netValue, negCount, outCount, lowCount, zeroCostCount };
  }, [filtered]);

  const statusMeta = (it: ItemRow) => {
    const qty = num(it.stock_quantity);
    const cost = num(it.average_cost);
    if (qty < 0) return { label: "رصيد سالب!", bg: "#FEE2E2", fg: "#DC2626" };
    if (qty === 0) return { label: "نافد", bg: "#F1F5F9", fg: "#475569" };
    if (cost <= 0) return { label: "بدون تكلفة", bg: "#FFEDD5", fg: "#C2410C" };
    if (qty < 10) return { label: "منخفض", bg: "#FEF3C7", fg: "#B45309" };
    return { label: "متوفر", bg: "#DCFCE7", fg: "#059669" };
  };

  const handleExportPdf = async () => {
    try {
      const notes: string[] = [];
      if (stats.negCount > 0) notes.push(`يوجد ${stats.negCount} صنف برصيد سالب يتطلب مراجعة الجرد.`);
      if (stats.zeroCostCount > 0) notes.push(`يوجد ${stats.zeroCostCount} صنف متوفر بتكلفة صفرية (قد تظهر قيمة المخزون أقل من الواقع).`);

      const html = await buildReportPdfHtml({
        title: "تقرير جرد وتقييم المخزون",
        subtitle: `عدد الأصناف: ${filtered.length} · تاريخ الجرد: ${localDateStr()}`,
        currencyText: baseCode,
        kpis: [
          { label: "إجمالي قيمة المخزون (الموجب)", value: `${fmt(stats.positiveValue)} ${baseCode}`, tone: "success" },
          { label: "عدد الأصناف", value: String(filtered.length) },
          { label: "أصناف سالبة", value: String(stats.negCount), tone: stats.negCount > 0 ? "danger" : "default" },
          { label: "نافد / منخفض", value: `${stats.outCount} / ${stats.lowCount}`, tone: "accent" },
          { label: "متوفر بتكلفة صفرية", value: String(stats.zeroCostCount), tone: stats.zeroCostCount > 0 ? "danger" : "default" },
        ],
        sections: [
          {
            title: "تفاصيل الأصناف",
            columns: [
              { label: "الرمز", align: "center" },
              { label: "الصنف" },
              { label: "التصنيف", align: "center" },
              { label: "الوحدة", align: "center" },
              { label: "الكمية", align: "left" },
              { label: "متوسط التكلفة", align: "left" },
              { label: `القيمة (${baseCode})`, align: "left" },
              { label: "الحالة", align: "center" },
            ],
            rows: filtered.map((it) => {
              const qty = num(it.stock_quantity);
              const cost = num(it.average_cost);
              return [
                it.sku || "—",
                it.name,
                labelForType(it.item_type),
                it.unit || "—",
                fmt(qty),
                fmt(cost),
                fmt(qty * cost),
                statusMeta(it).label,
              ];
            }),
            footerRow: ["", "الإجمالي", `${filtered.length} صنف`, "", "", "", fmt(stats.netValue), ""],
          },
        ],
        footerNote: notes.length ? notes.join(" ") : undefined,
      });
      await exportPdf(html, `تقرير-المخزون-${localDateStr()}.pdf`);
    } catch (e) {
      Alert.alert("تعذر التصدير", String(e));
    }
  };

  const handleExportCsv = () => {
    const content = buildCsv(
      ["الرمز", "اسم الصنف", "التصنيف", "الوحدة", "الكمية", "متوسط التكلفة", `القيمة (${baseCode})`, "الحالة"],
      filtered.map((it) => {
        const qty = num(it.stock_quantity);
        const cost = num(it.average_cost);
        return [it.sku, it.name, labelForType(it.item_type), it.unit, qty, cost, qty * cost, statusMeta(it).label];
      })
    );
    void exportCsv(content, `تقرير-المخزون-${localDateStr()}.csv`);
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.container}>
      <Pressable onPress={onBack} style={styles.backWrap}>
        <Text style={[styles.back, { color: colors.blue }]}>‹ العودة إلى التقارير</Text>
      </Pressable>

      <ReportHeader
        title="تقرير المخزون"
        subtitle={`تقييم الأصناف وفق متوسط التكلفة المرجح · ${localDateStr()}`}
        currencySymbol={baseCode}
      />

      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="ابحث باسم الصنف أو الرمز..."
        placeholderTextColor={colors.textMuted}
        textAlign="right"
        style={[styles.searchInput, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
      />

      <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hFilters}>
        <Pressable
          onPress={() => setTypeFilter("all")}
          style={[
            styles.chip,
            { backgroundColor: typeFilter === "all" ? colors.blue : colors.surface, borderColor: typeFilter === "all" ? colors.blue : colors.border },
          ]}
        >
          <Text style={{ color: typeFilter === "all" ? "#FFFFFF" : colors.text, fontSize: 12, fontWeight: "700" }}>كل التصنيفات</Text>
        </Pressable>
        {availableTypes.map((t) => (
          <Pressable
            key={t}
            onPress={() => setTypeFilter(t)}
            style={[
              styles.chip,
              { backgroundColor: typeFilter === t ? colors.blue : colors.surface, borderColor: typeFilter === t ? colors.blue : colors.border },
            ]}
          >
            <Text style={{ color: typeFilter === t ? "#FFFFFF" : colors.text, fontSize: 12, fontWeight: "700" }}>{labelForType(t)}</Text>
          </Pressable>
        ))}
      </ScrollView>

      <View style={styles.filters}>
        {(
          [
            ["all", "الكل"],
            ["negative", "سالب"],
            ["out", "نافد"],
            ["low", "منخفض"],
            ["zeroCost", "بدون تكلفة"],
          ] as const
        ).map(([k, label]) => (
          <Pressable
            key={k}
            onPress={() => setStatusFilter(k)}
            style={[
              styles.chip,
              {
                backgroundColor: statusFilter === k ? "#F97316" : colors.surface,
                borderColor: statusFilter === k ? "#F97316" : colors.border,
              },
            ]}
          >
            <Text style={{ color: statusFilter === k ? "#FFFFFF" : colors.text, fontSize: 11, fontWeight: "700" }}>{label}</Text>
          </Pressable>
        ))}
      </View>

      <ReportActions loading={loading} onRefresh={load} onExportPdf={handleExportPdf} onExportCsv={handleExportCsv} />

      <ReportSummary
        items={[
          { label: "قيمة المخزون (الموجب)", value: `${fmt(stats.positiveValue)} ${baseCode}`, color: colors.success },
          { label: "عدد الأصناف", value: String(filtered.length), color: colors.blue },
          { label: "أصناف سالبة", value: String(stats.negCount), color: stats.negCount > 0 ? colors.danger : colors.textMuted },
          { label: "نافد / منخفض", value: `${stats.outCount} / ${stats.lowCount}`, color: "#F97316" },
        ]}
      />

      {stats.negCount > 0 || stats.zeroCostCount > 0 ? (
        <View style={styles.alertBox}>
          {stats.negCount > 0 ? (
            <Text style={styles.alertText}>• تنبيه: يوجد {stats.negCount} صنف برصيد سالب يتطلب تسوية جردية.</Text>
          ) : null}
          {stats.zeroCostCount > 0 ? (
            <Text style={styles.alertText}>• تنبيه: يوجد {stats.zeroCostCount} صنف برصيد موجب وتكلفة صفرية (غير مقيّم مالياً).</Text>
          ) : null}
        </View>
      ) : null}

      <Text style={[styles.section, { color: colors.text }]}>قائمة الأصناف ({filtered.length})</Text>
      {filtered.length === 0 ? (
        <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد أصناف مطابقة</Text>
      ) : (
        filtered.map((it) => {
          const qty = num(it.stock_quantity);
          const cost = num(it.average_cost);
          const st = statusMeta(it);
          return (
            <View key={it.id} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <View style={styles.rowRight}>
                <View style={styles.titleLine}>
                  <Text style={[styles.name, { color: colors.text }]}>{it.name}</Text>
                  <View style={[styles.badge, { backgroundColor: st.bg }]}>
                    <Text style={[styles.badgeText, { color: st.fg }]}>{st.label}</Text>
                  </View>
                </View>
                <Text style={[styles.meta, { color: colors.textMuted }]}>
                  {it.sku || "—"} · {labelForType(it.item_type)} · التكلفة: {fmt(cost)}
                </Text>
              </View>
              <View style={styles.rowLeft}>
                <Text style={[styles.amount, { color: qty < 0 ? colors.danger : colors.text }]}>
                  {fmt(qty)} {it.unit}
                </Text>
                <Text style={[styles.subAmount, { color: colors.blue }]}>
                  {fmt(qty * cost)} {baseCode}
                </Text>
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
  searchInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 13, marginBottom: 8 },
  hFilters: { flexDirection: "row-reverse", gap: 6, paddingVertical: 4 },
  filters: { flexDirection: "row-reverse", gap: 6, flexWrap: "wrap", marginTop: 6 },
  chip: { paddingHorizontal: 11, paddingVertical: 6, borderWidth: 1, borderRadius: 8 },
  alertBox: { backgroundColor: "#FFF7ED", borderWidth: 1, borderColor: "#FED7AA", borderRadius: 10, padding: 10, marginVertical: 6 },
  alertText: { color: "#9A3412", fontSize: 12, fontWeight: "700", textAlign: "right", lineHeight: 19 },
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
  subAmount: { fontSize: 11, fontWeight: "700", marginTop: 2, textAlign: "left" },
});
