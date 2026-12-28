import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Image,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import * as LocalAuthentication from "expo-local-authentication";
import * as FileSystem from "expo-file-system/legacy";
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import {
  useFonts,
  Cairo_400Regular,
  Cairo_600SemiBold,
  Cairo_700Bold,
} from "@expo-google-fonts/cairo";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useResponsive } from "./useResponsive";
import {
  enqueueVoiceAudio,
  getPendingVoiceCounts,
  subscribeVoiceQueue,
} from "../utils/voiceQueue";

const PIN_KEY = "flux_pin";
const SESSION_KEY = "flux_session";
const BUTTON_GREY = "#DDE0E7";

async function readStoredPin(): Promise<string | null> {
  try {
    const securePin = await SecureStore.getItemAsync(PIN_KEY);
    if (securePin) return securePin;
  } catch {
    // Fallback to AsyncStorage if SecureStore is unavailable
  }
  try {
    const legacyPin = await AsyncStorage.getItem(PIN_KEY);
    if (legacyPin) {
      try {
        await SecureStore.setItemAsync(PIN_KEY, legacyPin);
        await AsyncStorage.removeItem(PIN_KEY);
      } catch {
        // Keep legacy copy if SecureStore write fails
      }
      return legacyPin;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

export async function verifyPin(entered: string): Promise<boolean> {
  const saved = await readStoredPin();
  return saved !== null && saved === entered;
}

export async function hasPin(): Promise<boolean> {
  const pin = await readStoredPin();
  return !!pin;
}

export async function isSessionActive(): Promise<boolean> {
  return false;
}

export async function endSession() {
  await AsyncStorage.removeItem(SESSION_KEY);
}

export async function setNewPin(pin: string) {
  try {
    await SecureStore.setItemAsync(PIN_KEY, pin);
    await AsyncStorage.removeItem(PIN_KEY).catch(() => {});
  } catch {
    await AsyncStorage.setItem(PIN_KEY, pin);
  }
  await AsyncStorage.setItem(SESSION_KEY, "1");
}

const fmtTimer = (sec: number) =>
  `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

const WAVE_BARS = [8, 16, 11, 22, 14, 24, 12, 17, 9];

export default function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const { isTabletOrDex, isLargeTV, height } = useResponsive();
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const [cairoLoaded] = useFonts({
    Cairo: Cairo_400Regular,
    "Cairo-SemiBold": Cairo_600SemiBold,
    "Cairo-Bold": Cairo_700Bold,
  });

  const fontRegular = cairoLoaded ? "Cairo" : undefined;
  const fontSemiBold = cairoLoaded ? "Cairo-SemiBold" : undefined;
  const fontBold = cairoLoaded ? "Cairo-Bold" : undefined;

  const [pin, setPin] = useState("");
  const [setupMode, setSetupMode] = useState(false);
  const [firstPin, setFirstPin] = useState("");
  const [error, setError] = useState("");
  const [biometricAvailable, setBiometricAvailable] = useState(false);

  // حالة التسجيل الصوتي السريع من شاشة الدخول (بدون فتح التطبيق)
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceElapsed, setVoiceElapsed] = useState(0);
  const [isSavingVoice, setIsSavingVoice] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [savedVoiceCount, setSavedVoiceCount] = useState(0);

  const voiceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isRecordingRef = useRef(false);

  const isCompactHeight = height < 740;

  const stopVoiceTimer = () => {
    if (voiceTimerRef.current) {
      clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
  };

  const showTempNotice = (msg: string) => {
    setVoiceNotice(msg);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setVoiceNotice(null), 3800);
  };

  const refreshVoiceCount = async () => {
    const counts = await getPendingVoiceCounts();
    setSavedVoiceCount(counts.pending + counts.ready);
  };

  useEffect(() => {
    (async () => {
      const exists = await hasPin();
      setSetupMode(!exists);
      await refreshVoiceCount();
      try {
        const hasHardware = await LocalAuthentication.hasHardwareAsync();
        const isEnrolled = await LocalAuthentication.isEnrolledAsync();
        if (hasHardware && isEnrolled) setBiometricAvailable(true);
      } catch (e) {
        console.log("biometric check failed", e);
      }
    })();

    const unsub = subscribeVoiceQueue(() => {
      void refreshVoiceCount();
    });

    return () => {
      unsub();
      stopVoiceTimer();
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      if (isRecordingRef.current) {
        try {
          void audioRecorder.stop();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  useEffect(() => {
    if (biometricAvailable && !setupMode && !isRecordingVoice) {
      const timer = setTimeout(() => {
        if (!isRecordingRef.current) void tryBiometric();
      }, 450);
      return () => clearTimeout(timer);
    }
  }, [biometricAvailable, setupMode]);

  const tryBiometric = async () => {
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: "الدخول إلى نظام فلوكس المحاسبي",
        cancelLabel: "إلغاء",
        disableDeviceFallback: true,
      });
      if (result.success) onUnlock();
    } catch (e) {
      console.log("biometric failed", e);
    }
  };

  const startQuickVoice = async () => {
    if (isSavingVoice) return;
    try {
      setVoiceNotice(null);
      setError("");
      const perm = await AudioModule.requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          "إذن المايكروفون",
          "يرجى السماح للتطبيق باستخدام المايكروفون لحفظ الأوامر الصوتية."
        );
        return;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
      isRecordingRef.current = true;
      setIsRecordingVoice(true);
      setVoiceElapsed(0);
      stopVoiceTimer();
      voiceTimerRef.current = setInterval(() => {
        setVoiceElapsed((prev) => prev + 1);
      }, 1000);
    } catch (e: any) {
      showTempNotice(`تعذر بدء التسجيل: ${String(e?.message || e)}`);
    }
  };

  const stopAndSaveQuickVoice = async () => {
    stopVoiceTimer();
    isRecordingRef.current = false;
    setIsRecordingVoice(false);
    setIsSavingVoice(true);
    try {
      await audioRecorder.stop();
      const uri = audioRecorder.uri || null;
      if (!uri) throw new Error("لم يتم حفظ الملف الصوتي");
      await enqueueVoiceAudio(uri, "lockscreen");
      await refreshVoiceCount();
      showTempNotice("✅ تم حفظ الأمر الصوتي — سيُحلل للاعتماد عند فتح التطبيق");
    } catch (e: any) {
      showTempNotice(`تعذر حفظ الأمر الصوتي: ${String(e?.message || e)}`);
    } finally {
      setIsSavingVoice(false);
      setVoiceElapsed(0);
    }
  };

  const cancelQuickVoice = async () => {
    stopVoiceTimer();
    isRecordingRef.current = false;
    setIsRecordingVoice(false);
    setVoiceElapsed(0);
    try {
      await audioRecorder.stop();
      const uri = audioRecorder.uri || null;
      if (uri) {
        await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
      }
    } catch {
      // ignore
    }
  };

  const appendDigit = (d: string) => {
    if (isRecordingVoice || pin.length >= 4) return;
    const next = pin + d;
    setPin(next);
    setError("");
    if (next.length === 4) setTimeout(() => handleComplete(next), 180);
  };

  const removeDigit = () => {
    if (isRecordingVoice) return;
    setPin((prev) => prev.slice(0, -1));
    setError("");
  };

  const handleComplete = async (entered: string) => {
    if (setupMode) {
      if (!firstPin) {
        setFirstPin(entered);
        setPin("");
        setError("");
      } else if (firstPin === entered) {
        await setNewPin(entered);
        setSetupMode(false);
        onUnlock();
      } else {
        setError("الرمزان غير متطابقين، حاول مرة أخرى");
        setPin("");
        setFirstPin("");
      }
    } else {
      const ok = await verifyPin(entered);
      if (ok) onUnlock();
      else {
        setError("رمز الدخول غير صحيح");
        setPin("");
      }
    }
  };

  const setupHint = setupMode
    ? firstPin
      ? "أعد إدخال الرمز للتأكيد"
      : "أنشئ رمز دخول جديد (4 أرقام)"
    : null;

  const digits: Array<Array<string>> = [
    ["1", "2", "3"],
    ["4", "5", "6"],
    ["7", "8", "9"],
    ["BIO", "0", "DEL"],
  ];

  const logoHeight = isLargeTV ? 210 : isTabletOrDex ? 175 : isCompactHeight ? 132 : 162;
  const contentMaxWidth = isLargeTV ? 480 : isTabletOrDex ? 440 : 420;
  const keyHeight = isLargeTV ? 60 : isCompactHeight ? 48 : 53;

  return (
    <View style={styles.root}>
      <StatusBar barStyle="dark-content" backgroundColor={BUTTON_GREY} />
      <SafeAreaView style={styles.safeArea}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          {/* القسم العلوي الرمادي (نفس لون الأزرار #DDE0E7): العنوان + الشريط المزدوج + الشعار الشفاف */}
          <View
            style={[
              styles.topStage,
              isCompactHeight && { paddingTop: 14, paddingBottom: 8 },
            ]}
          >
            <Text
              style={[
                styles.title,
                { fontFamily: fontBold },
                isLargeTV && { fontSize: 23 },
                isCompactHeight && { fontSize: 18 },
              ]}
            >
              نظام فلوكس المحاسبي
            </Text>

            {/* الشريط الزخرفي المزدوج (كوبالت + برتقالي) */}
            <View style={styles.accentBarRow}>
              <View style={styles.accentBlue} />
              <View style={styles.accentOrange} />
            </View>

            {/* الشعار الرسمي flux فلوكس بخلفية شفافة نقية */}
            <View style={[styles.logoWrap, { height: logoHeight }]}>
              <Image
                source={require("../../assets/images/flux-lock-logo.png")}
                style={styles.logoImage}
                resizeMode="contain"
              />
            </View>
          </View>

          {/* القسم السفلي الأبيض المنحني: النقاط + لوحة الأرقام بدون ستروك أبيض + شريط الأمر الصوتي */}
          <View
            style={[
              styles.bottomSheet,
              isTabletOrDex && styles.bottomSheetWide,
              isCompactHeight && { paddingTop: 16, paddingBottom: 16 },
            ]}
          >
            <View style={[styles.sheetInner, { maxWidth: contentMaxWidth }]}>
              {!!setupHint && (
                <Text style={[styles.setupHint, { fontFamily: fontBold }]}>
                  {setupHint}
                </Text>
              )}

              {/* النقاط الأربع فوق لوحة الأرقام مباشرةً */}
              <View style={styles.dotsRow}>
                {[0, 1, 2, 3].map((i) => {
                  const filled = i < pin.length;
                  return (
                    <View
                      key={i}
                      style={[
                        styles.dot,
                        filled ? styles.dotFilled : styles.dotEmpty,
                      ]}
                    />
                  );
                })}
              </View>

              {!!error ? (
                <Text style={[styles.errorText, { fontFamily: fontBold }]}>
                  {error}
                </Text>
              ) : (
                <View style={{ height: isCompactHeight ? 10 : 14 }} />
              )}

              {/* لوحة الأرقام الرمادية الواسعة بدون إطار أبيض */}
              <View style={styles.keypadWrap}>
                {digits.map((row, ri) => (
                  <View
                    key={ri}
                    style={[
                      styles.padRow,
                      ri === digits.length - 1 && { marginBottom: 0 },
                    ]}
                  >
                    {row.map((d, di) => {
                      if (d === "BIO") {
                        return biometricAvailable && !setupMode ? (
                          <Pressable
                            key={di}
                            accessibilityLabel="الدخول بالبصمة"
                            disabled={isRecordingVoice}
                            android_ripple={{ color: "rgba(10, 42, 102, 0.12)", borderless: false }}
                            style={({ pressed }) => [
                              styles.padBtn,
                              { height: keyHeight },
                              pressed && styles.padBtnPressed,
                              isRecordingVoice && { opacity: 0.45 },
                            ]}
                            onPress={tryBiometric}
                          >
                            <MaterialCommunityIcons
                              name="fingerprint"
                              size={isLargeTV ? 35 : 30}
                              color="#0A2A66"
                            />
                          </Pressable>
                        ) : (
                          <View
                            key={di}
                            style={[styles.padBtnPlaceholder, { height: keyHeight }]}
                          />
                        );
                      }

                      if (d === "DEL") {
                        return (
                          <Pressable
                            key={di}
                            accessibilityLabel="مسح رقم"
                            disabled={isRecordingVoice}
                            android_ripple={{ color: "rgba(10, 42, 102, 0.12)", borderless: false }}
                            style={({ pressed }) => [
                              styles.padBtn,
                              { height: keyHeight },
                              pressed && styles.padBtnPressed,
                              isRecordingVoice && { opacity: 0.45 },
                            ]}
                            onPress={removeDigit}
                          >
                            <MaterialCommunityIcons
                              name="backspace-outline"
                              size={isLargeTV ? 29 : 25}
                              color="#0A2A66"
                            />
                          </Pressable>
                        );
                      }

                      return (
                        <Pressable
                          key={di}
                          disabled={isRecordingVoice}
                          android_ripple={{ color: "rgba(10, 42, 102, 0.12)", borderless: false }}
                          style={({ pressed }) => [
                            styles.padBtn,
                            { height: keyHeight },
                            pressed && styles.padBtnPressed,
                            isRecordingVoice && { opacity: 0.45 },
                          ]}
                          onPress={() => appendDigit(d)}
                        >
                          <Text
                            style={[
                              styles.padBtnText,
                              { fontFamily: fontBold },
                              isLargeTV && { fontSize: 27 },
                            ]}
                          >
                            {d}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ))}
              </View>

              {/* شريط الأمر الصوتي السريع بدون ستروك أبيض وبخط كايرو */}
              {!setupMode && (
                <View style={styles.voiceWrap}>
                  {isRecordingVoice ? (
                    <View style={styles.voiceRecordingBar}>
                      <Pressable
                        onPress={cancelQuickVoice}
                        accessibilityLabel="إلغاء التسجيل"
                        style={({ pressed }) => [
                          styles.voiceCancelBtn,
                          pressed && { opacity: 0.75 },
                        ]}
                      >
                        <MaterialCommunityIcons name="close" size={20} color="#B91C1C" />
                      </Pressable>

                      <View style={styles.voiceRecInfo}>
                        <View style={styles.recDot} />
                        <Text style={[styles.voiceRecText, { fontFamily: fontBold }]}>
                          جارٍ التسجيل... {fmtTimer(voiceElapsed)}
                        </Text>
                      </View>

                      <Pressable
                        onPress={stopAndSaveQuickVoice}
                        accessibilityLabel="إيقاف وحفظ الأمر الصوتي"
                        style={({ pressed }) => [
                          styles.voiceSaveBtn,
                          pressed && { opacity: 0.85, transform: [{ scale: 0.97 }] },
                        ]}
                      >
                        <MaterialCommunityIcons name="check" size={17} color="#FFFFFF" />
                        <Text style={[styles.voiceSaveText, { fontFamily: fontBold }]}>
                          حفظ الأمر
                        </Text>
                      </Pressable>
                    </View>
                  ) : (
                    <Pressable
                      onPress={startQuickVoice}
                      disabled={isSavingVoice}
                      accessibilityLabel="تسجيل أمر صوتي سريع بدون فتح التطبيق"
                      android_ripple={{ color: "rgba(242, 92, 5, 0.14)", borderless: false }}
                      style={({ pressed }) => [
                        styles.voiceDock,
                        pressed && styles.voiceDockPressed,
                        isSavingVoice && { opacity: 0.65 },
                      ]}
                    >
                      {/* عدّاد الأوامر المحفوظة على اليسار */}
                      {savedVoiceCount > 0 ? (
                        <View style={styles.voiceBadge}>
                          <Text style={[styles.voiceBadgeText, { fontFamily: fontBold }]}>
                            {savedVoiceCount > 9 ? "9+" : savedVoiceCount}
                          </Text>
                        </View>
                      ) : (
                        <View style={styles.voiceBadgeSpacer} />
                      )}

                      {/* النصوص في المنتصف بخط كايرو */}
                      <View style={styles.voiceTextCol}>
                        <Text
                          style={[styles.voiceBtnTitle, { fontFamily: fontBold }]}
                          numberOfLines={1}
                        >
                          {isSavingVoice ? "جارٍ الحفظ..." : "أمر صوتي سريع"}
                        </Text>
                        <Text
                          style={[styles.voiceBtnSub, { fontFamily: fontRegular }]}
                          numberOfLines={1}
                        >
                          تسجيل فوري أوفلاين
                        </Text>
                      </View>

                      {/* موجات صوتية أنيقة */}
                      <View style={styles.waveWrap} pointerEvents="none">
                        {WAVE_BARS.map((barH, idx) => (
                          <View
                            key={idx}
                            style={[styles.waveBar, { height: barH }]}
                          />
                        ))}
                      </View>

                      {/* زر المايك البرتقالي المتوهج على اليمين */}
                      <View style={styles.voiceMicCircle}>
                        <MaterialCommunityIcons
                          name="microphone"
                          size={21}
                          color="#FFFFFF"
                        />
                      </View>
                    </Pressable>
                  )}

                  {!!voiceNotice && (
                    <View style={styles.voiceNoticeBox}>
                      <Text style={[styles.voiceNoticeText, { fontFamily: fontSemiBold }]}>
                        {voiceNotice}
                      </Text>
                    </View>
                  )}
                </View>
              )}
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const KEY_SHADOW = Platform.select({
  ios: {
    shadowColor: "#0A2A66",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
  },
  android: {
    elevation: 2,
  },
  default: {},
});

const DOCK_SHADOW = Platform.select({
  ios: {
    shadowColor: "#0A2A66",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.09,
    shadowRadius: 6,
  },
  android: {
    elevation: 2,
  },
  default: {},
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: BUTTON_GREY,
  },
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "space-between",
  },
  topStage: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingTop: Platform.OS === "android" ? 22 : 14,
    paddingBottom: 12,
    paddingHorizontal: 18,
  },
  title: {
    color: "#0A2A66",
    fontSize: 20,
    textAlign: "center",
    letterSpacing: 0.2,
  },
  accentBarRow: {
    flexDirection: "row",
    direction: "ltr",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    marginTop: 6,
    marginBottom: 12,
  },
  accentBlue: {
    width: 44,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#0057D9",
  },
  accentOrange: {
    width: 18,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#F25C05",
  },
  logoWrap: {
    width: "84%",
    maxWidth: 310,
    alignItems: "center",
    justifyContent: "center",
  },
  logoImage: {
    width: "100%",
    height: "100%",
  },
  bottomSheet: {
    width: "100%",
    backgroundColor: "#F7F6FB",
    borderTopLeftRadius: 34,
    borderTopRightRadius: 34,
    paddingTop: 18,
    paddingBottom: 20,
    paddingHorizontal: 18,
    alignItems: "center",
    shadowColor: "#0A2A66",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.07,
    shadowRadius: 12,
    elevation: 8,
  },
  bottomSheetWide: {
    maxWidth: 540,
    alignSelf: "center",
    borderRadius: 34,
    marginBottom: 22,
  },
  sheetInner: {
    width: "100%",
    alignItems: "center",
  },
  setupHint: {
    color: "#0A2A66",
    fontSize: 14,
    textAlign: "center",
    marginBottom: 8,
  },
  dotsRow: {
    flexDirection: "row",
    direction: "ltr",
    justifyContent: "center",
    alignItems: "center",
    gap: 16,
    paddingVertical: 2,
  },
  dot: {
    width: 15,
    height: 15,
    borderRadius: 8,
    borderWidth: 1.6,
  },
  dotFilled: {
    backgroundColor: "#F25C05",
    borderColor: "#F25C05",
  },
  dotEmpty: {
    backgroundColor: "#F7F6FB",
    borderColor: "#7C8AA5",
  },
  errorText: {
    color: "#D91E2A",
    fontSize: 12.5,
    textAlign: "center",
    marginTop: 6,
    marginBottom: 6,
  },
  keypadWrap: {
    width: "100%",
  },
  padRow: {
    flexDirection: "row",
    direction: "ltr",
    justifyContent: "space-between",
    gap: 11,
    marginBottom: 11,
  },
  padBtn: {
    flex: 1,
    backgroundColor: BUTTON_GREY,
    borderRadius: 16,
    borderWidth: 0,
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
    ...KEY_SHADOW,
  },
  padBtnPlaceholder: {
    flex: 1,
  },
  padBtnPressed: {
    backgroundColor: "#CDD2DF",
    transform: [{ scale: 0.965 }],
  },
  padBtnText: {
    fontSize: 23,
    color: "#0A2A66",
  },
  voiceWrap: {
    width: "100%",
    marginTop: 14,
  },
  voiceDock: {
    flexDirection: "row",
    direction: "ltr",
    alignItems: "center",
    gap: 10,
    backgroundColor: BUTTON_GREY,
    borderRadius: 999,
    borderWidth: 0,
    paddingVertical: 8,
    paddingHorizontal: 11,
    overflow: "hidden",
    ...DOCK_SHADOW,
  },
  voiceDockPressed: {
    backgroundColor: "#CDD2DF",
    transform: [{ scale: 0.985 }],
  },
  voiceMicCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "#F25C05",
    justifyContent: "center",
    alignItems: "center",
    shadowColor: "#F25C05",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.38,
    shadowRadius: 6,
    elevation: 4,
  },
  waveWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 2,
  },
  waveBar: {
    width: 2.5,
    borderRadius: 2,
    backgroundColor: "#8C99B0",
  },
  voiceTextCol: {
    flex: 1,
    alignItems: "flex-end",
  },
  voiceBtnTitle: {
    color: "#0A2A66",
    fontSize: 14,
    textAlign: "right",
    lineHeight: 20,
  },
  voiceBtnSub: {
    color: "#475569",
    fontSize: 11.5,
    textAlign: "right",
    lineHeight: 17,
  },
  voiceBadge: {
    minWidth: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "#F25C05",
    paddingHorizontal: 7,
    justifyContent: "center",
    alignItems: "center",
    marginLeft: 4,
  },
  voiceBadgeText: {
    color: "#FFFFFF",
    fontSize: 12,
  },
  voiceBadgeSpacer: {
    width: 10,
  },
  voiceRecordingBar: {
    flexDirection: "row",
    direction: "ltr",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    backgroundColor: "#FEF2F2",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#FCA5A5",
    paddingVertical: 8,
    paddingHorizontal: 11,
    ...DOCK_SHADOW,
  },
  voiceRecInfo: {
    flex: 1,
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  recDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: "#DC2626",
  },
  voiceRecText: {
    color: "#991B1B",
    fontSize: 13,
  },
  voiceSaveBtn: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#16A34A",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  voiceSaveText: {
    color: "#FFFFFF",
    fontSize: 12.5,
  },
  voiceCancelBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#FEE2E2",
    justifyContent: "center",
    alignItems: "center",
  },
  voiceNoticeBox: {
    marginTop: 8,
    backgroundColor: "#ECFDF5",
    borderWidth: 1,
    borderColor: "#86EFAC",
    borderRadius: 14,
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  voiceNoticeText: {
    color: "#065F46",
    fontSize: 12,
    textAlign: "center",
  },
});
