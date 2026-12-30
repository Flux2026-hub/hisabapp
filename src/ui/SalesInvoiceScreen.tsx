import { useEffect, useMemo, useState } from "react";
import BackButton from "./components/BackButton";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View, Modal } from "react-native";
import { Pressable } from "./components/AutoGradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import BrandBanner from "./components/BrandBanner";
import DateTimePicker from "@react-native-community/datetimepicker";
import { sqlite } from "../db/local";
import { buildInvoiceHtml, printHtml, shareHtmlAsPdf, type InvoicePrintData, type InvoiceTemplate } from "../utils/printDocument";
import InvoicePreviewModal from "./components/InvoicePreviewModal";
import SalesReturnScreen from "./SalesReturnScreen";
import { useTheme } from "./ThemeContext";
import SalesItemPicker from "./components/SalesItemPicker";
import { sendTelegramMessage } from "../utils/telegram";
import { postSalesInvoice, removeJournalPosting } from "../utils/accountingPostings";
import { sendInvoiceViaWhatsApp } from "../utils/whatsapp";
import { useResponsive } from "./useResponsive";

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const toLocalDateStr = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const todayLocal = () => toLocalDateStr(new Date());
const parseLocalDateMs = (ymd: string) => { if (!ymd) return Date.now(); const [y, m, d] = ymd.split("-").map(Number); if (!y || !m || !d) return Date.now(); const n = new Date(); return new Date(y, m - 1, d, n.getHours(), n.getMinutes(), n.getSeconds()).getTime(); };
const updateCustomerBalance = async (id: string, code: string | null | undefined, baseDelta: number, origDelta: number) => {
  const c = String(code || "YER").toUpperCase();
  if (c === "SAR") await sqlite.runAsync("UPDATE customers SET balance = COALESCE(balance,0) + ?, balance_sar = COALESCE(balance_sar,0) + ? WHERE id = ?", [baseDelta, origDelta, id]);
  else if (c === "YER") await sqlite.runAsync("UPDATE customers SET balance = COALESCE(balance,0) + ?, balance_yer = COALESCE(balance_yer,0) + ? WHERE id = ?", [baseDelta, origDelta, id]);
  else await sqlite.runAsync("UPDATE customers SET balance = COALESCE(balance,0) + ? WHERE id = ?", [baseDelta, id]);
};

type Row = any;
type PaymentType = "cash" | "credit";
type InvoiceLine = { key: string; itemId: string; itemName: string; itemSku: string; available?: number; unit: string; quantity: number; unitPrice: number; };

