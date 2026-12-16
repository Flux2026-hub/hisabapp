import React, { useState, useEffect } from "react";
import { View, Text, TextInput, TouchableOpacity, Alert, StyleSheet, ActivityIndicator, Pressable } from "react-native";
import { saveTelegramSettings, getTelegramSettings, sendTelegramMessage } from "../../utils/telegram";
import { useTheme } from "../ThemeContext";

export default function TelegramSettings() {
  const { colors } = useTheme();
  const [tgToken, setTgToken] = useState("");
  const [tgChatId, setTgChatId] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    getTelegramSettings().then((data) => {
      if (data.token) setTgToken(data.token);
      if (data.chatId) setTgChatId(data.chatId);
    });
  }, []);

  const handleSave = async () => {
    if (!tgToken.trim() || !tgChatId.trim()) {
      Alert.alert("تنبيه", "الرجاء إدخال التوكن و Chat ID");
      return;
    }
    setIsLoading(true);
    const success = await saveTelegramSettings(tgToken.trim(), tgChatId.trim());
    setIsLoading(false);
    if (success) Alert.alert("نجاح", "تم حفظ الإعدادات بأمان");
    else Alert.alert("خطأ", "تعذر حفظ الإعدادات");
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

  return (
    <View style={[styles.container, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text style={[styles.title, { color: colors.text }]}>إعدادات بوت تليجرام</Text>
      <Text style={[styles.subtitle, { color: colors.textMuted }]}>اربط التطبيق بالبوت لاستلام الإشعارات وتنفيذ الأوامر السريعة</Text>

      <View style={styles.tokenRow}>
        <TextInput
          placeholder="Bot Token"
          placeholderTextColor={colors.textMuted}
          style={[styles.input, { flex: 1, marginBottom: 0, backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
          value={tgToken}
          onChangeText={setTgToken}
          autoCapitalize="none"
          secureTextEntry={!showToken}
        />
        <Pressable
          onPress={() => setShowToken((v) => !v)}
          style={[styles.eyeBtn, { backgroundColor: colors.bg, borderColor: colors.border }]}
        >
          <Text style={{ fontSize: 15 }}>{showToken ? "🙈" : "👁️"}</Text>
        </Pressable>
      </View>

      <TextInput
        placeholder="Chat ID"
        placeholderTextColor={colors.textMuted}
        style={[styles.input, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
        value={tgChatId}
        onChangeText={setTgChatId}
        keyboardType="numeric"
      />

      <TouchableOpacity style={[styles.saveButton, { backgroundColor: colors.navy }]} onPress={handleSave} disabled={isLoading}>
        {isLoading ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>حفظ الإعدادات</Text>}
      </TouchableOpacity>

      <TouchableOpacity style={[styles.testButton, { backgroundColor: colors.orange }]} onPress={handleTest} disabled={isLoading}>
        {isLoading ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>إرسال رسالة تجريبية</Text>}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 15, borderRadius: 12, marginVertical: 10, borderWidth: 1 },
  title: { fontSize: 19, fontFamily: "IBMPlexSansArabic-Bold", marginBottom: 5, textAlign: "right" },
  subtitle: { fontSize: 12, marginBottom: 14, textAlign: "right" },
  tokenRow: { flexDirection: "row", gap: 8, marginBottom: 10, alignItems: "center" },
  eyeBtn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, height: 44, justifyContent: "center", alignItems: "center" },
  input: { borderWidth: 1, padding: 10, marginBottom: 10, borderRadius: 8, textAlign: "left" },
  saveButton: { padding: 12, borderRadius: 8, alignItems: "center", marginBottom: 10 },
  testButton: { padding: 12, borderRadius: 8, alignItems: "center" },
  buttonText: { color: "#fff", fontWeight: "bold", fontSize: 15 },
});
