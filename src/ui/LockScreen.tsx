import { useEffect, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Alert,
  I18nManager,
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
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, RadialGradient, Stop, Circle, Rect } from "react-native-svg";
import { Image as ExpoImage } from "expo-image";
import {
  useFonts,
  Cairo_400Regular,
  Cairo_600SemiBold,
  Cairo_700Bold,
  Cairo_800ExtraBold,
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
const IS_RTL = I18nManager.isRTL;
const ROW_RTL: "row" | "row-reverse" = IS_RTL ? "row" : "row-reverse";
const ALIGN_RIGHT: "flex-start" | "flex-end" = IS_RTL ? "flex-start" : "flex-end";
const TEXT_RIGHT: "left" | "right" = IS_RTL ? "left" : "right";

export default function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  useFonts({
    Cairo_400Regular,
    Cairo_600SemiBold,
    Cairo_700Bold,
    Cairo_800ExtraBold,
  });
  const { isTabletOrDex, isLargeTV, height } = useResponsive();
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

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

  const isCompactHeight = height < 720;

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

  const insets = useSafeAreaInsets();
  const bottomSafePad = Math.max(insets.bottom + 18, Platform.OS === "android" ? 46 : 26);
  const logoHeight = isLargeTV ? 176 : isTabletOrDex ? 152 : isCompactHeight ? 108 : 134;
  const logoPulseRef = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(logoPulseRef, {
          toValue: 1,
          duration: 1650,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(logoPulseRef, {
          toValue: 0,
          duration: 1650,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [logoPulseRef]);

  const logoAnimStyle = {
    transform: [
      {
        translateY: logoPulseRef.interpolate({
          inputRange: [0, 1],
          outputRange: [0, -3.5],
        }),
      },
      {
        scale: logoPulseRef.interpolate({
          inputRange: [0, 1],
          outputRange: [1, 1.028],
        }),
      },
    ],
  };
  const contentMaxWidth = isLargeTV ? 480 : isTabletOrDex ? 440 : 420;
  const keyHeight = isLargeTV ? 62 : isCompactHeight ? 50 : 56;

  return (
    <LinearGradient
      colors={["#E3E8EF", "#F3F6FA", "#E4E9F0"]}
      locations={[0, 0.48, 1]}
      start={{ x: 0.5, y: 0 }}
      end={{ x: 0.5, y: 1 }}
      style={styles.root}
    >
      <StatusBar barStyle="dark-content" backgroundColor="#E3E8EF" />
      {/* تأثيرات ضوئية وحلقات هندسية ناعمة للخلفية الرمادية الفضية */}
      <Svg
        width="100%"
        height="100%"
        viewBox="0 0 360 760"
        preserveAspectRatio="xMidYMin slice"
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      >
        <Defs>
          <RadialGradient id="fluxLockBlueGlow" cx="12%" cy="8%" r="48%">
            <Stop offset="0%" stopColor="#0057D9" stopOpacity="0.16" />
            <Stop offset="100%" stopColor="#0057D9" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="fluxLockOrangeGlow" cx="92%" cy="10%" r="46%">
            <Stop offset="0%" stopColor="#F25C05" stopOpacity="0.15" />
            <Stop offset="100%" stopColor="#F25C05" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="fluxLockCenterHalo" cx="50%" cy="22%" r="38%">
            <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.72" />
            <Stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="360" height="760" fill="url(#fluxLockBlueGlow)" />
        <Rect x="0" y="0" width="360" height="760" fill="url(#fluxLockOrangeGlow)" />
        <Rect x="0" y="0" width="360" height="760" fill="url(#fluxLockCenterHalo)" />
        <Circle cx="348" cy="36" r="108" fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.52)" strokeWidth="1.4" />
        <Circle cx="348" cy="36" r="76" fill="none" stroke="rgba(255,255,255,0.36)" strokeWidth="1.2" />
        <Circle cx="-18" cy="295" r="126" fill="none" stroke="rgba(255,255,255,0.44)" strokeWidth="1.4" />
        <Circle cx="-18" cy="295" r="92" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="1.1" />
      </Svg>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          {/* القسم العلوي الرمادي الفضي الناعم: الشعار الرسمي الشفاف في الأعلى وأسفله العنوان والشريط المزدوج */}
          <View
            style={[
              styles.topStage,
              isCompactHeight && { paddingTop: 12, paddingBottom: 8 },
            ]}
          >
            {/* الشعار الرسمي flux فلوكس */}
            <Animated.View style={[styles.logoWrap, { height: logoHeight }, logoAnimStyle]}>
              <ExpoImage
                source={require("../../assets/images/flux-lock-logo.webp")}
                style={styles.logoImage}
                contentFit="contain"
                autoplay
              />
            </Animated.View>


          </View>

          {/* القسم السفلي الأبيض المنحني: النقاط + لوحة الأرقام الواسعة + شريط الأمر الصوتي السريع */}
          <View
            style={[
              styles.bottomSheet, { paddingTop: isCompactHeight ? 14 : 18, paddingBottom: bottomSafePad },
              isTabletOrDex && styles.bottomSheetWide,
              isCompactHeight && { paddingTop: 18, paddingBottom: 16 },
            ]}
          >
            <View style={[styles.sheetInner, { maxWidth: contentMaxWidth }]}>
              {!!setupHint && <Text style={styles.setupHint}>{setupHint}</Text>}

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
                <Text style={styles.errorText}>{error}</Text>
              ) : (
                <View style={{ height: isCompactHeight ? 10 : 16 }} />
              )}

              {/* لوحة الأرقام البلاتينية الواسعة */}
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
                              size={isLargeTV ? 36 : 32}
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
                              size={isLargeTV ? 30 : 26}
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
                              isLargeTV && { fontSize: 28 },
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

              {/* شريط الأمر الصوتي السريع (كبسولة بلاتينية مع زر مايك برتقالي وموجات صوتية) */}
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
                        <Text style={styles.voiceRecText}>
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
                        <Text style={styles.voiceSaveText}>حفظ الأمر</Text>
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
                      {/* زر المايك البرتقالي المتوهج على اليمين */}
                      <View style={styles.voiceMicCircle}>
                        <MaterialCommunityIcons
                          name="microphone"
                          size={22}
                          color="#FFFFFF"
                        />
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

                      {/* النصوص في المنتصف */}
                      <View style={styles.voiceTextCol}>
                        <Text style={styles.voiceBtnTitle} numberOfLines={1}>
                          {isSavingVoice ? "جارٍ الحفظ..." : "أمر صوتي سريع"}
                        </Text>
                        <Text style={styles.voiceBtnSub} numberOfLines={1}>
                          تسجيل فوري أوفلاين
                        </Text>
                      </View>

                      {/* عدّاد الأوامر المحفوظة على اليسار */}
                      {savedVoiceCount > 0 ? (
                        <View style={styles.voiceBadge}>
                          <Text style={styles.voiceBadgeText}>
                            {savedVoiceCount > 9 ? "9+" : savedVoiceCount}
                          </Text>
                        </View>
                      ) : (
                        <View style={styles.voiceBadgeSpacer} />
                      )}
                    </Pressable>
                  )}

                  {!!voiceNotice && (
                    <View style={styles.voiceNoticeBox}>
                      <Text style={styles.voiceNoticeText}>{voiceNotice}</Text>
                    </View>
                  )}
                </View>
              )}
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    </LinearGradient>
  );
}

