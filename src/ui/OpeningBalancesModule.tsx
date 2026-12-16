import { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import {
  listAccounts,
  listCurrencies,
  listItems,
  listAccountOpeningBalances,
  listItemOpeningBalances,
  saveAccountOpeningBalance,
  saveItemOpeningBalance,
} from "../sync/accounting";
import { useTheme } from "./ThemeContext";

const WAREHOUSES = [
  { id: "wh-wip", label: "مخزن تحت الإنتاج / المواد الخام" },
  { id: "wh-final", label: "مخزن المخزون التام" },
];

export default function OpeningBalancesModule({ onBack }: { onBack?: () => void }) {
  const { colors } = useTheme();
  const [kind, setKind] = useState<"accounts" | "items">("accounts");
  const [accounts, setAccounts] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [currencies, setCurrencies] = useState<any[]>([]);
  const [accountBalances, setAccountBalances] = useState<any[]>([]);
  const [itemBalances, setItemBalances] = useState<any[]>([]);
  const [selected, setSelected] = useState("");
  const [debit, setDebit] = useState("0");
  const [credit, setCredit] = useState("0");
  const [currency, setCurrency] = useState("YER");
  const [quantity, setQuantity] = useState("0");
  const [unitCost, setUnitCost] = useState("0");
  const [warehouse, setWarehouse] = useState("wh-wip");

  const load = async () => {
    const [a, i, c, ab, ib] = await Promise.all([
      listAccounts(),
      listItems(),
      listCurrencies(),
      listAccountOpeningBalances(),
      listItemOpeningBalances(),
    ]);
    setAccounts(a || []);
    setItems(i || []);
    setCurrencies(c || []);
    setAccountBalances(ab || []);
    setItemBalances(ib || []);
  };

  useEffect(() => { void load(); }, []);

  useEffect(() => {
    const baseCur = currencies.find((x: any) => x.isBase || x.is_base)?.code || currencies[0]?.code || "YER";
    const row = kind === "accounts"
      ? accountBalances.find((x) => x.accountCode === selected)
      : itemBalances.find((x) => x.itemId === selected);
    if (kind === "accounts") {
      setDebit(String(row?.debit ?? 0));
      setCredit(String(row?.credit ?? 0));
      setCurrency(row?.currencyCode ?? baseCur);
    } else {
      setQuantity(String(row?.quantity ?? 0));
      setUnitCost(String(row?.unitCost ?? 0));
      const wh = row?.warehouseId && row.warehouseId !== "wip-main" ? row.warehouseId : "wh-wip";
      setWarehouse(wh);
    }
  }, [selected, kind, accountBalances, itemBalances, currencies]);

  const save = async () => {
    try {
      if (!selected) {
        Alert.alert("اختر سجلاً", "اختر حساباً أو صنفاً من القائمة");
        return;
      }
      if (kind === "accounts") {
        if (Number(debit) < 0 || Number(credit) < 0) throw new Error("لا يمكن أن يكون الرصيد سالباً");
        await saveAccountOpeningBalance({
          accountCode: selected,
          debit: Number(debit) || 0,
          credit: Number(credit) || 0,
          currencyCode: currency,
        });
      } else {
        if (Number(quantity) < 0 || Number(unitCost) < 0) throw new Error("لا يمكن أن تكون الكمية أو التكلفة سالبة");
        await saveItemOpeningBalance({
          itemId: selected,
          quantity: Number(quantity) || 0,
          unitCost: Number(unitCost) || 0,
          warehouseId: warehouse,
        });
      }
      await load();
      Alert.alert("تم الحفظ", "حُفظ الرصيد الافتتاحي محلياً وأُضيف إلى المزامنة");
    } catch (e) {
      Alert.alert("تعذر الحفظ", String(e));
    }
  };

  const options = kind === "accounts" ? accounts : items;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.scrollContainer} keyboardShouldPersistTaps="handled">
        {onBack && (
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} onPress={onBack} style={styles.back}>
            <Text style={[styles.backText, { color: colors.blue }]}>‹ العودة إلى القائمة</Text>
          </Pressable>
        )}
        <Text style={[styles.title, { color: colors.text }]}>الأرصدة الافتتاحية</Text>
        <Text style={[styles.hint, { color: colors.textMuted }]}>
          يمكن تعديل الرصيد وحفظه أكثر من مرة، وكل تغيير يحفظ محلياً ويُرسل عند توفر الإنترنت.
        </Text>

        <View style={styles.switchRow}>
          <Pressable
            android_ripple={{ color: "rgba(0,0,0,0.1)" }}
            style={[styles.switchItem, { borderColor: colors.border, backgroundColor: colors.surface }, kind === "accounts" && { backgroundColor: colors.blue, borderColor: colors.blue }]}
            onPress={() => { setKind("accounts"); setSelected(""); }}
          >
            <Text style={[styles.switchText, { color: kind === "accounts" ? "#FFFFFF" : colors.text }]}>الحسابات</Text>
          </Pressable>
          <Pressable
            android_ripple={{ color: "rgba(0,0,0,0.1)" }}
            style={[styles.switchItem, { borderColor: colors.border, backgroundColor: colors.surface }, kind === "items" && { backgroundColor: colors.blue, borderColor: colors.blue }]}
            onPress={() => { setKind("items"); setSelected(""); }}
          >
            <Text style={[styles.switchText, { color: kind === "items" ? "#FFFFFF" : colors.text }]}>الأصناف</Text>
          </Pressable>
        </View>

        <Text style={[styles.label, { color: colors.textMuted }]}>{kind === "accounts" ? "اختر الحساب" : "اختر الصنف"}</Text>
        <ScrollView style={[styles.optionsBox, { borderColor: colors.border, backgroundColor: colors.surface }]} nestedScrollEnabled>
          {options.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد بيانات؛ أضف الحسابات أو الأصناف أولاً.</Text>
          ) : (
            options.map((r) => {
              const keyVal = kind === "accounts" ? r.code : r.id;
              const isSelected = selected === keyVal;
              return (
                <Pressable
                  android_ripple={{ color: "rgba(0,0,0,0.1)" }}
                  key={r.id}
                  onPress={() => setSelected(keyVal)}
                  style={[
                    styles.option,
                    { borderBottomColor: colors.border },
                    isSelected && { backgroundColor: colors.isDark ? "#1E3A5F" : "#EFF6FF", borderRightWidth: 3, borderRightColor: colors.orange },
                  ]}
                >
                  <Text style={[styles.optionText, { color: isSelected ? colors.blue : colors.text }]}>{r.name}</Text>
                  <Text style={[styles.small, { color: colors.textMuted }]}>{r.code ?? r.sku} · {r.unit ?? r.accountType ?? ""}</Text>
                </Pressable>
              );
            })
          )}
        </ScrollView>

        {kind === "accounts" ? (
          <>
            <Text style={[styles.label, { color: colors.textMuted }]}>العملة</Text>
            <View style={styles.chipRow}>
              {(currencies.length ? currencies : [{ code: "YER", name: "ريال يمني" }]).map((c) => {
                const active = currency === c.code;
                return (
                  <Pressable
                    android_ripple={{ color: "rgba(0,0,0,0.1)" }}
                    key={c.code}
                    onPress={() => setCurrency(c.code)}
                    style={[styles.chip, { borderColor: active ? colors.orange : colors.border, backgroundColor: active ? (colors.isDark ? "#1E3A5F" : "#EFF6FF") : colors.surface }]}
                  >
                    <Text style={{ fontWeight: "700", fontSize: 12, color: active ? colors.blue : colors.text }}>{c.name} ({c.code})</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={[styles.label, { color: colors.textMuted }]}>مدين</Text>
            <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={debit} onChangeText={setDebit} keyboardType="decimal-pad" textAlign="right" />
            <Text style={[styles.label, { color: colors.textMuted }]}>دائن</Text>
            <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={credit} onChangeText={setCredit} keyboardType="decimal-pad" textAlign="right" />
          </>
        ) : (
          <>
            <Text style={[styles.label, { color: colors.textMuted }]}>المخزن</Text>
            <View style={styles.chipRow}>
              {WAREHOUSES.map((w) => {
                const active = warehouse === w.id;
                return (
                  <Pressable
                    key={w.id}
                    onPress={() => setWarehouse(w.id)}
                    style={[styles.chip, { borderColor: active ? colors.orange : colors.border, backgroundColor: active ? (colors.isDark ? "#1E3A5F" : "#EFF6FF") : colors.surface }]}
                  >
                    <Text style={{ fontWeight: "700", fontSize: 12, color: active ? colors.blue : colors.text }}>{w.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={[styles.label, { color: colors.textMuted }]}>الكمية الافتتاحية</Text>
            <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={quantity} onChangeText={setQuantity} keyboardType="decimal-pad" textAlign="right" />
            <Text style={[styles.label, { color: colors.textMuted }]}>متوسط تكلفة الوحدة</Text>
            <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={unitCost} onChangeText={setUnitCost} keyboardType="decimal-pad" textAlign="right" />
          </>
        )}

        <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.button, { backgroundColor: colors.orange }]} onPress={save}>
          <Text style={styles.buttonText}>حفظ الرصيد الافتتاحي</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scrollContainer: { paddingHorizontal: 10, paddingTop: 12, paddingBottom: 40 },
  back: { paddingVertical: 8, marginBottom: 6, alignSelf: "flex-end" },
  backText: { textAlign: "right", fontWeight: "700" },
  title: { fontSize: 21, marginBottom: 6, textAlign: "right", width: "100%", fontFamily: "Alexandria-Black" },
  hint: { fontSize: 12, lineHeight: 18, marginBottom: 12, textAlign: "right", width: "100%" },
  switchRow: { flexDirection: "row-reverse", gap: 8, marginBottom: 12 },
  switchItem: { flex: 1, borderWidth: 1, borderRadius: 8, padding: 11, alignItems: "center" },
  switchText: { fontWeight: "700" },
  label: { fontSize: 12, marginTop: 10, marginBottom: 4, textAlign: "right", width: "100%", fontWeight: "700" },
  input: { borderWidth: 1, borderRadius: 8, padding: 11, textAlign: "right", width: "100%", fontSize: 14 },
  optionsBox: { borderWidth: 1, borderRadius: 10, maxHeight: 220, overflow: "hidden" },
  option: { padding: 10, borderBottomWidth: 1 },
  optionText: { fontWeight: "700", textAlign: "right", fontSize: 13 },
  small: { fontSize: 11, textAlign: "right", marginTop: 2 },
  empty: { textAlign: "right", padding: 12, fontSize: 12 },
  chipRow: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8, marginTop: 4 },
  chip: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  button: { padding: 14, borderRadius: 10, marginTop: 18 },
  buttonText: { color: "#fff", fontWeight: "700", textAlign: "center", fontSize: 15 },
});
