import { useEffect, useMemo, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "./components/AutoGradient";
import DateTimePicker from "@react-native-community/datetimepicker";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import BrandBanner from "./components/BrandBanner";
import { sqlite } from "../db/local";
import { postStockAdjustment, removeJournalPosting } from "../utils/accountingPostings";
import { useTheme } from "./ThemeContext";

type AdjType = "count" | "damage" | "sample" | "gain";
type ItemRow = { id: string; sku: string; name: string; item_type: string; unit: string; stock_quantity: number; average_cost: number };
type AccountRow = { code: string; name: string; account_type: string };

const ADJ_TYPES: Array<{ key: AdjType; label: string; desc: string; icon: keyof typeof MaterialCommunityIcons.glyphMap; color: string }> = [
  { key: "count", label: "جرد فعلي", desc: "أدخل الكمية الفعلية الموجودة لحساب الفرق تلقائياً", icon: "clipboard-check-outline", color: "#1E40AF" },
  { key: "damage", label: "تالف / عجز", desc: "خصم كمية تالفة أو مفقودة وترحيلها كمصروف", icon: "alert-circle-outline", color: "#DC2626" },
  { key: "sample", label: "عينات / دعاية", desc: "صرف عينات مجانية وترحيلها على التسويق", icon: "gift-outline", color: "#F97316" },
  { key: "gain", label: "زيادة مخزنية", desc: "إضافة فائض مخزني وترحيله كفائض جرد", icon: "plus-circle-outline", color: "#059669" },
];

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const toLocalDateStr = (d: Date = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseLocalDateMs = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return Date.now();
  const n = new Date();
  return new Date(y, m - 1, d, n.getHours(), n.getMinutes(), n.getSeconds()).getTime();
};
const fmt = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function StockAdjustmentScreen({ onBack, isActive = true }: { onBack: () => void; isActive?: boolean }) {
  const { colors } = useTheme();
  const [items, setItems] = useState<ItemRow[]>([]);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [history, setHistory] = useState<any[]>([]);

  const [adjType, setAdjType] = useState<AdjType>("count");
  const [selectedItem, setSelectedItem] = useState<ItemRow | null>(null);
  const [itemSearch, setItemSearch] = useState("");
  const [showItemPicker, setShowItemPicker] = useState(false);

  const [qtyInput, setQtyInput] = useState("");
  const [counterAccount, setCounterAccount] = useState<AccountRow | null>(null);
  const [showAccountPicker, setShowAccountPicker] = useState(false);
  const [notes, setNotes] = useState("");
  const [dateStr, setDateStr] = useState(toLocalDateStr());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadData = async () => {
    try {
      const [its, accs, hist]: any[] = await Promise.all([
        sqlite.getAllAsync("SELECT id, sku, name, item_type, unit, COALESCE(stock_quantity,0) stock_quantity, COALESCE(average_cost,0) average_cost FROM items ORDER BY name"),
        sqlite.getAllAsync(
          `SELECT a.code, a.name, a.account_type FROM accounts a
           WHERE LOWER(a.account_type) IN ('expense', 'revenue')
             AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.parent_code = a.code)
           ORDER BY a.code`
        ),
        sqlite.getAllAsync("SELECT * FROM stock_adjustments ORDER BY created_at DESC LIMIT 40"),
      ]);
      setItems((its || []) as ItemRow[]);
      setAccounts((accs || []) as AccountRow[]);
      setHistory(hist || []);
    } catch (e) {
      Alert.alert("تعذر التحميل", String(e));
    }
  };

  useEffect(() => {
    if (isActive) void loadData();
  }, [isActive]);

  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => `${i.name} ${i.sku}`.toLowerCase().includes(q));
  }, [items, itemSearch]);

  const calc = useMemo(() => {
    if (!selectedItem) return { before: 0, change: 0, after: 0, value: 0, valid: false };
    const before = Number(selectedItem.stock_quantity) || 0;
    const cost = Number(selectedItem.average_cost) || 0;
    const entered = Number(qtyInput);
    if (!Number.isFinite(entered) || qtyInput.trim() === "") {
      return { before, change: 0, after: before, value: 0, valid: false };
    }
    let change = 0;
    if (adjType === "count") {
      if (entered < 0) return { before, change: 0, after: before, value: 0, valid: false };
      change = entered - before;
    } else if (adjType === "gain") {
      if (entered <= 0) return { before, change: 0, after: before, value: 0, valid: false };
      change = entered;
    } else {
      if (entered <= 0) return { before, change: 0, after: before, value: 0, valid: false };
      change = -entered;
    }
    const after = before + change;
    const value = Math.abs(change) * cost;
    const valid = Math.abs(change) > 0.0001 && after >= -0.0001;
    return { before, change, after, value, valid };
  }, [selectedItem, qtyInput, adjType]);

  const suggestedAccounts = useMemo(() => {
    const isIncrease = calc.change > 0 || adjType === "gain";
    return accounts.filter((a) =>
      isIncrease ? String(a.account_type).toLowerCase() === "revenue" : String(a.account_type).toLowerCase() === "expense"
    );
  }, [accounts, calc.change, adjType]);

  useEffect(() => {
    if (suggestedAccounts.length === 0) return;
    const isIncrease = calc.change > 0 || adjType === "gain";
    const prefCode = isIncrease ? "4106" : adjType === "sample" ? "5106" : "5114";
    const found = suggestedAccounts.find((a) => a.code === prefCode) || suggestedAccounts[0];
    setCounterAccount(found || null);
  }, [adjType, calc.change > 0, suggestedAccounts.length]);

  const execute = () => {
    if (!selectedItem || !calc.valid) {
      return Alert.alert("تنبيه", "اختر الصنف وأدخل كمية صحيحة لإتمام التسوية.");
    }
    const dir = calc.change > 0 ? `زيادة +${calc.change.toFixed(2)}` : `خصم ${calc.change.toFixed(2)}`;
    Alert.alert(
      "تأكيد التسوية المخزنية",
      `الصنف: ${selectedItem.name}\nالحركة: ${dir} ${selectedItem.unit}\nالرصيد بعد التسوية: ${calc.after.toFixed(2)} ${selectedItem.unit}\nالقيمة التقديرية: ${fmt(calc.value)} YER`,
      [
        { text: "إلغاء", style: "cancel" },
        { text: "اعتماد وترحيل", onPress: doSave },
      ]
    );
  };

  const doSave = async () => {
    if (!selectedItem || !calc.valid) return;
    setSaving(true);
    try {
      const adjId = newId();
      const adjNo = `ADJ-${Date.now().toString().slice(-6)}`;
      const ts = parseLocalDateMs(dateStr);
      const isFinished = selectedItem.item_type === "finished_product" || selectedItem.item_type === "compound_finished";
      const warehouseId = isFinished ? "wh-final" : "wh-wip";
      const unitCost = Number(selectedItem.average_cost) || 0;
      const totalValue = Math.abs(calc.change) * unitCost;
      const movementType =
        adjType === "damage"
          ? "adjustment_damage"
          : adjType === "sample"
            ? "adjustment_sample"
            : calc.change > 0
              ? "adjustment_in"
              : "adjustment_out";

      await sqlite.withTransactionAsync(async () => {
        const fresh: any = await sqlite.getFirstAsync("SELECT stock_quantity, average_cost FROM items WHERE id = ?", [selectedItem.id]);
        if (!fresh) throw new Error("الصنف غير موجود");
        const curQty = Number(fresh.stock_quantity) || 0;
        const nextQty = curQty + calc.change;
        if (nextQty < -0.0001) throw new Error(`الرصيد الحالي (${curQty}) غير كافٍ للخصم المطلوب`);

        await sqlite.runAsync(
          `INSERT INTO stock_adjustments
            (id, adj_no, adj_type, item_id, item_name, warehouse_id, qty_before, qty_change, qty_after, unit_cost, total_value, expense_account_code, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [adjId, adjNo, adjType, selectedItem.id, selectedItem.name, warehouseId, curQty, calc.change, nextQty, unitCost, totalValue, counterAccount?.code || null, notes.trim() || null, ts]
        );
        await sqlite.runAsync(
          "UPDATE items SET stock_quantity = ?, updated_at = ? WHERE id = ?",
          [nextQty, Date.now(), selectedItem.id]
        );
        await sqlite.runAsync(
          `INSERT INTO stock_movements (id, source_type, source_id, item_id, warehouse_id, movement_type, quantity_in, quantity_out, planned_quantity, waste_quantity, unit_cost, created_at)
           VALUES (?, 'stock_adjustment', ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
          [newId(), adjId, selectedItem.id, warehouseId, movementType, calc.change > 0 ? calc.change : 0, calc.change < 0 ? -calc.change : 0, unitCost, ts]
        );
        if (totalValue > 0.001) {
          await postStockAdjustment(
            adjId,
            adjType,
            selectedItem.name,
            selectedItem.item_type,
            calc.change,
            totalValue,
            ts,
            counterAccount?.code || null
          );
        }
      });

      Alert.alert("تم بنجاح ✅", `تم تسجيل التسوية ${adjNo} وتحديث المخزون وترحيل القيد المحاسبي.`);
      setSelectedItem(null);
      setItemSearch("");
      setQtyInput("");
      setNotes("");
      await loadData();
    } catch (e) {
      Alert.alert("تعذر التنفيذ", String(e));
    } finally {
      setSaving(false);
    }
  };

  const removeAdjustment = (h: any) => {
    Alert.alert(
      "عكس وحذف التسوية",
      `هل تريد حذف التسوية ${h.adj_no} للصنف «${h.item_name}»؟\nسيتم إعادة كمية المخزون وحذف القيد المحاسبي المرتبط بها.`,
      [
        { text: "إلغاء", style: "cancel" },
        {
          text: "حذف وعكس",
          style: "destructive",
          onPress: async () => {
            try {
              await sqlite.withTransactionAsync(async () => {
                const row: any = await sqlite.getFirstAsync("SELECT * FROM stock_adjustments WHERE id = ?", [h.id]);
                if (!row) throw new Error("السجل غير موجود");
                await sqlite.runAsync(
                  "UPDATE items SET stock_quantity = stock_quantity - ?, updated_at = ? WHERE id = ?",
                  [Number(row.qty_change) || 0, Date.now(), row.item_id]
                );
                await sqlite.runAsync(
                  "DELETE FROM stock_movements WHERE source_type = 'stock_adjustment' AND source_id = ?",
                  [h.id]
                );
                await removeJournalPosting("stock_adjustment", h.id);
                await sqlite.runAsync("DELETE FROM stock_adjustments WHERE id = ?", [h.id]);
              });
              await loadData();
              Alert.alert("تم الحذف", "تم عكس التسوية وإعادة رصيد المخزون والقيد بنجاح.");
            } catch (e) {
              Alert.alert("تعذر الحذف", String(e));
            }
          },
        },
      ]
    );
  };

  const activeMeta = ADJ_TYPES.find((t) => t.key === adjType)!;

  return (
    <KeyboardAvoidingView keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 80} style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView contentContainerStyle={styles.scrollContainer} keyboardShouldPersistTaps="handled">
        <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={styles.back} onPress={onBack}>
          <Text style={[styles.backText, { color: colors.blue }]}>‹ العودة إلى الوحدات المحاسبية</Text>
        </Pressable>

        <BrandBanner />
        <Text style={[styles.screenTitle, { color: colors.text }]}>التسوية الجردية والتالف</Text>
        <Text style={[styles.hint, { color: colors.textMuted }]}>
          ضبط فروقات الجرد الفعلي، أو إخراج بضاعة تالفة وعينات مجانية مع ترحيل القيد المحاسبي تلقائياً.
        </Text>

        <View style={styles.typeGrid}>
          {ADJ_TYPES.map((t) => {
            const active = adjType === t.key;
            return (
              <Pressable
                key={t.key}
                onPress={() => { setAdjType(t.key); setQtyInput(""); }}
                style={[
                  styles.typeCard,
                  { backgroundColor: active ? t.color : colors.surface, borderColor: active ? t.color : colors.border },
                ]}
              >
                <MaterialCommunityIcons name={t.icon} size={18} color={active ? "#FFFFFF" : t.color} />
                <Text style={[styles.typeLabel, { color: active ? "#FFFFFF" : colors.text }]}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={{ fontSize: 11.5, color: colors.textMuted, textAlign: "right", marginBottom: 8 }}>{activeMeta.desc}</Text>

        <Text style={[styles.label, { color: colors.textMuted }]}>التاريخ</Text>
        <Pressable
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center" }]}
          onPress={() => setShowDatePicker(true)}
        >
          <Text style={{ color: colors.text, fontWeight: "700" }}>{dateStr}</Text>
          <MaterialCommunityIcons name="calendar-outline" size={18} color={colors.textMuted} />
        </Pressable>
        {showDatePicker && (
          <DateTimePicker
            value={new Date(parseLocalDateMs(dateStr))}
            mode="date"
            display="default"
            onChange={(_, d) => {
              setShowDatePicker(Platform.OS === "ios");
              if (d) setDateStr(toLocalDateStr(d));
            }}
          />
        )}

        <Text style={[styles.label, { color: colors.textMuted }]}>الصنف</Text>
        <TextInput
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
          value={itemSearch}
          onChangeText={(txt) => {
            setItemSearch(txt);
            setShowItemPicker(true);
            if (selectedItem && txt !== selectedItem.name) setSelectedItem(null);
          }}
          onFocus={() => setShowItemPicker(true)}
          onBlur={() => setTimeout(() => setShowItemPicker(false), 300)}
          placeholder="ابحث بالاسم أو الرمز..."
          placeholderTextColor={colors.textMuted}
          textAlign="right"
        />
        {showItemPicker && (
          <ScrollView style={[styles.suggestBox, { backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">
            {filteredItems.length === 0 ? (
              <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد أصناف مطابقة</Text>
            ) : (
              filteredItems.map((it) => (
                <Pressable
                  key={it.id}
                  style={[styles.suggestItem, { borderBottomColor: colors.border }]}
                  onPress={() => {
                    setSelectedItem(it);
                    setItemSearch(it.name);
                    setShowItemPicker(false);
                  }}
                >
                  <Text style={{ fontWeight: "700", fontSize: 13, color: colors.text, textAlign: "right" }}>{it.name}</Text>
                  <Text style={{ fontSize: 11, color: colors.textMuted, textAlign: "right", marginTop: 2 }}>
                    {it.sku} · المتوفر: {Number(it.stock_quantity || 0)} {it.unit} · التكلفة: {fmt(it.average_cost)}
                  </Text>
                </Pressable>
              ))
            )}
          </ScrollView>
        )}

        {selectedItem && (
          <View style={[styles.itemChip, { backgroundColor: colors.isDark ? "#1E293B" : "#EFF6FF", borderColor: colors.border }]}>
            <Text style={{ fontSize: 12.5, fontWeight: "700", color: colors.blue, textAlign: "right" }}>
              الرصيد الدفتري الحالي: {selectedItem.stock_quantity} {selectedItem.unit} · متوسط التكلفة: {fmt(selectedItem.average_cost)} YER
            </Text>
          </View>
        )}

        <Text style={[styles.label, { color: colors.textMuted }]}>
          {adjType === "count"
            ? `الكمية الفعلية الموجودة في المخزن (${selectedItem?.unit || ""})`
            : adjType === "gain"
              ? `الكمية المضافة (${selectedItem?.unit || ""})`
              : `الكمية المخصومة (${selectedItem?.unit || ""})`}
        </Text>
        <TextInput
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
          value={qtyInput}
          onChangeText={setQtyInput}
          keyboardType="decimal-pad"
          placeholder="0"
          placeholderTextColor={colors.textMuted}
          textAlign="right"
        />

        {selectedItem && qtyInput.trim() !== "" && (
          <View
            style={[
              styles.previewBox,
              {
                backgroundColor: calc.valid
                  ? calc.change > 0
                    ? colors.isDark ? "#064E3B" : "#ECFDF5"
                    : colors.isDark ? "#431407" : "#FFF7ED"
                  : colors.isDark ? "#7F1D1D" : "#FEE2E2",
                borderColor: colors.border,
              },
            ]}
          >
            <Text style={{ fontSize: 13, fontWeight: "800", color: calc.valid ? (calc.change > 0 ? colors.success : colors.orange) : colors.danger, textAlign: "right" }}>
              {calc.valid
                ? `${calc.change > 0 ? "زيادة" : "عجز / خصم"}: ${calc.change > 0 ? "+" : ""}${calc.change.toFixed(2)} ${selectedItem.unit} ← الرصيد الجديد: ${calc.after.toFixed(2)} · الأثر المالي: ${fmt(calc.value)} YER`
                : "تحقق من الكمية المدخلة (يجب وجود فرق صالح وعدم تحول الرصيد إلى سالب)"}
            </Text>
          </View>
        )}

        <Text style={[styles.label, { color: colors.textMuted }]}>الحساب المقابل للقيد</Text>
        <Pressable
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center" }]}
          onPress={() => setShowAccountPicker((v) => !v)}
        >
          <Text style={{ color: colors.text, fontWeight: "600", flex: 1, textAlign: "right" }}>
            {counterAccount ? `${counterAccount.name} (${counterAccount.code})` : "تحديد تلقائي حسب نوع التسوية"}
          </Text>
          <Text style={{ color: colors.textMuted, fontSize: 11 }}>▼</Text>
        </Pressable>
        {showAccountPicker && (
          <ScrollView keyboardShouldPersistTaps="handled" style={[styles.suggestBox, { backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled>
            {suggestedAccounts.map((acc) => (
              <Pressable
                key={acc.code}
                style={[styles.suggestItem, { borderBottomColor: colors.border }]}
                onPress={() => { setCounterAccount(acc); setShowAccountPicker(false); }}
              >
                <Text style={{ fontWeight: "700", color: colors.text, textAlign: "right", fontSize: 13 }}>{acc.name}</Text>
                <Text style={{ fontSize: 11, color: colors.textMuted, textAlign: "right" }}>{acc.code}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}

        <Text style={[styles.label, { color: colors.textMuted }]}>سبب التسوية / ملاحظات (اختياري)</Text>
        <TextInput
          style={[styles.input, { minHeight: 56, backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
          value={notes}
          onChangeText={setNotes}
          multiline
          placeholder="مثال: جرد نهاية الشهر، عبوات تالفة أثناء النقل، عينات لعميل..."
          placeholderTextColor={colors.textMuted}
          textAlign="right"
        />

        <Pressable
          android_ripple={{ color: "rgba(0,0,0,0.1)" }}
          style={[styles.primary, { backgroundColor: colors.orange }, (!calc.valid || saving) && { opacity: 0.5 }]}
          onPress={execute}
          disabled={!calc.valid || saving}
        >
          <Text style={styles.primaryText}>{saving ? "جارٍ التنفيذ..." : "اعتماد التسوية وترحيل القيد"}</Text>
        </Pressable>

        {history.length > 0 && (
          <>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>سجل التسويات ({history.length})</Text>
            <View style={{ gap: 8 }}>
              {history.map((h) => {
                const delta = Number(h.qty_change) || 0;
                const tInfo = ADJ_TYPES.find((x) => x.key === h.adj_type);
                return (
                  <View key={h.id} style={[styles.histCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <Pressable
                      android_ripple={{ color: "rgba(239,68,68,0.16)", borderless: true }}
                      onPress={() => removeAdjustment(h)}
                      style={{ padding: 8 }}
                    >
                      <MaterialCommunityIcons name="trash-can-outline" size={19} color={colors.isDark ? "#F87171" : "#E57373"} />
                    </Pressable>
                    <View style={{ flex: 1, alignItems: "flex-end" }}>
                      <View style={{ flexDirection: "row-reverse", alignItems: "center", gap: 6 }}>
                        <Text style={{ fontWeight: "700", fontSize: 14, color: colors.text }}>{h.item_name}</Text>
                        <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: 5, backgroundColor: colors.isDark ? "#1E293B" : "#F1F5F9" }}>
                          <Text style={{ fontSize: 10, fontWeight: "800", color: tInfo?.color || colors.blue }}>{tInfo?.label || h.adj_type}</Text>
                        </View>
                      </View>
                      <Text style={{ fontSize: 12, fontWeight: "800", color: delta >= 0 ? colors.success : colors.danger, marginTop: 3 }}>
                        {delta >= 0 ? `+${delta.toFixed(2)}` : delta.toFixed(2)} (من {Number(h.qty_before).toFixed(2)} إلى {Number(h.qty_after).toFixed(2)}) · القيمة: {fmt(h.total_value)} YER
                      </Text>
                      <Text style={{ fontSize: 11, color: colors.textMuted, marginTop: 2 }}>
                        {h.adj_no} · {toLocalDateStr(new Date(Number(h.created_at)))}
                        {h.notes ? ` · ${h.notes}` : ""}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scrollContainer: { paddingHorizontal: 10, paddingTop: 12, paddingBottom: 190 },
  back: { paddingVertical: 10, alignSelf: "flex-start", marginBottom: 6 },
  backText: { fontWeight: "700" },
  screenTitle: { fontSize: 21, marginBottom: 4, textAlign: "left", width: "100%", fontFamily: "IBMPlexSansArabic-Bold" },
  hint: { fontSize: 12, lineHeight: 18, marginBottom: 12, textAlign: "left", width: "100%" },
  typeGrid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8, marginBottom: 6 },
  typeCard: { width: "48%", flexGrow: 1, borderWidth: 1, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 10, flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 6 },
  typeLabel: { fontSize: 13, fontWeight: "800" },
  label: { fontSize: 12, marginTop: 10, marginBottom: 4, textAlign: "right", width: "100%", fontWeight: "700" },
  input: { borderWidth: 1, borderRadius: 8, padding: 11, fontSize: 14, width: "100%" },
  suggestBox: { marginTop: 4, borderWidth: 1, borderRadius: 10, maxHeight: 190, overflow: "hidden" },
  suggestItem: { padding: 10, borderBottomWidth: 1 },
  empty: { padding: 12, textAlign: "center", fontSize: 12 },
  itemChip: { marginTop: 8, padding: 10, borderRadius: 8, borderWidth: 1 },
  previewBox: { marginTop: 10, padding: 11, borderRadius: 10, borderWidth: 1 },
  primary: { padding: 14, borderRadius: 10, marginTop: 16 },
  primaryText: { color: "#FFFFFF", fontWeight: "800", textAlign: "center", fontSize: 15 },
  sectionTitle: { fontSize: 16, fontFamily: "CodecBold", marginTop: 22, marginBottom: 8, textAlign: "right", width: "100%" },
  histCard: { borderWidth: 1, borderRadius: 10, padding: 11, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
});