const KEY_SHADOW = Platform.select({
  ios: {
    shadowColor: "#0A2A66",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
  },
  android: {
    elevation: 2,
    shadowColor: "rgba(10, 42, 102, 0.35)",
  },
  default: {},
});

const DOCK_SHADOW = Platform.select({
  ios: {
    shadowColor: "#0A2A66",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.09,
    shadowRadius: 8,
  },
  android: {
    elevation: 3,
    shadowColor: "rgba(10, 42, 102, 0.35)",
  },
  default: {},
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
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
    paddingTop: Platform.OS === "android" ? 24 : 14,
    paddingBottom: 14,
    paddingHorizontal: 18,
  },
  title: {
    color: "#0A2A66",
    fontSize: 20,
    fontFamily: "Cairo_700Bold",
    textAlign: "center",
    letterSpacing: 0.2,
    marginTop: 10,
  },
  accentBarRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    marginTop: 7,
    marginBottom: 2,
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
    width: "76%",
    maxWidth: 268,
    alignItems: "center",
    justifyContent: "center",
  },
  logoImage: {
    width: "100%",
    height: "100%",
  },
  bottomSheet: {
    width: "100%",
    backgroundColor: "#FFFFFF",
    borderTopLeftRadius: 34,
    borderTopRightRadius: 34,
    paddingTop: 22,
    paddingBottom: 24,
    paddingHorizontal: 20,
    alignItems: "center",
    shadowColor: "#0A2A66",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 10,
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
    fontFamily: "Cairo_700Bold",
    textAlign: "center",
    marginBottom: 10,
  },
  dotsRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 16,
    paddingVertical: 2,
  },
  dot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1.6,
  },
  dotFilled: {
    backgroundColor: "#F25C05",
    borderColor: "#F25C05",
  },
  dotEmpty: {
    backgroundColor: "#FFFFFF",
    borderColor: "#7C8AA5",
  },
  errorText: {
    color: "#D91E2A",
    fontSize: 12.5,
    fontFamily: "Cairo_700Bold",
    textAlign: "center",
    marginTop: 8,
    marginBottom: 8,
  },
  keypadWrap: {
    width: "100%",
  },
  padRow: {
    flexDirection: "row",
    direction: "ltr",
    justifyContent: "space-between",
    gap: 12,
    marginBottom: 12,
  },
  padBtn: {
    flex: 1,
    backgroundColor: "#E5E8EE",
    borderRadius: 16,
    justifyContent: "center",
    alignItems: "center",
    ...KEY_SHADOW,
  },
  padBtnPlaceholder: {
    flex: 1,
  },
  padBtnPressed: {
    backgroundColor: "#D5DBE6",
    transform: [{ scale: 0.97 }],
  },
  padBtnText: {
    fontSize: 24,
    color: "#0A2A66",
    fontFamily: "Cairo_800ExtraBold",
  },
  voiceWrap: {
    width: "100%",
    marginTop: 18,
  },
  voiceDock: {
    flexDirection: ROW_RTL,
    alignItems: "center",
    gap: 10,
    backgroundColor: "#E5E8EE",
    borderRadius: 999,
    paddingVertical: 9,
    paddingHorizontal: 12,
    ...DOCK_SHADOW,
  },
  voiceDockPressed: {
    backgroundColor: "#D5DBE6",
    transform: [{ scale: 0.985 }],
  },
  voiceMicCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#F25C05",
    justifyContent: "center",
    alignItems: "center",
    shadowColor: "#F25C05",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.42,
    shadowRadius: 7,
    elevation: 5,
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
    alignItems: ALIGN_RIGHT,
  },
  voiceBtnTitle: {
    color: "#0A2A66",
    fontSize: 14,
    fontFamily: "Cairo_700Bold",
    textAlign: TEXT_RIGHT,
  },
  voiceBtnSub: {
    color: "#475569",
    fontSize: 11,
    fontFamily: "Cairo_400Regular",
    textAlign: TEXT_RIGHT,
    marginTop: 1,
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
    fontFamily: "Cairo_800ExtraBold",
  },
  voiceBadgeSpacer: {
    width: 10,
  },
  voiceRecordingBar: {
    flexDirection: ROW_RTL,
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    backgroundColor: "#FEF2F2",
    borderRadius: 999,
    borderWidth: 1.4,
    borderColor: "#FCA5A5",
    paddingVertical: 9,
    paddingHorizontal: 12,
    ...DOCK_SHADOW,
  },
  voiceRecInfo: {
    flex: 1,
    flexDirection: ROW_RTL,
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
    fontSize: 13.5,
    fontFamily: "Cairo_700Bold",
  },
  voiceSaveBtn: {
    flexDirection: ROW_RTL,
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
    fontFamily: "Cairo_700Bold",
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
    marginTop: 10,
    backgroundColor: "#ECFDF5",
    borderWidth: 1,
    borderColor: "#86EFAC",
    borderRadius: 14,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  voiceNoticeText: {
    color: "#065F46",
    fontSize: 12,
    fontFamily: "Cairo_700Bold",
    textAlign: "center",
  },
});