export default function SalesInv({ onBack, isActive = true }: { onBack: () => void; isActive?: boolean }) {
  const { colors } = useTheme();
  const { isTabletOrDex, modalMaxWidth } = useResponsive();
  const [customers, setCustomers] = useState<Row[]>([]);
  const [currencies, setCurrencies] = useState<Row[]>([]);
  const [cashboxes, setCashboxes] = useState<Row[]>([]);
  const [items, setItems] = useState<Row[]>([]);
  const [salesReps, setSalesReps] = useState<Row[]>([]);

  const [customer, setCustomer] = useState<Row | null>(null);
  const [customerSearch, setCustomerSearch] = useState("");
  const [currency, setCurrency] = useState<Row | null>(null);
  const [paymentType, setPaymentType] = useState<PaymentType>("cash");
  const [paidAmountStr, setPaidAmountStr] = useState("");
  const [cashbox, setCashbox] = useState<Row | null>(null);
  const [notes, setNotes] = useState("");
  const [salesRep, setSalesRep] = useState<Row | null>(null);

  const [dateStr, setDateStr] = useState(todayLocal());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingNo, setEditingNo] = useState<string | null>(null);

  const [discountType, setDiscountType] = useState<"percent" | "fixed">("percent");
  const [discountValue, setDiscountValue] = useState("");

  const [lines, setLines] = useState<InvoiceLine[]>([]);
  const [showCustomerPicker, setShowCustomerPicker] = useState(false);
  const [showCurrencyPicker, setShowCurrencyPicker] = useState(false);
  const [showCashboxPicker, setShowCashboxPicker] = useState(false);
  const [showSalesRepPicker, setShowSalesRepPicker] = useState(false);

  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<Row[]>([]);
  const [previewInvoice, setPreviewInvoice] = useState<InvoicePrintData | null>(null);
  const [tplPicker, setTplPicker] = useState<{ data: InvoicePrintData; mode: "print" | "share"; fileName: string } | null>(null);
  const [historySearch, setHistorySearch] = useState("");
  const [historyFilter, setHistoryFilter] = useState<"all" | "cash" | "credit">("all");
  const [returnInvoiceId, setReturnInvoiceId] = useState<string | null>(null);

  // ✅ حالة لعرض تفاصيل الفاتورة
  const [selectedInvoice, setSelectedInvoice] = useState<Row | null>(null);

  const refreshLookups = async () => {
    try {
      const c: any = await sqlite.getAllAsync("SELECT id, code, name, phone, balance FROM customers ORDER BY name");
      const cur: any = await sqlite.getAllAsync("SELECT id, code, name, symbol, exchange_rate, is_base FROM currencies ORDER BY is_base DESC, code");
      const cb: any = await sqlite.getAllAsync("SELECT id, code, name, balance, COALESCE(currency_code, 'YER') as currency_code, cashbox_type FROM cashboxes c WHERE NOT EXISTS (SELECT 1 FROM cashboxes ch WHERE ch.parent_id = c.id) ORDER BY name");
      const reps: any = await sqlite.getAllAsync("SELECT id, code, name, phone, commission_rate FROM sales_reps WHERE is_active = 1 ORDER BY name");
      setCustomers(c || []);
      setCashboxes(cb || []);
      setSalesReps(reps || []);

      const normalizedCurrencies = (cur || []).map((x: any) => ({ id: x.id, code: x.code, name: x.name, symbol: x.symbol, exchangeRate: Number(x.exchange_rate ?? x.exchangeRate ?? 1) || 1, isBase: !!(x.is_base ?? x.isBase) }));
      setCurrencies(normalizedCurrencies);
      const baseCur = normalizedCurrencies.find((x: any) => x.isBase);
      if (baseCur) setCurrency((prev: any) => prev || baseCur);

      await loadItems();
      await loadHistory();
    } catch (e) { Alert.alert("تعذر التحميل", String(e)); }
  };

  useEffect(() => {
    if (isActive) void refreshLookups();
  }, [isActive]);

  const loadCustomersAndCashboxes = async () => {
    try {
      const c: any = await sqlite.getAllAsync("SELECT id, code, name, phone, balance FROM customers ORDER BY name");
      const cb: any = await sqlite.getAllAsync("SELECT id, code, name, balance, COALESCE(currency_code, 'YER') as currency_code, cashbox_type FROM cashboxes c WHERE NOT EXISTS (SELECT 1 FROM cashboxes ch WHERE ch.parent_id = c.id) ORDER BY name");
      setCustomers(c || []); setCashboxes(cb || []);
    } catch {}
  };

  const loadItems = async () => {
    const rows: any = await sqlite.getAllAsync("SELECT id, sku, name, unit, stock_quantity, average_cost, COALESCE(retail_price, 0) as retail_price, COALESCE(wholesale_price, 0) as wholesale_price FROM items WHERE item_type IN ('compound_finished','finished_product') ORDER BY name");
    setItems(rows || []);
  };

  const loadHistory = async () => {
    try {
      const rows: any = await sqlite.getAllAsync(`SELECT id, invoice_no, party_id, party_name, total, COALESCE(paid_amount, 0) as paid_amount, currency_code, payment_type, created_at FROM invoices WHERE invoice_type = 'sales' ORDER BY created_at DESC LIMIT 100`);
      setHistory(rows || []);
    } catch {}
  };

  const fmtHistMoney = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtHistDate = (ts: number) => (Number.isFinite(ts) && ts > 0 ? toLocalDateStr(new Date(ts)).replace(/-/g, "/") : "—");
  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return history.filter((h) => {
      if (historyFilter !== "all" && h.payment_type !== historyFilter) return false;
      if (!q) return true;
      return String(h.invoice_no || "").toLowerCase().includes(q) || String(h.party_name || "").toLowerCase().includes(q);
    });
  }, [history, historySearch, historyFilter]);

  const filteredCustomers = useMemo(() => {
    if (!customerSearch.trim()) return customers;
    const q = customerSearch.toLowerCase();
    return customers.filter(c => String(c.name).toLowerCase().includes(q) || String(c.code).toLowerCase().includes(q) || String(c.phone || "").includes(q));
  }, [customers, customerSearch]);

  const handleAddLine = (newLine: InvoiceLine) => {
    setLines(prev => [...prev, newLine]);
  };

  const removeLine = (key: string) => setLines(lines.filter((l) => l.key !== key));

  const subtotal = useMemo(() => lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0), [lines]);
  const discountAmount = useMemo(() => { const val = Number(discountValue) || 0; if (val <= 0) return 0; if (discountType === "percent") return subtotal * (Math.min(val, 100) / 100); return Math.min(val, subtotal); }, [discountType, discountValue, subtotal]);
  const total = Math.max(0, subtotal - discountAmount);
  const baseTotal = useMemo(() => {
    const rate = Number(currency?.exchangeRate) || 1;
    return currency?.isBase ? total : total * rate;
  }, [currency, total]);
  const commissionAmount = useMemo(() => { if (!salesRep) return 0; return total * ((Number(salesRep.commission_rate) || 0) / 100); }, [salesRep, total]);
  const partialPaid = useMemo(() => {
    if (paymentType !== "credit") return 0;
    const v = Number(paidAmountStr);
    return Number.isFinite(v) && v > 0 ? v : 0;
  }, [paymentType, paidAmountStr]);
  const remainingCredit = useMemo(() => Math.max(0, total - partialPaid), [total, partialPaid]);
  const needsCashbox = paymentType === "cash" || partialPaid > 0;

  const canSave =
    !!customer &&
    !!currency &&
    lines.length > 0 &&
    total > 0 &&
    (!needsCashbox || !!cashbox) &&
    (paymentType !== "credit" || partialPaid < total) &&
    !saving;

  const buildCurrentInvoiceData = (invoiceNo: string): InvoicePrintData | null => {
    if (!customer || !currency) return null;
    return { type: "sales", invoiceNo, createdAt: parseLocalDateMs(dateStr), partyLabel: "العميل", partyName: customer.name, partyPhone: customer.phone || undefined, currencyCode: currency.code, currencySymbol: currency.symbol || currency.code, exchangeRate: Number(currency.exchangeRate) || 1, isBase: !!currency.isBase, paymentType, cashboxName: needsCashbox ? cashbox?.name : undefined, lines: lines.map((l) => ({ itemName: l.itemName, itemSku: l.itemSku, unit: l.unit, quantity: l.quantity, unitPrice: l.unitPrice })), subtotal, discountType, discountValue: Number(discountValue) || 0, discountAmount, total, paidAmount: paymentType === "credit" ? partialPaid : total, notes: notes.trim() || undefined };
  };

  const runInvoiceTemplate = async (
    tpl: InvoiceTemplate,
    req: { data: InvoicePrintData; mode: "print" | "share"; fileName: string }
  ) => {
    setTplPicker(null);
    try {
      const html = await buildInvoiceHtml({ ...req.data, template: tpl });
      const res = req.mode === "share" ? await shareHtmlAsPdf(html, req.fileName) : await printHtml(html);
      if (!res.success && res.error) Alert.alert("خطأ", res.error);
    } catch (e) {
      Alert.alert("خطأ", String(e));
    }
  };

  const chooseInvoiceTemplate = (data: InvoicePrintData, mode: "print" | "share", fileName: string) => {
    setSelectedInvoice(null);
    setTplPicker({ data, mode, fileName });
  };

  const printInvoiceById = async (invoiceId: string, mode: "print" | "share" | "preview" | "whatsapp" = "print") => {
    try {
      const inv: any = await sqlite.getFirstAsync("SELECT * FROM invoices WHERE id = ?", [invoiceId]);
      if (!inv) return Alert.alert("خطأ", "الفاتورة غير موجودة");
      const invLines: any = await sqlite.getAllAsync(`SELECT l.*, i.name as item_name, i.sku as item_sku, i.unit as item_unit FROM invoice_lines l LEFT JOIN items i ON i.id = l.item_id WHERE l.invoice_id = ?`, [invoiceId]);
      const cur: any = await sqlite.getFirstAsync("SELECT * FROM currencies WHERE code = ?", [inv.currency_code || ""]);
      let cashboxName; if (inv.cashbox_id) { const cb: any = await sqlite.getFirstAsync("SELECT name FROM cashboxes WHERE id = ?", [inv.cashbox_id]); cashboxName = cb?.name; }
      let partyPhone: string | undefined;
      let partyBal: { yer?: number; sar?: number; base?: number } | null = null;
      if (inv.party_id) {
        const cRow: any = await sqlite.getFirstAsync("SELECT phone, balance, balance_yer, balance_sar FROM customers WHERE id = ?", [inv.party_id]);
        partyPhone = cRow?.phone || undefined;
        if (cRow) partyBal = { yer: Number(cRow.balance_yer || 0), sar: Number(cRow.balance_sar || 0), base: Number(cRow.balance || 0) };
      }

      const data: InvoicePrintData = {
        type: "sales",
        invoiceNo: inv.invoice_no,
        createdAt: inv.created_at,
        partyLabel: "العميل",
        partyName: inv.party_name || "",
        partyPhone,
        currencyCode: inv.currency_code || "YER",
        currencySymbol: cur?.symbol || inv.currency_code || "YER",
        exchangeRate: Number(inv.exchange_rate) || 1,
        isBase: !!(cur?.is_base ?? cur?.isBase),
        paymentType: (inv.payment_type as "cash" | "credit") || "cash",
        cashboxName,
        lines: (invLines || []).map((l: any) => ({ itemName: l.item_name || l.description || "—", itemSku: l.item_sku || "", unit: l.item_unit || "", quantity: Number(l.quantity) || 0, unitPrice: Number(l.unit_price) || 0 })),
        subtotal: Number(inv.subtotal) || Number(inv.total) || 0,
        discountType: inv.discount_type || null,
        discountValue: Number(inv.discount_value) || 0,
        discountAmount: Number(inv.discount_amount) || 0,
        total: Number(inv.total) || 0,
        paidAmount: Number(inv.paid_amount) || 0,
        notes: inv.notes || undefined,
      };
      if (mode === "whatsapp") {
        await sendInvoiceViaWhatsApp(data, partyBal);
        return;
      }
      if (mode === "preview") { setPreviewInvoice(data); return; }
      chooseInvoiceTemplate(data, mode, `فاتورة-${data.invoiceNo}.pdf`);
      setSelectedInvoice(null);
    } catch (e) { Alert.alert("تعذر الطباعة", String(e)); }
  };

  const deleteInvoice = async (invoiceId: string) => {
    try {
      await sqlite.withTransactionAsync(async () => {
      const inv: any = await sqlite.getFirstAsync("SELECT * FROM invoices WHERE id = ?", [invoiceId]);
      if (!inv) throw new Error("الفاتورة غير موجودة");
      const retCheck: any = await sqlite.getFirstAsync("SELECT COUNT(*) as cnt FROM sales_returns WHERE invoice_id = ?", [invoiceId]);
      if ((Number(retCheck?.cnt) || 0) > 0) throw new Error("لا يمكن حذف الفاتورة لوجود مرتجعات مبيعات مرتبطة بها");
      const invLines: any = await sqlite.getAllAsync("SELECT * FROM invoice_lines WHERE invoice_id = ?", [invoiceId]);
      for (const l of invLines || []) { await sqlite.runAsync("UPDATE items SET stock_quantity = stock_quantity + ?, updated_at = ? WHERE id = ?", [Number(l.quantity), Date.now(), l.item_id]); }
      await sqlite.runAsync("DELETE FROM stock_movements WHERE source_type = 'sales_invoice' AND source_id = ?", [invoiceId]);

      const cur: any = await sqlite.getFirstAsync("SELECT is_base FROM currencies WHERE code = ?", [inv.currency_code || "YER"]);
      const isCurBase = !!(cur?.is_base ?? cur?.isBase);
      const invTotal = Number(inv.total) || 0;
      const invRate = Number(inv.exchange_rate) || 1;
      const oldPaid = inv.payment_type === "cash" ? invTotal : Math.max(0, Math.min(invTotal, Number(inv.paid_amount) || 0));
      const oldRem = Math.max(0, invTotal - oldPaid);
      const oldRemBase = isCurBase ? oldRem : oldRem * invRate;

      if (inv.payment_type === "credit" && inv.party_id && oldRem > 0) {
        await updateCustomerBalance(inv.party_id, inv.currency_code, -oldRemBase, -oldRem);
      }
      if (inv.cashbox_id && oldPaid > 0) {
        await sqlite.runAsync("UPDATE cashboxes SET balance = balance - ? WHERE id = ?", [oldPaid, inv.cashbox_id]);
      }

      await sqlite.runAsync("DELETE FROM invoice_lines WHERE invoice_id = ?", [invoiceId]);
      await sqlite.runAsync("DELETE FROM invoices WHERE id = ?", [invoiceId]);
      await removeJournalPosting("sales_invoice", invoiceId);
      });
      Alert.alert("تم الحذف", "تم حذف الفاتورة وعكس تأثيراتها");
      await loadItems(); await loadHistory(); await loadCustomersAndCashboxes();
    } catch (e) { Alert.alert("تعذر الحذف", String(e)); }
  };

  const confirmDelete = (invoiceId: string, invoiceNo: string) => { Alert.alert("تأكيد الحذف", `هل تريد حذف الفاتورة ${invoiceNo}؟\n\nسيتم:\n• إرجاع المخزون\n• عكس رصيد العميل/الصندوق\n• حذف السجلات المرتبطة`, [{ text: "إلغاء", style: "cancel" }, { text: "حذف", style: "destructive", onPress: () => deleteInvoice(invoiceId) }]); };

  const editInvoice = async (invoiceId: string) => {
    Alert.alert("تعديل الفاتورة", "سيتم فتح الفاتورة للتعديل المباشر. متابعة؟", [{ text: "إلغاء", style: "cancel" }, { text: "متابعة", onPress: async () => {
      try {
        const inv: any = await sqlite.getFirstAsync("SELECT * FROM invoices WHERE id = ?", [invoiceId]);
        if (!inv) return;
        const retCheck: any = await sqlite.getFirstAsync("SELECT COUNT(*) as cnt FROM sales_returns WHERE invoice_id = ?", [invoiceId]);
        if ((Number(retCheck?.cnt) || 0) > 0) { Alert.alert("غير مسموح بالتعديل", "لا يمكن تعديل الفاتورة لوجود مرتجعات مبيعات مرتبطة بها."); return; }
        const invLines: any = await sqlite.getAllAsync(`SELECT l.*, i.name as item_name, i.sku as item_sku, i.unit as item_unit FROM invoice_lines l LEFT JOIN items i ON i.id = l.item_id WHERE l.invoice_id = ?`, [invoiceId]);

        setEditingId(inv.id); setEditingNo(inv.invoice_no);
        if (inv.created_at) setDateStr(toLocalDateStr(new Date(inv.created_at)));

        const oldCustomer = customers.find((c) => c.id === inv.party_id);
        const oldCurrency = currencies.find((c) => c.code === inv.currency_code);
        const oldCashbox = cashboxes.find((c) => c.id === inv.cashbox_id);
        const oldSalesRep = salesReps.find((r) => r.id === inv.sales_rep_id);

        if (oldCustomer) { setCustomer(oldCustomer); setCustomerSearch(oldCustomer.name); }
        if (oldCurrency) setCurrency(oldCurrency);
        setCashbox(oldCashbox || null);
        setNotes(inv.notes || "");
        if (oldSalesRep) setSalesRep(oldSalesRep); else setSalesRep(null);
        setPaymentType((inv.payment_type as PaymentType) || "cash");
        setPaidAmountStr(inv.payment_type === "credit" && Number(inv.paid_amount) > 0 ? String(inv.paid_amount) : "");

        if (inv.discount_type) { setDiscountType(inv.discount_type); setDiscountValue(String(inv.discount_value || "")); } else { setDiscountType("percent"); setDiscountValue(""); }

        setLines((invLines || []).map((l: any) => ({ key: newId(), itemId: l.item_id, itemName: l.item_name || l.description || "—", itemSku: l.item_sku || "", available: 0, unit: l.item_unit || "", quantity: Number(l.quantity), unitPrice: Number(l.unit_price) })));
        setSelectedInvoice(null); // إغلاق النافذة عند التعديل
      } catch (e) { Alert.alert("تعذر التعديل", String(e)); }
    }}]);
  };

  const copyInvoiceFrom = async (invoiceId: string) => {
    
      try {
        const inv: any = await sqlite.getFirstAsync("SELECT * FROM invoices WHERE id = ?", [invoiceId]);
        if (!inv) return;
        const invLines: any = await sqlite.getAllAsync(`SELECT l.*, i.name as item_name, i.sku as item_sku, i.unit as item_unit FROM invoice_lines l LEFT JOIN items i ON i.id = l.item_id WHERE l.invoice_id = ?`, [invoiceId]);

        setEditingId(null); setEditingNo("");
        if (inv.created_at) setDateStr(toLocalDateStr(new Date(inv.created_at)));

        const oldCustomer = customers.find((c) => c.id === inv.party_id);
        const oldCurrency = currencies.find((c) => c.code === inv.currency_code);
        const oldCashbox = cashboxes.find((c) => c.id === inv.cashbox_id);
        const oldSalesRep = salesReps.find((r) => r.id === inv.sales_rep_id);

        if (oldCustomer) { setCustomer(oldCustomer); setCustomerSearch(oldCustomer.name); }
        if (oldCurrency) setCurrency(oldCurrency);
        setCashbox(oldCashbox || null);
        setNotes(inv.notes || "");
        if (oldSalesRep) setSalesRep(oldSalesRep); else setSalesRep(null);
        setPaymentType((inv.payment_type as PaymentType) || "cash");
        setPaidAmountStr(inv.payment_type === "credit" && Number(inv.paid_amount) > 0 ? String(inv.paid_amount) : "");

        if (inv.discount_type) { setDiscountType(inv.discount_type); setDiscountValue(String(inv.discount_value || "")); } else { setDiscountType("percent"); setDiscountValue(""); }

        setLines((invLines || []).map((l: any) => ({ key: newId(), itemId: l.item_id, itemName: l.item_name || l.description || "—", itemSku: l.item_sku || "", available: 0, unit: l.item_unit || "", quantity: Number(l.quantity), unitPrice: Number(l.unit_price) })));
        setSelectedInvoice(null); // إغلاق النافذة عند التعديل
      } catch (e) { Alert.alert("تعذر التعديل", String(e)); }
      };

  const save = () => {
    if (!canSave || !customer || !currency) return;
    const sym = currency.symbol || currency.code;
    const extra = paymentType === "credit" && partialPaid > 0
      ? `\nالدفعة المقدمة: ${partialPaid.toFixed(2)} ${sym}\nالمتبقي آجل: ${remainingCredit.toFixed(2)} ${sym}`
      : "";
    Alert.alert("تأكيد الحفظ", `فاتورة مبيعات بمبلغ ${total.toFixed(2)} ${sym}\nالعميل: ${customer.name}${extra}`, [{ text: "إلغاء", style: "cancel" }, { text: "حفظ", onPress: doSave }]);
  };


  const sendAutoAlerts = async (invoiceTotal: number, currencySymbol: string, linesToCheck: any[], invoiceNoLabel: string) => {
    try {
      // 1. تنبيه الفاتورة الكبيرة (أكثر من 50,000 ريال يمني أو ما يعادلها)
      const threshold = 50000;
      const baseCur = currencies.find(c => c.isBase);
      const currentRate = baseCur?.code === currency?.code ? 1 : (Number(currency?.exchangeRate) || 1);
      const baseTotal = invoiceTotal * currentRate;

      if (baseTotal >= threshold) {
        await sendTelegramMessage(`🚨 <b>تنبيه: فاتورة كبيرة!</b>\n👤 العميل: ${customer?.name || 'غير محدد'}\n💰 المبلغ: ${invoiceTotal.toFixed(2)} ${currencySymbol}\n🧾 رقم الفاتورة: ${invoiceNoLabel}`);
      }

      // 2. تنبيه نقص المخزون (أقل من 5 وحدات)
      for (const line of linesToCheck) {
        const item: any = await sqlite.getFirstAsync("SELECT name, stock_quantity, unit FROM items WHERE id = ?", [line.itemId]);
        if (item && Number(item.stock_quantity) <= 5) {
          await sendTelegramMessage(`⚠️ <b>تنبيه: نقص مخزون!</b>\n📦 الصنف: ${item.name}\n🔢 المتبقي: ${Number(item.stock_quantity)} ${item.unit || ''}\n(بعد بيع ${line.quantity})`);
        }
      }
    } catch (e) {
      console.log("Auto alerts error:", e);
    }
  };

  const doSave = async () => {
    if (!customer || !currency) return;
    setSaving(true);
    try {
      let currentInvoiceNo = editingNo;
      await sqlite.withTransactionAsync(async () => {
      const finalDate = parseLocalDateMs(dateStr);
      let currentInvoiceId = editingId;

      const rate = Number(currency.exchangeRate) || 1;
      const isBase = !!currency.isBase;
      const baseAmount = isBase ? total : total * rate;
      const effectivePaid = paymentType === "cash" ? total : partialPaid;
      const effectiveRemaining = Math.max(0, total - effectivePaid);
      const paidBase = isBase ? effectivePaid : effectivePaid * rate;
      const remainingBase = Math.max(0, baseAmount - paidBase);
      const effectiveCashboxId = (paymentType === "cash" || effectivePaid > 0) && cashbox ? cashbox.id : null;

      if (paymentType === "credit" && effectivePaid >= total) {
        throw new Error("الدفعة المقدمة تساوي أو تتجاوز إجمالي الفاتورة؛ اختر الدفع النقدي بدلاً من الآجل");
      }
      if ((paymentType === "cash" || effectivePaid > 0) && !cashbox) {
        throw new Error("يرجى اختيار الصندوق المستلم للمبلغ");
      }
      if ((paymentType === "cash" || effectivePaid > 0) && cashbox && cashbox.currency_code && String(cashbox.currency_code) !== String(currency.code)) {
        throw new Error(`عملة الصندوق (${cashbox.currency_code}) لا تطابق عملة الفاتورة (${currency.code})`);
      }

      if (!currentInvoiceId) {
        currentInvoiceId = newId();
        const prefix = "SAL";
        const last: any = await sqlite.getAllAsync(`SELECT invoice_no FROM invoices WHERE invoice_type = 'sales' AND invoice_no LIKE ?`, [`${prefix}-%`]);
        let maxNum = 0;
        if (last && last.length > 0) {
          last.forEach((row: any) => {
            const num = parseInt(String(row.invoice_no).replace(/\D/g, ""), 10);
            if (!isNaN(num) && num > maxNum) maxNum = num;
          });
        }
        const nextNum = maxNum + 1;
        currentInvoiceNo = `${prefix}-${String(nextNum).padStart(3, "0")}`;

        await sqlite.runAsync(`INSERT INTO invoices (id, invoice_no, invoice_type, party_id, party_name, status, subtotal, tax, total, created_at, currency_code, exchange_rate, payment_type, cashbox_id, sales_rep_id, sales_rep_name, commission_rate, commission_amount, discount_type, discount_value, discount_amount, notes, paid_amount) VALUES (?, ?, 'sales', ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [currentInvoiceId, currentInvoiceNo, customer.id, customer.name, paymentType === "cash" ? "paid" : "posted", subtotal, total, finalDate, currency.code, rate, paymentType, effectiveCashboxId, salesRep?.id || null, salesRep?.name || null, salesRep ? Number(salesRep.commission_rate) : 0, salesRep ? commissionAmount : 0, discountAmount > 0 ? discountType : null, discountAmount > 0 ? Number(discountValue) : 0, discountAmount, notes.trim() || null, effectivePaid]);
      } else {
        const retCheck: any = await sqlite.getFirstAsync("SELECT COUNT(*) as cnt FROM sales_returns WHERE invoice_id = ?", [currentInvoiceId]);
        if ((Number(retCheck?.cnt) || 0) > 0) throw new Error("لا يمكن تعديل الفاتورة لوجود مرتجعات مبيعات مرتبطة بها");
        const oldInv: any = await sqlite.getFirstAsync("SELECT * FROM invoices WHERE id = ?", [currentInvoiceId]);
        const oldLines: any = await sqlite.getAllAsync("SELECT * FROM invoice_lines WHERE invoice_id = ?", [currentInvoiceId]);

        for (const l of oldLines) await sqlite.runAsync("UPDATE items SET stock_quantity = stock_quantity + ?, updated_at = ? WHERE id = ?", [Number(l.quantity), Date.now(), l.item_id]);

        const baseCur = currencies.find(c => c.isBase);
        const oldRate = Number(oldInv.exchange_rate) || 1;
        const oldTotal = Number(oldInv.total) || 0;
        const oldPaid = oldInv.payment_type === "cash" ? oldTotal : Math.max(0, Math.min(oldTotal, Number(oldInv.paid_amount) || 0));
        const oldRem = Math.max(0, oldTotal - oldPaid);
        const oldRemBase = oldInv.currency_code === baseCur?.code ? oldRem : oldRem * oldRate;

        if (oldInv.payment_type === "credit" && oldInv.party_id && oldRem > 0) {
          await updateCustomerBalance(oldInv.party_id, oldInv.currency_code, -oldRemBase, -oldRem);
        }
        if (oldInv.cashbox_id && oldPaid > 0) {
          await sqlite.runAsync("UPDATE cashboxes SET balance = balance - ? WHERE id = ?", [oldPaid, oldInv.cashbox_id]);
        }

        await sqlite.runAsync("DELETE FROM invoice_lines WHERE invoice_id = ?", [currentInvoiceId]);
        await sqlite.runAsync("DELETE FROM stock_movements WHERE source_type = 'sales_invoice' AND source_id = ?", [currentInvoiceId]);

        await sqlite.runAsync(`UPDATE invoices SET party_id=?, party_name=?, status=?, subtotal=?, total=?, created_at=?, currency_code=?, exchange_rate=?, payment_type=?, cashbox_id=?, sales_rep_id=?, sales_rep_name=?, commission_rate=?, commission_amount=?, discount_type=?, discount_value=?, discount_amount=?, notes=?, paid_amount=? WHERE id=?`, [customer.id, customer.name, paymentType === "cash" ? "paid" : "posted", subtotal, total, finalDate, currency.code, rate, paymentType, effectiveCashboxId, salesRep?.id || null, salesRep?.name || null, salesRep ? Number(salesRep.commission_rate) : 0, salesRep ? commissionAmount : 0, discountAmount > 0 ? discountType : null, discountAmount > 0 ? Number(discountValue) : 0, discountAmount, notes.trim() || null, effectivePaid, currentInvoiceId]);
      }

      let totalCost = 0;
      for (const l of lines) {
        const currentItem: any = await sqlite.getFirstAsync("SELECT average_cost, stock_quantity FROM items WHERE id = ?", [l.itemId]);
        if (!currentItem) throw new Error(`الصنف غير موجود: ${l.itemName}`);
        if ((Number(currentItem.stock_quantity) || 0) < Number(l.quantity)) throw new Error(`المخزون غير كافٍ للصنف: ${l.itemName}`);
        const costAtSale = Number(currentItem.average_cost) || 0;
        totalCost += costAtSale * Number(l.quantity);
        await sqlite.runAsync(`INSERT INTO invoice_lines (id, invoice_id, item_id, description, quantity, unit_price, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)`, [newId(), currentInvoiceId, l.itemId, l.itemName, l.quantity, l.unitPrice, l.quantity * l.unitPrice]);
        await sqlite.runAsync("UPDATE items SET stock_quantity = stock_quantity - ?, updated_at = ? WHERE id = ?", [l.quantity, Date.now(), l.itemId]);
        await sqlite.runAsync(`INSERT INTO stock_movements (id, source_type, source_id, item_id, warehouse_id, movement_type, quantity_in, quantity_out, planned_quantity, waste_quantity, unit_cost, created_at) VALUES (?, 'sales_invoice', ?, ?, 'wh-final', 'sale_out', 0, ?, 0, 0, ?, ?)`, [newId(), currentInvoiceId, l.itemId, l.quantity, costAtSale, finalDate]);
      }

      if (paymentType === "credit" && effectiveRemaining > 0) {
        await updateCustomerBalance(customer.id, currency.code, remainingBase, effectiveRemaining);
      }
      if (effectiveCashboxId && effectivePaid > 0) {
        await sqlite.runAsync("UPDATE cashboxes SET balance = balance + ? WHERE id = ?", [effectivePaid, effectiveCashboxId]);
      }

      const commissionBase = salesRep && commissionAmount > 0 ? (isBase ? commissionAmount : commissionAmount * rate) : 0;
      await postSalesInvoice(
        currentInvoiceId,
        paymentType === "credit" ? customer.id : null,
        effectiveCashboxId,
        baseAmount,
        finalDate,
        totalCost,
        commissionBase,
        paymentType === "credit" ? paidBase : 0,
      );
      });

      const currentData = buildCurrentInvoiceData(currentInvoiceNo || "—");
      Alert.alert("تم الحفظ بنجاح", `رقم الفاتورة: ${currentInvoiceNo}`, [
        { text: "واتساب", onPress: () => { if (currentData) void sendInvoiceViaWhatsApp(currentData); } },
        { text: "طباعة", onPress: () => { if (currentData) chooseInvoiceTemplate(currentData, "print", `فاتورة-${currentInvoiceNo}.pdf`); } },
        { text: "مشاركة PDF", onPress: () => { if (currentData) chooseInvoiceTemplate(currentData, "share", `فاتورة-${currentInvoiceNo}.pdf`); } },
        { text: "لاحقاً", style: "cancel" },
      ]);

      setCustomer(null); setCustomerSearch(""); setLines([]); setNotes(""); setSalesRep(null); setDiscountValue(""); setDiscountType("percent"); setPaidAmountStr(""); setEditingId(null); setEditingNo(null); setDateStr(todayLocal()); if (paymentType === "cash") setCashbox(null);
      sendAutoAlerts(total, currency.symbol || currency.code, lines, currentInvoiceNo || "جديدة").catch(console.error);
      await loadItems(); await loadHistory(); await loadCustomersAndCashboxes();
    } catch (e) { Alert.alert("تعذر الحفظ", String(e)); } finally { setSaving(false); }
  };

  if (returnInvoiceId) return <SalesReturnScreen invoiceId={returnInvoiceId} onBack={() => { setReturnInvoiceId(null); loadItems(); loadHistory(); loadCustomersAndCashboxes(); }} />;

  const symbol = currency?.symbol || currency?.code || "";

  return (
    <KeyboardAvoidingView keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 80} style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView contentContainerStyle={styles.scrollContainer} keyboardShouldPersistTaps="handled">

        <BackButton onPress={onBack} label="العودة إلى الوحدات المحاسبية" />

        <BrandBanner />
        <Text style={[styles.screenTitle, { color: colors.text }]}>{editingNo ? `تعديل الفاتورة ${editingNo}` : "فاتورة مبيعات جديدة"}</Text>

        <Text style={[styles.label, { color: colors.textMuted }]}>التاريخ</Text>
        <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, justifyContent: "center", height: 42 }]} onPress={() => setShowDatePicker(true)}>
          <Text style={{ textAlign: "right", color: colors.text, fontSize: 14 }}>{dateStr}</Text>
        </Pressable>
        {showDatePicker && <DateTimePicker value={dateStr ? new Date(parseLocalDateMs(dateStr)) : new Date()} mode="date" display="default" onChange={(e, d) => { setShowDatePicker(Platform.OS === 'ios'); if (d) setDateStr(toLocalDateStr(d)); }} />}

        <Text style={[styles.label, { color: colors.textMuted }]}>العميل</Text>
        <TextInput
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
          value={customerSearch}
          onChangeText={(text) => {
            setCustomerSearch(text);
            setShowCustomerPicker(true);
            if (customer && text !== customer.name) setCustomer(null);
          }}
          onFocus={() => setShowCustomerPicker(true)}
          onBlur={() => setTimeout(() => setShowCustomerPicker(false), 300)}
          placeholder="ابحث أو اكتب اسم العميل..."
          placeholderTextColor={colors.textMuted}
          textAlign="right"
        />
        {showCustomerPicker && (
          <ScrollView style={[styles.suggestBox, { maxHeight: 200, backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">
            {filteredCustomers.length === 0 ? (
              <Text style={{ padding: 10, textAlign: "right", color: colors.textMuted }}>لا توجد نتائج مطابقة</Text>
            ) : (
              filteredCustomers.map((c) => (
                <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={c.id} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => { setCustomer(c); setCustomerSearch(c.name); setShowCustomerPicker(false); }}>
                  <Text style={[styles.suggestName, { color: colors.text }]}>{c.name}</Text>
                  <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>{c.code} {c.phone ? `· ${c.phone}` : ""}</Text>
                </Pressable>
              ))
            )}
          </ScrollView>
        )}

        <Text style={[styles.label, { color: colors.textMuted }]}>العملة</Text>
        <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.picker, { backgroundColor: colors.surface, borderColor: colors.border }]} onPress={() => setShowCurrencyPicker((v) => !v)}><Text style={[styles.pickerText, { color: colors.text }]}>{currency ? `${currency.name} (${currency.code})` : "اختر العملة"}</Text><Text style={[styles.pickerArrow, { color: colors.textMuted }]}>▼</Text></Pressable>
        {showCurrencyPicker && (<ScrollView style={[styles.suggestBox, { maxHeight: 200, backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">{currencies.map((c) => (<Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={c.id} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => { setCurrency(c); setShowCurrencyPicker(false); }}><Text style={[styles.suggestName, { color: colors.text }]}>{c.name}</Text></Pressable>))}</ScrollView>)}

        <Text style={[styles.label, { color: colors.textMuted }]}>نوع الدفع</Text>
        <View style={{ flexDirection: "row-reverse", gap: 8 }}>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.typeBtn, { backgroundColor: colors.surface, borderColor: colors.border }, paymentType === "cash" && { backgroundColor: colors.blue, borderColor: colors.blue }]} onPress={() => setPaymentType("cash")}><Text style={[styles.typeText, { color: colors.text }, paymentType === "cash" && { color: "#fff" }]}>نقدي</Text></Pressable>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.typeBtn, { backgroundColor: colors.surface, borderColor: colors.border }, paymentType === "credit" && { backgroundColor: colors.blue, borderColor: colors.blue }]} onPress={() => setPaymentType("credit")}><Text style={[styles.typeText, { color: colors.text }, paymentType === "credit" && { color: "#fff" }]}>أجل</Text></Pressable>
        </View>

        {paymentType === "credit" && (
          <>
            <Text style={[styles.label, { color: colors.textMuted }]}>دفعة مقدمة مستلمة الآن (اختياري · {symbol})</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
              value={paidAmountStr}
              onChangeText={setPaidAmountStr}
              keyboardType="decimal-pad"
              textAlign="right"
              placeholder="0 (اتركه فارغاً إذا كانت الفاتورة آجلة بالكامل)"
              placeholderTextColor={colors.textMuted}
            />
            {partialPaid > 0 && (
              <View style={[styles.partialHint, { backgroundColor: colors.isDark ? "#1E293B" : "#FFF7ED", borderColor: colors.border }]}>
                <Text style={{ fontSize: 12, fontWeight: "700", color: partialPaid >= total ? colors.danger : colors.orange, textAlign: "right" }}>
                  {partialPaid >= total
                    ? "⚠️ المبلغ المدفوع يساوي أو يتجاوز الإجمالي — اختر الدفع النقدي"
                    : `المدفوع الآن: ${partialPaid.toFixed(2)} ${symbol} · المتبقي آجل على العميل: ${remainingCredit.toFixed(2)} ${symbol}`}
                </Text>
              </View>
            )}
          </>
        )}

        {needsCashbox && (
          <>
            <Text style={[styles.label, { color: colors.textMuted }]}>
              {paymentType === "credit" ? "الصندوق المستلم للدفعة المقدمة" : "الصندوق المستلم"}
            </Text>
            <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.picker, { backgroundColor: colors.surface, borderColor: colors.border }]} onPress={() => setShowCashboxPicker((v) => !v)}>
              <Text style={[styles.pickerText, { color: colors.text }]}>{cashbox ? `${cashbox.name} (${cashbox.currency_code || "YER"})` : "اختر الصندوق"}</Text>
              <Text style={[styles.pickerArrow, { color: colors.textMuted }]}>▼</Text>
            </Pressable>
            {showCashboxPicker && (
              <ScrollView style={[styles.suggestBox, { maxHeight: 200, backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always">
                {cashboxes.map((c) => (
                  <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={c.id} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => { setCashbox(c); setShowCashboxPicker(false); }}>
                    <Text style={[styles.suggestName, { color: colors.text }]}>{c.name}</Text>
                    <Text style={[styles.suggestMeta, { color: colors.textMuted }]}>{c.currency_code || "YER"} · الرصيد: {Number(c.balance || 0).toFixed(2)}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
          </>
        )}

        <Text style={[styles.sectionTitle, { color: colors.text }]}>المنتجات ({lines.length})</Text>
        <View style={styles.list}>
          {lines.map((l) => (
            <View key={l.key} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <View style={styles.rowActions}><Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} onPress={() => removeLine(l.key)} style={[styles.delBtn, { backgroundColor: colors.isDark ? "#7F1D1D" : "#fee2e2" }]}><Text style={styles.delText}>حذف</Text></Pressable></View>
              <View style={styles.rowInfo}><Text style={[styles.rowName, { color: colors.text }]}>{l.itemName}</Text><Text style={[styles.rowMeta, { color: colors.textMuted }]}>{l.quantity} × {l.unitPrice} = {(l.quantity * l.unitPrice).toFixed(2)}</Text></View>
            </View>
          ))}
        </View>

        <SalesItemPicker items={items} currency={currency} onAddLine={handleAddLine} />

        <Text style={[styles.label, { color: colors.textMuted }]}>مندوب المبيعات (اختياري)</Text>
        <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.picker, { backgroundColor: colors.surface, borderColor: colors.border }]} onPress={() => setShowSalesRepPicker((v) => !v)}><Text style={[styles.pickerText, { color: colors.text }]}>{salesRep ? salesRep.name : "بدون مندوب"}</Text><Text style={[styles.pickerArrow, { color: colors.textMuted }]}>▼</Text></Pressable>
        {showSalesRepPicker && (<ScrollView style={[styles.suggestBox, { maxHeight: 200, backgroundColor: colors.surface, borderColor: colors.border }]} nestedScrollEnabled keyboardShouldPersistTaps="always"><Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => { setSalesRep(null); setShowSalesRepPicker(false); }}><Text style={[styles.suggestName, { color: colors.text }]}>بدون مندوب</Text></Pressable>{salesReps.map((r) => (<Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} key={r.id} style={[styles.suggestItem, { borderBottomColor: colors.bg }]} onPress={() => { setSalesRep(r); setShowSalesRepPicker(false); }}><Text style={[styles.suggestName, { color: colors.text }]}>{r.name}</Text><Text style={[styles.suggestMeta, { color: colors.textMuted }]}>عمولة {r.commission_rate}%</Text></Pressable>))}</ScrollView>)}

        <Text style={[styles.label, { color: colors.textMuted }]}>الخصم (اختياري)</Text>
        <View style={styles.typeRow}>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.typeBtn, { backgroundColor: colors.surface, borderColor: colors.border }, discountType === "percent" && { backgroundColor: colors.blue, borderColor: colors.blue }]} onPress={() => setDiscountType("percent")}><Text style={[styles.typeText, { color: colors.text }, discountType === "percent" && { color: "#fff" }]}>نسبة %</Text></Pressable>
          <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.typeBtn, { backgroundColor: colors.surface, borderColor: colors.border }, discountType === "fixed" && { backgroundColor: colors.blue, borderColor: colors.blue }]} onPress={() => setDiscountType("fixed")}><Text style={[styles.typeText, { color: colors.text }, discountType === "fixed" && { color: "#fff" }]}>مبلغ</Text></Pressable>
        </View>
        <TextInput style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={discountValue} onChangeText={setDiscountValue} keyboardType="decimal-pad" textAlign="right" placeholder="0" />

        {discountAmount > 0 && (<View style={[styles.summaryBox, { backgroundColor: colors.isDark ? "#7F1D1D" : "#FEF2F2" }]}><View style={styles.summaryRow}><Text style={[styles.summaryLabel, { color: colors.textMuted }]}>الإجمالي الفرعي</Text><Text style={[styles.summaryValue, { color: colors.text }]}>{subtotal.toFixed(2)} {symbol}</Text></View><View style={styles.summaryRow}><Text style={[styles.summaryLabel, { color: colors.textMuted }]}>الخصم</Text><Text style={[styles.summaryValue, { color: colors.danger }]}>- {discountAmount.toFixed(2)} {symbol}</Text></View></View>)}

        <View style={[styles.invoiceMetaCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={styles.summaryRow}>
            <Text style={[styles.summaryLabel, { color: colors.textMuted }]}>العميل</Text>
            <Text style={[styles.summaryValue, { color: colors.text }]} numberOfLines={1}>{customer?.name || "—"}</Text>
          </View>
          {customer?.phone ? <View style={styles.summaryRow}><Text style={[styles.summaryLabel, { color: colors.textMuted }]}>الهاتف</Text><Text style={[styles.summaryValue, { color: colors.text }]}>{customer.phone}</Text></View> : null}
          <View style={styles.summaryRow}>
            <Text style={[styles.summaryLabel, { color: colors.textMuted }]}>سعر الصرف</Text>
            <Text style={[styles.summaryValue, { color: colors.text }]}>{Number(currency?.exchangeRate || 1).toFixed(4)}</Text>
          </View>
          {!currency?.isBase ? <View style={[styles.summaryRow, styles.baseTotalRow]}><Text style={[styles.summaryLabel, { color: colors.blue }]}>الإجمالي بالعملة الأساسية</Text><Text style={[styles.summaryValue, { color: colors.blue }]}>{baseTotal.toFixed(2)}</Text></View> : null}
        </View>

        <View style={[styles.totalBox, { backgroundColor: colors.isDark ? "#1E3A8A" : "#EFF6FF" }]}><Text style={[styles.totalLabel, { color: colors.blue }]}>الإجمالي النهائي</Text><Text style={[styles.totalValue, { color: colors.blue }]}>{total.toFixed(2)} {symbol}</Text></View>

        <Text style={[styles.label, { color: colors.textMuted }]}>ملاحظات (اختياري)</Text>
        <TextInput style={[styles.input, { minHeight: 60, backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} value={notes} onChangeText={setNotes} textAlign="right" multiline placeholder="ملاحظات الفاتورة" />

        <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.primary, { marginTop: 16, backgroundColor: colors.orange }, (!canSave || saving) && styles.disabled]} onPress={save} disabled={!canSave || saving}><Text style={styles.primaryText}>{saving ? "جارٍ الحفظ..." : (editingId ? "تحديث الفاتورة" : "حفظ الفاتورة")}</Text></Pressable>
        {editingId && <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={[styles.cancel, { borderColor: colors.border }]} onPress={() => { setEditingId(null); setEditingNo(null); setCustomer(null); setCustomerSearch(""); setLines([]); setNotes(""); setPaidAmountStr(""); }}><Text style={[styles.cancelText, { color: colors.text }]}>إلغاء التعديل</Text></Pressable>}

        <Text style={[styles.sectionTitle, { color: colors.text, textAlign: "right" }]}>سجل فواتير المبيعات ({filteredHistory.length})</Text>

        <TextInput
          style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text, marginBottom: 8 }]}
          value={historySearch}
          onChangeText={setHistorySearch}
          placeholder="ابحث برقم الفاتورة أو اسم العميل..."
          placeholderTextColor={colors.textMuted}
          textAlign="right"
        />

        <View style={styles.filterRow}>
          {([["all", "الكل"], ["cash", "نقدي"], ["credit", "آجل"]] as const).map(([k, lbl]) => (
            <Pressable
              key={k}
              onPress={() => setHistoryFilter(k)}
              style={[styles.filterChip, { backgroundColor: historyFilter === k ? colors.blue : colors.surface, borderColor: historyFilter === k ? colors.blue : colors.border }]}
            >
              <Text style={{ color: historyFilter === k ? "#FFFFFF" : colors.text, fontSize: 12, fontWeight: "700" }}>{lbl}</Text>
            </Pressable>
          ))}
        </View>

        {filteredHistory.length === 0 ? (
          <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد فواتير مطابقة</Text>
        ) : (
          <View style={styles.list}>
            {filteredHistory.map((h) => {
              const isCash = h.payment_type === "cash";
              const paidVal = !isCash ? Number(h.paid_amount || 0) : 0;
              return (
                <View key={h.id} style={[styles.histCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Pressable onPress={() => printInvoiceById(h.id, "preview")} style={styles.histTop}>
                    <View style={{ flex: 1, alignItems: "flex-end" }}>
                      <View style={styles.histTitleLine}>
                        <Text style={[styles.histName, { color: colors.text }]}>{h.party_name || "—"}</Text>
                        <View style={[styles.srcBadge, { backgroundColor: isCash ? (colors.isDark ? "#1E3A5F" : "#F2F5F8") : (colors.isDark ? "#7C2D12" : "#FFF7ED") }]}>
                          <Text style={[styles.srcBadgeText, { color: isCash ? colors.blue : colors.orange }]}>{isCash ? "نقدي" : paidVal > 0 ? "آجل + دفعة" : "آجل"}</Text>
                        </View>
                      </View>
                      <Text style={[styles.histMeta, { color: colors.textMuted }]}>
                        {h.invoice_no} · {fmtHistDate(Number(h.created_at))}
                        {paidVal > 0 ? ` · مدفوع ${fmtHistMoney(paidVal)}` : ""}
                      </Text>
                    </View>
                    <Text style={[styles.histAmount, { color: colors.blue }]}>{fmtHistMoney(Number(h.total) || 0)} {h.currency_code || "YER"}</Text>
                  </Pressable>

                  <View style={[styles.histActionsBar, { borderTopColor: colors.isDark ? "rgba(148,163,184,0.16)" : "#EEF2F7" }]}>
                    <Pressable
                      android_ripple={{ color: "rgba(22,163,74,0.16)", borderless: true }}
                      accessibilityLabel="إرسال عبر واتساب"
                      onPress={() => printInvoiceById(h.id, "whatsapp")}
                      style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                    >
                      <MaterialCommunityIcons name="whatsapp" size={19} color={colors.isDark ? "#4ADE80" : "#16A34A"} />
                    </Pressable>
                    <Pressable
                      android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }}
                      accessibilityLabel="استعراض الفاتورة"
                      onPress={() => printInvoiceById(h.id, "preview")}
                      style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                    >
                      <MaterialCommunityIcons name="eye-outline" size={19} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                    </Pressable>
                    <Pressable
                      android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }}
                      accessibilityLabel="إضافة من هذه الفاتورة"
                      onPress={() => copyInvoiceFrom(h.id)}
                      style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                    >
                      <MaterialCommunityIcons name="content-copy" size={19} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                    </Pressable>
                    <Pressable
                      android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }}
                      accessibilityLabel="طباعة"
                      onPress={() => printInvoiceById(h.id, "print")}
                      style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                    >
                      <MaterialCommunityIcons name="printer-outline" size={19} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                    </Pressable>
                    <Pressable
                      android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }}
                      accessibilityLabel="مرتجع"
                      onPress={() => setReturnInvoiceId(h.id)}
                      style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                    >
                      <MaterialCommunityIcons name="undo-variant" size={19} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                    </Pressable>
                    <Pressable
                      android_ripple={{ color: "rgba(148,163,184,0.18)", borderless: true }}
                      accessibilityLabel="تعديل"
                      onPress={() => editInvoice(h.id)}
                      style={({ pressed }) => [styles.actBtn, pressed && styles.actBtnPressed]}
                    >
                      <MaterialCommunityIcons name="pencil-outline" size={19} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                    </Pressable>
                    <Pressable
                      android_ripple={{ color: "rgba(239,68,68,0.16)", borderless: true }}
                      accessibilityLabel="حذف"
                      onPress={() => confirmDelete(h.id, h.invoice_no)}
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

      {/* ✅ نافذة تفاصيل الفاتورة */}
      <Modal visible={!!selectedInvoice} transparent animationType="fade" onRequestClose={() => setSelectedInvoice(null)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: colors.surface }, isTabletOrDex && { maxWidth: Math.min(modalMaxWidth, 560), alignSelf: "center" }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>تفاصيل الفاتورة</Text>

            {selectedInvoice && (
              <View style={styles.modalDetails}>
                <Text style={[styles.modalText, { color: colors.text }]}>العميل: {selectedInvoice.party_name}</Text>
                <Text style={[styles.modalText, { color: colors.text }]}>رقم الفاتورة: {selectedInvoice.invoice_no}</Text>
                <Text style={[styles.modalText, { color: colors.text }]}>التاريخ: {new Date(selectedInvoice.created_at).toLocaleDateString("ar-EG")}</Text>
                <Text style={[styles.modalText, { color: colors.text }]}>نوع الدفع: {selectedInvoice.payment_type === "cash" ? "نقدي" : "أجل"}</Text>
                <Text style={[styles.modalTotal, { color: colors.blue }]}>الإجمالي: {Number(selectedInvoice.total).toFixed(2)} {selectedInvoice.currency_code}</Text>
              </View>
            )}

            <View style={styles.modalActions}>
              <Pressable style={[styles.modalBtn, { backgroundColor: colors.blue }]} onPress={() => printInvoiceById(selectedInvoice.id)}>
                <Text style={styles.modalBtnText}>🖨️ طباعة</Text>
              </Pressable>
              <Pressable style={[styles.modalBtn, { backgroundColor: colors.textMuted }]} onPress={() => setSelectedInvoice(null)}>
                <Text style={styles.modalBtnText}>إغلاق</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

    
      {/* نافذة اختيار نموذج الطباعة / المشاركة */}
      <Modal visible={!!tplPicker} transparent animationType="fade" onRequestClose={() => setTplPicker(null)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: colors.surface }, isTabletOrDex && { maxWidth: Math.min(modalMaxWidth, 560), alignSelf: "center" }]}>
            <Text style={[styles.modalTitle, { color: colors.text, marginBottom: 6 }]}>
              {tplPicker?.mode === "share" ? "اختر نموذج الفاتورة (PDF)" : "اختر نموذج الفاتورة للطباعة"}
            </Text>
            <Text style={{ fontSize: 12, color: colors.textMuted, textAlign: "center", marginBottom: 14 }}>
              نموذج العرض على الهاتف محفوظ كما هو، ونماذج الطباعة بخطوط مصغّرة
            </Text>

            {tplPicker && (
              <View style={{ gap: 8 }}>
                {([
                  { key: "modern" as InvoiceTemplate, title: "📱 عرض الهاتف (الأصلي كما هو)", sub: "نفس التصميم والخطوط الحالية للشاشة والمشاركة", accent: colors.blue },
                  { key: "a4_print" as InvoiceTemplate, title: "🖨️ طباعة A4 (خطوط مصغّرة)", sub: "نفس التصميم تماماً بخطوط مصغّرة لورق A4", accent: colors.orange },
                  { key: "a5" as InvoiceTemplate, title: "📄 طباعة A5 (خطوط مصغّرة)", sub: "نفس التصميم تماماً بمقاس ورق A5 وخطوط مصغّرة", accent: colors.orange },
                  { key: "thermal80" as InvoiceTemplate, title: "🧾 طباعة حراري (80mm)", sub: "إيصال طابعة حرارية بعرض 80 مم", accent: "#059669" },
                ]).map((opt) => (
                  <Pressable
                    key={opt.key}
                    android_ripple={{ color: "rgba(0,0,0,0.08)" }}
                    onPress={() => runInvoiceTemplate(opt.key, tplPicker)}
                    style={{
                      borderWidth: 1.2,
                      borderColor: colors.border,
                      borderRightWidth: 4,
                      borderRightColor: opt.accent,
                      borderRadius: 10,
                      paddingVertical: 10,
                      paddingHorizontal: 12,
                      backgroundColor: colors.isDark ? "#0F172A" : "#F8FAFC",
                    }}
                  >
                    <Text style={{ fontSize: 14, fontWeight: "800", color: colors.text, textAlign: "right" }}>{opt.title}</Text>
                    <Text style={{ fontSize: 11, color: colors.textMuted, textAlign: "right", marginTop: 2 }}>{opt.sub}</Text>
                  </Pressable>
                ))}

                <Pressable
                  style={[styles.modalBtn, { backgroundColor: colors.textMuted, marginTop: 4 }]}
                  onPress={() => setTplPicker(null)}
                >
                  <Text style={styles.modalBtnText}>إلغاء</Text>
                </Pressable>
              </View>
            )}
          </View>
        </View>
      </Modal>

    
      {/* استعراض الفاتورة مباشرة على الشاشة */}
      <InvoicePreviewModal
        visible={!!previewInvoice}
        data={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
        onPrint={() => {
          if (!previewInvoice) return;
          const d = previewInvoice;
          setPreviewInvoice(null);
          chooseInvoiceTemplate(d, "print", `فاتورة-${d.invoiceNo}.pdf`);
        }}
        onSharePdf={() => {
          if (!previewInvoice) return;
          const d = previewInvoice;
          setPreviewInvoice(null);
          chooseInvoiceTemplate(d, "share", `فاتورة-${d.invoiceNo}.pdf`);
        }}
        onWhatsApp={() => {
          if (!previewInvoice) return;
          void sendInvoiceViaWhatsApp(previewInvoice);
        }}
      />

    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scrollContainer: { backgroundColor: "transparent", paddingHorizontal: 8, paddingTop: 16, paddingBottom: 190 },
  back: { paddingVertical: 10, marginBottom: 8, alignSelf: "flex-start" },
  backText: { fontWeight: "700", textAlign: "left" },
  screenTitle: { fontSize: 22, marginBottom: 12, alignSelf: "flex-start", textAlign: "left", width: "100%", fontFamily: "IBMPlexSansArabic-Bold" },
  sectionTitle: { fontSize: 16, marginTop: 16, marginBottom: 8, textAlign: "left", width: "100%", fontFamily: "CodecBold" },
  label: { fontSize: 12, marginTop: 8, marginBottom: 4, textAlign: "right", width: "100%" },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 14, textAlign: "right", width: "100%" },
  picker: { borderWidth: 1, borderRadius: 8, padding: 12, flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center" },
  pickerText: { textAlign: "right", flex: 1, fontSize: 14 },
  pickerArrow: { fontSize: 12, marginLeft: 8 },
  suggestBox: { marginTop: 4, borderWidth: 1, borderRadius: 8, overflow: "hidden", maxHeight: 200 },
  suggestItem: { padding: 10, borderBottomWidth: 1 },
  suggestName: { fontWeight: "700", textAlign: "right", fontSize: 13 },
  suggestMeta: { fontSize: 11, textAlign: "right", marginTop: 2 },
  typeRow: { flexDirection: "row-reverse", gap: 8, marginBottom: 8 },
  typeBtn: { flex: 1, paddingVertical: 10, borderRadius: 8, borderWidth: 1, alignItems: "center" },
  typeText: { fontWeight: "700", fontSize: 13 },
  list: { gap: 8, marginTop: 4 },
  row: { borderWidth: 1, borderRadius: 10, padding: 10, flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between" },
  rowInfo: { flex: 1, alignItems: "flex-end" },
  rowName: { fontWeight: "700", fontSize: 14, textAlign: "right", width: "100%" },
  rowMeta: { fontSize: 11, marginTop: 3, textAlign: "right" },
  rowActions: { flexDirection: "row-reverse", gap: 6 },
  delBtn: { padding: 8, borderRadius: 7 },
  delText: { fontSize: 12 },
  addBox: { padding: 12, borderRadius: 10, marginTop: 8, borderWidth: 1 },
  summaryBox: { padding: 12, borderRadius: 10, marginTop: 12 },
  summaryRow: { flexDirection: "row-reverse", justifyContent: "space-between", paddingVertical: 4 },
  summaryLabel: { fontWeight: "600", fontSize: 13 },
  summaryValue: { fontWeight: "700", fontSize: 13 },
  invoiceMetaCard: { marginTop: 12, padding: 12, borderRadius: 10, borderWidth: 1 },
  baseTotalRow: { marginTop: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: "#D6E3F8" },
  partialHint: { marginTop: 6, padding: 10, borderRadius: 8, borderWidth: 1 },
  totalBox: { marginTop: 16, padding: 14, borderRadius: 10, flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center" },
  totalLabel: { fontWeight: "700", fontSize: 14 },
  totalValue: { fontWeight: "800", fontSize: 18 },
  primary: { padding: 14, borderRadius: 10 },
  primaryText: { color: "#fff", fontWeight: "700", textAlign: "center" },
  secondary: { padding: 12, borderRadius: 8, marginTop: 8, alignItems: "center" },
  secondaryText: { color: "#fff", fontWeight: "700" },
  cancel: { borderWidth: 1, padding: 12, borderRadius: 10, marginTop: 8 },
  cancelText: { textAlign: "center", fontWeight: "700" },
  disabled: { opacity: 0.5 },
  empty: { textAlign: "center", fontSize: 13, padding: 18 },
  filterRow: { flexDirection: "row-reverse", gap: 6, marginBottom: 10 },
  filterChip: { paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderRadius: 8 },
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

  // ✅ تنسيقات النافذة المنبثقة
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", alignItems: "center", padding: 20 },
  modalContent: { width: "100%", borderRadius: 16, padding: 20, elevation: 10, shadowColor: "#000", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 5 },
  modalTitle: { fontSize: 20, fontFamily: "CodecBold", textAlign: "center", marginBottom: 15 },
  modalDetails: { marginBottom: 20, gap: 8 },
  modalText: { fontSize: 16, textAlign: "right" },
  modalTotal: { fontSize: 18, fontWeight: "bold", textAlign: "right", marginTop: 10 },
  modalActions: { flexDirection: "row-reverse", gap: 10, marginBottom: 10 },
  modalBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: "center" },
  modalBtnText: { color: "#FFF", fontWeight: "bold", fontSize: 14 },
});
