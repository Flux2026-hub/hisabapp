import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";
import { FLUX_LOGO_DATA_URI } from "./logoData";

export const CUSTOM_LOGO_KEY = "flux_custom_logo_uri";
let cachedLogo: string | null | undefined = undefined;

export function clearLogoCache() {
  cachedLogo = undefined;
}

export async function getCustomLogoUri(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(CUSTOM_LOGO_KEY);
  } catch {
    return null;
  }
}

export async function saveCustomLogo(sourceUri: string): Promise<string> {
  const prev = await getCustomLogoUri();
  const ext = sourceUri.toLowerCase().includes(".png") ? "png" : "jpg";
  const dest = `${FileSystem.documentDirectory}company_logo_${Date.now()}.${ext}`;
  await FileSystem.copyAsync({ from: sourceUri, to: dest });
  await AsyncStorage.setItem(CUSTOM_LOGO_KEY, dest);
  if (prev && prev !== dest) {
    FileSystem.deleteAsync(prev, { idempotent: true }).catch(() => {});
  }
  clearLogoCache();
  return dest;
}

export async function resetCustomLogo(): Promise<void> {
  const prev = await getCustomLogoUri();
  await AsyncStorage.removeItem(CUSTOM_LOGO_KEY);
  if (prev) {
    FileSystem.deleteAsync(prev, { idempotent: true }).catch(() => {});
  }
  clearLogoCache();
}

export async function getLogoBase64(): Promise<string | null> {
  if (cachedLogo !== undefined) return cachedLogo;
  try {
    const uri = await getCustomLogoUri();
    if (uri) {
      const b64 = await FileSystem.readAsStringAsync(uri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      if (b64) {
        const mime = uri.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
        cachedLogo = `data:${mime};base64,${b64}`;
        return cachedLogo;
      }
    }
  } catch {}
  cachedLogo = FLUX_LOGO_DATA_URI;
  return cachedLogo;
}
