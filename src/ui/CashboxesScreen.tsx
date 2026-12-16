import { printCashboxStatement } from "../utils/quickStatement";
import { useEffect, useMemo, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "./components/AutoGradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import BrandBanner from "./components/BrandBanner";
import { createCashbox, deleteCashbox, listCashboxes, updateCashbox } from "../sync/accounting";
import { sqlite } from "../db/local";
import { useTheme } from "./ThemeContext";

type Row = any;
type CashboxType = "main" | "sub" | "analytical";

const TYPES: { key: CashboxType; label: string; color: string }[] = [
  { key: "main", label: "صناديق رئيسية", color: "#0b806c" },
  { key: "sub", label: "صناديق فرعية", color: "#3b82f6" },
  { key: "analytical", label: "صناديق تحليلية", color: "#f59e0b" },
];

const TYPE_MAP: Record<string, CashboxType> = { main: "main", sub: "sub", analytical: "analytical" };

export default function CashboxesScreen({ onBack, isActive = true }: { onBack: () => void; isActive?: boolean }) {
  const { colors } = useTheme();
  const [rows, setRows] = useState<Row[]>([]);
  const [accounts, setAccounts] = useState<Row[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<CashboxType>("main");
  const [sarRate, setSarRate] = useState(140);

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [parentId, setParentId] = useState<string | null>(null);
  const [parentLabel, setParentLabel] = useState("");
  const [accountCode, setAccountCode] = useState("");
  const [accountLabel, setAccountLabel] = useState("");
  const [initialBalance, setInitialBalance] = useState("");
  const [currencyCode, setCurrencyCode] = useState<"YER" | "SAR">("YER");

  const [search, setSearch] = useState("");
  const [searchFocus, setSearchFocus] = useState(false);
  const [showParentPicker, setShowParentPicker] = useState(false);
  const [showAccountPicker, setShowAccountPicker] = useState(false);

  const load = async () => {
    try {
      const data = await listCashboxes();
      setRows(data || []);
      const accs: any = await sqlite.getAllAsync("SELECT a.code, a.name FROM accounts a WHERE a.account_type = 'asset' AND NOT EXISTS (SELECT 1 FROM accounts child WHERE child.parent_code = a.code) ORDER BY a.code");
      setAccounts(accs || []);
      const sar: any = await sqlite.getFirstAsync("SELECT exchange_rate FROM currencies WHERE code = 'SAR'");
      if (sar?.exchange_rate) setSarRate(Number(sar.exchange_rate) || 140);
    } catch (e) { Alert.alert("تعذر تحميل الصناديق", String(e)); }
  };

  useEffect(() => { if (isActive) void load(); }, [isActive]);

  // التجميع يبقى حسب العملة؛ لا يجوز جمع YER وSAR في رقم واحد.
  const getAggregatedBalances = (boxId: string, allRows: Row[], seen = new Set<string>()): Record<string, number> => {
    if (seen.has(boxId)) throw new Error("تم اكتشاف دورة في شجرة الصناديق");
    const nextSeen = new Set(seen); nextSeen.add(boxId);
    const box = allRows.find(r => r.id === boxId);
    if (!box) return {};
    const currency = String(box.currencyCode || "YER");
    if (box.cashboxType === 'analytical') return { [currency]: Number(box.balance || 0) };
    const children = allRows.filter(r => r.parentId === boxId);
    if (children.length === 0) return { [currency]: Number(box.balance || 0) };
    return children.reduce((totals, child) => {
      Object.entries(getAggregatedBalances(child.id, allRows, nextSeen)).forEach(([code, value]) => { totals[code] = (totals[code] || 0) + Number(value || 0); });
      return totals;
    }, {} as Record<string, number>);
  };

  const typeOf = (r: Row): CashboxType => TYPE_MAP[String(r.cashboxType ?? "")] ?? "main";
  const tabRows = useMemo(() => rows.filter((r) => typeOf(r) === activeTab), [rows, activeTab]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tabRows;
    return tabRows.filter((r) => `${r.code ?? ""} ${r.name ?? ""}`.toLowerCase().includes(q));
  }, [tabRows, search]);

  const filteredAccounts = useMemo(() => {
    if (!accountLabel.trim()) return accounts;
    const q = accountLabel.toLowerCase();
    return accounts.filter((a) => `${a.code ?? ""} ${a.name ?? ""}`.toLowerCase().includes(q));
  }, [accounts, accountLabel]);

  const counts = useMemo(() => {
    const c: Record<CashboxType, number> = { main: 0, sub: 0, analytical: 0 };
    rows.forEach((r) => { c[typeOf(r)]++; });
    return c;
  }, [rows]);

  const possibleParents = useMemo(() => {
    return rows.filter((r) => {
      if (r.id === editingId) return false;
      if (activeTab === "sub") return typeOf(r) === "main";
      if (activeTab === "analytical") return typeOf(r) !== "analytical";
      return false;
    }).filter((r) => String(r.currencyCode || "YER") === currencyCode);
  }, [rows, editingId, activeTab, currencyCode]);

  const nextCode = useMemo(() => {
    const prefix = activeTab === "main" ? "CB" : activeTab === "sub" ? "SB" : "AB";
    const nums = rows.filter((r) => String(r.code ?? "").startsWith(prefix)).map((r) => parseInt(String(r.code ?? "").replace(/\D/g, ""), 10)).filter((n) => !Number.isNaN(n));
    const next = nums.length ? Math.max(...nums) + 1 : 1;
    return `${prefix}-${String(next).padStart(3, "0")}`;
  }, [rows, activeTab]);

  const clearForm = () => {
    setEditingId(null); setCode(""); setName(""); setParentId(null); setParentLabel(""); setAccountCode(""); setAccountLabel(""); setInitialBalance(""); setCurrencyCode("YER"); setShowParentPicker(false); setShowAccountPicker(false);
  };

  const save = async () => {
    try {
      const trimmedCode = code.trim();
      const trimmedName = name.trim();
      if (!trimmedCode) return Alert.alert("تنبيه", "الرمز مطلوب");
      if (!trimmedName) return Alert.alert("تنبيه", "الاسم مطلوب");
      if (activeTab !== "main" && !parentId) return Alert.alert("تنبيه", "اختر الصندوق الأب");
      if (activeTab === "main" && parentId) return Alert.alert("تنبيه", "الصندوق الرئيسي لا يحتاج إلى أب");
      if (rows.some((r) => String(r.code ?? "").trim() === trimmedCode && r.id !== editingId)) return Alert.alert("تنبيه", "الرمز مستخدم مسبقاً");
      if (rows.some((r) => String(r.name ?? "").trim().toLowerCase() === trimmedName.toLowerCase() && r.id !== editingId)) return Alert.alert("تنبيه", "يوجد صندوق بهذا الاسم مسبقاً");
      const parent = parentId ? rows.find(r => r.id === parentId) : null;
      if (parent && String(parent.currencyCode || "YER") !== currencyCode) return Alert.alert("تنبيه", "عملة الصندوق يجب أن تطابق عملة الصندوق الأب");
      if (activeTab !== "analytical" && Number(initialBalance || 0) !== 0) return Alert.alert("تنبيه", "الرصيد الافتتاحي يُسجل للصندوق التحليلي فقط؛ استخدم الحركات للصناديق المجمعة");
      if (Number(initialBalance || 0) < 0) return Alert.alert("تنبيه", "الرصيد الافتتاحي لا يمكن أن يكون سالبًا");
      if (accountCode && !accounts.some(a => a.code === accountCode)) return Alert.alert("تنبيه", "اختر حساب أصول تفصيليًا من القائمة");

      const input: any = { code: trimmedCode, name: trimmedName, parentId: activeTab === "main" ? undefined : parentId, accountCode: accountCode || null, cashboxType: activeTab, balance: Number(initialBalance) || 0, currencyCode };

      if (editingId) await updateCashbox(editingId, input);
      else await createCashbox(input);

      await load(); const wasEdit = !!editingId; clearForm();
      Alert.alert("تم الحفظ", `تم ${wasEdit ? "تعديل" : "إضافة"} الصندوق`);
    } catch (e) { Alert.alert("تعذر الحفظ", String(e)); }
  };

  const edit = (r: Row) => {
    setEditingId(r.id); setCode(String(r.code ?? "")); setName(String(r.name ?? "")); setParentId(r.parentId ?? null); setParentLabel(rows.find((x) => x.id === r.parentId)?.name ?? ""); setAccountCode(r.accountCode ?? ""); setAccountLabel(accounts.find(a => a.code === r.accountCode)?.name ?? ""); setInitialBalance(String(r.balance ?? "")); setCurrencyCode(r.currencyCode === "SAR" ? "SAR" : "YER"); setActiveTab(typeOf(r));
  };

  const remove = (r: Row) => {
    if (rows.some((x) => x.parentId === r.id)) return Alert.alert("لا يمكن الحذف", "يوجد صناديق فرعية مرتبطة بهذا الصندوق. احذفها أولاً.");
    Alert.alert("تأكيد الحذف", `هل تريد حذف «${r.name}»؟`, [
      { text: "إلغاء", style: "cancel" },
      { text: "حذف", style: "destructive", onPress: async () => {
          try { await deleteCashbox(r.id); await load(); if (editingId === r.id) clearForm(); } catch (e) { Alert.alert("تعذر الحذف", String(e)); }
      }},
    ]);
  };

  const balanceColor = (bal: any) => { const n = Number(bal) || 0; return n > 0 ? "#0b806c" : n < 0 ? "#dc2626" : "#8494B0"; };
  const getParentName = (pid: string) => rows.find(r => r.id === pid)?.name || "";

  return (
    <KeyboardAvoidingView keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 80} style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scrollContainer}>
        <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={styles.back} onPress={onBack}>
          <Text style={[styles.backText, { color: colors.blue }]}>‹ العودة إلى الوحدات المحاسبية</Text>
        </Pressable>

        <BrandBanner />
        <Text style={[styles.screenTitle, { color: colors.text }]}>الصناديق</Text>
        <Text style={[styles.hint, { color: colors.textMuted }]}>الصناديق الرئيسية تحتوي الصناديق الفرعية، والتحليلية تُستخدم لإجراء العمليات المالية. الرصيد المعروض يعكس الحركات المسجلة.</Text>

        <View style={styles.tabs}>
          {TYPES.map((t) => {
            const active = activeTab === t.key;
            return (
              <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={t.key} onPress={() => { setActiveTab(t.key); clearForm(); }} style={[styles.tab, { borderColor: colors.border, backgroundColor: colors.surface }, active && { backgroundColor: t.color, borderColor: t.color }]}>
                <Text style={[styles.tabText, { color: colors.text }, active && { color: "#fff", fontWeight: "700" }]}>{t.label} ({counts[t.key]})</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={[styles.label, { color: colors.textMuted }]}>بحث</Text>
        <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={search} onChangeText={setSearch} onFocus={() => setSearchFocus(true)} onBlur={() => setTimeout(() => setSearchFocus(false), 200)} placeholder="ابحث بالرمز أو الاسم" placeholderTextColor={colors.textMuted} textAlign="right" />

        {searchFocus && search.trim().length > 0 && (
          <ScrollView style={[styles.suggestBox, { maxHeight: 200, backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">
            {filteredRows.length === 0 ? (
              <Text style={[styles.suggestEmpty, { color: colors.textMuted }]}>لا نتائج</Text>
            ) : (
              filteredRows.slice(0, 8).map((r) => (
                <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={r.id} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => { edit(r); setSearch(""); setSearchFocus(false); }}>
                  <Text style={[styles.suggestName, { color: colors.text }]}>{r.name}</Text>
                  <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>{r.code}</Text>
                </Pressable>
              ))
            )}
          </ScrollView>
        )}

        <Text style={[styles.sectionTitle, { color: colors.text }]}>{editingId ? "تعديل الصندوق" : "إضافة صندوق جديد"}</Text>

        <Text style={[styles.label, { color: colors.textMuted }]}>الرمز</Text>
        <View style={{ flexDirection: "row-reverse", gap: 8 }}>
          <TextInput style={[styles.input, { flex: 1, backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={code} onChangeText={setCode} placeholder={nextCode} placeholderTextColor={colors.textMuted} textAlign="right" editable={!editingId} />
          {!editingId && (
            <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.genBtn, { backgroundColor: colors.blue }]} onPress={() => setCode(nextCode)}>
              <Text style={{ color: "#FFF", fontSize: 12, fontWeight: "700" }}>توليد</Text>
            </Pressable>
          )}
        </View>

        <Text style={[styles.label, { color: colors.textMuted }]}>الاسم</Text>
        <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={name} onChangeText={setName} placeholder="مثال: الصندوق الرئيسي - الكاش" placeholderTextColor={colors.textMuted} textAlign="right" />

        {/* ربط الصندوق بالحساب */}
        <Text style={[styles.label, { color: colors.textMuted }]}>حساب الصندوق في الدليل المحاسبي</Text>
        <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={accountLabel} onChangeText={(t) => { setAccountLabel(t); setShowAccountPicker(true); }} onFocus={() => setShowAccountPicker(true)} onBlur={() => setTimeout(() => setShowAccountPicker(false), 300)} placeholder="ابحث عن الحساب..." placeholderTextColor={colors.textMuted} textAlign="right" />
        {showAccountPicker && (
          <ScrollView style={[styles.suggestBox, { maxHeight: 200, backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">
            {filteredAccounts.length === 0 ? (
              <Text style={[styles.suggestEmpty, { color: colors.textMuted }]}>لا توجد حسابات مطابقة</Text>
            ) : (
              filteredAccounts.map((a) => (
                <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={a.code} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => { setAccountCode(a.code); setAccountLabel(a.name); setShowAccountPicker(false); }}>
                  <Text style={[styles.suggestName, { color: colors.text }]}>{a.name}</Text>
                  <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>{a.code}</Text>
                </Pressable>
              ))
            )}
          </ScrollView>
        )}

        {activeTab !== "main" && (
          <>
            <Text style={[styles.label, { color: colors.textMuted }]}>الصندوق الأب</Text>
            <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.picker, { backgroundColor: colors.surface, borderColor: colors.border }]} onPress={() => setShowParentPicker((v) => !v)}>
              <Text style={[styles.pickerText, { color: colors.text }]}>{parentLabel || "اختر الصندوق الأب"}</Text>
              <Text style={[styles.pickerArrow, { color: colors.textMuted }]}>▼</Text>
            </Pressable>
            {showParentPicker && (
              <ScrollView style={[styles.suggestBox, { maxHeight: 200, backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">
                {possibleParents.length === 0 ? (
                  <Text style={[styles.suggestEmpty, { color: colors.textMuted }]}>لا توجد صناديق مناسبة كآباء</Text>
                ) : (
                  possibleParents.map((p) => (
                    <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={p.id} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => { setParentId(p.id); setParentLabel(p.name); setShowParentPicker(false); }}>
                      <Text style={[styles.suggestName, { color: colors.text }]}>{p.name}</Text>
                      <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>{p.code}</Text>
                    </Pressable>
                  ))
                )}
              </ScrollView>
            )}
          </>
        )}

        <Text style={[styles.label, { color: colors.textMuted }]}>العملة</Text>
        <View style={styles.currencyRow}>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.currencyBtn, { backgroundColor: colors.surface, borderColor: colors.border }, currencyCode === "YER" && styles.currencyBtnActive]} onPress={() => setCurrencyCode("YER")}>
            <Text style={[styles.currencyText, { color: colors.textMuted }, currencyCode === "YER" && styles.currencyTextActive]}>ريال يمني (YER)</Text>
          </Pressable>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.currencyBtn, { backgroundColor: colors.surface, borderColor: colors.border }, currencyCode === "SAR" && styles.currencyBtnActive]} onPress={() => setCurrencyCode("SAR")}>
            <Text style={[styles.currencyText, { color: colors.textMuted }, currencyCode === "SAR" && styles.currencyTextActive]}>ريال سعودي (SAR)</Text>
          </Pressable>
        </View>

        {activeTab === "analytical" ? <>
          <Text style={[styles.label, { color: colors.textMuted }]}>الرصيد الافتتاحي (اختياري)</Text>
          <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={initialBalance} onChangeText={setInitialBalance} placeholder="0" placeholderTextColor={colors.textMuted} keyboardType="decimal-pad" textAlign="right" />
        </> : <Text style={[styles.hint, { color: colors.textMuted }]}>الرصيد الافتتاحي للصناديق الرئيسية والفرعية يُحسب من الصناديق التابعة فقط.</Text>}

        <View style={styles.buttons}>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.primary, { backgroundColor: colors.orange }]} onPress={save}><Text style={styles.primaryText}>{editingId ? "حفظ التعديل" : "إضافة وحفظ"}</Text></Pressable>
          {editingId && (<Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.cancel, { borderColor: colors.border }]} onPress={clearForm}><Text style={[styles.cancelText, { color: colors.text }]}>إلغاء</Text></Pressable>)}
        </View>

        <Text style={[styles.sectionTitle, { color: colors.text }]}>{TYPES.find((t) => t.key === activeTab)?.label} ({tabRows.length})</Text>
        <View style={styles.list}>
          {filteredRows.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد صناديق في هذا التصنيف — ابدأ بالإضافة أدناه</Text>
          ) : (
            filteredRows.map((r) => {
              const balances = getAggregatedBalances(r.id, rows);
              return (
                <View key={r.id} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <View style={styles.rowActions}>
                    <Pressable
                      android_ripple={{ color: "rgba(37,99,235,0.16)", borderless: true }}
                      accessibilityLabel="طباعة كشف الصندوق"
                      onPress={() =>
                        void printCashboxStatement({
                          id: String(r.id),
                          name: String(r.name || ""),
                          code: r.code,
                          currencyCode: r.currencyCode || r.currency_code || "YER",
                          balance: Number(r.balance || 0),
                        })
                      }
                      style={({ pressed }) => [styles.editBtn, pressed && { opacity: 0.5 }]}
                    >
                      <MaterialCommunityIcons name="printer-outline" size={19} color={colors.isDark ? "#60A5FA" : "#1E40AF"} />
                    </Pressable>
                    <Pressable android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }} accessibilityLabel="تعديل" onPress={() => edit(r)} style={({ pressed }) => [styles.editBtn, pressed && { opacity: 0.5 }]}>
                      <MaterialCommunityIcons name="pencil-outline" size={19} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                    </Pressable>
                    <Pressable android_ripple={{ color: "rgba(239,68,68,0.16)", borderless: true }} accessibilityLabel="حذف" onPress={() => remove(r)} style={({ pressed }) => [styles.delBtn, pressed && { opacity: 0.5 }]}>
                      <MaterialCommunityIcons name="trash-can-outline" size={19} color={colors.isDark ? "#F87171" : "#E57373"} />
                    </Pressable>
                  </View>
                  <View style={styles.rowInfo}>
                    <Text style={[styles.rowName, { color: colors.text }]}>{r.name}</Text>
                    <Text style={[styles.rowMeta, { color: colors.textMuted }]}>{r.code} {r.parentId ? `• تابع لـ: ${getParentName(r.parentId)}` : ""}</Text>
                    {r.accountCode ? <Text style={{ fontSize: 10, color: colors.blue, textAlign: "right", marginTop: 2 }}>الحساب المرتبط: {accounts.find(a => a.code === r.accountCode)?.name || r.accountCode}</Text> : null}
                    {Object.entries(balances).map(([currency, value]) => {
                      const numeric = Number(value || 0);
                      const equivalent = currency === "SAR" ? numeric * sarRate : numeric / sarRate;
                      const target = currency === "SAR" ? "YER" : "SAR";
                      return <View key={currency}><Text style={[styles.rowBalance, { color: balanceColor(numeric) }]}>الرصيد المجمع: {numeric.toFixed(2)} {currency}</Text><Text style={[styles.rowEquivalent, { color: colors.textMuted }]}>قيمة تقريبية: {equivalent.toFixed(2)} {target} بسعر {sarRate}</Text></View>;
                    })}
                  </View>
                </View>
              );
            })
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scrollContainer: { backgroundColor: "transparent", paddingHorizontal: 8, paddingTop: 16, paddingBottom: 190 },
  back: { paddingVertical: 10, alignSelf: "flex-start", marginBottom: 8 },
  backText: { textAlign: "left", fontWeight: "700" },
  screenTitle: { fontSize: 21, marginBottom: 6, textAlign: "left", width: "100%", fontFamily: "IBMPlexSansArabic-Bold" },
  hint: { fontSize: 12, marginBottom: 12, lineHeight: 18, textAlign: "left", width: "100%" },
  tabs: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 6, marginBottom: 10 },
  tab: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  tabText: { fontSize: 12 },
  sectionTitle: { fontSize: 16, marginTop: 16, marginBottom: 8, textAlign: "left", width: "100%", fontFamily: "CodecBold" },
  label: { fontSize: 12, marginTop: 8, marginBottom: 4, textAlign: "right", width: "100%" },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 14, textAlign: "right", width: "100%" },
  genBtn: { justifyContent: "center", alignItems: "center", paddingHorizontal: 12, borderRadius: 8 },
  picker: { borderWidth: 1, borderRadius: 8, padding: 12, flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center" },
  pickerText: { textAlign: "right", flex: 1, fontSize: 14 },
  pickerArrow: { fontSize: 12, marginLeft: 8 },
  list: { gap: 8, marginTop: 4 },
  empty: { textAlign: "right", fontSize: 12, padding: 10 },
  row: { borderWidth: 1, borderRadius: 10, padding: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  rowInfo: { flex: 1, alignItems: "flex-end", paddingRight: 10 },
  rowName: { fontWeight: "700", fontSize: 14, textAlign: "right", width: "100%" },
  rowMeta: { fontSize: 11, marginTop: 3, textAlign: "right" },
  rowBalance: { fontSize: 13, marginTop: 3, textAlign: "right", fontWeight: "700" },
  rowEquivalent: { fontSize: 11, marginTop: 2, textAlign: "right", fontWeight: "600" },
  rowActions: { flexDirection: "row", gap: 2, alignItems: "center" },
  editBtn: { padding: 8, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: "transparent" },
  delBtn: { padding: 8, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: "transparent" },
  suggestBox: { marginTop: 4, borderWidth: 1, borderRadius: 8, overflow: "hidden", maxHeight: 200 },
  suggestItem: { padding: 10, borderBottomWidth: 1 },
  suggestName: { fontWeight: "700", textAlign: "right", fontSize: 13 },
  suggestMeta: { fontSize: 11, textAlign: "right", marginTop: 2 },
  suggestEmpty: { padding: 10, textAlign: "right", fontSize: 12 },
  buttons: { flexDirection: "row-reverse", gap: 8, marginTop: 16 },
  primary: { padding: 14, borderRadius: 10, flex: 1 },
  primaryText: { color: "#fff", fontWeight: "700", textAlign: "center" },
  cancel: { borderWidth: 1, padding: 13, borderRadius: 10 },
  cancelText: { textAlign: "center" },
  currencyRow: { flexDirection: "row-reverse", gap: 8, marginBottom: 8 },
  currencyBtn: { flex: 1, padding: 12, borderWidth: 1, borderRadius: 8, alignItems: "center" },
  currencyBtnActive: { backgroundColor: "#EFF6FF", borderColor: "#3b82f6" },
  currencyText: { fontWeight: "600", fontSize: 13 },
  currencyTextActive: { color: "#1D4ED8", fontWeight: "800" },
});
