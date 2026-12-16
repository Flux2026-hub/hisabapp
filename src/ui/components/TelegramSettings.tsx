import React, { useState, useEffect } from "react";
import { View, Text, TextInput, Alert, StyleSheet, ActivityIndicator } from "react-native";
import { TouchableOpacity, Pressable } from "./AutoGradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { saveTelegramSettings, getTelegramSettings, sendTelegramMessage } from "../../utils/telegram";
import {
  getEnvGeminiApiKey,
  getStoredGeminiApiKey,
  saveGeminiApiKey,
  testGeminiApiKey,
} from "../../utils/geminiKey";
import { useTheme } from "../ThemeContext";
import GradientButton from "./GradientButton";

export default function TelegramSettings() {
  const { colors } = useTheme();
  const [tgToken, setTgToken] = useState("");
  const [tgChatId, setTgChatId] = useState("");
  const [geminiKey, setGeminiKey] = useState("");
  const [hasEnvKey, setHasEnvKey] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isTestingGemini, setIsTestingGemini] = useState(false);

  useEffect(() => {
    setHasEnvKey(Boolean(getEnvGeminiApiKey()));
    getTelegramSettings().then((data) => {
      if (data.token) setTgToken(data.token);
      if (data.chatId) setTgChatId(data.chatId);
    });
    getStoredGeminiApiKey().then((savedKey) => {
      if (savedKey) setGeminiKey(savedKey);
    });
  }, []);

  const handleSave = async () => {
    const hasToken = tgToken.trim().length > 0;
    const hasChat = tgChatId.trim().length > 0;
    if ((hasToken && !hasChat) || (!hasToken && hasChat)) {
      Alert.alert("تنبيه", "الرجاء إدخال التوكن و Chat ID معاً لربط تليجرام");
      return;
    }
    if (!hasToken && !hasChat && !geminiKey.trim() && !hasEnvKey) {
      Alert.alert("تنبيه", "الرجاء إدخال إعدادات تليجرام أو مفتاح Gemini API أولاً");
      return;
    }

    setIsLoading(true);
    let tgOk = true;
    if (hasToken && hasChat) {
      tgOk = await saveTelegramSettings(tgToken.trim(), tgChatId.trim());
    }
    const gemOk = await saveGeminiApiKey(geminiKey.trim());
    setIsLoading(false);

    if (tgOk && gemOk) {
      Alert.alert("نجاح", "تم حفظ الإعدادات والمفاتيح بأمان في التخزين المشفّر");
    } else {
      Alert.alert("خطأ", "تعذر حفظ بعض الإعدادات، حاول مرة أخرى");
    }
  };

  const handleTest = async () => {
    setIsLoading(true);
    try {
      await sendTelegramMessage("✅ <b>نجح الاتصال!</b>\nهذه رسالة تجريبية من تطبيق فلوكس المحاسبي.");
      Alert.alert("نجاح", "تم إرسال الرسالة لتليجرام، تفقد هاتفك!");
    } catch (error: any) {
      Alert.alert("خطأ", error.message || String(error));
    } finally {
      setIsLoading(false);
    }
  };

  const handleTestGemini = async () => {
    setIsTestingGemini(true);
    try {
      const res = await testGeminiApiKey(geminiKey.trim());
      Alert.alert(res.ok ? "نجاح ✅" : "تعذر التحقق", res.message);
    } finally {
      setIsTestingGemini(false);
    }
  };

  const iconColor = colors.isDark ? "#94A3B8" : "#64748B";
  const keyStatusText = geminiKey.trim()
    ? "محفوظ ومشفّر على الجهاز"
    : hasEnvKey
      ? "مضبوط تلقائياً من البناء"
      : "غير مضبوط — مطلوب للأوامر الصوتية والذكية";
  const keyStatusColor = geminiKey.trim() || hasEnvKey ? colors.success : colors.orange;

  return (
    <View style={[styles.container, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text style={[styles.title, { color: colors.text }]}>إعدادات بوت تليجرام والذكاء الاصطناعي</Text>
      <Text style={[styles.subtitle, { color: colors.textMuted }]}>
        اربط التطبيق بالبوت لاستلام الإشعارات وتنفيذ الأوامر النصية والصوتية
      </Text>

      <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Telegram Bot Token</Text>
      <View style={styles.tokenRow}>
        <TextInput
          placeholder="Bot Token"
          placeholderTextColor={colors.textMuted}
          style={[styles.input, { flex: 1, marginBottom: 0, backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
          value={tgToken}
          onChangeText={setTgToken}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry={!showToken}
        />
        <Pressable
          accessibilityLabel={showToken ? "إخفاء التوكن" : "إظهار التوكن"}
          onPress={() => setShowToken((v) => !v)}
          style={[styles.eyeBtn, { backgroundColor: colors.bg, borderColor: colors.border }]}
        >
          <MaterialCommunityIcons
            name={showToken ? "eye-off-outline" : "eye-outline"}
            size={20}
            color={iconColor}
          />
        </Pressable>
      </View>

      <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Telegram Chat ID</Text>
      <TextInput
        placeholder="Chat ID"
        placeholderTextColor={colors.textMuted}
        style={[styles.input, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
        value={tgChatId}
        onChangeText={setTgChatId}
        keyboardType="numeric"
      />

      <View style={styles.geminiHeaderRow}>
        <Text style={[styles.fieldLabel, { color: colors.textMuted, marginTop: 4 }]}>
          مفتاح Gemini API (للأوامر الصوتية)
        </Text>
        <Text style={[styles.statusBadge, { color: keyStatusColor }]}>{keyStatusText}</Text>
      </View>
      <View style={styles.tokenRow}>
        <TextInput
          placeholder="AIzaSy..."
          placeholderTextColor={colors.textMuted}
          style={[styles.input, { flex: 1, marginBottom: 0, backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
          value={geminiKey}
          onChangeText={setGeminiKey}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry={!showGeminiKey}
        />
        <Pressable
          accessibilityLabel={showGeminiKey ? "إخفاء المفتاح" : "إظهار المفتاح"}
          onPress={() => setShowGeminiKey((v) => !v)}
          style={[styles.eyeBtn, { backgroundColor: colors.bg, borderColor: colors.border }]}
        >
          <MaterialCommunityIcons
            name={showGeminiKey ? "eye-off-outline" : "eye-outline"}
            size={20}
            color={iconColor}
          />
        </Pressable>
      </View>
      <Text style={[styles.helperNote, { color: colors.textMuted }]}>
        يُحفظ المفتاح مشفّراً على الهاتف فقط ولا يُصدَّر في ملفات النسخ الاحتياطي.
      </Text>

      <GradientButton
        title="حفظ الإعدادات"
        tone="blue"
        icon="content-save-check-outline"
        onPress={handleSave}
        loading={isLoading}
        disabled={isLoading || isTestingGemini}
        style={{ marginBottom: 10 }}
      />

      <View style={styles.testRow}>
        <GradientButton
          title="تجربة تليجرام"
          tone="orange"
          icon="send-check-outline"
          compact
          onPress={handleTest}
          loading={isLoading}
          disabled={isLoading || isTestingGemini}
          style={{ flex: 1 }}
        />

        <GradientButton
          title="اختبار مفتاح Gemini"
          tone="blue"
          icon="key-variant"
          compact
          onPress={handleTestGemini}
          loading={isTestingGemini}
          disabled={isLoading || isTestingGemini}
          style={{ flex: 1 }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 15, borderRadius: 12, marginVertical: 10, borderWidth: 1 },
  title: { fontSize: 18, fontFamily: "IBMPlexSansArabic-Bold", marginBottom: 5, textAlign: "right" },
  subtitle: { fontSize: 12, marginBottom: 14, textAlign: "right" },
  fieldLabel: { fontSize: 11.5, fontWeight: "700", marginBottom: 4, textAlign: "right" },
  geminiHeaderRow: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 4, marginBottom: 4, flexWrap: "wrap" },
  statusBadge: { fontSize: 10.5, fontWeight: "700" },
  tokenRow: { flexDirection: "row", gap: 8, marginBottom: 10, alignItems: "center" },
  eyeBtn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, height: 44, justifyContent: "center", alignItems: "center" },
  input: { borderWidth: 1, padding: 10, marginBottom: 10, borderRadius: 8, textAlign: "left" },
  helperNote: { fontSize: 10.5, textAlign: "right", marginTop: -4, marginBottom: 12 },
  saveButton: { padding: 12, borderRadius: 8, alignItems: "center", marginBottom: 10 },
  testRow: { flexDirection: "row-reverse", gap: 8 },
  testButton: { padding: 11, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  buttonText: { color: "#fff", fontWeight: "bold", fontSize: 15 },
  testBtnText: { color: "#fff", fontWeight: "bold", fontSize: 13 },
});
