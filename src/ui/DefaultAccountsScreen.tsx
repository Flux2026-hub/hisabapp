import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "./components/AutoGradient";
import BrandBanner from "./components/BrandBanner";
import { getDefaultAccounts, saveDefaultAccounts, listAccounts } from "../sync/accounting";
import { useTheme } from "./ThemeContext";

type Account = { code: string; name: string; accountType?: string; account_type?: string; parentCode?: string | null; parent_code?: string | null };
type FieldKey =
  | "rawInventoryAccount"
  | "finishedInventoryAccount"
  | "inventoryAccount"
  | "purchaseAccount"
  | "purchaseReturnAccount"
  | "salesRevenueAccount"
  | "salesReturnAccount"
  | "cogsAccount"
  | "commissionAccount"
  | "customerAccount"
  | "supplierAccount";
type Field = { key: FieldKey; title: string; allowed: string[]; allowParent?: boolean };

const FIELDS: Field[] = [
  { key: "rawInventoryAccount", title: "حساب مخزون المواد الخام / تحت التشغيل (الإنتاج)", allowed: ["asset"] },
  { key: "finishedInventoryAccount", title: "حساب مخزون الإنتاج التام (الإنتاج والمبيعات)", allowed: ["asset"] },
  { key: "inventoryAccount", title: "حساب المخزون العام (احتياطي)", allowed: ["asset"] },
  { key: "purchaseAccount", title: "حساب المشتريات", allowed: ["asset", "expense"] },
  { key: "purchaseReturnAccount", title: "حساب مردودات المشتريات", allowed: ["asset", "expense", "revenue"] },
  { key: "salesRevenueAccount", title: "حساب إيرادات المبيعات", allowed: ["revenue"] },
  { key: "salesReturnAccount", title: "حساب مردودات المبيعات", allowed: ["revenue", "expense"] },
  { key: "cogsAccount", title: "حساب تكلفة المبيعات (COGS)", allowed: ["expense"] },
  { key: "commissionAccount", title: "حساب عمولات المناديب", allowed: ["expense"] },
  { key: "customerAccount", title: "حساب العملاء", allowed: ["asset"], allowParent: true },
  { key: "supplierAccount", title: "حساب الموردين", allowed: ["liability"], allowParent: true },
];

const EMPTY_MAP: Record<FieldKey, string> = {
  rawInventoryAccount: "",
  finishedInventoryAccount: "",
  inventoryAccount: "",
  purchaseAccount: "",
  purchaseReturnAccount: "",
  salesRevenueAccount: "",
  salesReturnAccount: "",
  cogsAccount: "",
  commissionAccount: "",
  customerAccount: "",
  supplierAccount: "",
};

