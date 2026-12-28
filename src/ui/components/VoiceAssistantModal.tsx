import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Pressable } from "./AutoGradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import * as FileSystem from "expo-file-system/legacy";
import { sqlite } from "../../db/local";
import {
  normalizeArabic,
  parseArabicCommand,
  parseArabicVoiceCommand,
  type ParsedCommand,
} from "../../utils/gemini";
import { postVoucher } from "../../utils/accountingPostings";
import {
  deleteVoiceQueueItem,
  enqueueVoiceAudio,
  enqueueVoiceText,
  getActiveVoiceQueueItems,
  isNetworkLikeError,
  markVoiceQueueExecuted,
  parseQueueItemCommand,
  processPendingVoiceQueue,
  retryVoiceQueueItem,
  subscribeVoiceQueue,
  type VoiceQueueItem,
} from "../../utils/voiceQueue";
import { useTheme } from "../ThemeContext";
import { useResponsive } from "../useResponsive";
import GradientButton from "./GradientButton";

type Props = {
  visible: boolean;
  onClose: () => void;
};

type ResolvedDraft = {
  parsed: ParsedCommand;
  transcript: string;
  queueItemId?: string | null;
  cashbox?: { id: string; name: string; currency_code: string; account_code: string } | null;
  party?: { id: string; name: string; type: "customer" | "supplier" } | null;
  account?: { id: string; code: string; name: string } | null;
  currencyCode: string;
  exchangeRate: number;
  isBase: boolean;
};

const INTENT_META: Record<
  ParsedCommand["intent"],
  { label: string; color: string; icon: keyof typeof MaterialCommunityIcons.glyphMap }
> = {
  expense: { label: "سند صرف / مصروف", color: "#DC2626", icon: "cash-minus" },
  income: { label: "سند قبض / تحصيل", color: "#059669", icon: "cash-plus" },
  invoice: { label: "فاتورة مبيعات", color: "#1E40AF", icon: "receipt-text-outline" },
  create_customer: { label: "إضافة عميل جديد", color: "#0284C7", icon: "account-plus-outline" },
  query_customer_balance: { label: "استعلام رصيد عميل", color: "#0B2545", icon: "account-cash-outline" },
  query_last_payment: { label: "استعلام آخر سداد", color: "#0B2545", icon: "history" },
  query_stock: { label: "استعلام مخزون", color: "#F97316", icon: "package-variant-closed" },
  query_customer_statement: { label: "ملخص كشف حساب", color: "#0B2545", icon: "file-document-outline" },
  unknown: { label: "غير مفهوم", color: "#64748B", icon: "help-circle-outline" },
};

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const fmt = (v: unknown) =>
  (Number.isFinite(Number(v)) ? Number(v) : 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtTimer = (sec: number) =>
  `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

const fmtTimeShort = (ts: number) => {
  try {
    const d = new Date(ts);
    const dd = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${dd} · ${hh}:${mm}`;
  } catch {
    return "";
  }
};

