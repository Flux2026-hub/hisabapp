import { useEffect, useMemo, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "./components/AutoGradient";
import DateTimePicker from "@react-native-community/datetimepicker";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import BrandBanner from "./components/BrandBanner";
import {
  listAccounts,
  listCurrencies,
  listItems,
  listAccountOpeningBalances,
  listItemOpeningBalances,
  saveAccountOpeningBalance,
  saveItemOpeningBalance,
} from "../sync/accounting";
import { sqlite } from "../db/local";
import { postOpeningBalancesJournal } from "../utils/accountingPostings";
import { useTheme } from "./ThemeContext";

const WAREHOUSES = [
  { id: "wh-wip", label: "مخزن تحت الإنتاج / المواد الخام" },
  { id: "wh-final", label: "مخزن المخزون التام" },
];

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const firstOfYearLocal = () => `${new Date().getFullYear()}-01-01`;
const toLocalDateStr = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseStartOfDayMs = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return new Date(new Date().getFullYear(), 0, 1, 0, 0, 1).getTime();
  return new Date(y, m - 1, d, 0, 0, 1).getTime();
};
const fmt = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function OpeningBalancesModule({ onBack, isActive = true }: { onBack?: () => void; isActive?: boolean }) {
  const { colors } = useTheme();
  const [kind, setKind] = useState<"accounts" | "items">("accounts");
  const [accounts, setAccounts] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [currencies, setCurrencies] = useState<any[]>([]);
  const [accountBalances, setAccountBalances] = useState<any[]>([]);
  const [itemBalances, setItemBalances] = useState<any[]>([]);
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [debit, setDebit] = useState("0");
  const [credit, setCredit] = useState("0");
  const [currency, setCurrency] = useState("YER");
  const [quantity, setQuantity] = useState("0");
  const [unitCost, setUnitCost] = useState("0");
  const [warehouse, setWarehouse] = useState("wh-wip");
  const [dateStr, setDateStr] = useState(firstOfYearLocal());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [posting, setPosting] = useState(false);
  const [postedInfo, setPostedInfo] = useState<{ entryNo: string; totalDebit: number; createdAt: number } | null>(null);

  const load = async () => {
    try {
      const [a, i, c, ab, ib, existingJe] = await Promise.all([
        listAccounts(),
        listItems(),
        listCurrencies(),
        listAccountOpeningBalances(),
        listItemOpeningBalances(),
        sqlite.getFirstAsync<any>(
          "SELECT entry_no, total_debit, created_at FROM journal_entries WHERE source_type = 'opening_balance' AND source_id = 'opening_master' LIMIT 1"
        ),
      ]);
      setAccounts(a || []);
      setItems(i || []);
      setCurrencies(c || []);
      setAccountBalances(ab || []);
      setItemBalances(ib || []);
      if (existingJe) {
        setPostedInfo({
          entryNo: String(existingJe.entry_no || ""),
          totalDebit: Number(existingJe.total_debit) || 0,
          createdAt: Number(existingJe.created_at) || 0,
        });
      } else {
        setPostedInfo(null);
      }
    } catch (e) {
      Alert.alert("تعذر التحميل", String(e));
    }
  };

  useEffect(() => {
    if (isActive) void load();
  }, [isActive]);

  const baseCode = useMemo(
    () => currencies.find((x: any) => x.isBase || x.is_base)?.code || "YER",
    [currencies]
  );

  const rateMap = useMemo(() => {
    const m: Record<string, number> = { [baseCode]: 1 };
    for (const c of currencies) {
      const code = String(c.code || "").toUpperCase();
      m[code] = c.isBase || c.is_base ? 1 : Number(c.exchangeRate ?? c.exchange_rate ?? 1) || 1;
    }
    return m;
  }, [currencies, baseCode]);

  const parentCodes = useMemo(() => {
    const s = new Set<string>();
    for (const a of accounts) {
      const p = a.parentCode ?? a.parent_code;
      if (p) s.add(String(p));
    }
    return s;
  }, [accounts]);

  useEffect(() => {
    const row = kind === "accounts"
      ? accountBalances.find((x) => x.accountCode === selected)
      : itemBalances.find((x) => x.itemId === selected);
    if (kind === "accounts") {
      setDebit(String(row?.debit ?? 0));
      setCredit(String(row?.credit ?? 0));
      setCurrency(row?.currencyCode ?? baseCode);
    } else {
      setQuantity(String(row?.quantity ?? 0));
      setUnitCost(String(row?.unitCost ?? 0));
      const wh = row?.warehouseId && row.warehouseId !== "wip-main" ? row.warehouseId : "wh-wip";
      setWarehouse(wh);
    }
  }, [selected, kind, accountBalances, itemBalances, baseCode]);

  const totalsSummary = useMemo(() => {
    let totalDebitBase = 0;
    let totalCreditBase = 0;
    for (const b of accountBalances) {
      const cur = String(b.currencyCode || baseCode).toUpperCase();
      const rate = cur === baseCode ? 1 : rateMap[cur] || 1;
      totalDebitBase += (Number(b.debit) || 0) * rate;
      totalCreditBase += (Number(b.credit) || 0) * rate;
    }
    const diff = totalDebitBase - totalCreditBase;
    return { totalDebitBase, totalCreditBase, diff, balanced: Math.abs(diff) < 0.01 };
  }, [accountBalances, baseCode, rateMap]);

  const options = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (kind === "accounts") {
      return accounts
        .filter((a) => !parentCodes.has(String(a.code)))
        .filter((a) => !q || `${a.code} ${a.name}`.toLowerCase().includes(q));
    }
    return items.filter((i) => !q || `${i.sku} ${i.name}`.toLowerCase().includes(q));
  }, [kind, accounts, items, parentCodes, search]);

  const save = async () => {
    try {
      if (!selected) {
        Alert.alert("اختر سجلاً", "اختر حساباً تفصيلياً أو صنفاً من القائمة");
        return;
      }
      if (kind === "accounts") {
        const dVal = Number(debit) || 0;
        const cVal = Number(credit) || 0;
        if (dVal < 0 || cVal < 0) throw new Error("لا يمكن أن يكون الرصيد سالباً");
        if (dVal > 0 && cVal > 0) throw new Error("أدخل الرصيد إما في خانة المدين أو الدائن فقط");
        await saveAccountOpeningBalance({
          accountCode: selected,
          debit: dVal,
          credit: cVal,
          currencyCode: currency,
        });
        await load();
        Alert.alert("تم الحفظ", "تم حفظ الرصيد الافتتاحي للحساب. اضغط «ترحيل القيد الافتتاحي» لاعتماده في ميزان المراجعة.");
      } else {
        const qVal = Number(quantity) || 0;
        const costVal = Number(unitCost) || 0;
        if (qVal < 0 || costVal < 0) throw new Error("لا يمكن أن تكون الكمية أو التكلفة سالبة");
        await saveItemOpeningBalance({
          itemId: selected,
          quantity: qVal,
          unitCost: costVal,
          warehouseId: warehouse,
        });
        // تسجيل/تحديث حركة رصيد افتتاحي في بطاقة الصنف
        const ts = parseStartOfDayMs(dateStr);
        await sqlite.runAsync(
          "DELETE FROM stock_movements WHERE source_type = 'opening_balance' AND item_id = ?",
          [selected]
        );
        if (qVal > 0) {
          await sqlite.runAsync(
            `INSERT INTO stock_movements (id, source_type, source_id, item_id, warehouse_id, movement_type, quantity_in, quantity_out, planned_quantity, waste_quantity, unit_cost, created_at)
             VALUES (?, 'opening_balance', ?, ?, ?, 'opening_balance', ?, 0, 0, 0, ?, ?)`,
            [newId(), `ob-${selected}`, selected, warehouse, qVal, costVal, ts]
          );
        }
        await load();
        Alert.alert("تم الحفظ", "تم حفظ الرصيد الافتتاحي للصنف وتسجيل حركته في بطاقة الصنف.");
      }
    } catch (e) {
      Alert.alert("تعذر الحفظ", String(e));
    }
  };

  const deleteAccountOpening = (code: string, name: string) => {
    Alert.alert("حذف رصيد افتتاحي", `حذف الرصيد الافتتاحي للحساب «${name}»؟`, [
      { text: "إلغاء", style: "cancel" },
      {
        text: "حذف",
        style: "destructive",
        onPress: async () => {
          try {
            await sqlite.runAsync("DELETE FROM account_opening_balances WHERE account_code = ?", [code]);
            await sqlite.runAsync("UPDATE accounts SET balance = 0 WHERE code = ?", [code]);
            await load();
          } catch (e) {
            Alert.alert("تعذر الحذف", String(e));
          }
        },
      },
    ]);
  };

  const handlePostOpeningJournal = () => {
    if (accountBalances.length === 0) {
      return Alert.alert("تنبيه", "أضف رصيداً افتتاحياً لحساب واحد على الأقل أولاً.");
    }
    const diffNote = totalsSummary.balanced
      ? "الأرصدة متوازنة بالكامل (المدين = الدائن)."
      : `يوجد فارق ${fmt(Math.abs(totalsSummary.diff))} ${baseCode} سيتم توازنه تلقائياً في حساب الأرصدة الافتتاحية الوسيط (3105) حتى إكمال بقية الحسابات.`;
    Alert.alert(
      "ترحيل القيد الافتتاحي",
      `تاريخ القيد: ${dateStr}\nإجمالي المدين: ${fmt(totalsSummary.totalDebitBase)} ${baseCode}\nإجمالي الدائن: ${fmt(totalsSummary.totalCreditBase)} ${baseCode}\n\n${diffNote}`,
      [
        { text: "إلغاء", style: "cancel" },
        {
          text: "ترحيل الآن",
          onPress: async () => {
            setPosting(true);
            try {
              const res = await postOpeningBalancesJournal(parseStartOfDayMs(dateStr));
              await load();
              Alert.alert(
                "تم الترحيل بنجاح ✅",
                res
                  ? `تم إنشاء/تحديث القيد الافتتاحي رقم ${res.entryNo} بـ ${res.linesCount} سطر ويظهر الآن في ميزان المراجعة والميزانية.`
                  : "لا توجد أرصدة غير صفرية للترحيل."
              );
            } catch (e) {
              Alert.alert("تعذر الترحيل", String(e));
            } finally {
              setPosting(false);
            }
          },
        },
      ]
    );
  };

  const accNameByCode = useMemo(() => {
    const m: Record<string, string> = {};
    for (const a of accounts) m[String(a.code)] = String(a.name || "");
    return m;
  }, [accounts]);

  return (
    <KeyboardAvoidingView keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 80} style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView contentContainerStyle={styles.scrollContainer} keyboardShouldPersistTaps="handled">
        {onBack && (
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} onPress={onBack} style={styles.back}>
            <Text style={[styles.backText, { color: colors.blue }]}>‹ العودة إلى الوحدات المحاسبية</Text>
          </Pressable>
        )}
        <BrandBanner />
        <Text style={[styles.title, { color: colors.text }]}>الأرصدة الافتتاحية</Text>
        <Text style={[styles.hint, { color: colors.textMuted }]}>
          أدخل الأرصدة الافتتاحية للحسابات والأصناف ثم رحّلها بقيد افتتاحي متوازن يظهر مباشرة في ميزان المراجعة والميزانية.
        </Text>

        <View style={styles.switchRow}>
          <Pressable
            android_ripple={{ color: "rgba(0,0,0,0.1)" }}
            style={[styles.switchItem, { borderColor: colors.border, backgroundColor: colors.surface }, kind === "accounts" && { backgroundColor: colors.blue, borderColor: colors.blue }]}
            onPress={() => { setKind("accounts"); setSelected(""); setSearch(""); }}
          >
            <Text style={[styles.switchText, { color: kind === "accounts" ? "#FFFFFF" : colors.text }]}>
              الحسابات ({accountBalances.length})
            </Text>
          </Pressable>
          <Pressable
            android_ripple={{ color: "rgba(0,0,0,0.1)" }}
            style={[styles.switchItem, { borderColor: colors.border, backgroundColor: colors.surface }, kind === "items" && { backgroundColor: colors.blue, borderColor: colors.blue }]}
            onPress={() => { setKind("items"); setSelected(""); setSearch(""); }}
          >
            <Text style={[styles.switchText, { color: kind === "items" ? "#FFFFFF" : colors.text }]}>
              الأصناف ({itemBalances.length})
            </Text>
          </Pressable>
        </View>

        <Text style={[styles.label, { color: colors.textMuted }]}>تاريخ الأرصدة الافتتاحية</Text>
        <Pressable
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center" }]}
          onPress={() => setShowDatePicker(true)}
        >
          <Text style={{ color: colors.text, fontWeight: "700" }}>{dateStr}</Text>
          <MaterialCommunityIcons name="calendar-outline" size={18} color={colors.textMuted} />
        </Pressable>
        {showDatePicker && (
          <DateTimePicker
            value={new Date(parseStartOfDayMs(dateStr))}
            mode="date"
            display="default"
            onChange={(_, d) => {
              setShowDatePicker(Platform.OS === "ios");
              if (d) setDateStr(toLocalDateStr(d));
            }}
          />
        )}

        <Text style={[styles.label, { color: colors.textMuted }]}>
          {kind === "accounts" ? "ابحث واختر حساباً تفصيلياً" : "ابحث واختر صنفاً"}
        </Text>
        <TextInput
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text, marginBottom: 6 }]}
          value={search}
          onChangeText={setSearch}
          placeholder={kind === "accounts" ? "بحث برمز أو اسم الحساب..." : "بحث برمز أو اسم الصنف..."}
          placeholderTextColor={colors.textMuted}
          textAlign="right"
        />

        <ScrollView keyboardShouldPersistTaps="handled" style={[styles.optionsBox, { borderColor: colors.border, backgroundColor: colors.surface }]} nestedScrollEnabled>
          {options.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد نتائج مطابقة.</Text>
          ) : (
            options.map((r) => {
              const keyVal = kind === "accounts" ? r.code : r.id;
              const isSelected = selected === keyVal;
              return (
                <Pressable
                  android_ripple={{ color: "rgba(0,0,0,0.08)" }}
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
                    android_ripple={{ color: "rgba(0,0,0,0.08)" }}
                    key={c.code}
                    onPress={() => setCurrency(c.code)}
                    style={[styles.chip, { borderColor: active ? colors.orange : colors.border, backgroundColor: active ? (colors.isDark ? "#1E3A5F" : "#EFF6FF") : colors.surface }]}
                  >
                    <Text style={{ fontWeight: "700", fontSize: 12, color: active ? colors.blue : colors.text }}>{c.name} ({c.code})</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={{ flexDirection: "row-reverse", gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.label, { color: colors.textMuted }]}>مدين ({currency})</Text>
                <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={debit} onChangeText={setDebit} keyboardType="decimal-pad" textAlign="right" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.label, { color: colors.textMuted }]}>دائن ({currency})</Text>
                <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={credit} onChangeText={setCredit} keyboardType="decimal-pad" textAlign="right" />
              </View>
            </View>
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
            <View style={{ flexDirection: "row-reverse", gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.label, { color: colors.textMuted }]}>الكمية الافتتاحية</Text>
                <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={quantity} onChangeText={setQuantity} keyboardType="decimal-pad" textAlign="right" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.label, { color: colors.textMuted }]}>متوسط تكلفة الوحدة ({baseCode})</Text>
                <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={unitCost} onChangeText={setUnitCost} keyboardType="decimal-pad" textAlign="right" />
              </View>
            </View>
          </>
        )}

        <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.button, { backgroundColor: colors.orange }]} onPress={save}>
          <Text style={styles.buttonText}>حفظ الرصيد الافتتاحي</Text>
        </Pressable>

        {kind === "accounts" && (
          <>
            <View
              style={[
                styles.summaryBox,
                {
                  backgroundColor: totalsSummary.balanced
                    ? colors.isDark ? "#064E3B" : "#ECFDF5"
                    : colors.isDark ? "#431407" : "#FFF7ED",
                  borderColor: totalsSummary.balanced ? colors.success : colors.orange,
                },
              ]}
            >
              <View style={styles.sumRow}>
                <Text style={[styles.sumLabel, { color: colors.text }]}>إجمالي المدين ({baseCode}):</Text>
                <Text style={[styles.sumVal, { color: colors.blue }]}>{fmt(totalsSummary.totalDebitBase)}</Text>
              </View>
              <View style={styles.sumRow}>
                <Text style={[styles.sumLabel, { color: colors.text }]}>إجمالي الدائن ({baseCode}):</Text>
                <Text style={[styles.sumVal, { color: colors.blue }]}>{fmt(totalsSummary.totalCreditBase)}</Text>
              </View>
              <View style={styles.sumRow}>
                <Text style={[styles.sumLabel, { color: colors.text }]}>الفرق:</Text>
                <Text style={[styles.sumVal, { color: totalsSummary.balanced ? colors.success : colors.orange }]}>
                  {totalsSummary.balanced ? "متوازن ✓" : `${fmt(Math.abs(totalsSummary.diff))} ${baseCode}`}
                </Text>
              </View>
              {postedInfo && (
                <Text style={{ fontSize: 11, color: colors.textMuted, textAlign: "right", marginTop: 4 }}>
                  آخر قيد افتتاحي مرحّل: {postedInfo.entryNo} ({fmt(postedInfo.totalDebit)} {baseCode})
                </Text>
              )}
              <Pressable
                android_ripple={{ color: "rgba(0,0,0,0.12)" }}
                style={[styles.postBtn, { backgroundColor: colors.navy }, posting && { opacity: 0.5 }]}
                onPress={handlePostOpeningJournal}
                disabled={posting}
              >
                <MaterialCommunityIcons name="check-decagram-outline" size={18} color="#FFFFFF" />
                <Text style={styles.postBtnText}>
                  {posting ? "جارٍ الترحيل..." : postedInfo ? "تحديث القيد الافتتاحي في الدفاتر" : "ترحيل القيد الافتتاحي للدفاتر"}
                </Text>
              </Pressable>
            </View>

            {accountBalances.length > 0 && (
              <>
                <Text style={[styles.sectionTitle, { color: colors.text }]}>الأرصدة المسجّلة ({accountBalances.length})</Text>
                <View style={{ gap: 8 }}>
                  {accountBalances.map((b) => (
                    <View key={b.id} style={[styles.savedRow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                      <View style={styles.savedActions}>
                        <Pressable
                          android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }}
                          onPress={() => setSelected(b.accountCode)}
                          style={{ padding: 6 }}
                        >
                          <MaterialCommunityIcons name="pencil-outline" size={18} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                        </Pressable>
                        <Pressable
                          android_ripple={{ color: "rgba(239,68,68,0.16)", borderless: true }}
                          onPress={() => deleteAccountOpening(b.accountCode, accNameByCode[b.accountCode] || b.accountCode)}
                          style={{ padding: 6 }}
                        >
                          <MaterialCommunityIcons name="trash-can-outline" size={18} color={colors.isDark ? "#F87171" : "#E57373"} />
                        </Pressable>
                      </View>
                      <View style={{ flex: 1, alignItems: "flex-end" }}>
                        <Text style={{ fontWeight: "700", fontSize: 13.5, color: colors.text, textAlign: "right" }}>
                          {accNameByCode[b.accountCode] || b.accountCode}
                        </Text>
                        <Text style={{ fontSize: 11, color: colors.textMuted, textAlign: "right", marginTop: 2 }}>
                          {b.accountCode} · {b.debit > 0 ? `مدين ${fmt(b.debit)}` : `دائن ${fmt(b.credit)}`} {b.currencyCode}
                        </Text>
                      </View>
                    </View>
                  ))}
                </View>
              </>
            )}
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scrollContainer: { paddingHorizontal: 10, paddingTop: 12, paddingBottom: 190 },
  back: { paddingVertical: 8, marginBottom: 6, alignSelf: "flex-start" },
  backText: { textAlign: "left", fontWeight: "700" },
  title: { fontSize: 21, marginBottom: 6, textAlign: "right", width: "100%", fontFamily: "IBMPlexSansArabic-Bold" },
  hint: { fontSize: 12, lineHeight: 18, marginBottom: 12, textAlign: "right", width: "100%" },
  sectionTitle: { fontSize: 15, fontFamily: "CodecBold", marginTop: 18, marginBottom: 8, textAlign: "right", width: "100%" },
  switchRow: { flexDirection: "row-reverse", gap: 8, marginBottom: 12 },
  switchItem: { flex: 1, borderWidth: 1, borderRadius: 10, padding: 11, alignItems: "center" },
  switchText: { fontWeight: "700", fontSize: 13 },
  label: { fontSize: 12, marginTop: 10, marginBottom: 4, textAlign: "right", width: "100%", fontWeight: "700" },
  input: { borderWidth: 1, borderRadius: 8, padding: 11, textAlign: "right", width: "100%", fontSize: 14 },
  optionsBox: { borderWidth: 1, borderRadius: 10, maxHeight: 200, overflow: "hidden" },
  option: { padding: 10, borderBottomWidth: 1 },
  optionText: { fontWeight: "700", textAlign: "right", fontSize: 13 },
  small: { fontSize: 11, textAlign: "right", marginTop: 2 },
  empty: { textAlign: "right", padding: 12, fontSize: 12 },
  chipRow: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8, marginTop: 4 },
  chip: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  button: { padding: 14, borderRadius: 10, marginTop: 16 },
  buttonText: { color: "#fff", fontWeight: "700", textAlign: "center", fontSize: 15 },
  summaryBox: { marginTop: 16, borderWidth: 1, borderRadius: 12, padding: 14 },
  sumRow: { flexDirection: "row-reverse", justifyContent: "space-between", paddingVertical: 3 },
  sumLabel: { fontSize: 13, fontWeight: "700" },
  sumVal: { fontSize: 13.5, fontWeight: "800" },
  postBtn: { marginTop: 12, paddingVertical: 12, borderRadius: 10, flexDirection: "row-reverse", justifyContent: "center", alignItems: "center", gap: 8 },
  postBtnText: { color: "#FFFFFF", fontWeight: "800", fontSize: 13.5 },
  savedRow: { borderWidth: 1, borderRadius: 10, padding: 11, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  savedActions: { flexDirection: "row", gap: 2, alignItems: "center" },
});
