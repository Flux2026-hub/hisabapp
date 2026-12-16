import { printPartyStatement } from "../utils/quickStatement";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "./components/AutoGradient";
import * as Contacts from 'expo-contacts/legacy';
import { MaterialCommunityIcons } from "@expo/vector-icons";
import BrandBanner from "./components/BrandBanner";
import {
  createCustomer, createSupplier, deleteCustomer, deleteSupplier,
  listCustomers, listSuppliers, updateCustomer, updateSupplier,
  listAccounts,
} from "../sync/accounting";
import { sqlite } from "../db/local";
import { useTheme } from "./ThemeContext";
import { useToast } from "./ToastContext";
import { sendPartyBalanceViaWhatsApp } from "../utils/whatsapp";
import { computeAllPartyCurrencyBalances } from "../utils/partyBalances";

type Kind = "customers" | "suppliers";
type Row = any;

const CONFIG: Record<Kind, any> = {
  customers: { singular: "العميل", plural: "العملاء", list: listCustomers, create: createCustomer, update: updateCustomer, remove: deleteCustomer },
  suppliers: { singular: "المورد", plural: "الموردون", list: listSuppliers, create: createSupplier, update: updateSupplier, remove: deleteSupplier },
};

export default function CustomersScreen({ kind, onBack, initialPartyId, targetNonce, isActive = true }: { kind: Kind; onBack: () => void; initialPartyId?: string | null; targetNonce?: number; isActive?: boolean }) {
  const { colors } = useTheme();
  const { showToast } = useToast();
  const cfg = CONFIG[kind];
  const [rows, setRows] = useState<Row[]>([]);
  const [accounts, setAccounts] = useState<Row[]>([]);
  const [currencyBalancesByParty, setCurrencyBalancesByParty] = useState<Record<string, Record<string, number>>>({});
  const [baseCode, setBaseCode] = useState("YER");
  const [editingId, setEditingId] = useState<string | null>(null);

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [accountCode, setAccountCode] = useState("");
  const [accountLabel, setAccountLabel] = useState("");

  const [search, setSearch] = useState("");
  const [searchFocus, setSearchFocus] = useState(false);
  const [showCodeSuggest, setShowCodeSuggest] = useState(false);
  const [showNameSuggest, setShowNameSuggest] = useState(false);
  const [showAccountPicker, setShowAccountPicker] = useState(false);

  const load = async () => {
    try {
      const [data, accs, curSummary] = await Promise.all([
        cfg.list(),
        listAccounts(),
        computeAllPartyCurrencyBalances(kind === "customers" ? "customer" : "supplier"),
      ]);
      setRows(data || []);
      setAccounts(accs || []);
      setCurrencyBalancesByParty(curSummary.byParty);
      setBaseCode(curSummary.baseCode);
    } catch (e) { Alert.alert("تعذر تحميل البيانات", String(e)); }
  };

  const lastAppliedNonceRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    clearForm();
    setSearch("");
    void load();
  }, [kind]);

  useEffect(() => {
    if (isActive) void load();
  }, [isActive]);

  useEffect(() => {
    if (!initialPartyId || rows.length === 0) return;
    if (targetNonce !== undefined && lastAppliedNonceRef.current === targetNonce) return;
    const found = rows.find((r) => String(r.id) === String(initialPartyId));
    if (found) {
      lastAppliedNonceRef.current = targetNonce;
      edit(found);
    }
  }, [initialPartyId, targetNonce, rows.length]);

  const nextCode = useMemo(() => {
    let maxNum = 0;
    rows.forEach((r) => {
      const codeStr = String(r.code ?? "");
      const numStr = codeStr.replace(/\D/g, "");
      if (numStr) {
        const num = parseInt(numStr, 10);
        if (!isNaN(num) && num > maxNum) maxNum = num;
      }
    });
    const prefix = kind === "suppliers" ? "SUP" : "CUS";
    return `${prefix}-${String(maxNum + 1).padStart(3, "0")}`;
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => `${r.code ?? ""} ${r.name ?? ""} ${r.phone ?? ""}`.toLowerCase().includes(q));
  }, [rows, search]);

  const filteredAccounts = useMemo(() => {
    if (!accountLabel.trim()) return accounts;
    const q = accountLabel.toLowerCase();
    return accounts.filter((a) => `${a.code ?? ""} ${a.name ?? ""}`.toLowerCase().includes(q));
  }, [accounts, accountLabel]);

  const nameSuggestions = useMemo(() => {
    const q = name.trim().toLowerCase();
    if (!q) return [];
    return rows.filter((r) => String(r.name ?? "").toLowerCase().includes(q)).slice(0, 6);
  }, [rows, name]);

  const clearForm = () => {
    setEditingId(null); setCode(""); setName(""); setPhone(""); setAccountCode(""); setAccountLabel(""); setShowCodeSuggest(false); setShowNameSuggest(false); setShowAccountPicker(false);
  };

  const cleanPhone = (raw: string) => raw.replace(/[^\d+]/g, "");
  const onPhoneChange = (text: string) => setPhone(cleanPhone(text));

  const pickContact = async () => {
    try {
      const { status } = await Contacts.requestPermissionsAsync();
      if (status === 'granted') {
        const contact = await Contacts.presentContactPickerAsync();
        if (contact && contact.phoneNumbers && contact.phoneNumbers.length > 0) {
          setPhone(cleanPhone(contact.phoneNumbers[0].number || ""));
        }
      } else {
        Alert.alert("تنبيه", "تم رفض صلاحية الوصول لجهات الاتصال.");
      }
    } catch (e: any) {
      Alert.alert("خطأ في جهات الاتصال", String(e.message || e));
    }
  };

  const applySuggestedCode = () => { setCode(nextCode); setShowCodeSuggest(false); };

  const save = async () => {
    try {
      const trimmedName = name.trim();
      const trimmedCode = code.trim();
      const trimmedPhone = phone.trim();

      if (!trimmedCode) return Alert.alert("تنبيه", "الرمز مطلوب");
      if (!trimmedName) return Alert.alert("تنبيه", "الاسم مطلوب");
      if (rows.some((r) => String(r.code ?? "").trim() === trimmedCode && r.id !== editingId)) return Alert.alert("تنبيه", "الرمز مستخدم");
      if (rows.some((r) => String(r.name ?? "").trim().toLowerCase() === trimmedName.toLowerCase() && r.id !== editingId)) return Alert.alert("تنبيه", `يوجد ${cfg.singular} بهذا الاسم مسبقًا`);

      const input: any = { code: trimmedCode, name: trimmedName, phone: trimmedPhone, accountCode: accountCode || null };

      if (editingId) await cfg.update(editingId, input);
      else await cfg.create(input);

      await load();
      const wasEdit = !!editingId;
      clearForm();
      showToast(`تم ${wasEdit ? "تعديل" : "إضافة"} ${cfg.singular}`, "success");
    } catch (e) { Alert.alert("تعذر الحفظ", String(e)); }
  };

  const edit = (r: Row) => {
    setEditingId(r.id); setCode(String(r.code ?? "")); setName(String(r.name ?? ""));
    setPhone(String(r.phone ?? ""));
    setAccountCode(r.accountCode ?? "");
    setAccountLabel(accounts.find((a) => a.code === r.accountCode)?.name ?? "");
  };

  const remove = (r: Row) => {
    Alert.alert("تأكيد الحذف", `هل تريد حذف «${r.name}»؟`, [
      { text: "إلغاء", style: "cancel" },
      { text: "حذف", style: "destructive", onPress: async () => {
          try {
            await cfg.remove(r.id);
            await load();
            if (editingId === r.id) clearForm();
            showToast("تم الحذف بنجاح", "success");
          } catch (e) { Alert.alert("تعذر الحذف", String(e)); }
      }},
    ]);
  };

  const balanceColor = (bal: any) => { const n = Number(bal) || 0; return n > 0 ? "#0b806c" : n < 0 ? "#dc2626" : "#8494B0"; };

  return (
    <KeyboardAvoidingView keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 80} style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scrollContainer}>

        <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={styles.back} onPress={onBack}>
          <Text style={[styles.backText, { color: colors.blue }]}>‹ العودة إلى الوحدات المحاسبية</Text>
        </Pressable>

        <BrandBanner />
        <Text style={[styles.screenTitle, { marginTop: 15, color: colors.text }]}>{cfg.plural}</Text>

        <Text style={[styles.label, { color: colors.textMuted }]}>بحث</Text>
        <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={search} onChangeText={setSearch} onFocus={() => setSearchFocus(true)} onBlur={() => setTimeout(() => setSearchFocus(false), 200)} placeholder="ابحث بالرمز أو الاسم أو الهاتف" placeholderTextColor={colors.textMuted} textAlign="right" />

        {searchFocus && search.trim().length > 0 && (
          <ScrollView style={[styles.suggestBox, { maxHeight: 200, backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">
            {filteredRows.length === 0 ? (
              <Text style={[styles.suggestEmpty, { color: colors.textMuted }]}>لا نتائج</Text>
            ) : (
              filteredRows.slice(0, 8).map((r) => (
                <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={r.id} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => { edit(r); setSearch(""); setSearchFocus(false); }}>
                  <Text style={[styles.suggestName, { color: colors.text }]}>{r.name}</Text>
                  <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>{r.code ?? ""} · {r.phone ?? ""}</Text>
                </Pressable>
              ))
            )}
          </ScrollView>
        )}

        <Text style={[styles.sectionTitle, { color: colors.text }]}>{editingId ? `تعديل ${cfg.singular}` : `إضافة ${cfg.singular}`}</Text>

        <Text style={[styles.label, { color: colors.textMuted }]}>الرمز</Text>
        <View style={{ flexDirection: "row-reverse", gap: 8 }}>
          <TextInput style={[styles.input, { flex: 1, backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={code} onChangeText={setCode} onFocus={() => !editingId && setShowCodeSuggest(true)} onBlur={() => setTimeout(() => setShowCodeSuggest(false), 300)} placeholder={nextCode} placeholderTextColor={colors.textMuted} textAlign="right" editable={!editingId} />
          {!editingId && (
            <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.genBtn, { backgroundColor: colors.blue }]} onPress={() => { setCode(nextCode); setShowCodeSuggest(false); }}>
              <Text style={{ color: "#FFF", fontSize: 12, fontWeight: "700" }}>توليد</Text>
            </Pressable>
          )}
        </View>

        {showCodeSuggest && !editingId && (
          <ScrollView style={[styles.suggestBox, { maxHeight: 200, backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">
            <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={applySuggestedCode}>
              <Text style={[styles.suggestName, { color: colors.text }]}>{nextCode}</Text>
              <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>اضغط لاعتماد الرمز التالي</Text>
            </Pressable>
          </ScrollView>
        )}

        <Text style={[styles.label, { color: colors.textMuted }]}>الاسم</Text>
        <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={name} onChangeText={setName} onFocus={() => setShowNameSuggest(true)} onBlur={() => setTimeout(() => setShowNameSuggest(false), 300)} placeholder={`اسم ${cfg.singular}`} placeholderTextColor={colors.textMuted} textAlign="right" />

        {showNameSuggest && nameSuggestions.length > 0 && (
          <ScrollView style={[styles.suggestBox, { maxHeight: 200, backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">
            {nameSuggestions.map((r) => (
              <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={r.id} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => { setName(r.name); setShowNameSuggest(false); }}>
                <Text style={[styles.suggestName, { color: colors.text }]}>{r.name}</Text>
                <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>{r.code ?? ""}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}

        <Text style={[styles.label, { color: colors.textMuted }]}>الهاتف</Text>
        <View style={styles.phoneRow}>
          <TextInput style={[styles.input, { flex: 1, backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={phone} onChangeText={onPhoneChange} placeholder="رقم الهاتف (اختياري)" placeholderTextColor={colors.textMuted} keyboardType="phone-pad" textAlign="right" />
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.contactBtn, { backgroundColor: colors.surface, borderColor: colors.border }]} onPress={pickContact}>
            <MaterialCommunityIcons name="contacts" size={24} color={colors.blue} />
          </Pressable>
        </View>

        <Text style={[styles.label, { color: colors.textMuted }]}>الحساب المحاسبي المرتبط</Text>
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

        <View style={styles.buttons}>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.primary, { backgroundColor: colors.orange }]} onPress={save}>
            <Text style={styles.primaryText}>{editingId ? "حفظ التعديل" : "إضافة وحفظ"}</Text>
          </Pressable>
          {editingId && (
            <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.cancel, { borderColor: colors.border }]} onPress={clearForm}><Text style={[styles.cancelText, { color: colors.text }]}>إلغاء</Text></Pressable>
          )}
        </View>

        <Text style={[styles.sectionTitle, { color: colors.text }]}>استعراض {cfg.plural} ({rows.length})</Text>
        <View style={styles.list}>
          {filteredRows.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد سجلات</Text>
          ) : (
            filteredRows.map((r) => {
              const balYer = Number(r.balanceYer || r.balance_yer || 0);
              const balSar = Number(r.balanceSar || r.balance_sar || 0);
              const dynMap = currencyBalancesByParty[String(r.id)] || {};
              const dynEntries = Object.entries(dynMap).filter(([, v]) => Math.abs(Number(v)) >= 0.005);
              const displayEntries: Array<[string, number]> =
                dynEntries.length > 0
                  ? dynEntries
                  : [
                      ["YER", balYer],
                      ...(Math.abs(balSar) >= 0.005 ? [["SAR", balSar] as [string, number]] : []),
                    ];
              return (
                <View key={r.id} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <View style={styles.rowActions}>
                    <Pressable
                      android_ripple={{ color: "rgba(37,99,235,0.16)", borderless: true }}
                      accessibilityLabel="طباعة كشف الحساب"
                      onPress={() =>
                        void printPartyStatement(kind === "customers" ? "customer" : "supplier", {
                          id: String(r.id),
                          name: String(r.name || ""),
                          code: r.code,
                          phone: r.phone,
                          balance: Number(r.balance || 0),
                        })
                      }
                      style={({ pressed }) => [styles.editBtn, pressed && { opacity: 0.5 }]}
                    >
                      <MaterialCommunityIcons name="printer-outline" size={19} color={colors.isDark ? "#60A5FA" : "#1E40AF"} />
                    </Pressable>
                    <Pressable
                      android_ripple={{ color: "rgba(22,163,74,0.16)", borderless: true }}
                      accessibilityLabel="إرسال الرصيد عبر واتساب"
                      onPress={() =>
                        void sendPartyBalanceViaWhatsApp({
                          kind: kind === "customers" ? "customer" : "supplier",
                          name: String(r.name || ""),
                          phone: r.phone,
                          yer: balYer,
                          sar: balSar,
                          base: Number(r.balance || 0),
                          baseCode,
                          currencyBalances: dynMap,
                        })
                      }
                      style={({ pressed }) => [styles.editBtn, pressed && { opacity: 0.5 }]}
                    >
                      <MaterialCommunityIcons name="whatsapp" size={19} color={colors.isDark ? "#4ADE80" : "#16A34A"} />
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
                    <Text style={[styles.rowMeta, { color: colors.textMuted }]}>{r.code ?? ""} · {r.phone || "—"}</Text>
                    {r.accountCode ? <Text style={{ fontSize: 10, color: colors.blue, textAlign: "right", marginTop: 2 }}>الحساب: {accounts.find(a => a.code === r.accountCode)?.name || r.accountCode}</Text> : null}
                    {displayEntries.map(([cur, val], idx) => (
                      <Text key={cur} style={{ fontSize: 13, color: balanceColor(val), fontWeight: "800", textAlign: "right", marginTop: idx === 0 ? 4 : 2 }}>
                        {Number(val).toFixed(2)} {cur}
                      </Text>
                    ))}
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
  screenTitle: { fontSize: 21, marginBottom: 12, textAlign: "left", width: "100%", fontFamily: "IBMPlexSansArabic-Bold" },
  sectionTitle: { fontSize: 16, marginTop: 16, marginBottom: 8, textAlign: "left", width: "100%", fontFamily: "CodecBold" },
  label: { fontSize: 12, marginTop: 8, marginBottom: 4, textAlign: "right", width: "100%" },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 14, textAlign: "right", width: "100%" },
  genBtn: { justifyContent: "center", alignItems: "center", paddingHorizontal: 12, borderRadius: 8 },
  phoneRow: { flexDirection: "row-reverse", gap: 8, alignItems: "center" },
  contactBtn: { padding: 10, borderRadius: 8, borderWidth: 1 },
  list: { gap: 8, marginTop: 4 },
  empty: { textAlign: "right", fontSize: 12, padding: 10 },
  row: { borderWidth: 1, borderRadius: 12, padding: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  rowInfo: { flex: 1, alignItems: "flex-end", paddingRight: 10 },
  rowName: { fontWeight: "700", fontSize: 14, textAlign: "right", width: "100%" },
  rowMeta: { fontSize: 11, marginTop: 3, textAlign: "right" },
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
});
