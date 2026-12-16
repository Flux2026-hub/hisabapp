import { sqlite } from "../db/local";
import { getGeminiModel } from "./geminiKey";

export type ParsedCommand = {
  intent:
    | "expense"
    | "income"
    | "invoice"
    | "create_customer"
    | "query_customer_balance"
    | "query_last_payment"
    | "query_stock"
    | "query_customer_statement"
    | "unknown";
  amount: number;
  description: string;
  partyName?: string;
  phone?: string;
  accountName?: string;
  cashboxName?: string;
  useContact?: boolean;
  itemName?: string;
  quantity?: number;
  unitPrice?: number;
  currencyCode?: string;
  discountValue?: number;
  salesRepName?: string;
  transcript?: string;
  error?: string;
};

type AccountingContext = {
  customers: string[];
  suppliers: string[];
  items: string[];
  cashboxes: string[];
  accounts: string[];
};

const VALID_INTENTS = new Set<ParsedCommand["intent"]>([
  "expense",
  "income",
  "invoice",
  "create_customer",
  "query_customer_balance",
  "query_last_payment",
  "query_stock",
  "query_customer_statement",
  "unknown",
]);

/** تطبيع النص العربي لتحسين مطابقة الأسماء والصناديق مع اللهجة اليمنية */
export const normalizeArabic = (input: string): string => {
  return String(input || "")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
};

const toSafeNumber = (v: unknown, fallback = 0): number => {
  if (typeof v === "number") return Number.isFinite(v) ? v : fallback;
  if (typeof v === "string") {
    const ascii = v
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .replace(/[,،\s]/g, "");
    const n = Number(ascii);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
};

const normalizeCurrency = (raw?: unknown): string | undefined => {
  if (!raw) return undefined;
  const s = normalizeArabic(String(raw));
  if (s === "sar" || s.includes("سعود")) return "SAR";
  if (s === "usd" || s.includes("دولار")) return "USD";
  if (s === "yer" || s.includes("يمن")) return "YER";
  const upper = String(raw).trim().toUpperCase();
  if (upper.length === 3) return upper;
  return undefined;
};

const extractJsonObject = (raw: string): any => {
  const cleaned = String(raw || "")
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error("استجابة غير صالحة من نموذج الذكاء الاصطناعي");
  }
};

const sanitizeParsed = (obj: any): ParsedCommand => {
  const rawIntent = String(obj?.intent || "unknown").trim() as ParsedCommand["intent"];
  const intent: ParsedCommand["intent"] = VALID_INTENTS.has(rawIntent) ? rawIntent : "unknown";
  const cleanOpt = (v: unknown): string | undefined => {
    const s = typeof v === "string" ? v.trim() : "";
    return s && s.toLowerCase() !== "null" ? s : undefined;
  };
  const qty = toSafeNumber(obj?.quantity, 0);
  const uPrice = toSafeNumber(obj?.unitPrice, 0);
  const disc = toSafeNumber(obj?.discountValue, 0);

  return {
    intent,
    amount: Math.max(0, toSafeNumber(obj?.amount, 0)),
    description: cleanOpt(obj?.description) || "",
    partyName: cleanOpt(obj?.partyName),
    phone: cleanOpt(obj?.phone)?.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))),
    accountName: cleanOpt(obj?.accountName),
    cashboxName: cleanOpt(obj?.cashboxName),
    useContact: Boolean(obj?.useContact),
    itemName: cleanOpt(obj?.itemName),
    quantity: qty > 0 ? qty : undefined,
    unitPrice: uPrice > 0 ? uPrice : undefined,
    currencyCode: normalizeCurrency(obj?.currencyCode),
    discountValue: disc > 0 ? disc : undefined,
    salesRepName: cleanOpt(obj?.salesRepName),
    transcript: cleanOpt(obj?.transcript),
  };
};

// كاش سريع لمرة واحدة يمنع استدعاء Gemini مرتين لنفس الرسالة الصوتية
const voiceParseCache = new Map<string, { parsed: ParsedCommand; expiresAt: number }>();

const putVoiceCache = (transcript: string, parsed: ParsedCommand) => {
  const key = normalizeArabic(transcript);
  if (!key) return;
  const now = Date.now();
  for (const [k, v] of voiceParseCache.entries()) {
    if (v.expiresAt <= now) voiceParseCache.delete(k);
  }
  voiceParseCache.set(key, { parsed, expiresAt: now + 60_000 });
};

