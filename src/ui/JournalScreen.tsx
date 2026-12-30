import { useEffect, useMemo, useState } from "react";
import BackButton from "./components/BackButton";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "./components/AutoGradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import DateTimePicker from "@react-native-community/datetimepicker";
import { sqlite } from "../db/local";
import BrandBanner from "./components/BrandBanner";
import { useTheme } from "./ThemeContext";
import { buildJournalHtml, printHtml, shareHtmlAsPdf } from "../utils/printDocument";
import JournalPreviewModal, { JournalPreviewData } from "./components/JournalPreviewModal";

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

const localDateStr = (d: Date = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const localDateToMs = (s: string): number => {
  const parts = String(s || "").split("-").map(Number);
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return Date.now();
  const [y, m, d] = parts;
  const now = new Date();
  if (y === now.getFullYear() && m === now.getMonth() + 1 && d === now.getDate()) {
    return now.getTime();
  }
  return new Date(y, m - 1, d, 12, 0, 0, 0).getTime();
};

const fmtDate = (ts: number): string => {
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  const d = new Date(ts);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
};

const fmtMoney = (v: number, decimals = 2): string => {
  const safe = Number.isFinite(v) ? v : 0;
  return safe.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
};

const SOURCE_LABELS: Record<string, string> = {
  sales_invoice: "فاتورة مبيعات",
  purchase_invoice: "فاتورة مشتريات",
  sales_return: "مرتجع مبيعات",
  purchase_return: "مرتجع مشتريات",
  voucher: "سند قبض/صرف",
  cashbox_transfer: "تحويل صندوق",
  production: "أمر إنتاج",
  production_order: "أمر إنتاج",
  opening_balance: "رصيد افتتاحي",
  stock_adjustment: "تسوية جردية",
  fiscal_closing: "إقفال مالي",
};

type PartyKind = "none" | "cashbox" | "customer" | "supplier";

type JLine = {
  key: string;
  accountCode: string;
  accountName: string;
  currencyCode: string;
  exchangeRate: number;
  debit: number;
  credit: number;
  debitBase: number;
  creditBase: number;
  partyType: string | null;
  partyId: string | null;
  partyName: string | null;
  lineDesc: string;
};

export default function JournalScreen({ onBack, isActive = true }: { onBack: () => void; isActive?: boolean }) {
  const { colors } = useTheme();
  const [accounts, setAccounts] = useState<any[]>([]);
  const [cashboxes, setCashboxes] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [currencies, setCurrencies] = useState<any[]>([]);

  const [description, setDescription] = useState("");
  const [dateStr, setDateStr] = useState(localDateStr());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [currency, setCurrency] = useState<any | null>(null);
  const [exchangeRate, setExchangeRate] = useState("1");
  const [showCurrency, setShowCurrency] = useState(false);
  const [currencySearch, setCurrencySearch] = useState("");

  const [lines, setLines] = useState<JLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<any[]>([]);
  const [historySearch, setHistorySearch] = useState("");
  const [historyFilter, setHistoryFilter] = useState<"all" | "manual" | "auto">("all");
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editingEntryNo, setEditingEntryNo] = useState<string | null>(null);
  const [previewEntry, setPreviewEntry] = useState<{ row: any; data: JournalPreviewData } | null>(null);

  // حالة السطر الجديد
  const [pickAccount, setPickAccount] = useState<any | null>(null);
  const [accountSearch, setAccountSearch] = useState("");
  const [pickPartyType, setPickPartyType] = useState<PartyKind>("none");
  const [pickParty, setPickParty] = useState<any | null>(null);
  const [partySearch, setPartySearch] = useState("");
  const [pickDebit, setPickDebit] = useState("");
  const [pickCredit, setPickCredit] = useState("");
  const [lineDesc, setLineDesc] = useState("");
  const [showAccount, setShowAccount] = useState(false);
  const [showPartyPicker, setShowPartyPicker] = useState(false);
  const [lineCurrency, setLineCurrency] = useState<any | null>(null);
  const [lineExchangeRate, setLineExchangeRate] = useState("1");
  const [showLineCurrency, setShowLineCurrency] = useState(false);
  const [lineCurrencySearch, setLineCurrencySearch] = useState("");

  const baseCurrency = useMemo(
    () => currencies.find((c: any) => c.isBase) || currencies[0] || null,
    [currencies]
  );
  const baseCode = String(baseCurrency?.code || "YER");

  const getCurrencyRate = (code: string): number => {
    if (!code || code === baseCode) return 1;
    const found = currencies.find((c: any) => String(c.code) === code);
    const r = Number(found?.exchange_rate ?? found?.rate_to_base ?? found?.rate ?? 1);
    return Number.isFinite(r) && r > 0 ? r : 1;
  };

  const refreshLookups = async () => {
    try {
      const [acc, boxes, cust, supp, cur]: any[] = await Promise.all([
        sqlite.getAllAsync("SELECT id, code, name, account_type FROM accounts ORDER BY code"),
        sqlite.getAllAsync(
          "SELECT id, code, name, COALESCE(currency_code, 'YER') currency_code, COALESCE(account_code, '') account_code, COALESCE(cashbox_type, '') cashbox_type FROM cashboxes ORDER BY code"
        ),
        sqlite.getAllAsync("SELECT id, name, code, account_code FROM customers ORDER BY name"),
        sqlite.getAllAsync("SELECT id, name, code, account_code FROM suppliers ORDER BY name"),
        sqlite.getAllAsync("SELECT * FROM currencies ORDER BY is_base DESC, code"),
      ]);

      setAccounts(acc || []);
      setCashboxes(
        (boxes || []).filter(
          (b: any) => b.cashbox_type !== "group" && b.cashbox_type !== "header"
        )
      );
      setCustomers(cust || []);
      setSuppliers(supp || []);

      const normalized = (cur || []).map((c: any) => ({
        ...c,
        isBase: !!(c.is_base ?? c.isBase),
        effectiveRate: Number(c.exchange_rate ?? c.rate_to_base ?? c.rate ?? 1) || 1,
      }));
      setCurrencies(normalized);
      const base = normalized.find((c: any) => c.isBase) || normalized[0];
      if (base) {
        setCurrency((prev: any) => {
          if (prev) return prev;
          setExchangeRate("1");
          return base;
        });
      }

      await loadHistory();
    } catch (e) {
      Alert.alert("تعذر التحميل", String(e));
    }
  };

  useEffect(() => {
    if (isActive) void refreshLookups();
  }, [isActive]);

  const loadHistory = async () => {
    const rows: any = await sqlite.getAllAsync(
      `SELECT id, entry_no, description, total_debit, total_credit, currency_code, exchange_rate, source_type, source_id, created_at
       FROM journal_entries
       ORDER BY created_at DESC, id DESC
       LIMIT 40`
    );
    setHistory(rows || []);
  };

  const totalDebitBase = useMemo(() => lines.reduce((s, l) => s + l.debitBase, 0), [lines]);
  const totalCreditBase = useMemo(() => lines.reduce((s, l) => s + l.creditBase, 0), [lines]);
  const diffBase = useMemo(() => totalDebitBase - totalCreditBase, [totalDebitBase, totalCreditBase]);
  const absDiffBase = Math.abs(diffBase);

  const balanced = absDiffBase < 0.01 && totalDebitBase > 0;
  const canSave = balanced && description.trim().length > 0 && !saving && lines.length >= 2 && !!currency;

  const activeLineCurrency = lineCurrency || currency || baseCurrency;
  const activeLineRate = useMemo(() => {
    if (lineCurrency) {
      return lineCurrency.isBase ? 1 : Number(lineExchangeRate) || 0;
    }
    if (currency) {
      return currency.isBase ? 1 : Number(exchangeRate) || 0;
    }
    return 1;
  }, [lineCurrency, lineExchangeRate, currency, exchangeRate]);

  const filteredCurrencies = useMemo(() => {
    if (!currencySearch.trim()) return currencies;
    const q = currencySearch.toLowerCase();
    return currencies.filter(
      (c: any) => String(c.name).toLowerCase().includes(q) || String(c.code).toLowerCase().includes(q)
    );
  }, [currencies, currencySearch]);

  const filteredAccounts = useMemo(() => {
    if (!accountSearch.trim()) return accounts;
    const q = accountSearch.toLowerCase();
    return accounts.filter(
      (a: any) => String(a.name).toLowerCase().includes(q) || String(a.code).toLowerCase().includes(q)
    );
  }, [accounts, accountSearch]);

  const filteredParties = useMemo(() => {
    const list =
      pickPartyType === "cashbox"
        ? cashboxes
        : pickPartyType === "customer"
        ? customers
        : suppliers;
    if (!partySearch.trim()) return list;
    const q = partySearch.toLowerCase();
    return list.filter(
      (p: any) => String(p.name).toLowerCase().includes(q) || String(p.code || "").toLowerCase().includes(q)
    );
  }, [pickPartyType, cashboxes, customers, suppliers, partySearch]);

  const filteredLineCurrencies = useMemo(() => {
    if (!lineCurrencySearch.trim()) return currencies;
    const q = lineCurrencySearch.toLowerCase();
    return currencies.filter(
      (c: any) => String(c.name).toLowerCase().includes(q) || String(c.code).toLowerCase().includes(q)
    );
  }, [currencies, lineCurrencySearch]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return history.filter((h: any) => {
      const isAuto = !!(h.source_type && h.source_type !== "manual");
      if (historyFilter === "manual" && isAuto) return false;
      if (historyFilter === "auto" && !isAuto) return false;
      if (q) {
        const hay = `${h.entry_no || ""} ${h.description || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [history, historyFilter, historySearch]);

  const selectCashbox = (box: any) => {
    setPickParty(box);
    setPartySearch(box.name);
    setShowPartyPicker(false);
    const boxCur = currencies.find((c: any) => String(c.code) === String(box.currency_code));
    if (boxCur) {
      setLineCurrency(boxCur);
      setLineCurrencySearch(`${boxCur.name} (${boxCur.code})`);
      setLineExchangeRate(boxCur.isBase ? "1" : String(boxCur.effectiveRate || 1));
    }
  };

  const autoFillDiff = () => {
    if (absDiffBase < 0.01) return;
    if (!Number.isFinite(activeLineRate) || activeLineRate <= 0) {
      return Alert.alert("تنبيه", "أدخل سعر صرف صحيح أكبر من الصفر أولاً");
    }
    const val = (absDiffBase / activeLineRate).toFixed(2);
    if (diffBase > 0) {
      setPickCredit(val);
      setPickDebit("");
    } else {
      setPickDebit(val);
      setPickCredit("");
    }
  };

  const addLine = () => {
    if (!currency) return Alert.alert("تنبيه", "اختر عملة القيد أولاً");
    if (pickPartyType === "none" && !pickAccount) return Alert.alert("تنبيه", "اختر الحساب من القائمة");
    if (pickPartyType !== "none" && !pickParty) {
      const label =
        pickPartyType === "cashbox"
          ? "الصندوق"
          : pickPartyType === "customer"
          ? "العميل"
          : "المورد";
      return Alert.alert("تنبيه", `اختر ${label} من القائمة`);
    }

    const debit = Number(pickDebit) || 0;
    const credit = Number(pickCredit) || 0;

    if (debit < 0 || credit < 0) return Alert.alert("تنبيه", "لا يمكن إدخال قيم سالبة");
    if (debit > 0 && credit > 0) return Alert.alert("تنبيه", "أدخل قيمة في المدين أو الدائن فقط");
    if (debit === 0 && credit === 0) return Alert.alert("تنبيه", "أدخل مبلغاً أكبر من الصفر");

    const selectedCurrency = activeLineCurrency || currency;
    const isLineBase = !!(selectedCurrency?.isBase || String(selectedCurrency?.code) === baseCode);
    const finalRate = isLineBase ? 1 : activeLineRate;
    if (!Number.isFinite(finalRate) || finalRate <= 0) {
      return Alert.alert("تنبيه", "سعر الصرف يجب أن يكون أكبر من الصفر");
    }

    let finalCode = "";
    let finalName = "";

    if (pickPartyType === "cashbox" && pickParty) {
      finalCode =
        pickParty.account_code || (pickParty.currency_code === "SAR" ? "110102" : "110101");
      const acc = accounts.find((a: any) => a.code === finalCode);
      finalName = acc?.name || pickParty.name;
    } else if (pickPartyType !== "none" && pickParty) {
      finalCode = pickParty.account_code || (pickPartyType === "customer" ? "1103" : "2101");
      const acc = accounts.find((a: any) => a.code === finalCode);
      finalName = acc?.name || pickParty.name;
    } else {
      finalCode = pickAccount.code;
      finalName = pickAccount.name;
      // تنبيه إذا كان الحساب العام مشتركاً بين عدة صناديق لضمان دقة رصيد الصندوق
      const matchingBoxes = cashboxes.filter((b: any) => b.account_code === finalCode);
      if (matchingBoxes.length > 1) {
        return Alert.alert(
          "اختر الصندوق المحدد",
          `الحساب (${finalCode}) مرتبط بعدة صناديق. اختر تبويب "صندوق" وحدد الصندوق المطلوب حتى يتحدث رصيده بدقة.`
        );
      }
    }

    const debitBase = Math.round(debit * finalRate * 100) / 100;
    const creditBase = Math.round(credit * finalRate * 100) / 100;

    setLines((prev) => [
      ...prev,
      {
        key: newId(),
        accountCode: finalCode,
        accountName: finalName,
        currencyCode: String(selectedCurrency?.code || baseCode),
        exchangeRate: finalRate,
        debit,
        credit,
        debitBase,
        creditBase,
        partyType: pickPartyType === "none" ? null : pickPartyType,
        partyId: pickParty?.id || null,
        partyName: pickParty?.name || null,
        lineDesc: lineDesc.trim(),
      },
    ]);

    setPickAccount(null);
    setAccountSearch("");
    setPickDebit("");
    setPickCredit("");
    setPickPartyType("none");
    setPickParty(null);
    setPartySearch("");
    setLineDesc("");
    setLineCurrency(null);
    setLineExchangeRate("1");
    setLineCurrencySearch("");
    setShowLineCurrency(false);
    setShowAccount(false);
    setShowPartyPicker(false);
  };

  const removeLine = (key: string) => setLines((prev) => prev.filter((l) => l.key !== key));

  // تطبيق أو عكس تأثير القيد على الأرصدة (عملاء، موردين، صناديق، وحسابات)
  const applyBalances = async (linesToProcess: JLine[], multiplier: 1 | -1) => {
    for (const l of linesToProcess) {
      const baseAmount = (l.debitBase || 0) - (l.creditBase || 0);
      const foreignAmount = (l.debit || 0) - (l.credit || 0);

      if (l.partyId && l.partyType === "customer") {
        if (l.currencyCode === "SAR" || l.currencyCode === "YER") {
          const curCol = l.currencyCode === "SAR" ? "balance_sar" : "balance_yer";
          await sqlite.runAsync(
            `UPDATE customers SET balance = COALESCE(balance, 0) + ?, ${curCol} = COALESCE(${curCol}, 0) + ? WHERE id = ?`,
            [baseAmount * multiplier, foreignAmount * multiplier, l.partyId]
          );
        } else {
          await sqlite.runAsync(
            "UPDATE customers SET balance = COALESCE(balance, 0) + ? WHERE id = ?",
            [baseAmount * multiplier, l.partyId]
          );
        }
      } else if (l.partyId && l.partyType === "supplier") {
        if (l.currencyCode === "SAR" || l.currencyCode === "YER") {
          const curCol = l.currencyCode === "SAR" ? "balance_sar" : "balance_yer";
          await sqlite.runAsync(
            `UPDATE suppliers SET balance = COALESCE(balance, 0) - ?, ${curCol} = COALESCE(${curCol}, 0) - ? WHERE id = ?`,
            [baseAmount * multiplier, foreignAmount * multiplier, l.partyId]
          );
        } else {
          await sqlite.runAsync(
            "UPDATE suppliers SET balance = COALESCE(balance, 0) - ? WHERE id = ?",
            [baseAmount * multiplier, l.partyId]
          );
        }
      } else if (l.partyId && l.partyType === "cashbox") {
        const box: any = await sqlite.getFirstAsync(
          "SELECT id, COALESCE(currency_code, 'YER') currency_code FROM cashboxes WHERE id = ?",
          [l.partyId]
        );
        if (box) {
          const boxCur = String(box.currency_code || baseCode);
          const boxDelta =
            boxCur === l.currencyCode
              ? foreignAmount
              : boxCur === baseCode
              ? baseAmount
              : baseAmount / getCurrencyRate(boxCur);
          await sqlite.runAsync(
            "UPDATE cashboxes SET balance = COALESCE(balance, 0) + ? WHERE id = ?",
            [boxDelta * multiplier, box.id]
          );
        }
      } else if (l.accountCode) {
        // إذا كان السطر على حساب صندوق وحيد بدون تحديد طرف، نحدّث رصيد ذلك الصندوق تلقائياً
        const matchingBoxes: any[] = await sqlite.getAllAsync(
          "SELECT id, COALESCE(currency_code, 'YER') currency_code FROM cashboxes WHERE account_code = ?",
          [l.accountCode]
        );
        if (matchingBoxes && matchingBoxes.length === 1) {
          const box = matchingBoxes[0];
          const boxCur = String(box.currency_code || baseCode);
          const boxDelta =
            boxCur === l.currencyCode
              ? foreignAmount
              : boxCur === baseCode
              ? baseAmount
              : baseAmount / getCurrencyRate(boxCur);
          await sqlite.runAsync(
            "UPDATE cashboxes SET balance = COALESCE(balance, 0) + ? WHERE id = ?",
            [boxDelta * multiplier, box.id]
          );
        }
      }

      if (l.accountCode) {
        await sqlite.runAsync(
          "UPDATE accounts SET balance = COALESCE(balance, 0) + ? WHERE code = ?",
          [baseAmount * multiplier, l.accountCode]
        );
      }
    }
  };

  const mapDbLines = (dbLines: any[], fallbackCurrency: string, fallbackRate: number): JLine[] =>
    (dbLines || []).map((l: any) => {
      const debitBase = Number(l.debit) || 0;
      const creditBase = Number(l.credit) || 0;
      const hasForeign = Number(l.foreign_debit) > 0 || Number(l.foreign_credit) > 0;
      const debit = hasForeign ? Number(l.foreign_debit) || 0 : debitBase;
      const credit = hasForeign ? Number(l.foreign_credit) || 0 : creditBase;
      return {
        key: newId(),
        accountCode: String(l.account_code || ""),
        accountName: String(l.account_name || ""),
        currencyCode: String(l.currency_code || fallbackCurrency || baseCode),
        exchangeRate: Number(l.exchange_rate) || fallbackRate || 1,
        debit,
        credit,
        debitBase,
        creditBase,
        partyType: l.party_type || null,
        partyId: l.party_id || null,
        partyName: l.party_name || null,
        lineDesc: String(l.line_desc || ""),
      };
    });

  const resetForm = () => {
    setDescription("");
    setLines([]);
    setDateStr(localDateStr());
    setEditingEntryId(null);
    setEditingEntryNo(null);
    if (baseCurrency) {
      setCurrency(baseCurrency);
      setCurrencySearch("");
      setExchangeRate("1");
    }
  };

  const save = async () => {
    if (!canSave || !currency) return;
    setSaving(true);
    try {
      let savedEntryNo = "";
      await sqlite.withTransactionAsync(async () => {
        const finalDate = localDateToMs(dateStr);
        const rate = currency.isBase ? 1 : Number(exchangeRate) || 1;
        if (!Number.isFinite(rate) || rate <= 0) {
          throw new Error("سعر صرف عملة القيد غير صالح");
        }

        if (editingEntryId) {
          const entryRow: any = await sqlite.getFirstAsync(
            "SELECT entry_no, source_type, currency_code, exchange_rate FROM journal_entries WHERE id = ?",
            [editingEntryId]
          );
          if (!entryRow) throw new Error("القيد المطلوب تعديله غير موجود");
          if (entryRow.source_type && entryRow.source_type !== "manual") {
            throw new Error("لا يمكن تعديل قيد آلي؛ عدّل المستند الأصلي.");
          }

          const oldLines: any = await sqlite.getAllAsync(
            "SELECT * FROM journal_lines WHERE entry_id = ?",
            [editingEntryId]
          );
          const mappedOld = mapDbLines(
            oldLines,
            entryRow.currency_code || baseCode,
            Number(entryRow.exchange_rate) || 1
          );
          await applyBalances(mappedOld, -1);

          await sqlite.runAsync(
            `UPDATE journal_entries
             SET description = ?, total_debit = ?, total_credit = ?, currency_code = ?, exchange_rate = ?, created_at = ?
             WHERE id = ?`,
            [description.trim(), totalDebitBase, totalCreditBase, currency.code, rate, finalDate, editingEntryId]
          );
          await sqlite.runAsync("DELETE FROM journal_lines WHERE entry_id = ?", [editingEntryId]);

          for (const l of lines) {
            await sqlite.runAsync(
              `INSERT INTO journal_lines (id, entry_id, account_code, account_name, currency_code, exchange_rate, debit, credit, foreign_debit, foreign_credit, party_type, party_id, party_name, line_desc)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                newId(),
                editingEntryId,
                l.accountCode,
                l.accountName,
                l.currencyCode,
                l.exchangeRate,
                l.debitBase,
                l.creditBase,
                l.debit,
                l.credit,
                l.partyType,
                l.partyId,
                l.partyName,
                l.lineDesc,
              ]
            );
          }

          await applyBalances(lines, 1);
          savedEntryNo = String(entryRow.entry_no || editingEntryNo || "");
        } else {
          const existingNos: any[] = await sqlite.getAllAsync(
            "SELECT entry_no FROM journal_entries WHERE entry_no LIKE 'JRN-%'"
          );
          let maxNum = 0;
          for (const r of existingNos || []) {
            const m = String(r.entry_no || "").match(/(\d+)$/);
            if (m) {
              const v = parseInt(m[1], 10);
              if (v > maxNum) maxNum = v;
            }
          }
          const entryNo = `JRN-${String(maxNum + 1).padStart(3, "0")}`;
          savedEntryNo = entryNo;
          const entryId = newId();

          await sqlite.runAsync(
            `INSERT INTO journal_entries (id, entry_no, description, total_debit, total_credit, currency_code, exchange_rate, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [entryId, entryNo, description.trim(), totalDebitBase, totalCreditBase, currency.code, rate, finalDate]
          );

          for (const l of lines) {
            await sqlite.runAsync(
              `INSERT INTO journal_lines (id, entry_id, account_code, account_name, currency_code, exchange_rate, debit, credit, foreign_debit, foreign_credit, party_type, party_id, party_name, line_desc)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                newId(),
                entryId,
                l.accountCode,
                l.accountName,
                l.currencyCode,
                l.exchangeRate,
                l.debitBase,
                l.creditBase,
                l.debit,
                l.credit,
                l.partyType,
                l.partyId,
                l.partyName,
                l.lineDesc,
              ]
            );
          }

          await applyBalances(lines, 1);
        }
      });

      Alert.alert(editingEntryId ? "تم التحديث" : "تم الحفظ", `رقم القيد: ${savedEntryNo}`);
      resetForm();
      await loadHistory();
    } catch (e) {
      Alert.alert("تعذر الحفظ", String(e));
    } finally {
      setSaving(false);
    }
  };

  const deleteEntry = (id: string) => {
    Alert.alert("تأكيد الحذف", "هل أنت متأكد من حذف هذا القيد؟ سيتم عكس أثره على جميع الأرصدة.", [
      { text: "إلغاء", style: "cancel" },
      {
        text: "حذف",
        style: "destructive",
        onPress: async () => {
          try {
            await sqlite.withTransactionAsync(async () => {
              const entryRow: any = await sqlite.getFirstAsync(
                "SELECT source_type, currency_code, exchange_rate FROM journal_entries WHERE id = ?",
                [id]
              );
              if (entryRow?.source_type && entryRow.source_type !== "manual") {
                throw new Error("لا يمكن حذف قيد آلي؛ احذف المستند الأصلي (الفاتورة أو السند).");
              }
              const oldLines: any = await sqlite.getAllAsync(
                "SELECT * FROM journal_lines WHERE entry_id = ?",
                [id]
              );
              const mappedOld = mapDbLines(
                oldLines,
                entryRow?.currency_code || baseCode,
                Number(entryRow?.exchange_rate) || 1
              );
              await applyBalances(mappedOld, -1);

              await sqlite.runAsync("DELETE FROM journal_lines WHERE entry_id = ?", [id]);
              await sqlite.runAsync("DELETE FROM journal_entries WHERE id = ?", [id]);
            });
            await loadHistory();
            if (editingEntryId === id) resetForm();
          } catch (e) {
            Alert.alert("تعذر الحذف", String(e));
          }
        },
      },
    ]);
  };

  const editEntry = async (h: any) => {
    if (h.source_type && h.source_type !== "manual") {
      return Alert.alert(
        "قيد آلي محمي",
        "هذا القيد ناتج تلقائياً عن مستند (فاتورة/سند/تحويل)؛ قم بتعديله من المستند الأصلي للحفاظ على تطابق الحسابات."
      );
    }
    try {
      const dbLines: any = await sqlite.getAllAsync(
        "SELECT * FROM journal_lines WHERE entry_id = ?",
        [h.id]
      );
      const mapped = mapDbLines(dbLines, h.currency_code || baseCode, Number(h.exchange_rate) || 1);
      setDescription(String(h.description || ""));
      setDateStr(localDateStr(new Date(Number(h.created_at) || Date.now())));
      const historyCurrency = currencies.find((c: any) => c.code === h.currency_code) || baseCurrency;
      if (historyCurrency) {
        setCurrency(historyCurrency);
        setCurrencySearch("");
        setExchangeRate(historyCurrency.isBase ? "1" : String(h.exchange_rate || historyCurrency.effectiveRate || 1));
      }
      setLines(mapped);
      setEditingEntryId(h.id);
      setEditingEntryNo(String(h.entry_no || ""));
      Alert.alert("وضع التعديل", `تم تحميل القيد ${h.entry_no} للتعديل. عدّل السطور واضغط "تحديث القيد".`);
    } catch (e) {
      Alert.alert("تعذر التعديل", String(e));
    }
  };

  const copyEntryFrom = async (h: any) => {
    try {
      const dbLines: any = await sqlite.getAllAsync(
        "SELECT * FROM journal_lines WHERE entry_id = ?",
        [h.id]
      );
      const mapped = mapDbLines(dbLines, h.currency_code || baseCode, Number(h.exchange_rate) || 1);
      setDescription(String(h.description || ""));
      setDateStr(localDateStr(new Date(Number(h.created_at) || Date.now())));
      const historyCurrency = currencies.find((c: any) => c.code === h.currency_code) || baseCurrency;
      if (historyCurrency) {
        setCurrency(historyCurrency);
        setCurrencySearch("");
        setExchangeRate(historyCurrency.isBase ? "1" : String(h.exchange_rate || historyCurrency.effectiveRate || 1));
      }
      setLines(mapped);
      setEditingEntryId(null);
      setEditingEntryNo(String(h.entry_no || ""));
      Alert.alert("إضافة من قيد", `تم نسخ بيانات القيد ${h.entry_no} لإنشاء قيد جديد بتاريخ اليوم.`);
    } catch (e) {
      Alert.alert("تعذر التعديل", String(e));
    }
  };

  const printEntry = async (h: any, mode: "print" | "pdf" | "preview") => {
    try {
      const dbLines: any[] = await sqlite.getAllAsync(
        "SELECT account_code, account_name, debit, credit, party_type, party_name, line_desc, currency_code, foreign_debit, foreign_credit FROM journal_lines WHERE entry_id = ? ORDER BY id",
        [h.id]
      );
      const isAuto = !!(h.source_type && h.source_type !== "manual");
      const srcLabel = isAuto ? SOURCE_LABELS[String(h.source_type)] || "قيد آلي" : "يدوي";
      const mappedLines = (dbLines || []).map((l: any) => ({
        accountCode: String(l.account_code || ""),
        accountName: String(l.account_name || ""),
        debit: Number(l.debit) || 0,
        credit: Number(l.credit) || 0,
        partyType: l.party_type || null,
        partyName: l.party_name || null,
        lineDesc: l.line_desc || null,
        currencyCode: l.currency_code || null,
        foreignDebit: l.foreign_debit != null ? Number(l.foreign_debit) : null,
        foreignCredit: l.foreign_credit != null ? Number(l.foreign_credit) : null,
      }));
      if (mode === "preview") {
        setPreviewEntry({
          row: h,
          data: {
            entryNo: String(h.entry_no || ""),
            createdAt: Number(h.created_at) || Date.now(),
            description: String(h.description || ""),
            totalDebit: Number(h.total_debit) || 0,
            totalCredit: Number(h.total_credit) || 0,
            sourceLabel: srcLabel,
            isAuto,
            baseCurrencyCode: baseCode,
            lines: mappedLines,
          },
        });
        return;
      }
      const html = await buildJournalHtml({
        entryNo: String(h.entry_no || ""),
        createdAt: Number(h.created_at) || Date.now(),
        description: String(h.description || ""),
        totalDebit: Number(h.total_debit) || 0,
        totalCredit: Number(h.total_credit) || 0,
        lines: mappedLines.map((l) => ({
          accountCode: l.accountCode,
          accountName: l.accountName,
          debit: l.debit,
          credit: l.credit,
        })),
      });
      const res =
        mode === "pdf"
          ? await shareHtmlAsPdf(html, `قيد-${h.entry_no || "يومية"}.pdf`)
          : await printHtml(html);
      if (!res.success && res.error) Alert.alert("تعذر الطباعة", res.error);
    } catch (e) {
      Alert.alert("تعذر الطباعة", String(e));
    }
  };

  const partyLabelAr = (pt: string | null) => {
    if (pt === "cashbox") return "صندوق";
    if (pt === "customer") return "عميل";
    if (pt === "supplier") return "مورد";
    return "";
  };

  return (
    <KeyboardAvoidingView keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 80} style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView contentContainerStyle={styles.scrollContainer} keyboardShouldPersistTaps="handled">
        <BackButton onPress={onBack} label="العودة إلى الوحدات المحاسبية" />

        <BrandBanner />
        <Text style={[styles.screenTitle, { color: colors.text }]}>
          {editingEntryId ? `تعديل القيد (${editingEntryNo || ""})` : "قيد يومية جديد"}
        </Text>

        <View style={styles.headerBox}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.label, { color: colors.textMuted }]}>التاريخ</Text>
            <Pressable
              android_ripple={{ color: "rgba(0,0,0,0.08)" }}
              style={[
                styles.input,
                { backgroundColor: colors.surface, borderColor: colors.border, justifyContent: "center", height: 42 },
              ]}
              onPress={() => setShowDatePicker(true)}
            >
              <Text style={{ textAlign: "right", color: colors.text, fontSize: 13, fontWeight: "700" }}>{dateStr}</Text>
            </Pressable>
            {showDatePicker && (
              <DateTimePicker
                value={new Date(localDateToMs(dateStr))}
                mode="date"
                display="default"
                onChange={(event, selectedDate) => {
                  if (Platform.OS !== "ios") setShowDatePicker(false);
                  if (event.type === "set" && selectedDate) {
                    setDateStr(localDateStr(selectedDate));
                  }
                }}
              />
            )}
          </View>

          <View style={{ flex: 1 }}>
            <Text style={[styles.label, { color: colors.textMuted }]}>عملة القيد</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
              value={currencySearch}
              onChangeText={(text) => {
                setCurrencySearch(text);
                setShowCurrency(true);
              }}
              onFocus={() => setShowCurrency(true)}
              onBlur={() => setTimeout(() => setShowCurrency(false), 300)}
              placeholder={currency ? `${currency.code}` : "اختر"}
              placeholderTextColor={colors.textMuted}
              textAlign="right"
            />
            {showCurrency && (
              <ScrollView
                style={[styles.suggestBox, { backgroundColor: colors.surface, borderColor: colors.border }]}
                nestedScrollEnabled
                keyboardShouldPersistTaps="always"
              >
                {filteredCurrencies.map((c: any) => (
                  <Pressable
                    key={c.id}
                    style={[styles.suggestItem, { borderBottomColor: colors.bg }]}
                    onPress={() => {
                      setCurrency(c);
                      setCurrencySearch(c.code);
                      setExchangeRate(c.isBase ? "1" : String(c.effectiveRate || 1));
                      setShowCurrency(false);
                    }}
                  >
                    <Text style={[styles.suggestName, { color: colors.text }]}>
                      {c.name} ({c.code})
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
          </View>

          <View style={{ flex: 1 }}>
            <Text style={[styles.label, { color: colors.textMuted }]}>سعر الصرف</Text>
            <TextInput
              style={[
                styles.input,
                {
                  backgroundColor: currency?.isBase ? colors.bg : colors.surface,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
              value={exchangeRate}
              onChangeText={setExchangeRate}
              editable={!currency?.isBase}
              keyboardType="decimal-pad"
              textAlign="right"
            />
          </View>
        </View>

        <Text style={[styles.label, { color: colors.textMuted }]}>البيان العام للقيد *</Text>
        <TextInput
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
          value={description}
          onChangeText={setDescription}
          placeholder="مثال: قيد إثبات مصروفات تشغيلية"
          placeholderTextColor={colors.textMuted}
          textAlign="right"
        />

        <Text style={[styles.sectionTitle, { color: colors.text }]}>سطور القيد ({lines.length})</Text>
        <View style={[styles.tableBox, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          {lines.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد سطور بعد. أضف سطراً من الأسفل.</Text>
          ) : (
            lines.map((l, index) => (
              <View key={l.key} style={[styles.tableRow, { borderBottomColor: colors.border }]}>
                <View style={styles.rowHeader}>
                  <Text
                    style={[
                      styles.rowIndex,
                      { backgroundColor: colors.isDark ? "#1E3A5F" : "#F2F5F8", color: colors.blue },
                    ]}
                  >
                    #{index + 1}
                  </Text>
                  <Pressable
                    onPress={() => removeLine(l.key)}
                    style={[styles.delBtn, { backgroundColor: colors.isDark ? "#7F1D1D" : "#FEE2E2" }]}
                  >
                    <Text style={[styles.delText, { color: colors.isDark ? "#FCA5A5" : "#991B1B" }]}>حذف</Text>
                  </Pressable>
                </View>
                <View style={styles.rowBody}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowName, { color: colors.text }]}>{l.accountName}</Text>
                    <Text style={[styles.rowMeta, { color: colors.textMuted }]}>{l.accountCode}</Text>
                    {l.partyName ? (
                      <Text style={[styles.rowParty, { color: colors.orange }]}>
                        {partyLabelAr(l.partyType)}: {l.partyName}
                      </Text>
                    ) : null}
                    {l.lineDesc ? <Text style={[styles.rowDesc, { color: colors.textMuted }]}>{l.lineDesc}</Text> : null}
                  </View>
                  <View style={{ alignItems: "flex-start" }}>
                    {l.debit > 0 ? (
                      <Text style={[styles.rowDebit, { color: colors.blue }]}>
                        مدين: {fmtMoney(l.debit)} {l.currencyCode}
                      </Text>
                    ) : null}
                    {l.credit > 0 ? (
                      <Text style={[styles.rowCredit, { color: colors.danger }]}>
                        دائن: {fmtMoney(l.credit)} {l.currencyCode}
                      </Text>
                    ) : null}
                    {l.currencyCode !== baseCode ? (
                      <Text style={[styles.rowBase, { color: colors.textMuted }]}>
                        أساسي: {fmtMoney(l.debitBase || l.creditBase)} {baseCode}
                      </Text>
                    ) : null}
                  </View>
                </View>
              </View>
            ))
          )}
        </View>

        <View style={[styles.addBox, { backgroundColor: colors.bg, borderColor: colors.border }]}>
          <Text style={[styles.addTitle, { color: colors.text }]}>إضافة سطر جديد</Text>
          <Text style={[styles.label, { color: colors.textMuted }]}>نوع الحساب / الطرف</Text>
          <View style={styles.typeRow}>
            {(
              [
                ["none", "حساب عام"],
                ["cashbox", "صندوق"],
                ["customer", "عميل"],
                ["supplier", "مورد"],
              ] as const
            ).map(([k, lbl]) => (
              <Pressable
                key={k}
                style={[
                  styles.typeBtn,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                  pickPartyType === k && { backgroundColor: colors.blue, borderColor: colors.blue },
                ]}
                onPress={() => {
                  setPickPartyType(k);
                  setPickParty(null);
                  setPartySearch("");
                  setPickAccount(null);
                  setAccountSearch("");
                }}
              >
                <Text style={[styles.typeText, { color: colors.text }, pickPartyType === k && { color: "#FFFFFF" }]}>
                  {lbl}
                </Text>
              </Pressable>
            ))}
          </View>

          {pickPartyType === "none" ? (
            <>
              <TextInput
                style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
                value={accountSearch}
                onChangeText={(text) => {
                  setAccountSearch(text);
                  setShowAccount(true);
                  if (pickAccount && text !== pickAccount.name) setPickAccount(null);
                }}
                onFocus={() => setShowAccount(true)}
                onBlur={() => setTimeout(() => setShowAccount(false), 300)}
                placeholder="ابحث برمز أو اسم الحساب..."
                placeholderTextColor={colors.textMuted}
                textAlign="right"
              />
              {showAccount && (
                <ScrollView
                  style={[styles.suggestBox, { backgroundColor: colors.surface, borderColor: colors.border }]}
                  nestedScrollEnabled
                  keyboardShouldPersistTaps="always"
                >
                  {filteredAccounts.map((a: any) => (
                    <Pressable
                      key={a.id}
                      style={[styles.suggestItem, { borderBottomColor: colors.bg }]}
                      onPress={() => {
                        setPickAccount(a);
                        setAccountSearch(a.name);
                        setShowAccount(false);
                      }}
                    >
                      <Text style={[styles.suggestName, { color: colors.text }]}>{a.name}</Text>
                      <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>{a.code}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              )}
            </>
          ) : (
            <>
              <TextInput
                style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
                value={partySearch}
                onChangeText={(text) => {
                  setPartySearch(text);
                  setShowPartyPicker(true);
                  if (pickParty && text !== pickParty.name) setPickParty(null);
                }}
                onFocus={() => setShowPartyPicker(true)}
                onBlur={() => setTimeout(() => setShowPartyPicker(false), 300)}
                placeholder={`ابحث عن ${
                  pickPartyType === "cashbox" ? "الصندوق" : pickPartyType === "customer" ? "العميل" : "المورد"
                }...`}
                placeholderTextColor={colors.textMuted}
                textAlign="right"
              />
              {showPartyPicker && (
                <ScrollView
                  style={[styles.suggestBox, { backgroundColor: colors.surface, borderColor: colors.border }]}
                  nestedScrollEnabled
                  keyboardShouldPersistTaps="always"
                >
                  {filteredParties.map((p: any) => (
                    <Pressable
                      key={p.id}
                      style={[styles.suggestItem, { borderBottomColor: colors.bg }]}
                      onPress={() => {
                        if (pickPartyType === "cashbox") {
                          selectCashbox(p);
                        } else {
                          setPickParty(p);
                          setPartySearch(p.name);
                          setShowPartyPicker(false);
                        }
                      }}
                    >
                      <Text style={[styles.suggestName, { color: colors.text }]}>{p.name}</Text>
                      <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>
                        {p.code || ""}
                        {pickPartyType === "cashbox" ? ` · ${p.currency_code}` : ""}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              )}
            </>
          )}

          <Text style={[styles.label, { color: colors.textMuted }]}>بيان السطر (اختياري)</Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
            value={lineDesc}
            onChangeText={setLineDesc}
            placeholder="وصف مختصر للسطر"
            placeholderTextColor={colors.textMuted}
            textAlign="right"
          />

          <Text style={[styles.label, { color: colors.textMuted }]}>عملة السطر</Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
            value={lineCurrencySearch}
            onChangeText={(text) => {
              setLineCurrencySearch(text);
              setShowLineCurrency(true);
              if (lineCurrency && text !== `${lineCurrency.name} (${lineCurrency.code})`) setLineCurrency(null);
            }}
            onFocus={() => setShowLineCurrency(true)}
            onBlur={() => setTimeout(() => setShowLineCurrency(false), 300)}
            placeholder={`نفس عملة القيد (${currency?.code || baseCode})`}
            placeholderTextColor={colors.textMuted}
            textAlign="right"
          />
          {showLineCurrency && (
            <ScrollView
              style={[styles.suggestBox, { backgroundColor: colors.surface, borderColor: colors.border }]}
              nestedScrollEnabled
              keyboardShouldPersistTaps="always"
            >
              <Pressable
                style={[styles.suggestItem, { borderBottomColor: colors.bg }]}
                onPress={() => {
                  setLineCurrency(null);
                  setLineCurrencySearch("");
                  setLineExchangeRate("1");
                  setShowLineCurrency(false);
                }}
              >
                <Text style={[styles.suggestName, { color: colors.blue }]}>
                  نفس عملة القيد ({currency?.code || baseCode})
                </Text>
              </Pressable>
              {filteredLineCurrencies.map((c: any) => (
                <Pressable
                  key={c.id}
                  style={[styles.suggestItem, { borderBottomColor: colors.bg }]}
                  onPress={() => {
                    setLineCurrency(c);
                    setLineCurrencySearch(`${c.name} (${c.code})`);
                    setLineExchangeRate(c.isBase ? "1" : String(c.effectiveRate || 1));
                    setShowLineCurrency(false);
                  }}
                >
                  <Text style={[styles.suggestName, { color: colors.text }]}>
                    {c.name} ({c.code}){c.isBase ? " · أساسية" : ""}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          )}

          {lineCurrency && !lineCurrency.isBase ? (
            <>
              <Text style={[styles.label, { color: colors.textMuted }]}>سعر صرف السطر</Text>
              <TextInput
                style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
                value={lineExchangeRate}
                onChangeText={setLineExchangeRate}
                keyboardType="decimal-pad"
                textAlign="right"
              />
            </>
          ) : null}

          <View style={styles.twoCols}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: colors.textMuted }]}>
                مدين ({activeLineCurrency?.code || baseCode})
              </Text>
              <TextInput
                style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
                value={pickDebit}
                onChangeText={(t) => {
                  setPickDebit(t);
                  if (t) setPickCredit("");
                }}
                placeholder="0"
                placeholderTextColor={colors.textMuted}
                keyboardType="decimal-pad"
                textAlign="right"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: colors.textMuted }]}>
                دائن ({activeLineCurrency?.code || baseCode})
              </Text>
              <TextInput
                style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
                value={pickCredit}
                onChangeText={(t) => {
                  setPickCredit(t);
                  if (t) setPickDebit("");
                }}
                placeholder="0"
                placeholderTextColor={colors.textMuted}
                keyboardType="decimal-pad"
                textAlign="right"
              />
            </View>
          </View>

          {absDiffBase >= 0.01 ? (
            <Pressable
              style={[styles.autoFillBtn, { borderColor: colors.blue, backgroundColor: colors.surface }]}
              onPress={autoFillDiff}
            >
              <Text style={[styles.autoFillText, { color: colors.blue }]}>
                إكمال الفرق تلقائياً ({diffBase > 0 ? "دائن" : "مدين"}: {fmtMoney(absDiffBase)} {baseCode})
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            android_ripple={{ color: "rgba(0,0,0,0.1)" }}
            style={[styles.addBtn, { backgroundColor: colors.navy }]}
            onPress={addLine}
          >
            <Text style={styles.addBtnText}>+ إدراج السطر في القيد</Text>
          </Pressable>
        </View>

        <View
          style={[
            styles.balanceBox,
            { backgroundColor: colors.isDark ? "#172D45" : "#F2F5F8", borderColor: colors.border },
          ]}
        >
          <View style={styles.balRow}>
            <Text style={[styles.balLabel, { color: colors.text }]}>مجموع المدين (الأساسي):</Text>
            <Text style={[styles.balValue, { color: colors.blue }]}>
              {fmtMoney(totalDebitBase)} {baseCode}
            </Text>
          </View>
          <View style={styles.balRow}>
            <Text style={[styles.balLabel, { color: colors.text }]}>مجموع الدائن (الأساسي):</Text>
            <Text style={[styles.balValue, { color: colors.blue }]}>
              {fmtMoney(totalCreditBase)} {baseCode}
            </Text>
          </View>
          <View
            style={[
              styles.balStatus,
              {
                backgroundColor: balanced
                  ? colors.isDark
                    ? "#064E3B"
                    : "#DCFCE7"
                  : colors.isDark
                  ? "#7F1D1D"
                  : "#FEE2E2",
              },
            ]}
          >
            <Text style={{ color: balanced ? colors.success : colors.danger, fontWeight: "800", textAlign: "center", fontSize: 13 }}>
              {balanced
                ? "القيد متوازن وجاهز للحفظ"
                : totalDebitBase === 0 && totalCreditBase === 0
                ? "أضف سطرين متوازنين على الأقل"
                : `القيد غير متوازن — الفرق: ${fmtMoney(absDiffBase)} ${baseCode} (${diffBase > 0 ? "نقص في الدائن" : "نقص في المدين"})`}
            </Text>
          </View>
        </View>

        <Pressable
          android_ripple={{ color: "rgba(0,0,0,0.1)" }}
          style={[styles.primary, { backgroundColor: colors.orange }, (!canSave || saving) && styles.disabled]}
          onPress={save}
          disabled={!canSave || saving}
        >
          <Text style={styles.primaryText}>
            {saving ? "جارٍ الحفظ..." : editingEntryId ? "تحديث القيد" : "حفظ القيد نهائياً"}
          </Text>
        </Pressable>

        {editingEntryId ? (
          <Pressable style={[styles.cancelEditBtn, { borderColor: colors.border }]} onPress={resetForm}>
            <Text style={{ color: colors.text, textAlign: "center", fontWeight: "700" }}>إلغاء التعديل</Text>
          </Pressable>
        ) : null}

        <Text style={[styles.sectionTitle, { color: colors.text }]}>سجل القيود ({filteredHistory.length})</Text>

        <TextInput
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text, marginBottom: 8 }]}
          value={historySearch}
          onChangeText={setHistorySearch}
          placeholder="ابحث برقم القيد أو البيان..."
          placeholderTextColor={colors.textMuted}
          textAlign="right"
        />

        <View style={styles.filterRow}>
          {(
            [
              ["all", "الكل"],
              ["manual", "يدوي فقط"],
              ["auto", "قيود آلية"],
            ] as const
          ).map(([k, lbl]) => (
            <Pressable
              key={k}
              onPress={() => setHistoryFilter(k)}
              style={[
                styles.filterChip,
                {
                  backgroundColor: historyFilter === k ? colors.blue : colors.surface,
                  borderColor: historyFilter === k ? colors.blue : colors.border,
                },
              ]}
            >
              <Text style={{ color: historyFilter === k ? "#FFFFFF" : colors.text, fontSize: 12, fontWeight: "700" }}>
                {lbl}
              </Text>
            </Pressable>
          ))}
        </View>

        {filteredHistory.length === 0 ? (
          <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد قيود مطابقة</Text>
        ) : (
          <View style={styles.list}>
            {filteredHistory.map((h: any) => {
              const isAuto = !!(h.source_type && h.source_type !== "manual");
              const srcLabel = isAuto ? SOURCE_LABELS[String(h.source_type)] || "قيد آلي" : "يدوي";
              return (
                <View key={h.id} style={[styles.histCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Pressable onPress={() => printEntry(h, "preview")} style={styles.histTop}>
                    <View style={{ flex: 1, alignItems: "flex-end" }}>
                      <View style={styles.histTitleLine}>
                        <Text style={[styles.histName, { color: colors.text }]}>{h.description}</Text>
                        <View
                          style={[
                            styles.srcBadge,
                            {
                              backgroundColor: isAuto
                                ? colors.isDark
                                  ? "#1E3A5F"
                                  : "#F2F5F8"
                                : colors.isDark
                                ? "#7C2D12"
                                : "#FFF7ED",
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.srcBadgeText,
                              { color: isAuto ? colors.blue : colors.orange },
                            ]}
                          >
                            {srcLabel}
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.histMeta, { color: colors.textMuted }]}>
                        {h.entry_no} · {fmtDate(Number(h.created_at))}
                      </Text>
                    </View>
                    <Text style={[styles.histAmount, { color: colors.blue }]}>
                      {fmtMoney(Number(h.total_debit) || 0)} {baseCode}
                    </Text>
                  </Pressable>

                  <View style={[styles.histActionsBar, { borderTopColor: colors.isDark ? "rgba(148,163,184,0.16)" : "#EEF2F7" }]}>
                    <Pressable
                      android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }}
                      accessibilityLabel="استعراض القيد"
                      onPress={() => printEntry(h, "preview")}
                      style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                    >
                      <MaterialCommunityIcons name="eye-outline" size={19} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                    </Pressable>
                    <Pressable
                      android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }}
                      accessibilityLabel="إضافة من هذا القيد"
                      onPress={() => copyEntryFrom(h)}
                      style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                    >
                      <MaterialCommunityIcons name="content-copy" size={19} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                    </Pressable>
                    <Pressable
                      android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }}
                      accessibilityLabel="طباعة"
                      onPress={() => printEntry(h, "print")}
                      style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                    >
                      <MaterialCommunityIcons name="printer-outline" size={19} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                    </Pressable>
                    {!isAuto ? (
                      <>
                        <Pressable
                          android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }}
                          accessibilityLabel="تعديل"
                          onPress={() => editEntry(h)}
                          style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                        >
                          <MaterialCommunityIcons name="pencil-outline" size={19} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                        </Pressable>
                        <Pressable
                          android_ripple={{ color: "rgba(239,68,68,0.16)", borderless: true }}
                          accessibilityLabel="حذف"
                          onPress={() => deleteEntry(h.id)}
                          style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                        >
                          <MaterialCommunityIcons name="trash-can-outline" size={19} color={colors.isDark ? "#F87171" : "#E57373"} />
                        </Pressable>
                      </>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* استعراض قيد اليومية مباشرة على الشاشة */}
      <JournalPreviewModal
        visible={!!previewEntry}
        data={previewEntry?.data || null}
        onClose={() => setPreviewEntry(null)}
        onPrint={() => {
          if (!previewEntry) return;
          const row = previewEntry.row;
          setPreviewEntry(null);
          printEntry(row, "print");
        }}
        onSharePdf={() => {
          if (!previewEntry) return;
          const row = previewEntry.row;
          setPreviewEntry(null);
          printEntry(row, "pdf");
        }}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scrollContainer: { backgroundColor: "transparent", paddingHorizontal: 8, paddingTop: 14, paddingBottom: 190 },
  back: { alignSelf: "flex-end", paddingVertical: 8, marginBottom: 4 },
  backText: { fontWeight: "700", fontSize: 13, textAlign: "right" },
  screenTitle: { fontSize: 21, marginBottom: 12, textAlign: "right", width: "100%", fontFamily: "IBMPlexSansArabic-Bold" },
  headerBox: { flexDirection: "row-reverse", gap: 8, marginBottom: 12 },
  label: { fontSize: 12, marginTop: 8, marginBottom: 4, textAlign: "right", width: "100%", fontWeight: "600" },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 14, textAlign: "right", width: "100%" },
  sectionTitle: { fontSize: 16, marginTop: 16, marginBottom: 8, textAlign: "right", width: "100%", fontFamily: "CodecBold" },
  tableBox: { borderWidth: 1, borderRadius: 10, overflow: "hidden" },
  empty: { textAlign: "center", fontSize: 13, padding: 18 },
  tableRow: { borderBottomWidth: 1, padding: 11 },
  rowHeader: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", marginBottom: 6 },
  rowIndex: { fontSize: 11, fontWeight: "800", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 5 },
  delBtn: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 6 },
  delText: { fontSize: 11, fontWeight: "700" },
  rowBody: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", gap: 10 },
  rowName: { fontWeight: "700", fontSize: 14, textAlign: "right", width: "100%" },
  rowMeta: { fontSize: 11, marginTop: 2, textAlign: "right" },
  rowParty: { fontSize: 12, fontWeight: "700", marginTop: 2, textAlign: "right" },
  rowDesc: { fontSize: 11, marginTop: 2, textAlign: "right" },
  rowDebit: { fontSize: 13, fontWeight: "800", textAlign: "left" },
  rowCredit: { fontSize: 13, fontWeight: "800", textAlign: "left" },
  rowBase: { fontSize: 11, marginTop: 3, fontWeight: "600", textAlign: "left" },
  addBox: { borderWidth: 1, borderRadius: 10, padding: 12, marginTop: 14 },
  addTitle: { fontSize: 15, fontWeight: "800", textAlign: "right", marginBottom: 4 },
  typeRow: { flexDirection: "row-reverse", gap: 6, marginBottom: 8 },
  typeBtn: { flex: 1, paddingVertical: 9, borderRadius: 8, borderWidth: 1, alignItems: "center" },
  typeText: { fontWeight: "700", fontSize: 12 },
  twoCols: { flexDirection: "row-reverse", gap: 8 },
  suggestBox: { marginTop: 4, borderWidth: 1, borderRadius: 8, overflow: "hidden", maxHeight: 190 },
  suggestItem: { padding: 10, borderBottomWidth: 1 },
  suggestName: { fontWeight: "700", textAlign: "right", fontSize: 13 },
  suggestMeta: { fontSize: 11, textAlign: "right", marginTop: 2 },
  autoFillBtn: { borderWidth: 1, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 10, marginTop: 10, alignItems: "center" },
  autoFillText: { fontSize: 12, fontWeight: "800" },
  addBtn: { padding: 12, borderRadius: 8, marginTop: 10, alignItems: "center" },
  addBtnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14 },
  balanceBox: { padding: 12, borderRadius: 10, marginTop: 14, borderWidth: 1 },
  balRow: { flexDirection: "row-reverse", justifyContent: "space-between", marginBottom: 4 },
  balLabel: { fontWeight: "700", fontSize: 13 },
  balValue: { fontWeight: "800", fontSize: 14 },
  balStatus: { marginTop: 8, padding: 8, borderRadius: 6 },
  primary: { padding: 14, borderRadius: 10, marginTop: 14 },
  primaryText: { color: "#FFFFFF", fontWeight: "800", fontSize: 15, textAlign: "center" },
  disabled: { opacity: 0.5 },
  cancelEditBtn: { borderWidth: 1, padding: 12, borderRadius: 10, marginTop: 8 },
  filterRow: { flexDirection: "row-reverse", gap: 6, marginBottom: 10 },
  filterChip: { paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderRadius: 8 },
  list: { gap: 8 },
  histCard: { borderWidth: 1, borderRadius: 10, padding: 11, marginBottom: 2 },
  histTop: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "flex-start", gap: 10 },
  histTitleLine: { flexDirection: "row-reverse", alignItems: "center", gap: 6, flexWrap: "wrap" },
  histName: { fontWeight: "700", fontSize: 14, textAlign: "right" },
  srcBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 5 },
  srcBadgeText: { fontSize: 10, fontWeight: "800" },
  histMeta: { fontSize: 11, marginTop: 4, textAlign: "right" },
  histAmount: { fontWeight: "800", fontSize: 14, textAlign: "left" },
  histActionsBar: { flexDirection: "row-reverse", alignItems: "center", gap: 2, marginTop: 8, paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth },
  actBtn: { flex: 1, paddingVertical: 6, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: "transparent" },
  actBtnPressed: { opacity: 0.5 },
  actBtnText: { fontSize: 12, fontWeight: "800" },
});
