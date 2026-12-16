import { useEffect, useState } from "react";
import { Alert, Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { Pressable } from "./components/AutoGradient";
import BrandBanner from "./components/BrandBanner";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as ImagePicker from "expo-image-picker";
import * as FileSystem from "expo-file-system/legacy";
import { BANNER_IMAGE_KEY_1, BANNER_IMAGE_KEY_2 } from "./components/PromoCarousel";
import {
  AppSettings,
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  clearSettingsCache,
} from "../utils/getSettings";
import { getCustomLogoUri, getLogoBase64, resetCustomLogo, saveCustomLogo } from "../utils/logoBase64";
import { hasPin, setNewPin, verifyPin } from "./LockScreen";
import { exportBackup, pickBackupFile, restoreBackup } from "../utils/backup";
import { previewPartyReconciliation, applyPartyReconciliation } from "../utils/reconcileBalances";
import { useTheme } from "./ThemeContext";

type Tab = "company" | "invoices" | "reports" | "appearance";

export default function SettingsModule({ onBack }: { onBack?: () => void }) {
  const { colors, reloadTheme } = useTheme();
  const dangerColor = (colors as any).danger || "#DC2626";
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [activeTab, setActiveTab] = useState<Tab>("company");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [logoUri, setLogoUri] = useState<string | null>(null);
  const [logoPreviewUri, setLogoPreviewUri] = useState<string | null>(null);
  const [currentPinInput, setCurrentPinInput] = useState("");
  const [newPinInput, setNewPinInput] = useState("");
  const [confirmPinInput, setConfirmPinInput] = useState("");
  const [changingPin, setChangingPin] = useState(false);

  const loadAll = async () => {
    try {
      const [raw, savedLogo, resolvedLogo] = await Promise.all([
        AsyncStorage.getItem(SETTINGS_STORAGE_KEY),
        getCustomLogoUri(),
        getLogoBase64(),
      ]);
      setSettings(raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS });
      setLogoUri(savedLogo);
      setLogoPreviewUri(savedLogo || resolvedLogo);
      setDirty(false);
    } catch (e) {
      console.log("Failed to load settings", e);
    } finally {
      setLoaded(true);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
  };

  const pickLogo = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"] as any,
      allowsEditing: true,
      quality: 0.85,
    });
    if (!result.canceled && result.assets?.[0]?.uri) {
      try {
        const dest = await saveCustomLogo(result.assets[0].uri);
        setLogoUri(dest);
        setLogoPreviewUri(dest);
        Alert.alert("تم التحديث", "تم حفظ شعار الشركة الجديد وسيظهر في الفواتير والتقارير.");
      } catch (e) {
        Alert.alert("خطأ", "تعذر حفظ الشعار: " + String(e));
      }
    }
  };

  const handleResetLogo = () => {
    Alert.alert("إرجاع الشعار الافتراضي", "هل تريد حذف الشعار المخصص والعودة لشعار فلوكس الافتراضي؟", [
      { text: "إلغاء", style: "cancel" },
      {
        text: "إرجاع",
        style: "destructive",
        onPress: async () => {
          await resetCustomLogo();
          setLogoUri(null);
          setLogoPreviewUri(await getLogoBase64());
          Alert.alert("تم", "تم إرجاع الشعار الافتراضي.");
        },
      },
    ]);
  };

  const pickBanner = async (index: number) => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"] as any,
      allowsEditing: true,
      aspect: [16, 9],
      quality: 0.8,
    });
    if (!result.canceled && result.assets?.[0]?.uri) {
      const key = index === 0 ? BANNER_IMAGE_KEY_1 : BANNER_IMAGE_KEY_2;
      const dest = `${FileSystem.documentDirectory}banner_${index}_${Date.now()}.jpg`;
      try {
        const oldUri = await AsyncStorage.getItem(key);
        await FileSystem.copyAsync({ from: result.assets[0].uri, to: dest });
        await AsyncStorage.setItem(key, dest);
        if (oldUri && oldUri !== dest) {
          FileSystem.deleteAsync(oldUri, { idempotent: true }).catch(() => {});
        }
        Alert.alert("نجاح", "تم حفظ صورة البانر بنجاح! اذهب للرئيسية لتشاهدها.");
      } catch (e) {
        Alert.alert("خطأ", "تعذر حفظ الصورة: " + String(e));
      }
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await AsyncStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
      clearSettingsCache();
      if (reloadTheme) await reloadTheme();
      setDirty(false);
      Alert.alert("تم الحفظ", "تم حفظ الإعدادات وتطبيقها بنجاح");
    } catch (e) {
      Alert.alert("خطأ", "تعذر الحفظ: " + String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    try {
      const result = await exportBackup();
      if (result.success) Alert.alert("تم التصدير", "تم إنشاء النسخة الاحتياطية ومشاركتها بنجاح");
      else if (result.error !== "تم الإلغاء") Alert.alert("خطأ", result.error || "تعذر التصدير");
    } catch (e) {
      Alert.alert("خطأ", String(e));
    }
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
        `تم العثور على فروقات في ${diffs.length} حساب.\n\nأمثلة:\n${sample}${diffs.length > 5 ? "\n..." : ""}\n\nيُفضّل تصدير نسخة احتياطية أولاً. هل تريد توحيد الأرصدة الآن؟`,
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
      {
        text: "متابعة",
        style: "destructive",
        onPress: async () => {
          try {
            const picked = await pickBackupFile();
            if (!picked.success || !picked.backup) {
              if (picked.error !== "تم الإلغاء") Alert.alert("خطأ", picked.error || "تعذر قراءة الملف");
              return;
            }
            const result = await restoreBackup(picked.backup);
            if (result.success) {
              clearSettingsCache();
              await loadAll();
              if (reloadTheme) await reloadTheme();
              Alert.alert("تمت الاستعادة", `تم استيراد ${result.restored} سجلاً وتحديث الإعدادات بنجاح.`);
            } else {
              Alert.alert("خطأ", result.error || "تعذر الاستعادة");
            }
          } catch (e) {
            Alert.alert("خطأ", String(e));
          }
        },
      },
    ]);
  };

  const handleChangePin = async () => {
    const cleanNew = newPinInput.trim();
    const cleanConfirm = confirmPinInput.trim();
    if (!/^\d{4}$/.test(cleanNew)) {
      return Alert.alert("تنبيه", "رمز القفل الجديد يجب أن يتكون من 4 أرقام فقط");
    }
    if (cleanNew !== cleanConfirm) {
      return Alert.alert("تنبيه", "رمز القفل الجديد وتأكيده غير متطابقين");
    }
    setChangingPin(true);
    try {
      const exists = await hasPin();
      if (exists) {
        const ok = await verifyPin(currentPinInput.trim());
        if (!ok) {
          Alert.alert("خطأ", "رمز القفل الحالي غير صحيح");
          return;
        }
      }
      await setNewPin(cleanNew);
      setCurrentPinInput("");
      setNewPinInput("");
      setConfirmPinInput("");
      Alert.alert("تم التحديث ✅", "تم تغيير رمز القفل وحفظه مشفّراً بنجاح.");
    } catch (e) {
      Alert.alert("خطأ", String(e));
    } finally {
      setChangingPin(false);
    }
  };

  const reset = () => {
    Alert.alert("إعادة تعيين", "هل تريد إرجاع كل الإعدادات للقيم الافتراضية؟", [
      { text: "إلغاء", style: "cancel" },
      {
        text: "إعادة تعيين",
        style: "destructive",
        onPress: async () => {
          setSettings({ ...DEFAULT_SETTINGS });
          await AsyncStorage.removeItem(SETTINGS_STORAGE_KEY);
          clearSettingsCache();
          if (reloadTheme) await reloadTheme();
          setDirty(false);
          Alert.alert("تم", "تم إرجاع الإعدادات الافتراضية");
        },
      },
    ]);
  };

  if (!loaded) {
    return (
      <View style={styles.loadingWrap}>
        <Text style={[styles.loadingText, { color: colors.textMuted }]}>جارٍ التحميل...</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 80} style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets={true}>
        {onBack && (
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={styles.back} onPress={onBack}>
            <Text style={[styles.backText, { color: colors.blue }]}>‹ العودة</Text>
          </Pressable>
        )}

        <BrandBanner />
        <Text style={[styles.screenTitle, { color: colors.text, marginTop: 15 }]}>إعدادات النظام</Text>
        <Text style={[styles.hint, { color: colors.textMuted }]}>تظهر هذه الإعدادات في ترويسة الفواتير والتقارير المطبوعة</Text>

        <View style={styles.tabs}>
          {([
            ["company", "معلومات الشركة"],
            ["invoices", "الفواتير"],
            ["reports", "التقارير"],
            ["appearance", "المظهر"],
          ] as const).map(([key, label]) => {
            const active = activeTab === key;
            return (
              <Pressable
                key={key}
                android_ripple={{ color: "rgba(0,0,0,0.1)" }}
                style={[
                  styles.tab,
                  {
                    backgroundColor: active ? colors.blue : colors.surface,
                    borderColor: active ? colors.blue : colors.border,
                  },
                ]}
                onPress={() => setActiveTab(key)}
              >
                <Text style={[styles.tabText, { color: active ? "#FFF" : colors.text }, active && styles.tabTextActive]}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {activeTab === "company" && (
          <View>
            <Text style={[styles.sectionLabel, { color: colors.blue }]}>الهوية والشعار</Text>
            <Field colors={colors} label="اسم الشركة (عربي)" value={settings.companyNameAr} onChange={(v: string) => update("companyNameAr", v)} placeholder="فلوكس" />
            <Field colors={colors} label="اسم الشركة (إنجليزي)" value={settings.companyNameEn} onChange={(v: string) => update("companyNameEn", v)} placeholder="Flux" />
            <Field colors={colors} label="وصف الشركة / النشاط (يظهر في ترويسة الفاتورة والتقارير)" value={settings.companyDescription} onChange={(v: string) => update("companyDescription", v)} placeholder="مثال: حلول النظافة العصرية ومواد التنظيف" />

            <View style={[styles.logoCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <View style={styles.logoInfo}>
                <Text style={[styles.logoTitle, { color: colors.text }]}>شعار الشركة (اللوجو)</Text>
                <Text style={[styles.logoSub, { color: colors.textMuted }]}>
                  {logoUri ? "شعار مخصص مفعّل للفواتير والتقارير" : "يُستخدم الشعار الافتراضي حالياً"}
                </Text>
                <View style={styles.logoBtns}>
                  <Pressable style={[styles.smallBtn, { backgroundColor: colors.blue }]} onPress={pickLogo}>
                    <Text style={styles.smallBtnText}>تغيير الشعار</Text>
                  </Pressable>
                  {logoUri && (
                    <Pressable style={[styles.smallBtn, { backgroundColor: "transparent", borderWidth: 1, borderColor: dangerColor }]} onPress={handleResetLogo}>
                      <Text style={[styles.smallBtnText, { color: dangerColor }]}>إرجاع الافتراضي</Text>
                    </Pressable>
                  )}
                </View>
              </View>
              {logoPreviewUri ? <Image source={{ uri: logoPreviewUri }} style={[styles.logoPreview, { borderColor: colors.border }]} resizeMode="contain" /> : null}
            </View>

            <Text style={[styles.sectionLabel, { color: colors.blue }]}>التواصل</Text>
            <Field colors={colors} label="الهاتف الأول" value={settings.companyPhone1} onChange={(v: string) => update("companyPhone1", v)} placeholder="+967 7xx xxx xxx" keyboardType="phone-pad" />
            <Field colors={colors} label="الهاتف الثاني" value={settings.companyPhone2} onChange={(v: string) => update("companyPhone2", v)} placeholder="+967 7xx xxx xxx" keyboardType="phone-pad" />
            <Field colors={colors} label="البريد الإلكتروني" value={settings.companyEmail} onChange={(v: string) => update("companyEmail", v)} placeholder="info@flux.com" keyboardType="email-address" />
            <Field colors={colors} label="الموقع الإلكتروني" value={settings.companyWebsite} onChange={(v: string) => update("companyWebsite", v)} placeholder="www.flux.com" />
            <Field colors={colors} label="العنوان" value={settings.companyAddress} onChange={(v: string) => update("companyAddress", v)} placeholder="صنعاء - شارع xxx" multiline />

            <Text style={[styles.sectionLabel, { color: colors.blue }]}>بيانات رسمية</Text>
            <Field colors={colors} label="الرقم الضريبي" value={settings.taxNumber} onChange={(v: string) => update("taxNumber", v)} placeholder="اختياري" />
            <Field colors={colors} label="السجل التجاري" value={settings.commercialRegister} onChange={(v: string) => update("commercialRegister", v)} placeholder="اختياري" />

            <Text style={[styles.sectionLabel, { color: colors.blue }]}>النسخ الاحتياطي والصيانة</Text>
            <Text style={[styles.backupHint, { color: colors.textMuted }]}>احفظ نسخة من كل بياناتك في ملف واحد يمكن استعادته لاحقاً.</Text>
            <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.backupBtn, { backgroundColor: colors.blue }]} onPress={handleExport}>
              <Text style={styles.backupBtnText}>📤 تصدير نسخة احتياطية</Text>
            </Pressable>
            <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.restoreBtn, { backgroundColor: colors.surface, borderColor: colors.orange }]} onPress={handleRestore}>
              <Text style={[styles.restoreBtnText, { color: colors.orange }]}>📥 استعادة نسخة احتياطية</Text>
            </Pressable>
            <Pressable onPress={handleReconcile} style={[styles.restoreBtn, { backgroundColor: colors.surface, borderColor: colors.blue, marginTop: 10 }]}>
              <Text style={[styles.restoreBtnText, { color: colors.blue }]}>🔄 مطابقة وتوحيد أرصدة العملاء والموردين</Text>
            </Pressable>
          </View>
        )}

        {activeTab === "invoices" && (
          <View>
            <Text style={[styles.sectionLabel, { color: colors.blue }]}>الترويسة والتذييل</Text>
            <Field colors={colors} label="عنوان ترويسة فاتورة المبيعات" value={settings.invoiceHeaderTitle} onChange={(v: string) => update("invoiceHeaderTitle", v)} placeholder="فاتورة مبيعات (اتركه فارغاً للافتراضي)" />
            <Field colors={colors} label="عنوان ترويسة فاتورة المشتريات" value={settings.purchaseInvoiceHeaderTitle || ""} onChange={(v: string) => update("purchaseInvoiceHeaderTitle", v)} placeholder="فاتورة مشتريات (اتركه فارغاً للافتراضي)" />
            <Field colors={colors} label="نص تذييل الفاتورة" value={settings.invoiceFooterText} onChange={(v: string) => update("invoiceFooterText", v)} placeholder="شكراً لتعاملكم معنا" multiline />
            <Text style={[styles.sectionLabel, { color: colors.blue }]}>عناصر مرئية</Text>
            <SwitchRow colors={colors} label="إظهار اللوجو في الفاتورة" value={settings.showLogo} onChange={(v: boolean) => update("showLogo", v)} />
            <SwitchRow colors={colors} label="إظهار رمز QR للتحقق" value={settings.showQR} onChange={(v: boolean) => update("showQR", v)} />
            <SwitchRow colors={colors} label="إظهار التوقيعات" value={settings.showSignatures} onChange={(v: boolean) => update("showSignatures", v)} />
            <Text style={[styles.sectionLabel, { color: colors.blue }]}>التوقيعات</Text>
            <Field colors={colors} label="نص التوقيع الأيمن (الختم / المسؤول)" value={settings.signatureRight} onChange={(v: string) => update("signatureRight", v)} placeholder="ختم الشركة وتوقيع المسؤول" />
            <Field colors={colors} label="نص التوقيع الأيسر (المستلم)" value={settings.signatureLeft} onChange={(v: string) => update("signatureLeft", v)} placeholder="توقيع المستلم" />
          </View>
        )}

        {activeTab === "reports" && (
          <View>
            <Text style={[styles.sectionLabel, { color: colors.blue }]}>الترويسة والتذييل</Text>
            <Field colors={colors} label="عنوان ترويسة التقرير" value={settings.reportHeaderTitle} onChange={(v: string) => update("reportHeaderTitle", v)} placeholder="فلوكس" />
            <Field colors={colors} label="نص تذييل التقرير" value={settings.reportFooterText} onChange={(v: string) => update("reportFooterText", v)} placeholder="نظام فلوكس المحاسبي" multiline />
            <Text style={[styles.sectionLabel, { color: colors.blue }]}>عناصر مرئية</Text>
            <SwitchRow colors={colors} label="إظهار اللوجو في التقرير" value={settings.reportShowLogo} onChange={(v: boolean) => update("reportShowLogo", v)} />
          </View>
        )}

        {activeTab === "appearance" && (
          <View>
            <Text style={[styles.sectionLabel, { color: colors.blue }]}>الوضع الليلي والتنقل</Text>
            <SwitchRow colors={colors} label="تفعيل الوضع الليلي (Dark Mode)" value={settings.darkMode} onChange={(v: boolean) => update("darkMode", v)} />
            <SwitchRow colors={colors} label="تثبيت شريط التنقل (لا يختفي عند التمرير)" value={settings.pinNavbar} onChange={(v: boolean) => update("pinNavbar", v)} />

            <Text style={[styles.sectionLabel, { color: colors.blue }]}>إعلانات لوحة التحكم (البانر)</Text>
            <Text style={[styles.backupHint, { color: colors.textMuted }]}>اختر صورتين تظهران في أعلى الشاشة الرئيسية.</Text>
            <Pressable style={[styles.backupBtn, { backgroundColor: colors.blue }]} onPress={() => pickBanner(0)}>
              <Text style={styles.backupBtnText}>🖼️ اختيار الصورة الأولى</Text>
            </Pressable>
            <Pressable style={[styles.backupBtn, { backgroundColor: colors.textMuted, marginTop: 8 }]} onPress={() => pickBanner(1)}>
              <Text style={styles.backupBtnText}>🖼️ اختيار الصورة الثانية</Text>
            </Pressable>

            <Text style={[styles.sectionLabel, { color: colors.blue }]}>الأمان — تغيير رمز القفل (PIN)</Text>
            <View style={[styles.logoCard, { flexDirection: "column", alignItems: "stretch", backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Text style={[styles.backupHint, { color: colors.textMuted, marginBottom: 4 }]}>يُحفظ الرمز مشفّراً داخل SecureStore على جهازك.</Text>
              <TextInput
                style={[styles.input, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text, marginBottom: 8 }]}
                value={currentPinInput}
                onChangeText={setCurrentPinInput}
                placeholder="رمز القفل الحالي (4 أرقام)"
                placeholderTextColor={colors.textMuted}
                keyboardType="number-pad"
                maxLength={4}
                secureTextEntry
                textAlign="right"
              />
              <TextInput
                style={[styles.input, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text, marginBottom: 8 }]}
                value={newPinInput}
                onChangeText={setNewPinInput}
                placeholder="رمز القفل الجديد (4 أرقام)"
                placeholderTextColor={colors.textMuted}
                keyboardType="number-pad"
                maxLength={4}
                secureTextEntry
                textAlign="right"
              />
              <TextInput
                style={[styles.input, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text, marginBottom: 10 }]}
                value={confirmPinInput}
                onChangeText={setConfirmPinInput}
                placeholder="تأكيد رمز القفل الجديد"
                placeholderTextColor={colors.textMuted}
                keyboardType="number-pad"
                maxLength={4}
                secureTextEntry
                textAlign="right"
              />
              <Pressable
                android_ripple={{ color: "rgba(0,0,0,0.1)" }}
                style={[styles.backupBtn, { backgroundColor: colors.navy, marginBottom: 0 }, changingPin && styles.disabled]}
                onPress={handleChangePin}
                disabled={changingPin}
              >
                <Text style={styles.backupBtnText}>{changingPin ? "جارٍ التحديث..." : "🔐 تحديث رمز القفل"}</Text>
              </Pressable>
            </View>

            <Text style={[styles.sectionLabel, { color: colors.blue }]}>لون الخلفية (الوضع النهاري)</Text>
            <Text style={[styles.backupHint, { color: colors.textMuted }]}>اختر اللون الذي يريح عينيك للاستخدام في النهار ثم اضغط حفظ.</Text>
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
                  <View style={{ width: 50, height: 50, borderRadius: 25, backgroundColor: item.color, borderWidth: settings.lightBgColor === item.color ? 3 : 1, borderColor: settings.lightBgColor === item.color ? colors.blue : colors.border }} />
                  <Text style={{ fontSize: 10, color: colors.textMuted }}>{item.name}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        <View style={styles.buttons}>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.primary, { backgroundColor: colors.orange, shadowColor: colors.orange }, saving && styles.disabled]} onPress={save} disabled={saving}>
            <Text style={styles.primaryText}>{saving ? "جارٍ الحفظ..." : dirty ? "حفظ الإعدادات • تغييرات غير محفوظة" : "حفظ الإعدادات"}</Text>
          </Pressable>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.secondary, { backgroundColor: colors.surface, borderColor: dangerColor }]} onPress={reset}>
            <Text style={[styles.secondaryText, { color: dangerColor }]}>إعادة تعيين</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({ colors, label, value, onChange, placeholder, keyboardType, multiline }: any) {
  return (
    <View>
      <Text style={[styles.label, { color: colors.textMuted }]}>{label}</Text>
      <TextInput
        style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }, multiline && styles.inputMultiline]}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        keyboardType={keyboardType || "default"}
        textAlign="right"
        multiline={!!multiline}
      />
    </View>
  );
}