const takeVoiceCache = (text: string): ParsedCommand | null => {
  const key = normalizeArabic(text);
  if (!key) return null;
  const hit = voiceParseCache.get(key);
  if (!hit) return null;
  voiceParseCache.delete(key);
  if (hit.expiresAt <= Date.now()) return null;
  return hit.parsed;
};

const loadAccountingContext = async (): Promise<AccountingContext> => {
  try {
    const [customers, suppliers, items, cashboxes, accounts]: any[] = await Promise.all([
      sqlite.getAllAsync("SELECT name FROM customers ORDER BY name LIMIT 60").catch(() => []),
      sqlite.getAllAsync("SELECT name FROM suppliers ORDER BY name LIMIT 40").catch(() => []),
      sqlite.getAllAsync("SELECT name FROM items ORDER BY name LIMIT 60").catch(() => []),
      sqlite
        .getAllAsync(
          "SELECT name, currency_code FROM cashboxes WHERE account_code IS NOT NULL AND account_code != '' ORDER BY name LIMIT 20"
        )
        .catch(() => []),
      sqlite
        .getAllAsync(
          `SELECT a.name FROM accounts a
           WHERE LOWER(a.account_type) IN ('expense', 'revenue')
             AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.parent_code = a.code)
           ORDER BY a.code LIMIT 40`
        )
        .catch(() => []),
    ]);
    return {
      customers: (customers || []).map((r: any) => String(r.name || "").trim()).filter(Boolean),
      suppliers: (suppliers || []).map((r: any) => String(r.name || "").trim()).filter(Boolean),
      items: (items || []).map((r: any) => String(r.name || "").trim()).filter(Boolean),
      cashboxes: (cashboxes || [])
        .map((r: any) => `${String(r.name || "").trim()} (${String(r.currency_code || "YER")})`)
        .filter(Boolean),
      accounts: (accounts || []).map((r: any) => String(r.name || "").trim()).filter(Boolean),
    };
  } catch {
    return { customers: [], suppliers: [], items: [], cashboxes: [], accounts: [] };
  }
};

