import { Alert, Linking } from "react-native";
import { getSettings } from "./getSettings";
import type { InvoicePrintData } from "./printDocument";

const fmtNum = (v: unknown, decimals = 2) => {
  const n = Number(v);
  const safe = Number.isFinite(n) ? n : 0;
  return safe.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
};

const fmtDateShort = (ts: number) => {
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  const d = new Date(ts);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * تنسيق رقم الهاتف لرابط واتساب (يدعم الأرقام اليمنية 967 والسعودية 966 والدولية)
 */
export function normalizeWhatsAppPhone(raw?: string | null): string | null {
  if (!raw) return null;
  const ascii = String(raw).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  let digits = ascii.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 9 && digits.startsWith("7")) return `967${digits}`;
  if (digits.length === 10 && digits.startsWith("07")) return `967${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith("05")) return `966${digits.slice(1)}`;
  if (digits.length === 9 && digits.startsWith("5")) return `966${digits}`;
  return digits.length >= 8 ? digits : null;
}

export async function openWhatsAppChat(phone: string | null | undefined, message: string): Promise<void> {
  const normalized = normalizeWhatsAppPhone(phone);
  const encoded = encodeURIComponent(message);
  const appUrl = normalized
    ? `whatsapp://send?phone=${normalized}&text=${encoded}`
    : `whatsapp://send?text=${encoded}`;
  const webUrl = normalized
    ? `https://wa.me/${normalized}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;

  try {
    const canApp = await Linking.canOpenURL(appUrl);
    if (canApp) {
      await Linking.openURL(appUrl);
      return;
    }
    await Linking.openURL(webUrl);
  } catch {
    try {
      await Linking.openURL(webUrl);
    } catch {
      Alert.alert("تعذر فتح واتساب", "تأكد من تثبيت تطبيق واتساب على جهازك.");
    }
  }
}

export async function sendInvoiceViaWhatsApp(
  data: InvoicePrintData,
  partyBalance?: { yer?: number; sar?: number; base?: number; baseCode?: string } | null
): Promise<void> {
  const settings = await getSettings();
  const company = settings.companyNameAr || "فلوكس";
  const symbol = data.currencySymbol || data.currencyCode;
  const docTitle =
    data.type === "sales"
      ? (settings.invoiceHeaderTitle || "").trim() || "فاتورة مبيعات"
      : (settings.purchaseInvoiceHeaderTitle || "").trim() || "فاتورة مشتريات";

  const paidAmt = data.paymentType === "credit" ? Math.max(0, Number(data.paidAmount || 0)) : 0;
  const remainingAmt = data.paymentType === "credit" ? Math.max(0, Number(data.total || 0) - paidAmt) : 0;
  const payLabel =
    data.paymentType === "cash"
      ? "نقدي"
      : paidAmt > 0
        ? "آجل (بدفعة مقدمة)"
        : "آجل";

  const linesText = data.lines
    .slice(0, 10)
    .map((l, idx) => `${idx + 1}. ${l.itemName} (${l.quantity} ${l.unit || ""} × ${fmtNum(l.unitPrice)}) = ${fmtNum(l.quantity * l.unitPrice)}`)
    .join("\n");
  const extraLines = data.lines.length > 10 ? `\n... وعدد ${data.lines.length - 10} أصناف أخرى` : "";

  const parts: string[] = [
    `*${company}*`,
    `📄 *${docTitle}* رقم: *${data.invoiceNo}*`,
    `📅 التاريخ: ${fmtDateShort(data.createdAt)}`,
    `👤 ${data.partyLabel}: ${data.partyName || "—"}`,
    `💳 الدفع: ${payLabel}`,
    "",
    "*الأصناف:*",
    linesText + extraLines,
    "",
  ];

  if (Number(data.discountAmount || 0) > 0) {
    parts.push(`المجموع الفرعي: ${fmtNum(data.subtotal ?? Number(data.total) + Number(data.discountAmount || 0))} ${symbol}`);
    parts.push(`الخصم: - ${fmtNum(data.discountAmount)} ${symbol}`);
  }
  parts.push(`💰 *الإجمالي النهائي: ${fmtNum(data.total)} ${symbol}*`);

  if (data.paymentType === "credit" && paidAmt > 0) {
    parts.push(`✅ الدفعة المقدمة: ${fmtNum(paidAmt)} ${symbol}`);
    parts.push(`📌 *المتبقي آجل: ${fmtNum(remainingAmt)} ${symbol}*`);
  }

  if (partyBalance) {
    const balLines: string[] = [];
    if (Math.abs(Number(partyBalance.yer || 0)) >= 0.01) balLines.push(`${fmtNum(partyBalance.yer)} YER`);
    if (Math.abs(Number(partyBalance.sar || 0)) >= 0.01) balLines.push(`${fmtNum(partyBalance.sar)} SAR`);
    if (!balLines.length && Math.abs(Number(partyBalance.base || 0)) >= 0.01) {
      balLines.push(`${fmtNum(partyBalance.base)} ${partyBalance.baseCode || "YER"}`);
    }
    if (balLines.length) {
      parts.push(`📊 إجمالي الرصيد الحالي: ${balLines.join(" | ")}`);
    }
  }

  if (data.notes && data.notes.trim()) {
    parts.push(`📝 ملاحظات: ${data.notes.trim()}`);
  }
  if (settings.invoiceFooterText && settings.invoiceFooterText.trim()) {
    parts.push("", settings.invoiceFooterText.trim());
  }

  await openWhatsAppChat(data.partyPhone, parts.join("\n"));
}

export async function sendPartyBalanceViaWhatsApp(party: {
  kind: "customer" | "supplier";
  name: string;
  phone?: string | null;
  yer?: number;
  sar?: number;
  base?: number;
  baseCode?: string;
  currencyBalances?: Record<string, number>;
}): Promise<void> {
  const settings = await getSettings();
  const company = settings.companyNameAr || "فلوكس";
  const roleLabel = party.kind === "customer" ? "العميل" : "المورد";

  const balParts: string[] = [];
  if (party.currencyBalances && Object.keys(party.currencyBalances).length > 0) {
    for (const [cur, val] of Object.entries(party.currencyBalances)) {
      if (Math.abs(Number(val || 0)) >= 0.01) {
        balParts.push(`• *${fmtNum(val)} ${cur}*`);
      }
    }
  }
  if (!balParts.length) {
    if (Math.abs(Number(party.yer || 0)) >= 0.01) balParts.push(`• *${fmtNum(party.yer)} YER*`);
    if (Math.abs(Number(party.sar || 0)) >= 0.01) balParts.push(`• *${fmtNum(party.sar)} SAR*`);
  }
  if (!balParts.length) {
    balParts.push(`• *${fmtNum(party.base || 0)} ${party.baseCode || "YER"}*`);
  }

  const msg = [
    `*${company}*`,
    `مرحباً ${roleLabel} *${party.name}*،`,
    `📅 تاريخ الإشعار: ${fmtDateShort(Date.now())}`,
    "",
    "ملخص رصيدكم الحالي لدينا:",
    ...balParts,
    "",
    settings.invoiceFooterText?.trim() || "شكراً لتعاملكم معنا",
  ].join("\n");

  await openWhatsAppChat(party.phone, msg);
}

export async function sendStatementSummaryViaWhatsApp(params: {
  kind: "customer" | "supplier";
  name: string;
  phone?: string | null;
  from: string;
  to: string;
  totals: Array<{ currency: string; openVal: number; debit: number; credit: number; closing: number }>;
}): Promise<void> {
  const settings = await getSettings();
  const company = settings.companyNameAr || "فلوكس";
  const roleLabel = params.kind === "customer" ? "العميل" : "المورد";

  const rows = params.totals.length
    ? params.totals.map(
        (t) =>
          `💱 *${t.currency}*:\n  افتتاحي: ${fmtNum(t.openVal)} | مدين: ${fmtNum(t.debit)} | دائن: ${fmtNum(t.credit)}\n  *الرصيد الختامي: ${fmtNum(t.closing)} ${t.currency}*`
      )
    : ["لا توجد أرصدة مسجلة خلال هذه الفترة."];

  const msg = [
    `*${company}* — ملخص كشف حساب`,
    `👤 ${roleLabel}: *${params.name}*`,
    `📅 الفترة: ${params.from} إلى ${params.to}`,
    "",
    ...rows,
    "",
    settings.invoiceFooterText?.trim() || "شكراً لتعاملكم معنا",
  ].join("\n");

  await openWhatsAppChat(params.phone, msg);
}

export async function sendOverdueReminderViaWhatsApp(params: {
  name: string;
  phone?: string | null;
  currency: string;
  totalDue: number;
  overdueOver30: number;
  oldestDays: number;
}): Promise<void> {
  const settings = await getSettings();
  const company = settings.companyNameAr || "فلوكس";
  const lines = [
    `*${company}*`,
    `السلام عليكم الأخ الكريم *${params.name}*،`,
    "",
    `نود تذكيركم بلطف بوجود رصيد مستحق بقيمة: *${fmtNum(params.totalDue)} ${params.currency}*`,
  ];
  if (params.overdueOver30 > 0.01) {
    lines.push(`(منها *${fmtNum(params.overdueOver30)} ${params.currency}* متأخرة لأكثر من 30 يوماً، وأقدم فاتورة منذ ${params.oldestDays} يوماً).`);
  }
  lines.push("", "نقدّر تعاونكم وتكرمكم بالسداد في أقرب وقت.", settings.invoiceFooterText?.trim() || "شكراً لتعاملكم معنا");
  await openWhatsAppChat(params.phone, lines.join("\n"));
}
