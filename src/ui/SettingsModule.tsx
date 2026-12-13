import { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import BrandBanner from "./components/BrandBanner";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as ImagePicker from "expo-image-picker";
import * as FileSystem from "expo-file-system/legacy";
import { BANNER_IMAGE_KEY_1, BANNER_IMAGE_KEY_2 } from "./components/PromoCarousel";
import { COLORS } from "./theme";
import { clearSettingsCache } from "../utils/getSettings";
import { exportBackup, pickBackupFile, restoreBackup } from "../utils/backup";
import { previewPartyReconciliation, applyPartyReconciliation } from "../utils/reconcileBalances";
import { useTheme } from "./ThemeContext"; // 🚀 استدعاء مركز الألوان

const STORAGE_KEY = "flux_settings_v1";
type Tab = "company" | "invoices" | "reports" | "appearance";

type Settings = {
  companyNameAr: string; companyNameEn: string; companyPhone1: string; companyPhone2: string;
  companyEmail: string; companyWebsite: string; companyAddress: string; taxNumber: string; commercialRegister: string;
  invoiceHeaderTitle: string; invoiceFooterText: string; showLogo: boolean; showQR: boolean; showSignatures: boolean;
  signatureRight: string; signatureLeft: string;
  reportHeaderTitle: string; reportFooterText: string; reportShowLogo: boolean;
  darkMode: boolean;
  pinNavbar: boolean;
  lightBgColor: string;
};

const DEFAULT_SETTINGS: Settings = {
  companyNameAr: "فلوكس", companyNameEn: "Flux", companyPhone1: "", companyPhone2: "", companyEmail: "",
  companyWebsite: "", companyAddress: "", taxNumber: "", commercialRegister: "",
  invoiceHeaderTitle: "فاتورة", invoiceFooterText: "شكراً لتعاملكم معنا", showLogo: true, showQR: false,
  showSignatures: true, signatureRight: "توقيع المستلم", signatureLeft: "توقيع البائع",
  reportHeaderTitle: "فلوكس", reportFooterText: "نظام فلوكس المحاسبي", reportShowLogo: true,
  darkMode: false,
  pinNavbar: false,
  lightBgColor: "#FFFFFF",
};

export default function SettingsModule({ onBack }: { onBack?: () => void }) {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [activeTab, setActiveTab] = useState<Tab>("company");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const { reloadTheme } = useTheme(); // 🚀 جلب دالة تحديث الألوان

  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          setSettings({ ...DEFAULT_SETTINGS, ...parsed });
        }
      } catch (e) { console.log("Failed to load settings", e); } finally { setLoaded(true); }
    })();
  }, []);

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => { setSettings((prev) => ({ ...prev, [key]: value })); };

  
  

  
  

  
  const pickBanner = async (index: number) => {
    let result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [16, 9],
      quality: 0.8,
    });

    if (!result.canceled) {
      const dest = FileSystem.documentDirectory + `banner_${index}_${Date.now()}.jpg`;
      try {
        // نسخ الصورة إلى مجلد التطبيق الدائم
        await FileSystem.copyAsync({ from: result.assets[0].uri, to: dest });
        await AsyncStorage.setItem(index === 0 ? BANNER_IMAGE_KEY_1 : BANNER_IMAGE_KEY_2, dest);
        Alert.alert("نجاح", "تم حفظ صورة البانر بنجاح! اذهب للرئيسية لتشاهدها.");
      } catch (e) {
        Alert.alert("خطأ", "تعذر حفظ الصورة: " + String(e));
      }
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      clearSettingsCache();
      if (reloadTheme) reloadTheme(); // 🚀 تحديث ألوان التطبيق فوراً
      Alert.alert("تم الحفظ", "تم حفظ الإعدادات بنجاح");
    } catch (e) { Alert.alert("خطأ", "تعذر الحفظ: " + String(e)); } finally { setSaving(false); }
  };

  const handleExport = async () => {
    try {
      const result = await exportBackup();
      if (result.success) Alert.alert("تم التصدير", "تم إنشاء النسخة الاحتياطية ومشاركتها بنجاح");
      else if (result.error !== "تم الإلغاء") Alert.alert("خطأ", result.error || "تعذر التصدير");
    } catch (e) { Alert.alert("خطأ", String(e)); }
  };

  const handleReconcile = async () => {
    try {
      const diffs = await previewPartyReconciliation();
      if (diffs.length === 0) {
        Alert.alert("الأرصدة متطابقة ✅", "جميع أرصدة العملاء والموردين متطابقة بالفعل مع الفواتير والسندات.");
        return;
      }
      const sample = diffs
        .slice(0, 5)
        .map((d) => `• ${d.name}: ${d.oldBase.toFixed(2)} ← ${d.newBase.toFixed(2)}`)
        .join("\n");
      Alert.alert(
        "مطابقة وتوحيد الأرصدة",
        `تم العثور على فروقات في ${diffs.length} حساب (عملاء/موردين) نتيجة انفصال السندات عن الفواتير سابقاً.\n\nأمثلة:\n${sample}${diffs.length > 5 ? "\n..." : ""}\n\nيُفضّل تصدير نسخة احتياطية أولاً. هل تريد توحيد الأرصدة الآن؟`,
        [
          { text: "إلغاء", style: "cancel" },
          {
            text: "توحيد الآن",
            onPress: async () => {
              const res = await applyPartyReconciliation();
              Alert.alert("تم بنجاح ✅", `تمت مطابقة وتوحيد ${res.updatedCount} حساب بنجاح.`);
            },
          },
        ]
      );
    } catch (e) {
      Alert.alert("خطأ", String(e));
    }
  };

  const handleRestore = () => {
    Alert.alert("تحذير", "الاستعادة ستستبدل جميع البيانات الحالية بالبيانات الموجودة في الملف.\n\nهل أنت متأكد؟", [
      { text: "إلغاء", style: "cancel" },
      { text: "متابعة", style: "destructive", onPress: async () => {
          try {
            const picked = await pickBackupFile();
            if (!picked.success || !picked.backup) {
              if (picked.error !== "تم الإلغاء") Alert.alert("خطأ", picked.error || "تعذر قراءة الملف");
              return;
            }
            const result = await restoreBackup(picked.backup);
            if (result.success) Alert.alert("تمت الاستعادة", "تم استيراد " + result.restored + " سجلاً بنجاح.\n\n⚠️ يرجى إغلاق التطبيق وفتحه مرة أخرى لكي تظهر إعدادات الشركة وتليجرام.");
            else Alert.alert("خطأ", result.error || "تعذر الاستعادة");
          } catch (e) { Alert.alert("خطأ", String(e)); }
      }},
    ]);
  };

  const reset = () => {
    Alert.alert("إعادة تعيين", "هل تريد إرجاع كل الإعدادات للقيم الافتراضية؟", [
      { text: "إلغاء", style: "cancel" },
      { text: "إعادة تعيين", style: "destructive", onPress: async () => {
          setSettings(DEFAULT_SETTINGS);
          await AsyncStorage.removeItem(STORAGE_KEY);
          clearSettingsCache();
          if (reloadTheme) reloadTheme();
          Alert.alert("تم", "تم إرجاع الإعدادات الافتراضية");
      }},
    ]);
  };

  if (!loaded) return (<View style={styles.loadingWrap}><Text style={styles.loadingText}>جارٍ التحميل...</Text></View>);

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets={true}>
        
        {onBack && (<Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={styles.back} onPress={onBack}><Text style={styles.backText}>‹ العودة</Text></Pressable>)}

        <BrandBanner />
        <Text style={[styles.screenTitle, { marginTop: 15 }]}>إعدادات النظام</Text>
        <Text style={styles.hint}>تظهر هذه الإعدادات في ترويسة الفواتير والتقارير المطبوعة</Text>

        <View style={styles.tabs}>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.tab, activeTab === "company" && styles.tabActive]} onPress={() => setActiveTab("company")}>
            <Text style={[styles.tabText, activeTab === "company" && styles.tabTextActive]}>معلومات الشركة</Text>
          </Pressable>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.tab, activeTab === "invoices" && styles.tabActive]} onPress={() => setActiveTab("invoices")}>
            <Text style={[styles.tabText, activeTab === "invoices" && styles.tabTextActive]}>الفواتير</Text>
          </Pressable>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.tab, activeTab === "reports" && styles.tabActive]} onPress={() => setActiveTab("reports")}>
            <Text style={[styles.tabText, activeTab === "reports" && styles.tabTextActive]}>التقارير</Text>
          </Pressable>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.tab, activeTab === "appearance" && styles.tabActive]} onPress={() => setActiveTab("appearance")}>
            <Text style={[styles.tabText, activeTab === "appearance" && styles.tabTextActive]}>المظهر</Text>
          </Pressable>
        </View>

        {activeTab === "company" && (
          <View>
            <Text style={styles.sectionLabel}>الهوية</Text>
            <Field label="اسم الشركة (عربي)" value={settings.companyNameAr} onChange={(v: any) => update("companyNameAr", v)} placeholder="فلوكس" />
            <Field label="اسم الشركة (إنجليزي)" value={settings.companyNameEn} onChange={(v: any) => update("companyNameEn", v)} placeholder="Flux" />
            <Text style={styles.sectionLabel}>التواصل</Text>
            <Field label="الهاتف الأول" value={settings.companyPhone1} onChange={(v: any) => update("companyPhone1", v)} placeholder="+967 7xx xxx xxx" keyboardType="phone-pad" />
            <Field label="الهاتف الثاني" value={settings.companyPhone2} onChange={(v: any) => update("companyPhone2", v)} placeholder="+967 7xx xxx xxx" keyboardType="phone-pad" />
            <Field label="البريد الإلكتروني" value={settings.companyEmail} onChange={(v: any) => update("companyEmail", v)} placeholder="info@flux.com" keyboardType="email-address" />
            <Field label="الموقع الإلكتروني" value={settings.companyWebsite} onChange={(v: any) => update("companyWebsite", v)} placeholder="www.flux.com" />
            <Field label="العنوان" value={settings.companyAddress} onChange={(v: any) => update("companyAddress", v)} placeholder="صنعاء - شارع xxx" multiline />
            <Text style={styles.sectionLabel}>بيانات رسمية</Text>
            <Field label="الرقم الضريبي" value={settings.taxNumber} onChange={(v: any) => update("taxNumber", v)} placeholder="اختياري" />
            <Field label="السجل التجاري" value={settings.commercialRegister} onChange={(v: any) => update("commercialRegister", v)} placeholder="اختياري" />
            <Text style={styles.sectionLabel}>النسخ الاحتياطي</Text>
            <Text style={styles.backupHint}>احفظ نسخة من كل بياناتك في ملف واحد يمكن استعادته لاحقاً.</Text>
            <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={styles.backupBtn} onPress={handleExport}><Text style={styles.backupBtnText}>📤 تصدير نسخة احتياطية</Text></Pressable>
            <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={styles.restoreBtn} onPress={handleRestore}><Text style={styles.restoreBtnText}>📥 استعادة نسخة احتياطية</Text></Pressable>
            <Pressable onPress={handleReconcile} style={[styles.restoreBtn, { borderColor: COLORS.blue, marginTop: 10 }]}>
              <Text style={[styles.restoreBtnText, { color: COLORS.blue }]}>🔄 مطابقة وتوحيد أرصدة العملاء والموردين</Text>
            </Pressable>
          </View>
        )}

        {activeTab === "invoices" && (
          <View>
            <Text style={styles.sectionLabel}>الترويسة والتذييل</Text>
            <Field label="عنوان ترويسة الفاتورة" value={settings.invoiceHeaderTitle} onChange={(v: any) => update("invoiceHeaderTitle", v)} placeholder="فاتورة مبيعات" />
            <Field label="نص تذييل الفاتورة" value={settings.invoiceFooterText} onChange={(v: any) => update("invoiceFooterText", v)} placeholder="شكراً لتعاملكم معنا" multiline />
            <Text style={styles.sectionLabel}>عناصر مرئية</Text>
            <SwitchRow label="إظهار اللوجو في الفاتورة" value={settings.showLogo} onChange={(v: any) => update("showLogo", v)} />
            <SwitchRow label="إظهار رمز QR للتحقق" value={settings.showQR} onChange={(v: any) => update("showQR", v)} />
            <SwitchRow label="إظهار التوقيعات" value={settings.showSignatures} onChange={(v: any) => update("showSignatures", v)} />
            <Text style={styles.sectionLabel}>التوقيعات</Text>
            <Field label="نص التوقيع الأيمن" value={settings.signatureRight} onChange={(v: any) => update("signatureRight", v)} placeholder="توقيع المستلم" />
            <Field label="نص التوقيع الأيسر" value={settings.signatureLeft} onChange={(v: any) => update("signatureLeft", v)} placeholder="توقيع البائع" />
          </View>
        )}

        {activeTab === "reports" && (
          <View>
            <Text style={styles.sectionLabel}>الترويسة والتذييل</Text>
            <Field label="عنوان ترويسة التقرير" value={settings.reportHeaderTitle} onChange={(v: any) => update("reportHeaderTitle", v)} placeholder="فلوكس" />
            <Field label="نص تذييل التقرير" value={settings.reportFooterText} onChange={(v: any) => update("reportFooterText", v)} placeholder="نظام فلوكس المحاسبي" multiline />
            <Text style={styles.sectionLabel}>عناصر مرئية</Text>
            <SwitchRow label="إظهار اللوجو في التقرير" value={settings.reportShowLogo} onChange={(v: any) => update("reportShowLogo", v)} />
          </View>
        )}

        {activeTab === "appearance" && (
          <View>
            <Text style={styles.sectionLabel}>الوضع الليلي</Text>
            <SwitchRow label="تفعيل الوضع الليلي (Dark Mode)" value={settings.darkMode} onChange={(v: any) => update("darkMode", v)} />
            <SwitchRow label="تثبيت شريط التنقل (لا يختفي عند التمرير)" value={settings.pinNavbar} onChange={(v: any) => update("pinNavbar", v)} />

            
            <Text style={styles.sectionLabel}>إعلانات لوحة التحكم (البانر)</Text>
            <Text style={styles.backupHint}>اختر صورتين تظهران في أعلى الشاشة الرئيسية.</Text>
            <Pressable style={styles.backupBtn} onPress={() => pickBanner(0)}>
              <Text style={styles.backupBtnText}>🖼️ اختيار الصورة الأولى</Text>
            </Pressable>
            <Pressable style={[styles.backupBtn, { backgroundColor: COLORS.textMuted, marginTop: 8 }]} onPress={() => pickBanner(1)}>
              <Text style={styles.backupBtnText}>🖼️ اختيار الصورة الثانية</Text>
            </Pressable>

            <Text style={styles.sectionLabel}>لون الخلفية (الوضع النهاري)</Text>

            <Text style={styles.backupHint}>اختر اللون الذي يريح عينيك للاستخدام في النهار.</Text>
            <View style={{ flexDirection: "row-reverse", flexWrap: "wrap", gap: 12, marginTop: 10 }}>
              {[
                { color: "#FFFFFF", name: "أبيض" },
                { color: "#F8FAFC", name: "رمادي فاتح" },
                { color: "#E2E8F0", name: "رمادي أغمق" },
                { color: "#EFF6FF", name: "أزرق فاتح" },
                { color: "#F0FDF4", name: "أخضر فاتح" },
                { color: "#FDFBF7", name: "بيج دافئ" },
              ].map((item) => (
                <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={item.color} onPress={() => update("lightBgColor", item.color)} style={{ alignItems: "center", gap: 5 }}>
                  <View style={{ width: 50, height: 50, borderRadius: 25, backgroundColor: item.color, borderWidth: settings.lightBgColor === item.color ? 3 : 1, borderColor: settings.lightBgColor === item.color ? COLORS.blue : COLORS.border }} />
                  <Text style={{ fontSize: 10, color: COLORS.textMuted }}>{item.name}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        <View style={styles.buttons}>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.primary, saving && styles.disabled]} onPress={save} disabled={saving}>
            <Text style={styles.primaryText}>{saving ? "جارٍ الحفظ..." : "حفظ الإعدادات"}</Text>
          </Pressable>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={styles.secondary} onPress={reset}><Text style={styles.secondaryText}>إعادة تعيين</Text></Pressable>
        </View>

      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({ label, value, onChange, placeholder, keyboardType, multiline }: any) {
  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <TextInput style={[styles.input, multiline && styles.inputMultiline]} value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={COLORS.textMuted} keyboardType={keyboardType || "default"} textAlign="right" multiline={!!multiline} />
    </View>
  );
}

function SwitchRow({ label, value, onChange }: any) {
  return (
    <View style={styles.switchRow}>
      <Switch value={value} onValueChange={onChange} trackColor={{ false: "#CBD5E1", true: COLORS.orange }} thumbColor="#FFF" />
      <Text style={styles.switchLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  loadingWrap: { flex: 1, justifyContent: "center", alignItems: "center", padding: 40 },
  loadingText: { color: COLORS.textMuted, fontSize: 14 },
  scrollContent: { paddingBottom: 40, paddingHorizontal: 8 },
  back: { alignSelf: "flex-start", paddingVertical: 10 }, 
  backText: { color: COLORS.blue, fontWeight: "800", textAlign: "left", fontSize: 13 },
  screenTitle: { fontSize: 22, color: COLORS.text, marginBottom: 4, textAlign: "left", width: "100%", fontFamily: "CodecBold" },
  hint: { fontSize: 12, color: COLORS.textMuted, marginBottom: 14, lineHeight: 18, textAlign: "left", width: "100%" },
  tabs: { flexDirection: "row-reverse", gap: 6, marginBottom: 16, flexWrap: "wrap" },
  tab: { flex: 1, minWidth: 80, paddingVertical: 10, paddingHorizontal: 6, borderRadius: 10, borderWidth: 1.2, borderColor: COLORS.border, backgroundColor: COLORS.surface, alignItems: "center" },
  tabActive: { backgroundColor: COLORS.blue, borderColor: COLORS.blue },
  tabText: { fontSize: 12, color: COLORS.text, fontWeight: "700", textAlign: "center" },
  tabTextActive: { color: "#FFF", fontWeight: "800" },
  sectionLabel: { fontSize: 14, fontWeight: "800", color: COLORS.blue, textAlign: "left", marginTop: 18, marginBottom: 8 },
  label: { fontSize: 12, color: COLORS.textMuted, marginTop: 10, marginBottom: 5, fontWeight: "700", textAlign: "right", width: "100%" },
  input: { backgroundColor: COLORS.surface, borderWidth: 1.2, borderColor: COLORS.border, borderRadius: 12, padding: 12, fontSize: 14, color: COLORS.text, textAlign: "right", width: "100%" },
  inputMultiline: { minHeight: 70, textAlignVertical: "top" },
  switchRow: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", backgroundColor: COLORS.surface, borderWidth: 1.2, borderColor: COLORS.border, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 8 },
  switchLabel: { fontSize: 14, color: COLORS.text, fontWeight: "700", flex: 1, textAlign: "right", marginRight: 10 },
  backupHint: { fontSize: 12, color: COLORS.textMuted, textAlign: "right", marginBottom: 12, lineHeight: 18 },
  backupBtn: { backgroundColor: COLORS.blue, paddingVertical: 14, borderRadius: 12, alignItems: "center", marginBottom: 10 },
  backupBtnText: { color: "#FFF", fontWeight: "800", fontSize: 14 },
  restoreBtn: { backgroundColor: "#FFF", paddingVertical: 14, borderRadius: 12, alignItems: "center", borderWidth: 1.5, borderColor: COLORS.orange },
  restoreBtnText: { color: COLORS.orange, fontWeight: "800", fontSize: 14 },
  buttons: { marginTop: 24, gap: 10 },
  primary: { backgroundColor: COLORS.orange, paddingVertical: 16, borderRadius: 14, alignItems: "center", shadowColor: COLORS.orange, shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.3, shadowRadius: 14, elevation: 5 },
  primaryText: { color: "#FFF", fontWeight: "800", fontSize: 16 },
  secondary: { backgroundColor: COLORS.surface, borderWidth: 1.2, borderColor: COLORS.danger, paddingVertical: 13, borderRadius: 14, alignItems: "center" },
  secondaryText: { color: COLORS.danger, fontWeight: "800", fontSize: 14 },
  disabled: { opacity: 0.5 },
});