function SwitchRow({ colors, label, value, onChange }: any) {
  return (
    <View style={[styles.switchRow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Switch value={value} onValueChange={onChange} trackColor={{ false: "#CBD5E1", true: colors.orange }} thumbColor="#FFF" />
      <Text style={[styles.switchLabel, { color: colors.text }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  loadingWrap: { flex: 1, justifyContent: "center", alignItems: "center", padding: 40 },
  loadingText: { fontSize: 14 },
  scrollContent: { paddingBottom: 190, paddingHorizontal: 8 },
  back: { alignSelf: "flex-end", paddingVertical: 10 },
  backText: { fontWeight: "800", textAlign: "right", fontSize: 13 },
  screenTitle: { fontSize: 22, marginBottom: 4, textAlign: "right", width: "100%", fontFamily: "IBMPlexSansArabic-Bold" },
  hint: { fontSize: 12, marginBottom: 14, lineHeight: 18, textAlign: "right", width: "100%" },
  tabs: { flexDirection: "row-reverse", gap: 6, marginBottom: 16, flexWrap: "wrap" },
  tab: { flex: 1, minWidth: 80, paddingVertical: 10, paddingHorizontal: 6, borderRadius: 10, borderWidth: 1.2, alignItems: "center" },
  tabText: { fontSize: 12, fontWeight: "700", textAlign: "center" },
  tabTextActive: { fontWeight: "800" },
  sectionLabel: { fontSize: 14, fontWeight: "800", textAlign: "right", marginTop: 18, marginBottom: 8 },
  label: { fontSize: 12, marginTop: 10, marginBottom: 5, fontWeight: "700", textAlign: "right", width: "100%" },
  input: { borderWidth: 1.2, borderRadius: 12, padding: 12, fontSize: 14, textAlign: "right", width: "100%" },
  inputMultiline: { minHeight: 70, textAlignVertical: "top" },
  logoCard: { marginTop: 12, borderWidth: 1.2, borderRadius: 12, padding: 12, flexDirection: "row-reverse", alignItems: "center", gap: 12 },
  logoInfo: { flex: 1, alignItems: "flex-end" },
  logoTitle: { fontSize: 14, fontWeight: "800", textAlign: "right" },
  logoSub: { fontSize: 11, marginTop: 2, textAlign: "right" },
  logoBtns: { flexDirection: "row-reverse", gap: 8, marginTop: 10, flexWrap: "wrap" },
  smallBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 },
  smallBtnText: { color: "#FFF", fontSize: 12, fontWeight: "800" },
  logoPreview: { width: 64, height: 64, borderRadius: 10, borderWidth: 1, backgroundColor: "#FFF" },
  switchRow: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", borderWidth: 1.2, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 8 },
  switchLabel: { fontSize: 14, fontWeight: "700", flex: 1, textAlign: "right", marginRight: 10 },
  backupHint: { fontSize: 12, textAlign: "right", marginBottom: 12, lineHeight: 18 },
  backupBtn: { paddingVertical: 14, borderRadius: 12, alignItems: "center", marginBottom: 10 },
  backupBtnText: { color: "#FFF", fontWeight: "800", fontSize: 14 },
  restoreBtn: { paddingVertical: 14, borderRadius: 12, alignItems: "center", borderWidth: 1.5 },
  restoreBtnText: { fontWeight: "800", fontSize: 14 },
  buttons: { marginTop: 24, gap: 10 },
  primary: { paddingVertical: 16, borderRadius: 14, alignItems: "center", shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.3, shadowRadius: 14, elevation: 5 },
  primaryText: { color: "#FFF", fontWeight: "800", fontSize: 16 },
  secondary: { borderWidth: 1.2, paddingVertical: 13, borderRadius: 14, alignItems: "center" },
  secondaryText: { fontWeight: "800", fontSize: 14 },
  disabled: { opacity: 0.5 },
});
