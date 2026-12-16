import * as SecureStore from "expo-secure-store";
import { GoogleGenerativeAI, type GenerationConfig } from "@google/generative-ai";

export const GEMINI_KEY_STORAGE = "gemini_api_key";

export function getEnvGeminiApiKey(): string {
  return (process.env.EXPO_PUBLIC_GEMINI_API_KEY || "").trim();
}

export async function getStoredGeminiApiKey(): Promise<string> {
  try {
    const saved = await SecureStore.getItemAsync(GEMINI_KEY_STORAGE);
    return (saved || "").trim();
  } catch {
    return "";
  }
}

export async function getGeminiApiKey(): Promise<string> {
  const stored = await getStoredGeminiApiKey();
  if (stored) return stored;
  return getEnvGeminiApiKey();
}

export async function saveGeminiApiKey(key: string): Promise<boolean> {
  try {
    const clean = (key || "").trim();
    if (!clean) {
      await SecureStore.deleteItemAsync(GEMINI_KEY_STORAGE);
    } else {
      await SecureStore.setItemAsync(GEMINI_KEY_STORAGE, clean);
    }
    return true;
  } catch (e) {
    console.error("Failed to save Gemini API key:", e);
    return false;
  }
}

export async function getGeminiModel(
  modelName = "gemini-3.5-flash-lite",
  generationConfig?: GenerationConfig
) {
  const key = await getGeminiApiKey();
  if (!key) {
    throw new Error("مفتاح Gemini API غير مضبوط — أضفه من شاشة الإعدادات ← إعدادات بوت تليجرام");
  }
  const genAI = new GoogleGenerativeAI(key);
  return genAI.getGenerativeModel({
    model: modelName,
    ...(generationConfig ? { generationConfig } : {}),
  });
}

export async function testGeminiApiKey(overrideKey?: string): Promise<{ ok: boolean; message: string }> {
  const key = (overrideKey !== undefined ? overrideKey.trim() : "") || (await getGeminiApiKey());
  if (!key) {
    return { ok: false, message: "الرجاء إدخال مفتاح Gemini API أولاً." };
  }
  try {
    const genAI = new GoogleGenerativeAI(key);
    const model = genAI.getGenerativeModel({ model: "gemini-3.5-flash-lite" });
    const res = await model.generateContent("أجب بكلمة واحدة فقط: جاهز");
    const txt = (res?.response?.text?.() || "").trim();
    return {
      ok: true,
      message: txt ? `الاتصال بنموذج Gemini 2.5 Flash ناجح (${txt.slice(0, 30)}). الأوامر الصوتية جاهزة للعمل.` : "تم التحقق من المفتاح بنجاح.",
    };
  } catch (e: any) {
    const raw = String(e?.message || e || "");
    if (raw.includes("API_KEY_INVALID") || raw.includes("400") || raw.includes("403")) {
      return { ok: false, message: "المفتاح غير صالح أو مرفوض من Google AI Studio. تأكد من نسخه بشكل كامل." };
    }
    return { ok: false, message: raw || "تعذر الاتصال بخدمة Gemini، تحقق من اتصال الإنترنت." };
  }
}
