import { sendVoucherViaWhatsApp } from "../utils/quickStatement";
import BackButton from "./components/BackButton";
import { useEffect, useState, useMemo } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View, Linking } from "react-native";
import { Pressable } from "./components/AutoGradient";
import BrandBanner from "./components/BrandBanner";
import { sqlite } from "../db/local";
import DateTimePicker from "@react-native-community/datetimepicker";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { buildVoucherHtml, printHtml, shareHtmlAsPdf } from "../utils/printDocument";
import VoucherPreviewModal, { VoucherPreviewData } from "./components/VoucherPreviewModal";
import { useTheme } from "./ThemeContext";
import { postVoucher, removeJournalPosting } from "../utils/accountingPostings";

type Row = any;
type VType = "receipt" | "payment";
type PartyType = "none" | "customer" | "supplier" | "account";

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const toLocalDateStr = (d: Date = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseLocalDateMs = (ymd: string) => {
  if (!ymd) return Date.now();
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return Date.now();
  const n = new Date();
  return new Date(y, m - 1, d, n.getHours(), n.getMinutes(), n.getSeconds()).getTime();
};


const getBalanceField = (currencyCode: string) => {
  return currencyCode === 'SAR' ? 'balance_sar' : 'balance_yer';
};

const fmtHistDate = (ts: number): string => {
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  const d = new Date(ts);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
};

const fmtHistMoney = (v: number): string =>
  (Number.isFinite(v) ? v : 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });


