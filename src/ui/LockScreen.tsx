import { useEffect, useState } from "react";
import {
  Image,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import * as LocalAuthentication from "expo-local-authentication";
import { LinearGradient } from "expo-linear-gradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useResponsive } from "./useResponsive";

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
      // Seamless one-time migration from AsyncStorage to SecureStore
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

export default function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const { isTabletOrDex, isLargeTV, height } = useResponsive();
  const [pin, setPin] = useState("");
  const [setupMode, setSetupMode] = useState(false);
  const [firstPin, setFirstPin] = useState("");
  const [error, setError] = useState("");
  const [biometricAvailable, setBiometricAvailable] = useState(false);

  const isCompactHeight = height < 720;

  useEffect(() => {
    (async () => {
      const exists = await hasPin();
      setSetupMode(!exists);
      try {
        const hasHardware = await LocalAuthentication.hasHardwareAsync();
        const isEnrolled = await LocalAuthentication.isEnrolledAsync();
        if (hasHardware && isEnrolled) setBiometricAvailable(true);
      } catch (e) {
        console.log("biometric check failed", e);
      }
    })();
  }, []);

  useEffect(() => {
    if (biometricAvailable && !setupMode) {
      const timer = setTimeout(() => tryBiometric(), 450);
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

  const appendDigit = (d: string) => {
    if (pin.length >= 4) return;
    const next = pin + d;
    setPin(next);
    setError("");
    if (next.length === 4) setTimeout(() => handleComplete(next), 180);
  };

  const removeDigit = () => {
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
      const saved = await readStoredPin();
      if (saved === entered) onUnlock();
      else {
        setError("رمز الدخول غير صحيح");
        setPin("");
      }
    }
  };

  const promptTitle = setupMode
    ? firstPin
      ? "أعد إدخال رمز الدخول للتأكيد"
      : "أنشئ رمز دخول جديد (4 أرقام)"
    : "أدخل رمز الدخول";

  const digits: Array<Array<string>> = [
    ["1", "2", "3"],
    ["4", "5", "6"],
    ["7", "8", "9"],
    ["BIO", "0", "DEL"],
  ];

  const heroHeight = isLargeTV ? 270 : isTabletOrDex ? 245 : isCompactHeight ? 185 : 230;
  const keypadMaxWidth = isLargeTV ? 380 : isTabletOrDex ? 350 : 310;
  const keyHeight = isLargeTV ? 58 : isCompactHeight ? 48 : 54;

  return (
    <LinearGradient
      colors={["#031A46", "#0A2A66", "#08245A", "#04153B"]}
      locations={[0, 0.36, 0.68, 1]}
      start={{ x: 0.5, y: 0 }}
      end={{ x: 0.5, y: 1 }}
      style={styles.root}
    >
      <SafeAreaView style={styles.safeArea}>
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            isCompactHeight && { paddingVertical: 14 },
          ]}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          {/* العنوان العلوي */}
          <Text
            style={[
              styles.subtitle,
              isLargeTV && { fontSize: 23 },
              isCompactHeight && { fontSize: 18, marginBottom: 4 },
            ]}
          >
            نظام فلوكس المحاسبي
          </Text>

          {/* صورة العبوة الأحدث مع الهالة المضيئة */}
          <View style={[styles.heroWrap, { height: heroHeight }]}>
            <Image
              source={require("../../assets/images/flux-product.png")}
              style={styles.productImage}
              resizeMode="contain"
            />
          </View>

          {/* عنوان إدخال الرمز */}
          <Text
            style={[
              styles.promptTitle,
              isLargeTV && { fontSize: 25 },
              isCompactHeight && { fontSize: 19 },
            ]}
          >
            {promptTitle}
          </Text>

          {/* مؤشرات الرمز السري */}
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

          {/* رسالة الخطأ */}
          <View style={styles.errorWrap}>
            {error ? (
              <Text style={styles.errorText}>{error}</Text>
            ) : (
              <View style={{ height: 18 }} />
            )}
          </View>

          {/* لوحة الأرقام الزجاجية الداكنة */}
          <View style={[styles.keypadCard, { maxWidth: keypadMaxWidth }]}>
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
                        android_ripple={{ color: "rgba(242, 92, 5, 0.25)", borderless: false }}
                        style={({ pressed }) => [
                          styles.iconOnlyBtn,
                          { height: keyHeight },
                          pressed && styles.padBtnPressed,
                        ]}
                        onPress={tryBiometric}
                      >
                        <MaterialCommunityIcons
                          name="fingerprint"
                          size={isLargeTV ? 38 : 34}
                          color="#F25C05"
                        />
                      </Pressable>
                    ) : (
                      <View key={di} style={[styles.iconOnlyBtn, { height: keyHeight }]} />
                    );
                  }

                  if (d === "DEL") {
                    return (
                      <Pressable
                        key={di}
                        accessibilityLabel="مسح رقم"
                        android_ripple={{ color: "rgba(255, 255, 255, 0.16)", borderless: false }}
                        style={({ pressed }) => [
                          styles.iconOnlyBtn,
                          { height: keyHeight },
                          pressed && styles.padBtnPressed,
                        ]}
                        onPress={removeDigit}
                      >
                        <MaterialCommunityIcons
                          name="backspace-outline"
                          size={isLargeTV ? 32 : 28}
                          color="#FFFFFF"
                        />
                      </Pressable>
                    );
                  }

                  return (
                    <Pressable
                      key={di}
                      android_ripple={{ color: "rgba(255, 255, 255, 0.18)", borderless: false }}
                      style={({ pressed }) => [
                        styles.padBtn,
                        { height: keyHeight },
                        pressed && styles.padBtnPressed,
                      ]}
                      onPress={() => appendDigit(d)}
                    >
                      <Text
                        style={[
                          styles.padBtnText,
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
        </ScrollView>
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
    paddingVertical: 24,
  },
  subtitle: {
    color: "#E2EEFF",
    fontSize: 20,
    fontFamily: "Cairo",
    fontWeight: "600",
    textAlign: "center",
    marginBottom: 6,
    letterSpacing: 0.3,
  },
  heroWrap: {
    width: "100%",
    maxWidth: 360,
    alignItems: "center",
    justifyContent: "center",
    marginVertical: 4,
  },
  productImage: {
    width: "100%",
    height: "100%",
  },
  promptTitle: {
    color: "#FFFFFF",
    fontSize: 22,
    fontFamily: "Cairo-Bold",
    fontWeight: "700",
    textAlign: "center",
    marginTop: 6,
    marginBottom: 14,
  },
  dotsRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 16,
    marginBottom: 10,
  },
  dot: {
    width: 17,
    height: 17,
    borderRadius: 9,
    borderWidth: 1.8,
  },
  dotFilled: {
    backgroundColor: "#F25C05",
    borderColor: "#FF8A3D",
  },
  dotEmpty: {
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    borderColor: "rgba(255, 255, 255, 0.65)",
  },
  errorWrap: {
    minHeight: 20,
    marginBottom: 14,
    justifyContent: "center",
    alignItems: "center",
  },
  errorText: {
    color: "#FCA5A5",
    fontSize: 13,
    fontFamily: "Cairo-Bold",
    fontWeight: "700",
    textAlign: "center",
  },
  keypadCard: {
    width: "100%",
    backgroundColor: "rgba(28, 56, 108, 0.56)",
    borderRadius: 22,
    borderWidth: 1.2,
    borderColor: "rgba(147, 197, 253, 0.42)",
    paddingVertical: 16,
    paddingHorizontal: 16,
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
    backgroundColor: "rgba(96, 125, 172, 0.44)",
    borderRadius: 15,
    borderWidth: 1,
    borderColor: "rgba(191, 219, 254, 0.34)",
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  iconOnlyBtn: {
    flex: 1,
    borderRadius: 15,
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  padBtnPressed: {
    backgroundColor: "rgba(242, 92, 5, 0.28)",
    borderColor: "rgba(242, 92, 5, 0.75)",
    transform: [{ scale: 0.96 }],
  },
  padBtnText: {
    fontSize: 24,
    fontWeight: "700",
    color: "#FFFFFF",
    fontFamily: "Cairo-Bold",
  },
});
