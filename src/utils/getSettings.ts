import AsyncStorage from "@react-native-async-storage/async-storage";

export const SETTINGS_STORAGE_KEY = "flux_settings_v1";

export type AppSettings = {
  companyNameAr: string;
  companyNameEn: string;
  companyDescription: string;
  companyPhone1: string;
  companyPhone2: string;
  companyEmail: string;
  companyWebsite: string;
  companyAddress: string;
  taxNumber: string;
  commercialRegister: string;
  invoiceHeaderTitle: string;
  purchaseInvoiceHeaderTitle: string;
  invoiceFooterText: string;
  showLogo: boolean;
  showQR: boolean;
  showSignatures: boolean;
  signatureRight: string;
  signatureLeft: string;
  reportHeaderTitle: string;
  reportFooterText: string;
  reportShowLogo: boolean;
  darkMode: boolean;
  pinNavbar: boolean;
  lightBgColor: string;
};

export const DEFAULT_SETTINGS: AppSettings = {
  companyNameAr: "فلوكس",
  companyNameEn: "Flux",
  companyDescription: "",
  companyPhone1: "",
  companyPhone2: "",
  companyEmail: "",
  companyWebsite: "",
  companyAddress: "",
  taxNumber: "",
  commercialRegister: "",
  invoiceHeaderTitle: "",
  purchaseInvoiceHeaderTitle: "",
  invoiceFooterText: "شكراً لتعاملكم معنا",
  showLogo: true,
  showQR: false,
  showSignatures: true,
  signatureRight: "ختم الشركة وتوقيع المسؤول",
  signatureLeft: "توقيع المستلم",
  reportHeaderTitle: "فلوكس",
  reportFooterText: "نظام فلوكس المحاسبي",
  reportShowLogo: true,
  darkMode: false,
  pinNavbar: false,
  lightBgColor: "#FFFFFF",
};

let cache: AppSettings | null = null;

export async function getSettings(): Promise<AppSettings> {
  if (cache) return cache;
  try {
    const raw = await AsyncStorage.getItem(SETTINGS_STORAGE_KEY);
    cache = raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
  } catch {
    cache = { ...DEFAULT_SETTINGS };
  }
  return cache!;
}

export function clearSettingsCache() {
  cache = null;
}