const shareVoucherWhatsApp = async (voucher: any) => {
  try {
    const kindLabel = voucher?.voucher_type === "receipt" ? "سند قبض" : "سند صرف";
    const no = voucher?.voucher_no || voucher?.id || "";
    const amt = Number(voucher?.amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const cur = voucher?.currency_code || "YER";
    const party = voucher?.party_name || "";
    const desc = voucher?.description || "";
    const dt = voucher?.created_at ? new Date(Number(voucher.created_at)).toLocaleDateString("ar-YE") : "";

    let phone = "";
    if (voucher?.party_type === "customer" && voucher?.party_id) {
      const c: any = await sqlite.getFirstAsync("SELECT phone FROM customers WHERE id = ? LIMIT 1", [voucher.party_id]).catch(() => null);
      if (c?.phone) phone = String(c.phone);
    } else if (voucher?.party_type === "supplier" && voucher?.party_id) {
      const sp: any = await sqlite.getFirstAsync("SELECT phone FROM suppliers WHERE id = ? LIMIT 1", [voucher.party_id]).catch(() => null);
      if (sp?.phone) phone = String(sp.phone);
    }

    const lines = [
      `*فلوكس - ${kindLabel}*`,
      no ? `رقم السند: ${no}` : "",
      dt ? `التاريخ: ${dt}` : "",
      party ? `الطرف/الحساب: ${party}` : "",
      `المبلغ: *${amt} ${cur}*`,
      desc ? `البيان: ${desc}` : "",
    ].filter(Boolean).join("\n");

    let digits = phone.replace(/\D/g, "");
    if (digits.startsWith("00")) digits = digits.slice(2);
    if (/^7\d{8}$/.test(digits)) digits = "967" + digits;

    const url = digits
      ? `https://wa.me/${digits}?text=${encodeURIComponent(lines)}`
      : `https://wa.me/?text=${encodeURIComponent(lines)}`;

    await Linking.openURL(url);
  } catch (e: any) {
    Alert.alert("تعذر فتح واتساب", String(e?.message || e));
  }
};

export default function VouchersScreen({ onBack, isActive = true }: { onBack: () => void; isActive?: boolean }) {
  const { colors } = useTheme();
  const [vType, setVType] = useState<VType>("receipt");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dateStr, setDateStr] = useState(toLocalDateStr());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [partyType, setPartyType] = useState<PartyType>("none");
  const [partyRecord, setPartyRecord] = useState<Row | null>(null);
  const [partySearch, setPartySearch] = useState("");

  const [cashboxes, setCashboxes] = useState<Row[]>([]);
  const [currencies, setCurrencies] = useState<Row[]>([]);
  const [customers, setCustomers] = useState<Row[]>([]);
  const [suppliers, setSuppliers] = useState<Row[]>([]);
  const [accounts, setAccounts] = useState<Row[]>([]);

  const [cashbox, setCashbox] = useState<Row | null>(null);
  const [cashboxSearch, setCashboxSearch] = useState("");
  const [currency, setCurrency] = useState<Row | null>(null);
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [partyAmountStr, setPartyAmountStr] = useState("");
  const [partyCurrency, setPartyCurrency] = useState<Row | null>(null);
  const [partyExchangeRateStr, setPartyExchangeRateStr] = useState("");

  const [showCashbox, setShowCashbox] = useState(false);
  const [showCurrency, setShowCurrency] = useState(false);
  const [showPartyCurrency, setShowPartyCurrency] = useState(false);
  const [showParty, setShowParty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<Row[]>([]);

  const [previewVoucher, setPreviewVoucher] = useState<VoucherPreviewData | null>(null);
  const [historySearch, setHistorySearch] = useState("");
  const [filterVType, setFilterVType] = useState<"all" | "receipt" | "payment">("all");
  const [filterParty, setFilterParty] = useState<"all" | "customer" | "supplier" | "account">("all");

  const refreshLookups = async () => {
    try {
      try { await sqlite.execAsync("ALTER TABLE vouchers ADD COLUMN party_amount REAL;"); } catch (e) {}
      try { await sqlite.execAsync("ALTER TABLE vouchers ADD COLUMN party_currency_code TEXT;"); } catch (e) {}
      try { await sqlite.execAsync("ALTER TABLE vouchers ADD COLUMN party_exchange_rate REAL DEFAULT 1;"); } catch (e) {}

      const cb: any = await sqlite.getAllAsync("SELECT id, code, name, balance, cashbox_type, currency_code FROM cashboxes ORDER BY name");
      const cur: any = await sqlite.getAllAsync("SELECT id, code, name, symbol, exchange_rate, is_base FROM currencies ORDER BY is_base DESC, code");
      const cust: any = await sqlite.getAllAsync("SELECT id, code, name, phone, balance FROM customers ORDER BY name");
      const sup: any = await sqlite.getAllAsync("SELECT id, code, name, phone, balance FROM suppliers ORDER BY name");
      const acc: any = await sqlite.getAllAsync("SELECT id, code, name, account_type, balance FROM accounts ORDER BY code");

      setCashboxes(cb || []);
      setCustomers(cust || []);
      setSuppliers(sup || []);
      setAccounts(acc || []);

      const normalized = (cur || []).map((x: any) => ({
        id: x.id, code: x.code, name: x.name, symbol: x.symbol,
        exchangeRate: Number(x.exchange_rate ?? x.exchangeRate ?? 1) || 1,
        isBase: !!(x.is_base ?? x.isBase),
      }));
      setCurrencies(normalized);
      const baseCur = normalized.find((x: any) => x.isBase);
      if (baseCur) setCurrency((prev: any) => prev || baseCur);
      await loadHistory();
    } catch (e) { Alert.alert("تعذر التحميل", String(e)); }
  };

  useEffect(() => {
    if (isActive) void refreshLookups();
  }, [isActive]);

  useEffect(() => { loadHistory(); }, [filterVType, filterParty]);

  const loadHistory = async () => {
    try {
      let query = "SELECT id, voucher_no, voucher_type, party_id, party_name, amount, currency_code, created_at, party_type, cashbox_id, description, exchange_rate, party_amount, party_currency_code, party_exchange_rate FROM vouchers WHERE 1=1";
      const params: any[] = [];
      if (filterVType !== "all") { query += " AND voucher_type = ?"; params.push(filterVType); }
      if (filterParty !== "all") { query += " AND party_type = ?"; params.push(filterParty); }
      query += " ORDER BY created_at DESC LIMIT 100";
      const rows: any = await sqlite.getAllAsync(query, params);
      setHistory(rows || []);
    } catch (e) { console.log("History error", e); }
  };

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return history;
    return history.filter((h) => {
      const cbName = cashboxes.find((c) => c.id === h.cashbox_id)?.name || "";
      return (
        String(h.voucher_no || "").toLowerCase().includes(q) ||
        String(h.party_name || "").toLowerCase().includes(q) ||
        String(h.description || "").toLowerCase().includes(q) ||
        String(cbName).toLowerCase().includes(q)
      );
    });
  }, [history, historySearch, cashboxes]);

  const symbol = currency?.symbol || currency?.code || "";
  const sarRate = currencies.find((c: any) => c.code === "SAR")?.exchangeRate || 140;

  const partyOptions: Row[] = partyType === "customer" ? customers : partyType === "supplier" ? suppliers : partyType === "account" ? accounts : [];

  const filteredParties = useMemo(() => {
    if (!partySearch.trim()) return partyOptions;
    const q = partySearch.toLowerCase();
    return partyOptions.filter(p => String(p.name).toLowerCase().includes(q) || String(p.code).toLowerCase().includes(q));
  }, [partyOptions, partySearch]);

  const availableCashboxes = cashboxes.filter((c: any) => c.cashbox_type === "analytical" || c.id === cashbox?.id);

  const filteredCashboxes = useMemo(() => {
    if (!cashboxSearch.trim()) return availableCashboxes;
    const q = cashboxSearch.toLowerCase();
    return availableCashboxes.filter(c => String(c.name).toLowerCase().includes(q) || String(c.code).toLowerCase().includes(q));
  }, [availableCashboxes, cashboxSearch]);

  const canSave = !!cashbox && !!currency && Number(amount) > 0 && partyType !== "none" && !!partyRecord && !!partyCurrency && Number(partyAmountStr) > 0 && !saving;

  const changePartyType = (t: PartyType) => { setPartyType(t); setPartyRecord(null); setPartySearch(""); setPartyCurrency(null); setPartyAmountStr(""); setPartyExchangeRateStr(""); setShowParty(false); };

  const save = () => {
    if (!canSave || !cashbox || !currency) return;
    const amt = Number(amount);
    Alert.alert("تأكيد الحفظ", (vType === "receipt" ? "سند قبض" : "سند دفع") + " بمبلغ " + amt.toFixed(2) + " " + symbol + (partyRecord ? "\nالطرف: " + partyRecord.name : "") + "\nالصندوق: " + cashbox.name,
      [{ text: "إلغاء", style: "cancel" }, { text: "حفظ", onPress: doSave }]
    );
  };

  const doSave = async () => {
    if (!cashbox || !currency || partyType === "none" || !partyRecord || !partyCurrency) return;
    setSaving(true);
    try {
      const now = parseLocalDateMs(dateStr);
      const amt = Number(amount);
      const cashRate = currency.isBase ? 1 : (Number(currency.exchangeRate) || 1);
      const partyAmount = Number(partyAmountStr);
      const partyRate = partyCurrency.isBase ? 1 : (Number(partyExchangeRateStr) || Number(partyCurrency.exchangeRate) || 1);
      const cashBase = amt * cashRate;
      const partyBase = partyAmount * partyRate;
      if (!Number.isFinite(amt) || amt <= 0 || !Number.isFinite(partyAmount) || partyAmount <= 0) {
        throw new Error("يجب أن تكون مبالغ الصندوق والطرف أكبر من صفر");
      }
      if (Math.abs(cashBase - partyBase) > 0.01) {
        throw new Error(`القيمتان غير متساويتين بعد التحويل: الصندوق ${cashBase.toFixed(2)} YER مقابل الطرف ${partyBase.toFixed(2)} YER`);
      }
      if (cashbox.currency_code && String(cashbox.currency_code) !== String(currency.code)) {
        throw new Error(`عملة الصندوق ${cashbox.currency_code} لا تطابق عملة المبلغ ${currency.code}`);
      }

      let voucherId = editingId;
      let voucherNo = "";
      let wasEditing = false;
      await sqlite.withTransactionAsync(async () => {
        if (editingId) {
          wasEditing = true;
          const oldV: any = await sqlite.getFirstAsync("SELECT * FROM vouchers WHERE id = ?", [editingId]);
          if (!oldV) throw new Error("السند المراد تعديله غير موجود");
          voucherId = editingId;
          voucherNo = oldV.voucher_no;

          const oldCashAmount = Number(oldV.amount) || 0;
          const oldPartyAmount = oldV.party_amount == null ? oldCashAmount : Number(oldV.party_amount) || 0;
          const oldCashDelta = oldV.voucher_type === "receipt" ? -oldCashAmount : oldCashAmount;
          await sqlite.runAsync("UPDATE cashboxes SET balance = balance + ? WHERE id = ?", [oldCashDelta, oldV.cashbox_id]);

          if (oldV.party_id && oldV.party_type && oldV.party_type !== "none") {
            let oldPartyDelta = 0;
            if (oldV.party_type === "customer") oldPartyDelta = oldV.voucher_type === "receipt" ? oldPartyAmount : -oldPartyAmount;
            else if (oldV.party_type === "supplier") oldPartyDelta = oldV.voucher_type === "payment" ? oldPartyAmount : -oldPartyAmount;
            else if (oldV.party_type === "account") oldPartyDelta = oldV.voucher_type === "receipt" ? -oldPartyAmount : oldPartyAmount;
            const oldCurrency = oldV.party_currency_code || oldV.currency_code || "YER";
            const oldPartyRate = Number(oldV.party_exchange_rate ?? oldV.exchange_rate ?? 1) || 1;
            const oldPartyDeltaBase = oldPartyDelta * oldPartyRate;
            if (oldV.party_type === "customer") await sqlite.runAsync(`UPDATE customers SET balance = COALESCE(balance,0) + ?, ${getBalanceField(oldCurrency)} = COALESCE(${getBalanceField(oldCurrency)},0) + ? WHERE id = ?`, [oldPartyDeltaBase, oldPartyDelta, oldV.party_id]);
            else if (oldV.party_type === "supplier") await sqlite.runAsync(`UPDATE suppliers SET balance = COALESCE(balance,0) + ?, ${getBalanceField(oldCurrency)} = COALESCE(${getBalanceField(oldCurrency)},0) + ? WHERE id = ?`, [oldPartyDeltaBase, oldPartyDelta, oldV.party_id]);
            else if (oldV.party_type === "account") await sqlite.runAsync("UPDATE accounts SET balance = balance + ? WHERE id = ?", [oldPartyDelta, oldV.party_id]);
          }

          await removeJournalPosting("voucher", editingId);
          await sqlite.runAsync("UPDATE vouchers SET voucher_type=?, cashbox_id=?, party_name=?, amount=?, description=?, created_at=?, party_type=?, party_id=?, currency_code=?, exchange_rate=?, party_amount=?, party_currency_code=?, party_exchange_rate=? WHERE id=?", [vType, cashbox.id, partyRecord.name || "", amt, description.trim(), now, partyType, partyRecord.id, currency.code, cashRate, partyAmount, partyCurrency.code, partyRate, editingId]);
        } else {
          voucherId = newId();
          voucherNo = `${vType === "receipt" ? "RCP" : "PAY"}-${Date.now().toString().slice(-6)}`;
          await sqlite.runAsync(`INSERT INTO vouchers (id, voucher_no, voucher_type, cashbox_id, party_name, amount, description, created_at, party_type, party_id, currency_code, exchange_rate, party_amount, party_currency_code, party_exchange_rate) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [voucherId, voucherNo, vType, cashbox.id, partyRecord.name || "", amt, description.trim(), now, partyType, partyRecord.id, currency.code, cashRate, partyAmount, partyCurrency.code, partyRate]);
        }

        const cashDelta = vType === "receipt" ? amt : -amt;
        await sqlite.runAsync("UPDATE cashboxes SET balance = balance + ? WHERE id = ?", [cashDelta, cashbox.id]);
        let partyDelta = 0;
        if (partyType === "customer") partyDelta = vType === "receipt" ? -partyAmount : partyAmount;
        else if (partyType === "supplier") partyDelta = vType === "payment" ? -partyAmount : partyAmount;
        else if (partyType === "account") partyDelta = vType === "receipt" ? partyAmount : -partyAmount;
        const partyDeltaBase = partyDelta * partyRate;
        if (partyType === "customer") await sqlite.runAsync(`UPDATE customers SET balance = COALESCE(balance,0) + ?, ${getBalanceField(partyCurrency.code)} = COALESCE(${getBalanceField(partyCurrency.code)},0) + ? WHERE id = ?`, [partyDeltaBase, partyDelta, partyRecord.id]);
        else if (partyType === "supplier") await sqlite.runAsync(`UPDATE suppliers SET balance = COALESCE(balance,0) + ?, ${getBalanceField(partyCurrency.code)} = COALESCE(${getBalanceField(partyCurrency.code)},0) + ? WHERE id = ?`, [partyDeltaBase, partyDelta, partyRecord.id]);
        else if (partyType === "account") await sqlite.runAsync("UPDATE accounts SET balance = balance + ? WHERE id = ?", [partyDelta, partyRecord.id]);

        await postVoucher(voucherId!, vType, partyType, partyRecord.id, cashbox.id, cashBase, now, {
          cashAmount: amt,
          cashCurrency: currency.code,
          cashRate,
          partyAmount,
          partyCurrency: partyCurrency.code,
          partyRate,
          partyName: partyRecord.name || null,
        });
      });

      Alert.alert(wasEditing ? "تم التعديل" : "تم الحفظ بنجاح", `رقم السند: ${voucherNo}`);
      setAmount(""); setDescription(""); setCashbox(null); setCashboxSearch(""); setPartyRecord(null); setPartyType("none"); setPartySearch(""); setEditingId(null); setPartyAmountStr(""); setPartyCurrency(null); setPartyExchangeRateStr("");
      const refreshed: any = await sqlite.getAllAsync("SELECT id, code, name, balance, cashbox_type, currency_code FROM cashboxes ORDER BY name");
      setCashboxes(refreshed || []);
      await loadHistory();
    } catch (e) {
      Alert.alert("تعذر الحفظ", String(e));
    } finally { setSaving(false); }
  };

  const buildVoucherPreviewData = (h: any): VoucherPreviewData => ({
    voucherNo: String(h.voucher_no || ""),
    voucherType: h.voucher_type === "payment" ? "payment" : "receipt",
    createdAt: Number(h.created_at) || Date.now(),
    partyName: h.party_name || "—",
    cashboxName: cashboxes.find((c) => c.id === h.cashbox_id)?.name || "—",
    amount: Number(h.amount) || 0,
    currencySymbol: h.currency_code || "YER",
    description: h.description || "",
    partyType: h.party_type || null,
    partyAmount: h.party_amount !== undefined && h.party_amount !== null ? Number(h.party_amount) : null,
    partyCurrencyCode: h.party_currency_code || null,
    partyExchangeRate: h.party_exchange_rate !== undefined && h.party_exchange_rate !== null ? Number(h.party_exchange_rate) : null,
    exchangeRate: h.exchange_rate !== undefined && h.exchange_rate !== null ? Number(h.exchange_rate) : null,
  });

  const runVoucherOutput = async (data: VoucherPreviewData, mode: "print" | "share") => {
    try {
      const html = await buildVoucherHtml(data);
      const res =
        mode === "share"
          ? await shareHtmlAsPdf(html, `سند-${data.voucherNo || "مالي"}.pdf`)
          : await printHtml(html);
      if (!res.success && res.error) Alert.alert("تعذر التنفيذ", res.error);
    } catch (e) {
      Alert.alert("تعذر الطباعة", String(e));
    }
  };

  const printVoucher = async (h: any, mode: "print" | "share" | "preview" = "print") => {
    const data = buildVoucherPreviewData(h);
    if (mode === "preview") {
      setPreviewVoucher(data);
      return;
    }
    await runVoucherOutput(data, mode);
  };

  const editVoucher = async (h: any) => {
    setEditingId(h.id); setVType(h.voucher_type); setAmount(String(h.amount)); setDescription(h.description || ""); setPartyAmountStr(h.party_amount !== undefined && h.party_amount !== null ? String(h.party_amount) : ""); setPartyExchangeRateStr(h.party_exchange_rate !== undefined && h.party_exchange_rate !== null ? String(h.party_exchange_rate) : ""); setDateStr(h.created_at ? toLocalDateStr(new Date(Number(h.created_at))) : toLocalDateStr());
    setPartyType(h.party_type || "none");
    if (h.party_id && h.party_type !== "none") {
      let p = null;
      if (h.party_type === "customer") p = customers.find((c:any) => c.id === h.party_id);
      else if (h.party_type === "supplier") p = suppliers.find((s:any) => s.id === h.party_id);
      else if (h.party_type === "account") p = accounts.find((a:any) => a.id === h.party_id);
      setPartyRecord(p || null); setPartySearch(p ? p.name : "");
    } else { setPartyRecord(null); setPartySearch(""); }
    if (h.cashbox_id) { const cb = cashboxes.find((c:any) => c.id === h.cashbox_id); setCashbox(cb || null); setCashboxSearch(cb ? cb.name : ""); }
    if (h.currency_code) {
      const cur = currencies.find((c:any) => c.code === h.currency_code);
      if (cur) setCurrency(cur);
      if (h.party_type && h.party_type !== "none") {
        const partyCur = currencies.find((c:any) => c.code === (h.party_currency_code || h.currency_code));
        if (partyCur) setPartyCurrency(partyCur);
      }
    }
    setPreviewVoucher(null);
  };

  const copyVoucherFrom = async (h: any) => {
    setEditingId(null); setVType(h.voucher_type); setAmount(String(h.amount)); setDescription(h.description || ""); setPartyAmountStr(h.party_amount !== undefined && h.party_amount !== null ? String(h.party_amount) : ""); setPartyExchangeRateStr(h.party_exchange_rate !== undefined && h.party_exchange_rate !== null ? String(h.party_exchange_rate) : ""); setDateStr(toLocalDateStr());
    setPartyType(h.party_type || "none");
    if (h.party_id && h.party_type !== "none") {
      let p = null;
      if (h.party_type === "customer") p = customers.find((c:any) => c.id === h.party_id);
      else if (h.party_type === "supplier") p = suppliers.find((s:any) => s.id === h.party_id);
      else if (h.party_type === "account") p = accounts.find((a:any) => a.id === h.party_id);
      setPartyRecord(p || null); setPartySearch(p ? p.name : "");
    } else { setPartyRecord(null); setPartySearch(""); }
    if (h.cashbox_id) { const cb = cashboxes.find((c:any) => c.id === h.cashbox_id); setCashbox(cb || null); setCashboxSearch(cb ? cb.name : ""); }
    if (h.currency_code) {
      const cur = currencies.find((c:any) => c.code === h.currency_code);
      if (cur) setCurrency(cur);
      if (h.party_type && h.party_type !== "none") {
        const partyCur = currencies.find((c:any) => c.code === (h.party_currency_code || h.currency_code));
        if (partyCur) setPartyCurrency(partyCur);
      }
    }
    setPreviewVoucher(null);
  };

  const cancelEdit = () => {
    setEditingId(null); setVType("receipt"); setAmount(""); setDescription(""); setDateStr(toLocalDateStr()); setPartyType("none"); setPartyRecord(null); setPartySearch(""); setCashbox(null); setCashboxSearch(""); setPartyAmountStr(""); setPartyCurrency(null); setPartyExchangeRateStr("");
  };

  const deleteVoucher = (id: string) => {
    Alert.alert("تأكيد الحذف", "هل أنت متأكد من حذف هذا السند؟ سيتم عكس تأثيره على الصندوق والطرف والقيد.", [
      { text: "إلغاء", style: "cancel" },
      { text: "حذف", style: "destructive", onPress: async () => {
        try {
          await sqlite.withTransactionAsync(async () => {
            const v: any = await sqlite.getFirstAsync("SELECT * FROM vouchers WHERE id = ?", [id]);
            if (!v) throw new Error("السند غير موجود");
            const cashAmount = Number(v.amount) || 0;
            const partyAmount = v.party_amount == null ? cashAmount : Number(v.party_amount) || 0;
            const cashDelta = v.voucher_type === "receipt" ? -cashAmount : cashAmount;
            await sqlite.runAsync("UPDATE cashboxes SET balance = balance + ? WHERE id = ?", [cashDelta, v.cashbox_id]);
            if (v.party_id && v.party_type && v.party_type !== "none") {
              let partyDelta = 0;
              if (v.party_type === "customer") partyDelta = v.voucher_type === "receipt" ? partyAmount : -partyAmount;
              else if (v.party_type === "supplier") partyDelta = v.voucher_type === "payment" ? partyAmount : -partyAmount;
              else if (v.party_type === "account") partyDelta = v.voucher_type === "receipt" ? -partyAmount : partyAmount;
              const partyCurrency = v.party_currency_code || v.currency_code || "YER";
                const delPartyRate = Number(v.party_exchange_rate ?? v.exchange_rate ?? 1) || 1;
                const delPartyDeltaBase = partyDelta * delPartyRate;
                if (v.party_type === "customer") await sqlite.runAsync(`UPDATE customers SET balance = COALESCE(balance,0) + ?, ${getBalanceField(partyCurrency)} = COALESCE(${getBalanceField(partyCurrency)},0) + ? WHERE id = ?`, [delPartyDeltaBase, partyDelta, v.party_id]);
                else if (v.party_type === "supplier") await sqlite.runAsync(`UPDATE suppliers SET balance = COALESCE(balance,0) + ?, ${getBalanceField(partyCurrency)} = COALESCE(${getBalanceField(partyCurrency)},0) + ? WHERE id = ?`, [delPartyDeltaBase, partyDelta, v.party_id]);
              else if (v.party_type === "account") await sqlite.runAsync("UPDATE accounts SET balance = balance + ? WHERE id = ?", [partyDelta, v.party_id]);
            }
            await removeJournalPosting("voucher", id);
            await sqlite.runAsync("DELETE FROM vouchers WHERE id = ?", [id]);
          });
          await loadHistory();
          Alert.alert("تم الحذف", "تم حذف السند وعكس الأرصدة والقيد.");
        } catch (e) { Alert.alert("تعذر الحذف", String(e)); }
      }},
    ]);
  };

  const isReceipt = vType === "receipt";
  return (
    <KeyboardAvoidingView keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 80} style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets={true} contentContainerStyle={styles.scrollContent}>

        <BackButton onPress={onBack} label="العودة إلى الوحدات المحاسبية" />

        <BrandBanner />
        <Text style={[styles.screenTitle, { color: colors.text }]}>السندات (قبض / دفع)</Text>
        <Text style={[styles.hint, { color: colors.textMuted }]}>سند القبض يُضيف للصندوق، وسند الدفع يُنقص منه. يمكن ربط السند بطرف (عميل / مورد / حساب).</Text>

        <View style={styles.toggleRow}>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.toggleBtn, { backgroundColor: colors.surface, borderColor: colors.border }, isReceipt && { backgroundColor: colors.orange, borderColor: colors.orange }]} onPress={() => setVType("receipt")}>
            <Text style={[styles.toggleText, { color: colors.text }, isReceipt && { color: "#FFF", fontWeight: "800" }]}>قبض</Text>
          </Pressable>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.toggleBtn, { backgroundColor: colors.surface, borderColor: colors.border }, !isReceipt && { backgroundColor: colors.orange, borderColor: colors.orange }]} onPress={() => setVType("payment")}>
            <Text style={[styles.toggleText, { color: colors.text }, !isReceipt && { color: "#FFF", fontWeight: "800" }]}>دفع</Text>
          </Pressable>
        </View>

        <View style={styles.partyRow}>
          {([["none", "بلا طرف"], ["customer", "عميل"], ["supplier", "مورد"], ["account", "حساب"]] as [PartyType, string][]).map(([key, label]) => {
            const active = partyType === key;
            return (
              <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={key} onPress={() => changePartyType(key)} style={[styles.partyBtn, { backgroundColor: colors.surface, borderColor: colors.border }, active && { backgroundColor: colors.blue, borderColor: colors.blue }]}>
                <Text style={[styles.partyText, { color: colors.text }, active && { color: "#FFF", fontWeight: "800" }]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>

        {partyType !== "none" && (
          <>
            <Text style={[styles.label, { color: colors.textMuted }]}>{partyType === "customer" ? "اختر العميل" : partyType === "supplier" ? "اختر المورد" : "اختر الحساب"}</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
              value={partySearch}
              onChangeText={(text) => {
                setPartySearch(text);
                setShowParty(true);
                if (partyRecord && text !== partyRecord.name) setPartyRecord(null);
              }}
              onFocus={() => setShowParty(true)}
              onBlur={() => setTimeout(() => setShowParty(false), 300)}
              placeholder="ابحث أو اكتب الاسم..."
              placeholderTextColor={colors.textMuted}
              textAlign="right"
            />
            {showParty && (
              <ScrollView style={[styles.suggestBox, { maxHeight: 200, backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">
                {filteredParties.length === 0 ? (
                  <Text style={[styles.suggestEmpty, { color: colors.textMuted }]}>لا توجد نتائج مطابقة</Text>
                ) : (
                  filteredParties.map((p) => {
                    const bal = Number(p.balance || 0);
                    const sarEq = bal / sarRate;
                    return (
                      <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={p.id} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => { setPartyRecord(p); setPartySearch(p.name); setShowParty(false); }}>
                        <Text style={[styles.suggestName, { color: colors.text }]}>{p.name}</Text>
                        <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>{p.code} · الرصيد: {bal.toFixed(2)} YER (≈ {sarEq.toFixed(2)} SAR)</Text>
                      </Pressable>
                    );
                  })
                )}
              </ScrollView>
            )}
          </>
        )}

        <Text style={[styles.label, { color: colors.textMuted }]}>الصندوق (تحليلي فقط)</Text>
        <TextInput
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
          value={cashboxSearch}
          onChangeText={(text) => {
            setCashboxSearch(text);
            setShowCashbox(true);
            if (cashbox && text !== cashbox.name) setCashbox(null);
          }}
          onFocus={() => setShowCashbox(true)}
          onBlur={() => setTimeout(() => setShowCashbox(false), 300)}
          placeholder="ابحث أو اكتب اسم الصندوق..."
          placeholderTextColor={colors.textMuted}
          textAlign="right"
        />
        {showCashbox && (
          <ScrollView style={[styles.suggestBox, { maxHeight: 200, backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">
            {filteredCashboxes.length === 0 ? (
              <Text style={[styles.suggestEmpty, { color: colors.textMuted }]}>لا توجد صناديق تحليلية مطابقة</Text>
            ) : (
              filteredCashboxes.map((c) => (
                <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={c.id} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => { setCashbox(c); setCashboxSearch(c.name); setShowCashbox(false); }}>
                  <Text style={[styles.suggestName, { color: colors.text }]}>{c.name}</Text>
                  <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>{c.code} · الرصيد: {Number(c.balance || 0).toFixed(2)}</Text>
                </Pressable>
              ))
            )}
          </ScrollView>
        )}

        <Text style={[styles.label, { color: colors.textMuted }]}>العملة</Text>
        <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.picker, { backgroundColor: colors.surface, borderColor: colors.border }]} onPress={() => setShowCurrency((v) => !v)}>
          <Text style={[styles.pickerText, { color: colors.text }]}>{currency ? currency.name + " (" + currency.symbol + ")" + (currency.isBase ? " — أساسية" : " — 1 = " + Number(currency.exchangeRate).toFixed(2) + " YER") : "اختر عملة"}</Text>
          <Text style={[styles.pickerArrow, { color: colors.textMuted }]}>▼</Text>
        </Pressable>
        {showCurrency && (
          <ScrollView style={[styles.suggestBox, { maxHeight: 200, backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">
            {currencies.map((c) => (
              <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={c.id} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => { setCurrency(c); setShowCurrency(false); }}>
                <Text style={[styles.suggestName, { color: colors.text }]}>{c.name} ({c.symbol})</Text>
                <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>{c.code} {c.isBase ? " · أساسية" : " · 1 = " + Number(c.exchangeRate).toFixed(2) + " YER"}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}

        <Text style={[styles.label, { color: colors.textMuted }]}>التاريخ</Text>
        <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.picker, { backgroundColor: colors.surface, borderColor: colors.border }]} onPress={() => setShowDatePicker(true)}>
          <Text style={[styles.pickerText, { color: colors.text }]}>{dateStr}</Text>
          <MaterialCommunityIcons name="calendar" size={20} color={colors.textMuted} />
        </Pressable>
        {showDatePicker && (
          <DateTimePicker value={dateStr ? new Date(parseLocalDateMs(dateStr)) : new Date()} mode="date" display="default" onChange={(e, d) => { setShowDatePicker(Platform.OS === "ios"); if (d) setDateStr(toLocalDateStr(d)); }} />
        )}

        <Text style={[styles.label, { color: colors.textMuted }]}>المبلغ المدفوع/المستلم ({symbol})</Text>
        <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={amount} onChangeText={setAmount} placeholder="0" placeholderTextColor={colors.textMuted} keyboardType="decimal-pad" textAlign="right" />

        {partyType !== "none" && (
          <View style={{ marginTop: 10 }}>
            <Text style={[styles.label, { color: colors.textMuted }]}>عملة حساب الطرف</Text>
            <Pressable style={[styles.picker, { backgroundColor: colors.surface, borderColor: colors.border }]} onPress={() => setShowPartyCurrency((v) => !v)}>
              <Text style={[styles.pickerText, { color: colors.text }]}>{partyCurrency ? `${partyCurrency.name} (${partyCurrency.symbol})` : "اختر عملة حساب الطرف"}</Text>
              <Text style={[styles.pickerArrow, { color: colors.textMuted }]}>▼</Text>
            </Pressable>
            {showPartyCurrency && (
              <ScrollView style={[styles.suggestBox, { maxHeight: 160, backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">
                {currencies.map((c) => (
                  <Pressable key={`party-${c.id}`} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => { setPartyCurrency(c); setPartyExchangeRateStr(String(c.exchangeRate || 1)); setShowPartyCurrency(false); }}>
                    <Text style={[styles.suggestName, { color: colors.text }]}>{c.name} ({c.symbol})</Text>
                    <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>{c.code} · 1 = {Number(c.exchangeRate || 1).toFixed(2)} YER</Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
            <Text style={[styles.label, { color: colors.textMuted }]}>المبلغ في حساب الطرف ({partyCurrency?.symbol || "العملة"})</Text>
            <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={partyAmountStr} onChangeText={setPartyAmountStr} placeholder="يُحسب تلقائياً إذا تُرك فارغاً" placeholderTextColor={colors.textMuted} keyboardType="decimal-pad" textAlign="right" />
            <Text style={[styles.label, { color: colors.textMuted }]}>سعر صرف عملة الطرف إلى YER</Text>
            <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={partyExchangeRateStr} onChangeText={setPartyExchangeRateStr} placeholder={String(partyCurrency?.exchangeRate || 1)} placeholderTextColor={colors.textMuted} keyboardType="decimal-pad" textAlign="right" />
            <Text style={[styles.hint, { color: colors.textMuted }]}>يجب أن تتساوى القيمة الأساسية للطرف مع قيمة الصندوق. مثال: 14,000 YER = 100 SAR بسعر 140.</Text>
          </View>
        )}

        <Text style={[styles.label, { color: colors.textMuted }]}>البيان (اختياري)</Text>
        <TextInput style={[styles.input, { minHeight: 60, backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={description} onChangeText={setDescription} placeholder="سبب العملية" placeholderTextColor={colors.textMuted} textAlign="right" multiline />

        <View style={{ flexDirection: "row", gap: 10 }}>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.primary, { flex: 1, backgroundColor: colors.orange }, (!canSave || saving) && styles.disabled]} onPress={save} disabled={!canSave || saving}>
            <Text style={styles.primaryText}>{saving ? "جارٍ الحفظ..." : (editingId ? "تحديث السند" : "حفظ السند")}</Text>
          </Pressable>
          {editingId && (
            <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.cancelBtn, { backgroundColor: colors.isDark ? "#334155" : "#f1f5f9" }]} onPress={cancelEdit}>
              <Text style={[styles.cancelBtnText, { color: colors.text }]}>إلغاء</Text>
            </Pressable>
          )}
        </View>

        <Text style={[styles.sectionTitle, { color: colors.text }]}>سجل السندات ({filteredHistory.length})</Text>

        <TextInput
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text, marginBottom: 8 }]}
          value={historySearch}
          onChangeText={setHistorySearch}
          placeholder="ابحث برقم السند أو اسم الطرف أو البيان..."
          placeholderTextColor={colors.textMuted}
          textAlign="right"
        />

        <View style={styles.filterRow}>
          {([["all", "الكل"], ["receipt", "قبض"], ["payment", "دفع"]] as const).map(([k, lbl]) => (
            <Pressable
              key={k}
              android_ripple={{ color: "rgba(0,0,0,0.08)" }}
              onPress={() => setFilterVType(k)}
              style={[styles.filterChip, { backgroundColor: filterVType === k ? colors.blue : colors.surface, borderColor: filterVType === k ? colors.blue : colors.border }]}
            >
              <Text style={{ color: filterVType === k ? "#FFFFFF" : colors.text, fontSize: 12, fontWeight: "700" }}>{lbl}</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.filterRow}>
          {([["all", "الكل"], ["customer", "عملاء"], ["supplier", "موردين"], ["account", "حسابات"]] as const).map(([k, lbl]) => (
            <Pressable
              key={k}
              android_ripple={{ color: "rgba(0,0,0,0.08)" }}
              onPress={() => setFilterParty(k)}
              style={[styles.filterChip, { backgroundColor: filterParty === k ? colors.blue : colors.surface, borderColor: filterParty === k ? colors.blue : colors.border }]}
            >
              <Text style={{ color: filterParty === k ? "#FFFFFF" : colors.text, fontSize: 12, fontWeight: "700" }}>{lbl}</Text>
            </Pressable>
          ))}
        </View>

        {filteredHistory.length === 0 ? (
          <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد سندات مطابقة</Text>
        ) : (
          <View style={styles.list}>
            {filteredHistory.map((h) => {
              const isRec = h.voucher_type === "receipt";
              const cbName = cashboxes.find((c) => c.id === h.cashbox_id)?.name || "";
              const hasDiffParty =
                h.party_amount !== undefined &&
                h.party_amount !== null &&
                (Math.abs(Number(h.party_amount) - Number(h.amount)) > 0.005 ||
                  (h.party_currency_code && h.party_currency_code !== h.currency_code));
              return (
                <View key={h.id} style={[styles.histCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Pressable onPress={() => printVoucher(h, "preview")} style={styles.histTop}>
                    <View style={{ flex: 1, alignItems: "flex-end" }}>
                      <View style={styles.histTitleLine}>
                        <Text style={[styles.histName, { color: colors.text }]}>{h.party_name || "—"}</Text>
                        <View
                          style={[
                            styles.srcBadge,
                            {
                              backgroundColor: isRec
                                ? colors.isDark
                                  ? "#064E3B"
                                  : "#DCFCE7"
                                : colors.isDark
                                ? "#7C2D12"
                                : "#FFF7ED",
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.srcBadgeText,
                              { color: isRec ? (colors.isDark ? "#6EE7B7" : "#059669") : colors.orange },
                            ]}
                          >
                            {isRec ? "قبض" : "دفع"}
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.histMeta, { color: colors.textMuted }]}>
                        {h.voucher_no} · {fmtHistDate(Number(h.created_at))}
                        {cbName ? ` · ${cbName}` : ""}
                      </Text>
                    </View>
                    <View style={{ alignItems: "flex-start" }}>
                      <Text style={[styles.histAmount, { color: isRec ? colors.success : colors.danger }]}>
                        {isRec ? "+" : "-"}
                        {fmtHistMoney(Number(h.amount) || 0)} {h.currency_code || "YER"}
                      </Text>
                      {hasDiffParty && (
                        <Text style={{ fontSize: 10, color: colors.textMuted, textAlign: "left", marginTop: 2 }}>
                          الطرف: {fmtHistMoney(Number(h.party_amount) || 0)} {h.party_currency_code || h.currency_code || "YER"}
                        </Text>
                      )}
                    </View>
                  </Pressable>

                  <View style={[styles.histActionsBar, { borderTopColor: colors.isDark ? "rgba(148,163,184,0.16)" : "#EEF2F7" }]}>
                    <Pressable
                      android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }}
                      accessibilityLabel="استعراض السند"
                      onPress={() => printVoucher(h, "preview")}
                      style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                    >
                      <MaterialCommunityIcons name="eye-outline" size={19} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                    </Pressable>
                    <Pressable
                      android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }}
                      accessibilityLabel="إضافة من هذا السند"
                      onPress={() => copyVoucherFrom(h)}
                      style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                    >
                      <MaterialCommunityIcons name="content-copy" size={19} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                    </Pressable>
                    
                <Pressable
                  android_ripple={{ color: "rgba(22,163,74,0.16)", borderless: true }}
                  accessibilityLabel="إرسال السند عبر واتساب"
                  onPress={() => void sendVoucherViaWhatsApp(h)}
                  style={({ pressed }) => [{ padding: 8, borderRadius: 8, alignItems: "center", justifyContent: "center" }, pressed && { opacity: 0.5 }]}
                >
                  <MaterialCommunityIcons name="whatsapp" size={19} color={colors.isDark ? "#4ADE80" : "#16A34A"} />
                </Pressable>
                <Pressable
                      android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }}
                      accessibilityLabel="طباعة"
                      onPress={() => printVoucher(h, "print")}
                      style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                    >
                      <MaterialCommunityIcons name="printer-outline" size={19} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                    </Pressable>
                    <Pressable
                      android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }}
                      accessibilityLabel="تعديل"
                      onPress={() => editVoucher(h)}
                      style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                    >
                      <MaterialCommunityIcons name="pencil-outline" size={19} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                    </Pressable>
                    <Pressable
                      android_ripple={{ color: "rgba(239,68,68,0.16)", borderless: true }}
                      accessibilityLabel="حذف"
                      onPress={() => deleteVoucher(h.id)}
                      style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                    >
                      <MaterialCommunityIcons name="trash-can-outline" size={19} color={colors.isDark ? "#F87171" : "#E57373"} />
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* استعراض السند مباشرة على الشاشة */}
      <VoucherPreviewModal
        visible={!!previewVoucher}
        data={previewVoucher}
        onClose={() => setPreviewVoucher(null)}
        onPrint={() => {
          if (!previewVoucher) return;
          const d = previewVoucher;
          setPreviewVoucher(null);
          runVoucherOutput(d, "print");
        }}
        onSharePdf={() => {
          if (!previewVoucher) return;
          const d = previewVoucher;
          setPreviewVoucher(null);
          runVoucherOutput(d, "share");
        }}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scrollContent: { backgroundColor: "transparent", paddingHorizontal: 8, paddingTop: 16, paddingBottom: 190 },
  back: { paddingVertical: 10, alignSelf: "flex-start", marginBottom: 4 },
  backText: { textAlign: "left", fontWeight: "800", fontSize: 13 },
  screenTitle: { fontSize: 22, marginBottom: 4, textAlign: "left", width: "100%", fontFamily: "IBMPlexSansArabic-Bold" },
  hint: { fontSize: 12, marginBottom: 16, lineHeight: 18, textAlign: "left", width: "100%" },
  toggleRow: { flexDirection: "row-reverse", gap: 10, marginBottom: 16 },
  toggleBtn: { flex: 1, paddingVertical: 14, borderRadius: 14, borderWidth: 1.2, alignItems: "center" },
  toggleText: { fontWeight: "700", fontSize: 15 },
  partyRow: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8, marginBottom: 16 },
  partyBtn: { flex: 1, minWidth: 70, paddingVertical: 12, borderRadius: 14, borderWidth: 1.2, alignItems: "center" },
  partyText: { fontWeight: "700", fontSize: 12 },
  picker: { borderWidth: 1.2, borderRadius: 12, padding: 14, flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center" },
  pickerText: { textAlign: "right", flex: 1, fontSize: 13, fontWeight: "600" },
  pickerArrow: { fontSize: 12, marginLeft: 8 },
  label: { fontSize: 12, marginTop: 12, marginBottom: 5, fontWeight: "700", textAlign: "right", width: "100%" },
  input: { borderWidth: 1.2, borderRadius: 12, padding: 13, fontSize: 14, fontWeight: "600", textAlign: "right", width: "100%" },
  primary: { paddingVertical: 16, borderRadius: 14, alignItems: "center", marginTop: 22, shadowColor: "#000", shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.3, shadowRadius: 14, elevation: 5 },
  primaryText: { color: "#FFFFFF", fontWeight: "800", fontSize: 16, letterSpacing: 0.5 },
  disabled: { opacity: 0.5 },
  cancelBtn: { padding: 14, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  cancelBtnText: { fontWeight: '700' },
  suggestBox: { marginTop: 6, borderWidth: 1.2, borderRadius: 12, overflow: "hidden", maxHeight: 200 },
  suggestItem: { padding: 12, borderBottomWidth: 1 },
  suggestName: { fontWeight: "700", textAlign: "right", fontSize: 13 },
  suggestMeta: { fontSize: 11, textAlign: "right", marginTop: 2 },
  suggestEmpty: { padding: 12, textAlign: "right", fontSize: 12 },
  sectionTitle: { fontSize: 16, marginTop: 22, marginBottom: 8, textAlign: "right", width: "100%", fontFamily: "CodecBold" },
  empty: { textAlign: "center", fontSize: 13, padding: 18 },
  filterRow: { flexDirection: "row-reverse", gap: 6, marginBottom: 8, flexWrap: "wrap" },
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
});