export default function DefaultAccountsScreen({ onBack, isActive = true }: { onBack: () => void; isActive?: boolean }) {
  const { colors } = useTheme();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [values, setValues] = useState<Record<FieldKey, string>>({ ...EMPTY_MAP });
  const [labels, setLabels] = useState<Record<FieldKey, string>>({ ...EMPTY_MAP });
  const [saving, setSaving] = useState(false);
  const [showPicker, setShowPicker] = useState<FieldKey | null>(null);
  const [searchText, setSearchText] = useState("");

  const parentCodes = useMemo(() => {
    const set = new Set<string>();
    for (const acc of accounts) {
      const p = acc.parentCode ?? acc.parent_code;
      if (p) set.add(String(p));
    }
    return set;
  }, [accounts]);

  const load = async () => {
    try {
      const accs = (await listAccounts()) as Account[];
      setAccounts(accs || []);
      const defaults: any = await getDefaultAccounts();
      const nextValues = { ...EMPTY_MAP };
      const nextLabels = { ...EMPTY_MAP };
      for (const field of FIELDS) {
        const code = String(defaults?.[field.key] || "");
        nextValues[field.key] = code;
        nextLabels[field.key] = accs.find((a) => String(a.code) === code)?.name || "";
      }
      setValues(nextValues);
      setLabels(nextLabels);
    } catch {
      Alert.alert("خطأ", "تعذر تحميل الحسابات");
    }
  };

  const loadedOnceRef = useRef(false);

  useEffect(() => {
    if (!isActive) return;
    if (!loadedOnceRef.current) {
      loadedOnceRef.current = true;
      void load();
    } else {
      listAccounts()
        .then((accs) => setAccounts((accs as Account[]) || []))
        .catch(() => {});
    }
  }, [isActive]);

  const save = async () => {
    const missing = FIELDS.filter((field) => !values[field.key]).map((field) => field.title);
    if (missing.length) {
      Alert.alert("إعدادات ناقصة", `يرجى تحديد الحسابات التالية:\n${missing.join("\n")}`);
      return;
    }
    setSaving(true);
    try {
      await saveDefaultAccounts(values);
      Alert.alert("نجاح", "تم حفظ وربط الحسابات الافتراضية بالدليل بنجاح");
    } catch (e) {
      Alert.alert("تعذر الحفظ", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const renderPicker = (field: Field) => {
    const isShowing = showPicker === field.key;
    const query = searchText.trim().toLowerCase();
    const filtered = accounts.filter((account) => {
      const type = account.accountType || account.account_type || "";
      const isParent = parentCodes.has(String(account.code));
      if (isParent && !field.allowParent) return false;
      const textMatch = !query || `${account.code} ${account.name}`.toLowerCase().includes(query);
      return textMatch && field.allowed.includes(type);
    });
    return (
      <View key={field.key} style={{ marginBottom: 15 }}>
        <Text style={[styles.label, { color: colors.textMuted }]}>{field.title}</Text>
        <TextInput
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
          value={isShowing ? searchText : (labels[field.key] ? `${labels[field.key]} (${values[field.key]})` : "")}
          onChangeText={(text) => { setSearchText(text); setShowPicker(field.key); }}
          onFocus={() => { setSearchText(""); setShowPicker(field.key); }}
          onBlur={() => setTimeout(() => setShowPicker(null), 200)}
          placeholder="ابحث عن حساب تفصيلي..."
          placeholderTextColor={colors.textMuted}
          textAlign="right"
        />
        {isShowing && (
          <ScrollView style={[styles.suggestBox, { backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">
            {filtered.length === 0 ? (
              <Text style={[styles.suggestEmpty, { color: colors.textMuted }]}>لا توجد حسابات تفصيلية مناسبة</Text>
            ) : filtered.map((account) => (
              <Pressable key={account.code} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => {
                setValues((current) => ({ ...current, [field.key]: account.code }));
                setLabels((current) => ({ ...current, [field.key]: account.name }));
                setShowPicker(null);
                setSearchText("");
              }}>
                <Text style={[styles.suggestName, { color: colors.text }]}>{account.name}</Text>
                <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>{account.code}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </View>
    );
  };

  return (
    <KeyboardAvoidingView keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 80} style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView contentContainerStyle={styles.scrollContainer} keyboardShouldPersistTaps="handled">
        <Pressable style={styles.back} onPress={onBack}><Text style={[styles.backText, { color: colors.blue }]}>‹ العودة إلى الوحدات المحاسبية</Text></Pressable>
        <BrandBanner />
        <Text style={[styles.screenTitle, { color: colors.text }]}>الحسابات الافتراضية</Text>
        <Text style={[styles.hint, { color: colors.textMuted }]}>اربط كل وظيفة محاسبية بحساب تفصيلي موجود في دليل الحسابات لضمان توازن المشتريات والإنتاج والمبيعات.</Text>
        {FIELDS.map(renderPicker)}
        <Pressable style={[styles.primary, { backgroundColor: colors.orange }]} onPress={save} disabled={saving}>
          <Text style={styles.primaryText}>{saving ? "جارٍ التحقق والحفظ..." : "حفظ الربط"}</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scrollContainer: { backgroundColor: "transparent", paddingHorizontal: 16, paddingTop: 20, paddingBottom: 190 },
  back: { paddingVertical: 10, alignSelf: "flex-start", marginBottom: 8 },
  backText: { textAlign: "left", fontWeight: "700" },
  screenTitle: { fontSize: 22, marginBottom: 6, textAlign: "left", width: "100%", fontFamily: "IBMPlexSansArabic-Bold" },
  hint: { fontSize: 12, marginBottom: 20, lineHeight: 18, textAlign: "left", width: "100%" },
  label: { fontSize: 12, marginBottom: 5, fontWeight: "700", textAlign: "right", width: "100%" },
  input: { borderWidth: 1.2, borderRadius: 12, padding: 13, fontSize: 14, fontWeight: "600", textAlign: "right", width: "100%" },
  primary: { paddingVertical: 16, borderRadius: 14, alignItems: "center", marginTop: 22, elevation: 5 },
  primaryText: { color: "#FFFFFF", fontWeight: "800", fontSize: 16 },
  suggestBox: { marginTop: 6, borderWidth: 1.2, borderRadius: 12, overflow: "hidden", maxHeight: 200 },
  suggestItem: { padding: 12, borderBottomWidth: 1 },
  suggestName: { fontWeight: "700", textAlign: "right", fontSize: 13 },
  suggestMeta: { fontSize: 11, textAlign: "right", marginTop: 2 },
  suggestEmpty: { padding: 12, textAlign: "right", fontSize: 12 },
});