export default function VoiceAssistantModal({ visible, onClose }: Props) {
  const { colors } = useTheme();
  const { isTabletOrDex, modalMaxWidth } = useResponsive();
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);
  const [manualText, setManualText] = useState("");
  const [transcript, setTranscript] = useState("");
  const [draft, setDraft] = useState<ResolvedDraft | null>(null);
  const [queryAnswer, setQueryAnswer] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [queueItems, setQueueItems] = useState<VoiceQueueItem[]>([]);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const resetState = () => {
    stopTimer();
    setIsRecording(false);
    setElapsedSec(0);
    setIsProcessing(false);
    setIsSaving(false);
    setTranscript("");
    setDraft(null);
    setQueryAnswer(null);
    setErrorMsg(null);
    setInfoMsg(null);
  };

  const refreshQueue = async () => {
    try {
      const list = await getActiveVoiceQueueItems();
      setQueueItems(list);
    } catch {
      // ignore
    }
  };

  const syncQueueNow = async (includeFailed = false) => {
    if (isSyncingQueue) return;
    setIsSyncingQueue(true);
    try {
      const res = await processPendingVoiceQueue({ includeFailed });
      await refreshQueue();
      if (res.analyzedCount > 0) {
        setInfoMsg(`✅ تم تحليل ${res.analyzedCount} أمر محفوظ وهو جاهز الآن للاعتماد أدناه.`);
      } else if (res.offline && res.counts.pending > 0) {
        setInfoMsg("لا يزال الاتصال غير متوفر — ستُحلل الأوامر المحفوظة تلقائياً فور عودة الإنترنت.");
      }
    } finally {
      setIsSyncingQueue(false);
    }
  };

  useEffect(() => {
    const unsub = subscribeVoiceQueue(() => {
      void refreshQueue();
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (visible) {
      void refreshQueue().then(() => {
        void syncQueueNow(false);
      });
    } else {
      if (isRecording) {
        try {
          void audioRecorder.stop();
        } catch {}
      }
      resetState();
      setManualText("");
    }
    return () => stopTimer();
  }, [visible]);

  const findBestByName = <T extends { name: string }>(rows: T[], query?: string): T | null => {
    if (!query || !rows.length) return null;
    const norm = normalizeArabic(query);
    if (!norm) return null;
    const exact = rows.find((r) => normalizeArabic(r.name) === norm);
    if (exact) return exact;
    const contains = rows.find((r) => normalizeArabic(r.name).includes(norm));
    if (contains) return contains;
    const tokens = norm.split(" ").filter((t) => t.length >= 2);
    if (tokens.length) {
      const allTok = rows.find((r) => tokens.every((t) => normalizeArabic(r.name).includes(t)));
      if (allTok) return allTok;
      const anyTok = rows.find((r) => tokens.some((t) => normalizeArabic(r.name).includes(t)));
      if (anyTok) return anyTok;
    }
    return null;
  };

  const resolveCashbox = async (cashboxName?: string, preferredCurrency?: string) => {
    const allBoxes: any[] =
      (await sqlite.getAllAsync(
        "SELECT id, name, COALESCE(currency_code,'YER') currency_code, account_code, cashbox_type FROM cashboxes WHERE account_code IS NOT NULL AND account_code != ''"
      )) || [];
    if (!allBoxes.length) return null;
    if (cashboxName) {
      const m = findBestByName(allBoxes, cashboxName);
      if (m) return m;
    }
    if (preferredCurrency) {
      const byCur = allBoxes.find(
        (b) => String(b.currency_code).toUpperCase() === preferredCurrency.toUpperCase()
      );
      if (byCur) return byCur;
    }
    return (
      allBoxes.find((b) => String(b.currency_code).toUpperCase() === "YER") ||
      allBoxes[0]
    );
  };

  const resolveAccount = async (kind: "expense" | "income", accountName?: string, description?: string) => {
    const accType = kind === "expense" ? "expense" : "revenue";
    const leafAccounts: any[] =
      (await sqlite.getAllAsync(
        `SELECT a.id, a.code, a.name FROM accounts a
         WHERE LOWER(a.account_type) = ?
           AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.parent_code = a.code)
         ORDER BY a.code`,
        [accType]
      )) || [];
    if (accountName) {
      const m = findBestByName(leafAccounts, accountName);
      if (m) return m;
    }
    if (description) {
      const m = findBestByName(leafAccounts, description);
      if (m) return m;
    }
    const prefCode = kind === "expense" ? "5110" : "4104";
    return leafAccounts.find((a) => a.code === prefCode) || leafAccounts[0] || null;
  };

  const handleQueryIntent = async (parsed: ParsedCommand): Promise<string> => {
    if (parsed.intent === "query_stock") {
      const items: any[] =
        (await sqlite.getAllAsync(
          "SELECT name, sku, unit, COALESCE(stock_quantity,0) stock_quantity, COALESCE(average_cost,0) average_cost FROM items ORDER BY name"
        )) || [];
      const found = findBestByName(items, parsed.itemName || parsed.description);
      if (!found) return `لم يتم العثور على صنف باسم «${parsed.itemName || parsed.description}».`;
      return `📦 الصنف: ${found.name} (${found.sku})\nالكمية المتوفرة: ${fmt(found.stock_quantity)} ${found.unit}\nمتوسط التكلفة: ${fmt(found.average_cost)} YER`;
    }

    const customers: any[] =
      (await sqlite.getAllAsync(
        "SELECT id, code, name, phone, COALESCE(balance,0) balance, COALESCE(balance_yer,0) balance_yer, COALESCE(balance_sar,0) balance_sar FROM customers ORDER BY name"
      )) || [];
    const cust = findBestByName(customers, parsed.partyName || parsed.description);
    if (!cust) return `لم يتم العثور على عميل باسم «${parsed.partyName || parsed.description}».`;

    if (parsed.intent === "query_customer_balance" || parsed.intent === "query_customer_statement") {
      const parts = [
        `👤 العميل: ${cust.name} (${cust.code || ""})`,
        `• رصيد YER: ${fmt(cust.balance_yer)} YER`,
      ];
      if (Math.abs(Number(cust.balance_sar || 0)) >= 0.01) {
        parts.push(`• رصيد SAR: ${fmt(cust.balance_sar)} SAR`);
      }
      parts.push(`• الإجمالي المعادل: ${fmt(cust.balance)} YER`);
      return parts.join("\n");
    }

    if (parsed.intent === "query_last_payment") {
      const lastV: any = await sqlite.getFirstAsync(
        "SELECT voucher_no, amount, COALESCE(currency_code,'YER') currency_code, created_at, description FROM vouchers WHERE party_type = 'customer' AND party_id = ? AND voucher_type = 'receipt' ORDER BY created_at DESC LIMIT 1",
        [cust.id]
      );
      if (!lastV) return `👤 العميل ${cust.name}: لا توجد سندات قبض مسجّلة له حتى الآن.`;
      const dt = new Date(Number(lastV.created_at)).toLocaleDateString("ar-YE");
      return `👤 آخر سداد من ${cust.name}:\n💰 المبلغ: ${fmt(lastV.amount)} ${lastV.currency_code}\n🧾 المرجع: ${lastV.voucher_no}\n📅 التاريخ: ${dt}`;
    }

    return "تم تنفيذ الاستعلام.";
  };

  const prepareDraftOrAnswer = async (
    heardText: string,
    parsed: ParsedCommand,
    queueItemId: string | null = null
  ) => {
    setErrorMsg(null);
    setInfoMsg(null);
    setQueryAnswer(null);
    setDraft(null);
    setTranscript(heardText);

    if (parsed.error) {
      setErrorMsg(parsed.error);
      return;
    }
    if (parsed.intent === "unknown") {
      setErrorMsg("لم يتم التعرف على أمر محاسبي واضح. يمكنك تعديل النص وإعادة التحليل أو حذفه.");
      if (heardText) setManualText(heardText);
      return;
    }

    // الاستعلامات تُنفَّذ فوراً للعرض فقط بدون تعديل البيانات
    if (
      parsed.intent === "query_customer_balance" ||
      parsed.intent === "query_last_payment" ||
      parsed.intent === "query_stock" ||
      parsed.intent === "query_customer_statement"
    ) {
      const answer = await handleQueryIntent(parsed);
      setQueryAnswer(answer);
      if (queueItemId) {
        await markVoiceQueueExecuted(queueItemId, "تم عرض نتيجة الاستعلام");
        await refreshQueue();
      }
      return;
    }

    // العمليات المالية: تجهيز بطاقة معاينة وتأكيد قبل الحفظ (الخيار الثاني)
    const curCode = (parsed.currencyCode || "YER").toUpperCase();
    const curRow: any = await sqlite.getFirstAsync(
      "SELECT code, COALESCE(exchange_rate,1) exchange_rate, COALESCE(is_base,0) is_base FROM currencies WHERE UPPER(code) = ? LIMIT 1",
      [curCode]
    );
    const exchangeRate = curRow?.is_base ? 1 : Number(curRow?.exchange_rate || 1) || 1;
    const isBase = Boolean(curRow?.is_base) || curCode === "YER";

    let cashbox = null;
    let party: ResolvedDraft["party"] = null;
    let account = null;

    if (parsed.intent === "expense" || parsed.intent === "income") {
      cashbox = await resolveCashbox(parsed.cashboxName, curCode);
      if (parsed.partyName) {
        const [custs, supps]: any[] = await Promise.all([
          sqlite.getAllAsync("SELECT id, name FROM customers ORDER BY name"),
          sqlite.getAllAsync("SELECT id, name FROM suppliers ORDER BY name"),
        ]);
        const cMatch = findBestByName(custs || [], parsed.partyName);
        const sMatch = findBestByName(supps || [], parsed.partyName);
        if (parsed.intent === "income" && cMatch) party = { id: (cMatch as any).id, name: cMatch.name, type: "customer" };
        else if (parsed.intent === "expense" && sMatch) party = { id: (sMatch as any).id, name: sMatch.name, type: "supplier" };
        else if (cMatch) party = { id: (cMatch as any).id, name: cMatch.name, type: "customer" };
        else if (sMatch) party = { id: (sMatch as any).id, name: sMatch.name, type: "supplier" };
      }
      if (!party) {
        account = await resolveAccount(parsed.intent, parsed.accountName, parsed.description);
      }
    }

    setDraft({
      parsed,
      transcript: heardText,
      queueItemId,
      cashbox,
      party,
      account,
      currencyCode: curCode,
      exchangeRate,
      isBase,
    });
  };

  const startRecording = async () => {
    try {
      setErrorMsg(null);
      setInfoMsg(null);
      setQueryAnswer(null);
      setDraft(null);
      const perm = await AudioModule.requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert("إذن المايكروفون", "يرجى السماح للتطبيق باستخدام المايكروفون لتسجيل الأوامر الصوتية.");
        return;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
      setIsRecording(true);
      setElapsedSec(0);
      stopTimer();
      timerRef.current = setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    } catch (e: any) {
      setErrorMsg(`تعذر بدء التسجيل: ${String(e?.message || e)}`);
    }
  };

  const stopAndAnalyze = async () => {
    stopTimer();
    setIsRecording(false);
    setIsProcessing(true);
    setErrorMsg(null);
    setInfoMsg(null);
    let uri: string | null = null;
    let savedToOfflineQueue = false;
    try {
      await audioRecorder.stop();
      uri = audioRecorder.uri || null;
      if (!uri) throw new Error("لم يتم حفظ ملف التسجيل الصوتي");

      const base64Audio = await FileSystem.readAsStringAsync(uri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      if (!base64Audio) throw new Error("التسجيل الصوتي فارغ، حاول التحدث بوضوح");

      const { transcript: heard, parsed } = await parseArabicVoiceCommand(base64Audio, "audio/mp4");
      if (parsed.error && isNetworkLikeError(parsed.error)) {
        await enqueueVoiceAudio(uri, "app");
        savedToOfflineQueue = true;
        await refreshQueue();
        setInfoMsg("💾 لا يوجد اتصال بالإنترنت — تم حفظ الأمر الصوتي في قائمة الانتظار، وسيُحلل تلقائياً عند عودة النت لمراجعته واعتماده.");
        return;
      }
      if (!heard) throw new Error("لم يُسمع كلام واضح في التسجيل");
      await prepareDraftOrAnswer(heard, parsed, null);
    } catch (e: any) {
      const msg = String(e?.message || e || "");
      if (uri && isNetworkLikeError(e)) {
        try {
          await enqueueVoiceAudio(uri, "app");
          savedToOfflineQueue = true;
          await refreshQueue();
          setInfoMsg("💾 لا يوجد اتصال بالإنترنت — تم حفظ الأمر الصوتي في قائمة الانتظار، وسيُحلل تلقائياً عند عودة النت لمراجعته واعتماده.");
          return;
        } catch {
          // fall through to error
        }
      }
      if (msg.includes("مفتاح") || msg.includes("API_KEY_INVALID")) {
        setErrorMsg("مفتاح Gemini API غير مضبوط أو غير صالح — تحقق منه في الإعدادات.");
      } else {
        setErrorMsg(msg || "تعذر تحليل الصوت، حاول مرة أخرى.");
      }
    } finally {
      setIsProcessing(false);
      if (uri && !savedToOfflineQueue) {
        await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
      }
    }
  };

  const analyzeManualText = async () => {
    const clean = manualText.trim();
    if (!clean) return;
    setIsProcessing(true);
    setErrorMsg(null);
    setInfoMsg(null);
    setQueryAnswer(null);
    setDraft(null);
    try {
      const parsed = await parseArabicCommand(clean);
      if (parsed.error && isNetworkLikeError(parsed.error)) {
        await enqueueVoiceText(clean, "app");
        setManualText("");
        await refreshQueue();
        setInfoMsg("💾 لا يوجد اتصال بالإنترنت — تم حفظ الأمر النصي في قائمة الانتظار ليُحلل تلقائياً عند عودة النت.");
        return;
      }
      await prepareDraftOrAnswer(clean, parsed, null);
    } catch (e: any) {
      if (isNetworkLikeError(e)) {
        await enqueueVoiceText(clean, "app");
        setManualText("");
        await refreshQueue();
        setInfoMsg("💾 لا يوجد اتصال بالإنترنت — تم حفظ الأمر النصي في قائمة الانتظار ليُحلل تلقائياً عند عودة النت.");
      } else {
        setErrorMsg(String(e?.message || e));
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const reviewQueuedItem = async (item: VoiceQueueItem) => {
    const parsed = parseQueueItemCommand(item);
    if (!parsed) {
      setErrorMsg("تعذر قراءة بيانات الأمر المحفوظ.");
      return;
    }
    await prepareDraftOrAnswer(item.transcript || item.raw_text || "", parsed, item.id);
  };

  const handleDeleteQueueItem = (item: VoiceQueueItem) => {
    Alert.alert("حذف الأمر المحفوظ", "هل تريد حذف هذا الأمر من قائمة الانتظار؟", [
      { text: "إلغاء", style: "cancel" },
      {
        text: "حذف",
        style: "destructive",
        onPress: async () => {
          if (draft?.queueItemId === item.id) setDraft(null);
          await deleteVoiceQueueItem(item.id);
          await refreshQueue();
        },
      },
    ]);
  };

  const confirmAndSaveDraft = async () => {
    if (!draft) return;
    const { parsed, queueItemId } = draft;
    setIsSaving(true);
    try {
      const now = Date.now();

      if (parsed.intent === "create_customer") {
        const name = (parsed.partyName || "").trim();
        if (!name) throw new Error("اسم العميل غير واضح في الأمر");
        const lastRows: any[] = (await sqlite.getAllAsync("SELECT code FROM customers")) || [];
        let maxNum = 0;
        for (const r of lastRows) {
          const n = parseInt(String(r.code || "").replace(/\D/g, ""), 10);
          if (!Number.isNaN(n) && n > maxNum) maxNum = n;
        }
        const code = `CUS-${String(maxNum + 1).padStart(3, "0")}`;
        await sqlite.runAsync(
          "INSERT INTO customers (id, code, name, phone, balance, balance_yer, balance_sar, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0, 0, ?, ?)",
          [newId(), code, name, parsed.phone || "", now, now]
        );
        if (queueItemId) {
          await markVoiceQueueExecuted(queueItemId, `تمت إضافة العميل ${name} (${code})`);
          await refreshQueue();
        }
        Alert.alert("تم بنجاح ✅", `تمت إضافة العميل «${name}» برمز ${code}`);
        resetState();
        return;
      }

      if (parsed.intent === "expense" || parsed.intent === "income") {
        const amount = Number(parsed.amount || 0);
        if (amount <= 0) throw new Error("المبلغ غير واضح أو يساوي صفر");
        if (!draft.cashbox) throw new Error("لا يوجد صندوق مرتبط بحساب محاسبي");
        if (!draft.party && !draft.account) throw new Error("تعذر تحديد الطرف أو الحساب المقابل للسند");

        const voucherType = parsed.intent === "income" ? "receipt" : "payment";
        const voucherId = newId();
        const voucherNo = `${voucherType === "receipt" ? "RCV" : "PAY"}-${String(now).slice(-6)}`;
        const curCode = draft.cashbox.currency_code || draft.currencyCode || "YER";
        const curRow: any = await sqlite.getFirstAsync(
          "SELECT COALESCE(exchange_rate,1) exchange_rate, COALESCE(is_base,0) is_base FROM currencies WHERE UPPER(code) = ? LIMIT 1",
          [curCode.toUpperCase()]
        );
        const rate = curRow?.is_base ? 1 : Number(curRow?.exchange_rate || 1) || 1;
        const amountBase = amount * rate;

        const partyType = draft.party ? draft.party.type : "account";
        const partyId = draft.party ? draft.party.id : draft.account!.code;
        const partyName = draft.party ? draft.party.name : draft.account!.name;
        const desc = parsed.description || (voucherType === "receipt" ? "سند قبض صوتي" : "سند صرف صوتي");

        await sqlite.withTransactionAsync(async () => {
          await sqlite.runAsync(
            `INSERT INTO vouchers
              (id, voucher_no, voucher_type, party_type, party_id, party_name, cashbox_id, amount, currency_code, exchange_rate, party_amount, party_currency_code, party_exchange_rate, description, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [voucherId, voucherNo, voucherType, partyType, partyId, partyName, draft.cashbox!.id, amount, curCode, rate, amount, curCode, rate, desc, now]
          );

          const cbDelta = voucherType === "receipt" ? amount : -amount;
          await sqlite.runAsync("UPDATE cashboxes SET balance = COALESCE(balance, 0) + ? WHERE id = ?", [cbDelta, draft.cashbox!.id]);

          if (draft.party) {
            const curCol = curCode.toUpperCase() === "SAR" ? "balance_sar" : "balance_yer";
            const table = draft.party.type === "customer" ? "customers" : "suppliers";
            const sign =
              draft.party.type === "customer"
                ? voucherType === "receipt" ? -1 : 1
                : voucherType === "payment" ? -1 : 1;
            await sqlite.runAsync(
              `UPDATE ${table} SET balance = COALESCE(balance, 0) + ?, ${curCol} = COALESCE(${curCol}, 0) + ?, updated_at = ? WHERE id = ?`,
              [sign * amountBase, sign * amount, now, draft.party.id]
            );
          }

          await postVoucher(voucherId, voucherType, partyType, partyId, draft.cashbox!.id, amountBase, now, {
            cashAmount: amount,
            cashCurrency: curCode,
            cashRate: rate,
            partyAmount: amount,
            partyCurrency: curCode,
            partyRate: rate,
            partyName,
          });
        });

        if (queueItemId) {
          await markVoiceQueueExecuted(
            queueItemId,
            `${voucherType === "receipt" ? "سند قبض" : "سند صرف"} ${voucherNo} · ${fmt(amount)} ${curCode}`
          );
          await refreshQueue();
        }

        Alert.alert(
          "تم الترحيل بنجاح ✅",
          `${voucherType === "receipt" ? "سند قبض" : "سند صرف"} رقم ${voucherNo}\nالمبلغ: ${fmt(amount)} ${curCode}\nالطرف/الحساب: ${partyName}\nالصندوق: ${draft.cashbox.name}`
        );
        resetState();
        return;
      }

      if (parsed.intent === "invoice") {
        if (queueItemId) {
          await markVoiceQueueExecuted(queueItemId, "تمت مراجعة تفاصيل الفاتورة الصوتية");
          await refreshQueue();
        }
        Alert.alert(
          "تفاصيل الفاتورة",
          "لتفادي أخطاء الأصناف والخصومات، يُفضّل إصدار الفواتير من شاشة «فاتورة مبيعات» مباشرة باستخدام البيانات المعروضة."
        );
        resetState();
      }
    } catch (e: any) {
      Alert.alert("تعذر التنفيذ", String(e?.message || e));
    } finally {
      setIsSaving(false);
    }
  };

  const intentInfo = draft ? INTENT_META[draft.parsed.intent] : null;
  const readyCount = queueItems.filter((q) => q.status === "ready").length;
  const pendingCount = queueItems.filter((q) => q.status === "pending").length;
  const failedCount = queueItems.filter((q) => q.status === "failed").length;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 80}
        style={[styles.overlay, isTabletOrDex && { justifyContent: "center", alignItems: "center", padding: 16 }]}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View
          style={[
            styles.sheet,
            { backgroundColor: colors.surface, borderColor: colors.border },
            isTabletOrDex && { width: "92%", maxWidth: modalMaxWidth, borderRadius: 24 },
          ]}
        >
          <View style={styles.header}>
            <View style={{ flex: 1, alignItems: "flex-end" }}>
              <Text style={[styles.title, { color: colors.text }]}>المساعد الصوتي الذكي</Text>
              <Text style={[styles.sub, { color: colors.textMuted }]}>
                تحدث بطبيعتك — يعمل مع النت ويحفظ أوفلاين للاعتماد لاحقاً
              </Text>
            </View>
            <Pressable onPress={onClose} style={[styles.closeBtn, { backgroundColor: colors.bg }]}>
              <MaterialCommunityIcons name="close" size={20} color={colors.text} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="always">
            {/* زر المايكروفون الرئيسي */}
            <View style={styles.micSection}>
              <Pressable
                onPress={isRecording ? stopAndAnalyze : startRecording}
                disabled={isProcessing || isSaving}
                style={({ pressed }) => [
                  styles.micCircle,
                  {
                    backgroundColor: isRecording ? "#DC2626" : "#1E40AF",
                    opacity: pressed || isProcessing ? 0.85 : 1,
                  },
                ]}
              >
                {isProcessing ? (
                  <ActivityIndicator size="large" color="#FFFFFF" />
                ) : (
                  <MaterialCommunityIcons
                    name={isRecording ? "stop" : "microphone"}
                    size={38}
                    color="#FFFFFF"
                  />
                )}
              </Pressable>

              <Text style={[styles.micStatus, { color: isRecording ? "#DC2626" : colors.text }]}>
                {isRecording
                  ? `جارٍ التسجيل... ${fmtTimer(elapsedSec)} (اضغط للإيقاف)`
                  : isProcessing
                    ? "جارٍ التفريغ والتحليل عبر Gemini..."
                    : "اضغط على المايكروفون وتحدث (يُحفظ تلقائياً بدون نت)"}
              </Text>
            </View>

            {/* إدخال نصي بديل للأماكن المزدحمة */}
            <View style={styles.textRow}>
              <GradientButton
                title="إرسال"
                tone="orange"
                icon="send"
                compact
                onPress={analyzeManualText}
                disabled={isProcessing || !manualText.trim()}
              />
              <TextInput
                style={[styles.textInput, { backgroundColor: colors.bg, borderColor: colors.border, color: colors.text }]}
                value={manualText}
                onChangeText={setManualText}
                placeholder="أو اكتب الأمر هنا (مثلاً: صرفت 5000 بنزين)..."
                placeholderTextColor={colors.textMuted}
                textAlign="right"
                onSubmitEditing={analyzeManualText}
              />
            </View>

            {!!infoMsg && (
              <View style={[styles.infoBox, { backgroundColor: colors.isDark ? "#0C2D48" : "#EFF6FF", borderColor: "#60A5FA" }]}>
                <Text style={{ fontSize: 12.5, color: colors.isDark ? "#BFDBFE" : "#1E40AF", textAlign: "right", fontWeight: "700", lineHeight: 19 }}>
                  {infoMsg}
                </Text>
              </View>
            )}

            {!!transcript && (
              <View style={[styles.transcriptBox, { backgroundColor: colors.bg, borderColor: colors.border }]}>
                <Text style={{ fontSize: 12, color: colors.textMuted, textAlign: "right", fontWeight: "700" }}>
                  🎤 ما تم سماعه:
                </Text>
                <Text style={{ fontSize: 13.5, color: colors.text, textAlign: "right", marginTop: 3, fontWeight: "700" }}>
                  "{transcript}"
                </Text>
              </View>
            )}

            {!!errorMsg && (
              <View style={[styles.alertBox, { backgroundColor: colors.isDark ? "#7F1D1D" : "#FEF2F2", borderColor: "#FCA5A5" }]}>
                <Text style={{ fontSize: 12.5, color: colors.isDark ? "#FCA5A5" : "#B91C1C", textAlign: "right", fontWeight: "700" }}>
                  ⚠️ {errorMsg}
                </Text>
              </View>
            )}

            {!!queryAnswer && (
              <View style={[styles.answerBox, { backgroundColor: colors.isDark ? "#064E3B" : "#ECFDF5", borderColor: "#86EFAC" }]}>
                <Text style={{ fontSize: 13.5, color: colors.isDark ? "#A7F3D0" : "#065F46", textAlign: "right", lineHeight: 22, fontWeight: "700" }}>
                  {queryAnswer}
                </Text>
              </View>
            )}

            {draft && intentInfo && (
              <View style={[styles.previewCard, { backgroundColor: colors.bg, borderColor: colors.border }]}>
                <View style={styles.previewHead}>
                  <MaterialCommunityIcons name={intentInfo.icon} size={20} color={intentInfo.color} />
                  <Text style={[styles.previewTitle, { color: intentInfo.color }]}>
                    {intentInfo.label}
                    {draft.queueItemId ? " (من قائمة الانتظار)" : ""}
                  </Text>
                </View>

                {draft.parsed.amount > 0 && (
                  <View style={styles.kvRow}>
                    <Text style={[styles.kLbl, { color: colors.textMuted }]}>المبلغ:</Text>
                    <Text style={[styles.vVal, { color: colors.text }]}>
                      {fmt(draft.parsed.amount)} {draft.cashbox?.currency_code || draft.currencyCode}
                    </Text>
                  </View>
                )}

                {draft.party ? (
                  <View style={styles.kvRow}>
                    <Text style={[styles.kLbl, { color: colors.textMuted }]}>
                      {draft.party.type === "customer" ? "العميل:" : "المورد:"}
                    </Text>
                    <Text style={[styles.vVal, { color: colors.text }]}>{draft.party.name}</Text>
                  </View>
                ) : draft.account ? (
                  <View style={styles.kvRow}>
                    <Text style={[styles.kLbl, { color: colors.textMuted }]}>الحساب:</Text>
                    <Text style={[styles.vVal, { color: colors.text }]}>
                      {draft.account.name} ({draft.account.code})
                    </Text>
                  </View>
                ) : draft.parsed.partyName ? (
                  <View style={styles.kvRow}>
                    <Text style={[styles.kLbl, { color: colors.textMuted }]}>الاسم:</Text>
                    <Text style={[styles.vVal, { color: colors.text }]}>{draft.parsed.partyName}</Text>
                  </View>
                ) : null}

                {draft.cashbox && (
                  <View style={styles.kvRow}>
                    <Text style={[styles.kLbl, { color: colors.textMuted }]}>الصندوق:</Text>
                    <Text style={[styles.vVal, { color: colors.text }]}>{draft.cashbox.name}</Text>
                  </View>
                )}

                {!!draft.parsed.itemName && (
                  <View style={styles.kvRow}>
                    <Text style={[styles.kLbl, { color: colors.textMuted }]}>الصنف:</Text>
                    <Text style={[styles.vVal, { color: colors.text }]}>
                      {draft.parsed.itemName}
                      {draft.parsed.quantity ? ` × ${draft.parsed.quantity}` : ""}
                      {draft.parsed.unitPrice ? ` (سعر ${fmt(draft.parsed.unitPrice)})` : ""}
                    </Text>
                  </View>
                )}

                {!!draft.parsed.phone && (
                  <View style={styles.kvRow}>
                    <Text style={[styles.kLbl, { color: colors.textMuted }]}>الهاتف:</Text>
                    <Text style={[styles.vVal, { color: colors.text }]}>{draft.parsed.phone}</Text>
                  </View>
                )}

                {!!draft.parsed.description && (
                  <View style={styles.kvRow}>
                    <Text style={[styles.kLbl, { color: colors.textMuted }]}>البيان:</Text>
                    <Text style={[styles.vVal, { color: colors.text }]}>{draft.parsed.description}</Text>
                  </View>
                )}

                <View style={styles.previewActions}>
                  <GradientButton
                    title={draft.parsed.intent === "invoice" ? "تمت المراجعة" : "اعتماد وترحيل"}
                    tone="blue"
                    icon="check-circle-outline"
                    compact
                    onPress={confirmAndSaveDraft}
                    loading={isSaving}
                    disabled={isSaving}
                    style={{ flex: 2 }}
                  />
                  <GradientButton
                    title="إلغاء"
                    tone="subtle"
                    compact
                    onPress={resetState}
                    disabled={isSaving}
                    style={{ flex: 1 }}
                  />
                </View>
              </View>
            )}

            {/* قسم الأوامر المحفوظة أوفلاين وبانتظار الاعتماد (الخيار الثاني) */}
            {queueItems.length > 0 && (
              <View style={[styles.queueSection, { borderTopColor: colors.border }]}>
                <View style={styles.queueHeader}>
                  <View style={{ flex: 1, alignItems: "flex-end" }}>
                    <Text style={[styles.queueTitle, { color: colors.text }]}>
                      الأوامر المحفوظة ({queueItems.length})
                    </Text>
                    <Text style={{ fontSize: 11, color: colors.textMuted, textAlign: "right" }}>
                      {readyCount > 0 ? `جاهز للاعتماد: ${readyCount}` : ""}
                      {readyCount > 0 && pendingCount > 0 ? " · " : ""}
                      {pendingCount > 0 ? `بانتظار النت: ${pendingCount}` : ""}
                      {failedCount > 0 ? ` · يحتاج مراجعة: ${failedCount}` : ""}
                    </Text>
                  </View>
                  {(pendingCount > 0 || failedCount > 0) && (
                    <Pressable
                      onPress={() => syncQueueNow(true)}
                      disabled={isSyncingQueue}
                      style={[styles.syncBtn, { backgroundColor: colors.isDark ? "#1E3A5F" : "#EFF6FF", borderColor: colors.border }]}
                    >
                      {isSyncingQueue ? (
                        <ActivityIndicator size="small" color={colors.blue} />
                      ) : (
                        <>
                          <MaterialCommunityIcons name="refresh" size={15} color={colors.blue} />
                          <Text style={{ fontSize: 11.5, fontWeight: "800", color: colors.blue }}>تحليل الآن</Text>
                        </>
                      )}
                    </Pressable>
                  )}
                </View>

                <View style={{ gap: 8, marginTop: 8 }}>
                  {queueItems.map((item) => {
                    const parsed = parseQueueItemCommand(item);
                    const meta = parsed ? INTENT_META[parsed.intent] : null;
                    const srcLabel = item.source === "lockscreen" ? "من شاشة الدخول" : "من التطبيق";
                    const isSelected = draft?.queueItemId === item.id;

                    return (
                      <View
                        key={item.id}
                        style={[
                          styles.queueCard,
                          {
                            backgroundColor: colors.bg,
                            borderColor: isSelected
                              ? "#F25C05"
                              : item.status === "ready"
                                ? "#3B82F6"
                                : colors.border,
                          },
                        ]}
                      >
                        <View style={styles.queueTopRow}>
                          <View style={styles.queueBadges}>
                            <View
                              style={[
                                styles.statusPill,
                                {
                                  backgroundColor:
                                    item.status === "ready"
                                      ? "#DCFCE7"
                                      : item.status === "pending"
                                        ? "#FEF3C7"
                                        : "#FEE2E2",
                                },
                              ]}
                            >
                              <Text
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: "800",
                                  color:
                                    item.status === "ready"
                                      ? "#15803D"
                                      : item.status === "pending"
                                        ? "#B45309"
                                        : "#B91C1C",
                                }}
                              >
                                {item.status === "ready"
                                  ? "جاهز للاعتماد"
                                  : item.status === "pending"
                                    ? "بانتظار الإنترنت"
                                    : "تعذر التحليل"}
                              </Text>
                            </View>
                            <Text style={{ fontSize: 10.5, color: colors.textMuted, fontWeight: "700" }}>
                              {srcLabel}
                            </Text>
                          </View>
                          <Text style={{ fontSize: 10.5, color: colors.textMuted }}>
                            {fmtTimeShort(item.created_at)}
                          </Text>
                        </View>

                        {item.status === "ready" && parsed && meta && (
                          <View style={{ marginTop: 6 }}>
                            <View style={{ flexDirection: "row-reverse", alignItems: "center", gap: 6 }}>
                              <MaterialCommunityIcons name={meta.icon} size={16} color={meta.color} />
                              <Text style={{ fontSize: 13, fontWeight: "800", color: meta.color }}>
                                {meta.label}
                                {parsed.amount > 0 ? ` · ${fmt(parsed.amount)} ${parsed.currencyCode || "YER"}` : ""}
                              </Text>
                            </View>
                            {!!(item.transcript || parsed.description) && (
                              <Text style={{ fontSize: 12, color: colors.text, textAlign: "right", marginTop: 3 }} numberOfLines={2}>
                                "{item.transcript || parsed.description}"
                              </Text>
                            )}
                          </View>
                        )}

                        {item.status === "pending" && (
                          <Text style={{ fontSize: 12, color: colors.textMuted, textAlign: "right", marginTop: 5 }}>
                            {item.raw_text
                              ? `📝 "${item.raw_text}"`
                              : "🎤 تسجيل صوتي محفوظ على الجهاز — سيُحلل تلقائياً فور عودة الإنترنت."}
                          </Text>
                        )}

                        {item.status === "failed" && (
                          <Text style={{ fontSize: 12, color: "#DC2626", textAlign: "right", marginTop: 5 }}>
                            ⚠️ {item.error_message || "تعذر التحليل — يمكنك إعادة المحاولة."}
                          </Text>
                        )}

                        <View style={styles.queueActions}>
                          {item.status === "ready" && (
                            <Pressable
                              onPress={() => reviewQueuedItem(item)}
                              style={[styles.qActionPrimary, { backgroundColor: "#1E40AF" }]}
                            >
                              <MaterialCommunityIcons name="check-decagram-outline" size={15} color="#FFFFFF" />
                              <Text style={styles.qActionPrimaryText}>مراجعة واعتماد</Text>
                            </Pressable>
                          )}
                          {item.status === "failed" && (
                            <Pressable
                              onPress={async () => {
                                await retryVoiceQueueItem(item.id);
                                await syncQueueNow(false);
                              }}
                              style={[styles.qActionPrimary, { backgroundColor: "#F25C05" }]}
                            >
                              <MaterialCommunityIcons name="refresh" size={15} color="#FFFFFF" />
                              <Text style={styles.qActionPrimaryText}>إعادة التحليل</Text>
                            </Pressable>
                          )}
                          <Pressable
                            onPress={() => handleDeleteQueueItem(item)}
                            style={[styles.qActionDelete, { borderColor: colors.border }]}
                          >
                            <MaterialCommunityIcons name="trash-can-outline" size={15} color="#EF4444" />
                            <Text style={{ fontSize: 11.5, fontWeight: "700", color: "#EF4444" }}>حذف</Text>
                          </Pressable>
                        </View>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: "rgba(15,23,42,0.5)", justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, maxHeight: "88%", paddingBottom: 18 },
  header: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 16, paddingBottom: 10 },
  title: { fontSize: 18, fontFamily: "IBMPlexSansArabic-Bold", textAlign: "right" },
  sub: { fontSize: 11.5, textAlign: "right", marginTop: 2 },
  closeBtn: { width: 34, height: 34, borderRadius: 17, justifyContent: "center", alignItems: "center" },
  body: { paddingHorizontal: 16, paddingBottom: 36 },
  micSection: { alignItems: "center", paddingVertical: 14 },
  micCircle: { width: 84, height: 84, borderRadius: 42, justifyContent: "center", alignItems: "center", elevation: 5, shadowColor: "#0B2545", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.25, shadowRadius: 8 },
  micStatus: { fontSize: 12.5, fontWeight: "700", marginTop: 10, textAlign: "center" },
  textRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4, marginBottom: 10 },
  textInput: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 13.5 },
  infoBox: { borderWidth: 1, borderRadius: 10, padding: 10, marginTop: 4, marginBottom: 4 },
  transcriptBox: { borderWidth: 1, borderRadius: 10, padding: 10, marginTop: 4 },
  alertBox: { borderWidth: 1, borderRadius: 10, padding: 10, marginTop: 8 },
  answerBox: { borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 10 },
  previewCard: { borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 10 },
  previewHead: { flexDirection: "row-reverse", alignItems: "center", gap: 7, marginBottom: 8 },
  previewTitle: { fontSize: 14.5, fontWeight: "800" },
  kvRow: { flexDirection: "row-reverse", justifyContent: "space-between", paddingVertical: 4, gap: 8 },
  kLbl: { fontSize: 12, fontWeight: "700" },
  vVal: { fontSize: 13, fontWeight: "800", flex: 1, textAlign: "left" },
  previewActions: { flexDirection: "row-reverse", gap: 8, marginTop: 12 },
  queueSection: { marginTop: 16, paddingTop: 14, borderTopWidth: 1 },
  queueHeader: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", gap: 8 },
  queueTitle: { fontSize: 15, fontFamily: "CodecBold", textAlign: "right" },
  syncBtn: { flexDirection: "row-reverse", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1 },
  queueCard: { borderWidth: 1.2, borderRadius: 12, padding: 11 },
  queueTopRow: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", gap: 6 },
  queueBadges: { flexDirection: "row-reverse", alignItems: "center", gap: 6 },
  statusPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  queueActions: { flexDirection: "row-reverse", alignItems: "center", gap: 8, marginTop: 9 },
  qActionPrimary: { flex: 1, flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 8, borderRadius: 9 },
  qActionPrimaryText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  qActionDelete: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 4, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 9, borderWidth: 1 },
});