const buildPrompt = (ctx: AccountingContext, mode: "text" | "voice", text?: string): string => {
  const contextBlock = [
    ctx.customers.length ? `- العملاء المسجّلون: ${ctx.customers.join("، ")}` : "",
    ctx.suppliers.length ? `- الموردون المسجّلون: ${ctx.suppliers.join("، ")}` : "",
    ctx.items.length ? `- الأصناف المسجّلة: ${ctx.items.join("، ")}` : "",
    ctx.cashboxes.length ? `- الصناديق والمحافظ: ${ctx.cashboxes.join("، ")}` : "",
    ctx.accounts.length ? `- حسابات المصروفات والإيرادات: ${ctx.accounts.join("، ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const header =
    mode === "voice"
      ? `أنت مساعد محاسبي ذكي لتطبيق "فلوكس" وتفهم جميع اللهجات العربية (خاصة اللهجة اليمنية) بطلاقة.
استمع للرسالة الصوتية المرفقة، وقم في خطوة واحدة بـ:
(أ) كتابة النص العربي الدقيق لما سمعته في حقل "transcript".
(ب) تحليل الأمر المحاسبي بدقة وإرجاع كائن JSON واحد فقط.`
      : `أنت مساعد محاسبي ذكي لتطبيق "فلوكس" وتفهم جميع اللهجات العربية (خاصة اللهجة اليمنية) بطلاقة.
حلّل النص التالي واستخرج البيانات المحاسبية بدقة في كائن JSON واحد فقط.
النص: "${text || ""}"`;

  return `${header}

${contextBlock ? `بيانات النظام الحالية (طابق الأسماء القريبة نطقاً مع أقرب اسم مسجّل هنا بدقة):\n${contextBlock}\n` : ""}
قواعد تحديد النية (intent):
1. "expense": دفع، صرف، سداد لمورد، شراء مصروف (بنزين، إيجار، رواتب، دعاية، تحويل...). استخرج partyName وaccountName وcashboxName وcurrencyCode إن ذُكرت.
2. "income": استلام، قبض، تحصيل، دفعة من عميل، دخل، إيداع. استخرج partyName وaccountName وcashboxName وcurrencyCode إن ذُكرت.
3. "create_customer": إضافة أو تسجيل عميل جديد (partyName، phone).
4. "invoice": إصدار فاتورة مبيعات أو بيع أصناف (partyName، itemName، quantity، unitPrice، currencyCode، discountValue، salesRepName).
5. "query_customer_balance": سؤال عن رصيد أو حساب عميل (كم على فلان، رصيد فلان).
6. "query_last_payment": سؤال عن آخر سداد أو آخر دفعة لعميل.
7. "query_stock": سؤال عن كمية أو مخزون صنف (كم باقي من، كم في المخزن).
8. "query_customer_statement": طلب كشف حساب عميل (كشف حساب فلان، أرسل كشف فلان).
9. "unknown": أي كلام غير محاسبي أو تذكير عادي.

قواعد دقيقة للأرقام واللهجة اليمنية:
- حوّل الأرقام المنطوقة إلى أرقام صحيحة: "نص ألف"=500، "ألفين"=2000، "عشرة ألف"=10000، "خمسين ألف"=50000، "مية ألف"=100000، "نص مليون"=500000.
- العملات: "YER" (يمني / ريال يمني)، "SAR" (سعودي / ريال سعودي)، "USD" (دولار). للفاتورة اجعل الافتراضي "YER" إذا لم تُذكر.
- الصندوق/المحفظة قد يُذكر مثل: "الكريمي"، "العمقي"، "جيب"، "فلوسك"، "محفظة"، "بنك"، "صندوق"، "كاش" — طابقه مع أقرب اسم من قائمة الصناديق أعلاه.
- أرجع JSON صالحاً فقط بدون أي شرح أو Markdown.

صيغة الـ JSON المطلوبة:
{
  ${mode === "voice" ? '"transcript": "النص المسموع بالعربية",' : ""}
  "intent": "expense|income|invoice|create_customer|query_customer_balance|query_last_payment|query_stock|query_customer_statement|unknown",
  "amount": 0,
  "description": "وصف مختصر واضح",
  "partyName": "",
  "phone": "",
  "accountName": "",
  "cashboxName": "",
  "itemName": "",
  "quantity": 0,
  "unitPrice": 0,
  "currencyCode": "YER",
  "discountValue": 0,
  "salesRepName": ""
}`;
};

const JSON_CONFIG = {
  responseMimeType: "application/json",
  temperature: 0.1,
};

/** تحليل الرسالة الصوتية مباشرة في طلب واحد (تفريغ + استخراج JSON) */
export const parseArabicVoiceCommand = async (
  base64Audio: string,
  mimeType = "audio/ogg"
): Promise<{ transcript: string; parsed: ParsedCommand }> => {
  const ctx = await loadAccountingContext();
  const model = await getGeminiModel("gemini-3.5-flash-lite", JSON_CONFIG);
  const prompt = buildPrompt(ctx, "voice");

  const result = await model.generateContent([
    prompt,
    { inlineData: { data: base64Audio, mimeType } },
  ]);

  const rawText = result.response.text();
  const obj = extractJsonObject(rawText);
  const parsed = sanitizeParsed(obj);
  const transcript = (parsed.transcript || "").trim();

  if (transcript) {
    putVoiceCache(transcript, parsed);
  }
  return { transcript, parsed };
};

export const parseArabicCommand = async (text: string): Promise<ParsedCommand> => {
  try {
    // إذا كان النص قادماً للتو من parseArabicVoiceCommand نستخدم النتيجة فوراً بدون طلب ثانٍ
    const cached = takeVoiceCache(text);
    if (cached) return cached;

    const ctx = await loadAccountingContext();
    const model = await getGeminiModel("gemini-3.5-flash-lite", JSON_CONFIG);
    const prompt = buildPrompt(ctx, "text", text);

    const result = await model.generateContent(prompt);
    const response = result.response.text();
    const obj = extractJsonObject(response);
    return sanitizeParsed(obj);
  } catch (error: any) {
    console.error("Gemini parsing error:", error);
    return {
      intent: "unknown",
      amount: 0,
      description: "",
      error: String(error?.message || error),
    };
  }
};
