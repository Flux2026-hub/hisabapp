import { useEffect, useState } from "react";
import { Image, ImageBackground, StyleSheet, Text, View } from "react-native";
import { Pressable } from "./components/AutoGradient";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import * as LocalAuthentication from "expo-local-authentication";
import { MaterialCommunityIcons } from "@expo/vector-icons";

const LEGACY_PIN_KEY = "flux_pin";
const SECURE_PIN_KEY = "flux_pin_hash_v2";
const SECURE_FAILS_KEY = "flux_pin_fails_v2";
const SECURE_LOCK_UNTIL_KEY = "flux_pin_lock_until_v2";
const SESSION_KEY = "flux_session";
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 30 * 1000;

function sha256Hex(input: string): string {
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));
  const isPrime = (n: number) => {
    for (let i = 2; i * i <= n; i++) if (n % i === 0) return false;
    return n > 1;
  };
  const h: number[] = [];
  const k: number[] = [];
  for (let p = 2; k.length < 64; p++) {
    if (!isPrime(p)) continue;
    if (h.length < 8) h.push(((Math.sqrt(p) % 1) * 0x100000000) >>> 0);
    k.push(((Math.cbrt(p) % 1) * 0x100000000) >>> 0);
  }

  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while ((bytes.length % 64) !== 56) bytes.push(0);
  const hiLen = Math.floor(bitLen / 0x100000000);
  const loLen = bitLen >>> 0;
  bytes.push(
    (hiLen >>> 24) & 0xff, (hiLen >>> 16) & 0xff, (hiLen >>> 8) & 0xff, hiLen & 0xff,
    (loLen >>> 24) & 0xff, (loLen >>> 16) & 0xff, (loLen >>> 8) & 0xff, loLen & 0xff
  );

  const w = new Array<number>(64);
  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = ((bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) | (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
      const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + k[i] + w[i]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  return h.map((v) => v.toString(16).padStart(8, "0")).join("");
}

function createSaltedPinHash(pin: string): string {
  const salt = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  let digest = sha256Hex(`${salt}:${pin}:flux-pin-v2`);
  for (let i = 0; i < 64; i++) {
    digest = sha256Hex(`${digest}:${salt}:${i}`);
  }
  return `${salt}:${digest}`;
}

function verifySaltedPinHash(pin: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [salt, expected] = parts;
  let digest = sha256Hex(`${salt}:${pin}:flux-pin-v2`);
  for (let i = 0; i < 64; i++) {
    digest = sha256Hex(`${digest}:${salt}:${i}`);
  }
  let diff = digest.length ^ expected.length;
  for (let i = 0; i < Math.min(digest.length, expected.length); i++) {
    diff |= digest.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

async function secureGet(key: string): Promise<string | null> {
  try {
    if (await SecureStore.isAvailableAsync()) {
      return await SecureStore.getItemAsync(key);
    }
  } catch {}
  return await AsyncStorage.getItem(key);
}

async function secureSet(key: string, value: string): Promise<void> {
  try {
    if (await SecureStore.isAvailableAsync()) {
      await SecureStore.setItemAsync(key, value);
      return;
    }
  } catch {}
  await AsyncStorage.setItem(key, value);
}

async function secureDelete(key: string): Promise<void> {
  try {
    if (await SecureStore.isAvailableAsync()) {
      await SecureStore.deleteItemAsync(key);
      return;
    }
  } catch {}
  await AsyncStorage.removeItem(key);
}

async function migrateLegacyPinIfNeeded(): Promise<string | null> {
  const existing = await secureGet(SECURE_PIN_KEY);
  if (existing) {
    await AsyncStorage.removeItem(LEGACY_PIN_KEY).catch(() => {});
    return existing;
  }
  const legacy = await AsyncStorage.getItem(LEGACY_PIN_KEY);
  if (legacy) {
    const hashed = createSaltedPinHash(legacy);
    await secureSet(SECURE_PIN_KEY, hashed);
    await AsyncStorage.removeItem(LEGACY_PIN_KEY);
    return hashed;
  }
  return null;
}

export async function hasPin(): Promise<boolean> {
  const stored = await migrateLegacyPinIfNeeded();
  return !!stored;
}

export async function verifyPin(pin: string): Promise<boolean> {
  const stored = await migrateLegacyPinIfNeeded();
  if (!stored) return false;
  return verifySaltedPinHash(pin, stored);
}

export async function isSessionActive(): Promise<boolean> {
  return false;
}

export async function endSession() {
  await AsyncStorage.removeItem(SESSION_KEY);
}

export async function setNewPin(pin: string) {
  const hashed = createSaltedPinHash(pin);
  await secureSet(SECURE_PIN_KEY, hashed);
  await AsyncStorage.removeItem(LEGACY_PIN_KEY).catch(() => {});
  await secureDelete(SECURE_FAILS_KEY).catch(() => {});
  await secureDelete(SECURE_LOCK_UNTIL_KEY).catch(() => {});
  await AsyncStorage.setItem(SESSION_KEY, "1");
}

export default function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const [pin, setPin] = useState("");
  const [setupMode, setSetupMode] = useState(false);
  const [firstPin, setFirstPin] = useState("");
  const [error, setError] = useState("");
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [lockUntil, setLockUntil] = useState<number>(0);
  const [remainingSec, setRemainingSec] = useState<number>(0);

  useEffect(() => {
    (async () => {
      const exists = await hasPin();
      setSetupMode(!exists);
      const savedLock = Number((await secureGet(SECURE_LOCK_UNTIL_KEY)) || 0);
      if (savedLock > Date.now()) {
        setLockUntil(savedLock);
      }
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
    if (lockUntil <= Date.now()) {
      setRemainingSec(0);
      return;
    }
    const tick = () => {
      const left = Math.ceil((lockUntil - Date.now()) / 1000);
      if (left <= 0) {
        setRemainingSec(0);
        setLockUntil(0);
        setError("");
      } else {
        setRemainingSec(left);
      }
    };
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [lockUntil]);

  useEffect(() => {
    if (biometricAvailable && !setupMode) {
      setTimeout(() => tryBiometric(), 500);
    }
  }, [biometricAvailable, setupMode]);

  const tryBiometric = async () => {
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: "الدخول",
        cancelLabel: "إلغاء",
        disableDeviceFallback: true,
      });
      if (result.success) {
        await secureDelete(SECURE_FAILS_KEY).catch(() => {});
        await secureDelete(SECURE_LOCK_UNTIL_KEY).catch(() => {});
        onUnlock();
      }
    } catch (e) {
      console.log("biometric failed", e);
    }
  };

  const appendDigit = (d: string) => {
    if (remainingSec > 0) return;
    if (pin.length >= 4) return;
    const next = pin + d;
    setPin(next);
    setError("");
    if (next.length === 4) setTimeout(() => handleComplete(next), 200);
  };

  const removeDigit = () => {
    if (remainingSec > 0) return;
    setPin(pin.slice(0, -1));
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
        setError("الرمزان غير متطابقين");
        setPin("");
        setFirstPin("");
      }
    } else {
      const ok = await verifyPin(entered);
      if (ok) {
        await secureDelete(SECURE_FAILS_KEY).catch(() => {});
        await secureDelete(SECURE_LOCK_UNTIL_KEY).catch(() => {});
        onUnlock();
      } else {
        const fails = Number((await secureGet(SECURE_FAILS_KEY)) || 0) + 1;
        if (fails >= MAX_FAILED_ATTEMPTS) {
          const until = Date.now() + LOCKOUT_MS;
          await secureSet(SECURE_FAILS_KEY, "0");
          await secureSet(SECURE_LOCK_UNTIL_KEY, String(until));
          setLockUntil(until);
          setError("محاولات خاطئة متكررة — انتظر 30 ثانية");
        } else {
          await secureSet(SECURE_FAILS_KEY, String(fails));
          setError(`رمز خاطئ (${MAX_FAILED_ATTEMPTS - fails} محاولات متبقية)`);
        }
        setPin("");
      }
    }
  };

  const digits: Array<Array<string>> = [
    ["1", "2", "3"],
    ["4", "5", "6"],
    ["7", "8", "9"],
    ["BIO", "0", "DEL"],
  ];

  const statusText = setupMode
    ? firstPin
      ? "أعد إدخال الرمز للتأكيد"
      : "أنشئ رمز قفل جديد (4 أرقام)"
    : remainingSec > 0
      ? `تم القفل مؤقتاً — انتظر ${remainingSec} ثانية`
      : "";

  return (
    <ImageBackground
      source={require("../../assets/images/lock-bg.jpg")}
      style={styles.root}
      imageStyle={{ opacity: 0.75 }}
    >
      <View style={styles.productWrap}>
        <Image
          source={require("../../assets/images/flux-product.png")}
          style={styles.productImage}
          resizeMode="contain"
        />
      </View>

      {statusText ? <Text style={styles.statusText}>{statusText}</Text> : null}

      <View style={styles.dotsRow}>
        {[0, 1, 2, 3].map((i) => (
          <View
            key={i}
            style={[styles.dot, i < pin.length ? styles.dotFilled : styles.dotEmpty]}
          />
        ))}
      </View>

      <View style={styles.errorWrap}>
        {error ? (
          <Text style={styles.errorText}>{error}</Text>
        ) : (
          <View style={{ height: 20 }} />
        )}
      </View>

      <View style={styles.pad}>
        {digits.map((row, ri) => (
          <View key={ri} style={styles.padRow}>
            {row.map((d, di) => {
              if (d === "BIO") {
                return biometricAvailable && !setupMode ? (
                  <Pressable
                    android_ripple={{ color: "rgba(0,0,0,0.1)" }}
                    key={di}
                    style={({ pressed }) => [styles.padBtn, pressed && styles.padBtnPressed]}
                    onPress={tryBiometric}
                  >
                    <MaterialCommunityIcons name="fingerprint" size={30} color="#2563EB" />
                  </Pressable>
                ) : (
                  <View key={di} style={styles.padBtn} />
                );
              }
              if (d === "DEL") {
                return (
                  <Pressable
                    android_ripple={{ color: "rgba(0,0,0,0.1)" }}
                    key={di}
                    style={({ pressed }) => [styles.padBtn, pressed && styles.padBtnPressed, remainingSec > 0 && { opacity: 0.4 }]}
                    onPress={removeDigit}
                    disabled={remainingSec > 0}
                  >
                    <MaterialCommunityIcons name="backspace-outline" size={28} color="#0B2545" />
                  </Pressable>
                );
              }
              return (
                <Pressable
                  android_ripple={{ color: "rgba(0,0,0,0.1)" }}
                  key={di}
                  style={({ pressed }) => [styles.padBtn, pressed && styles.padBtnPressed, remainingSec > 0 && { opacity: 0.4 }]}
                  onPress={() => appendDigit(d)}
                  disabled={remainingSec > 0}
                >
                  <Text style={styles.padBtnText}>{d}</Text>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </ImageBackground>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#F0F9FF",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  productWrap: { alignItems: "center", marginTop: 60, marginBottom: 20 },
  productImage: { width: 180, height: 180 },
  statusText: {
    fontSize: 14,
    fontWeight: "700",
    color: "#0B2545",
    marginBottom: 14,
    textAlign: "center",
  },
  dotsRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 20,
    marginBottom: 20,
  },
  dot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2.5,
  },
  dotFilled: {
    backgroundColor: "#2563EB",
    borderColor: "#2563EB",
  },
  dotEmpty: {
    backgroundColor: "transparent",
    borderColor: "#93C5FD",
  },
  errorWrap: {
    height: 22,
    marginBottom: 20,
    justifyContent: "center",
    alignItems: "center",
  },
  errorText: {
    color: "#DC2626",
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
  },
  pad: {
    width: "100%",
    maxWidth: 300,
  },
  padRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  padBtn: {
    width: "26%",
    aspectRatio: 1.15,
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  padBtnPressed: {
    backgroundColor: "#F8FAFC",
    transform: [{ scale: 0.95 }],
  },
  padBtnText: {
    fontSize: 26,
    fontWeight: "700",
    color: "#0B2545",
    fontFamily: "CodecBold",
  },
});
