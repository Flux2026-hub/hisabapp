import React, { useState, useEffect } from "react";
import { ActivityIndicator, Alert, Modal, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "./AutoGradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { sqlite } from "../../db/local";
import { useTheme } from "../ThemeContext";
import {
  buildInvoiceHtml,
  buildJournalHtml,
  buildVoucherHtml,
  InvoicePrintData,
  InvoiceTemplate,
  printHtml,
  shareHtmlAsPdf,
} from "../../utils/printDocument";
import InvoicePreviewModal from "./InvoicePreviewModal";
import VoucherPreviewModal, { VoucherPreviewData } from "./VoucherPreviewModal";
import JournalPreviewModal, { JournalPreviewData } from "./JournalPreviewModal";
import { useResponsive } from "../useResponsive";

export type SearchNavigateAction =
  | { type: "customer_statement"; id: string }
  | { type: "customer_edit"; id: string }
  | { type: "supplier_statement"; id: string }
  | { type: "supplier_edit"; id: string }
  | { type: "item"; id: string };

interface SearchResult {
  type: "customer" | "supplier" | "item" | "invoice" | "voucher" | "journal";
  id: string;
  title: string;
  subtitle: string;
  meta?: string;
}

const SOURCE_LABELS: Record<string, string> = {
  sales_invoice: "فاتورة مبيعات",
  purchase_invoice: "فاتورة مشتريات",
  sales_return: "مرتجع مبيعات",
  purchase_return: "مرتجع مشتريات",
  voucher: "سند قبض/صرف",
  cashbox_transfer: "تحويل صندوق",
  production: "أمر إنتاج",
};

type Props = {
  visible: boolean;
  onClose: () => void;
  onNavigate?: (action: SearchNavigateAction) => void;
};

export default function GlobalSearchModal({ visible, onClose, onNavigate }: Props) {
  const { colors } = useTheme();
  const { isTabletOrDex, modalMaxWidth, height } = useResponsive();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);

  // استعراض مباشر من نتائج البحث
  const [previewInvoice, setPreviewInvoice] = useState<InvoicePrintData | null>(null);
  const [previewVoucher, setPreviewVoucher] = useState<VoucherPreviewData | null>(null);
  const [previewJournal, setPreviewJournal] = useState<JournalPreviewData | null>(null);
  const [tplPicker, setTplPicker] = useState<{
    data: InvoicePrintData;
    mode: "print" | "share";
    fileName: string;
  } | null>(null);

  useEffect(() => {
    if (!query.trim() || query.trim().length < 2) {
      setResults([]);
      return;
    }

    const delayDebounceFn = setTimeout(async () => {
      setLoading(true);
      try {
        const q = `%${query.trim()}%`;

        const [customers, suppliers, items, invoices, vouchers, journals]: any[] =
          await Promise.all([
            sqlite.getAllAsync(
              "SELECT id, name as title, code as subtitle, phone FROM customers WHERE name LIKE ? OR code LIKE ? OR phone LIKE ? LIMIT 6",
              [q, q, q]
            ),
            sqlite.getAllAsync(
              "SELECT id, name as title, code as subtitle, phone FROM suppliers WHERE name LIKE ? OR code LIKE ? OR phone LIKE ? LIMIT 6",
              [q, q, q]
            ),
            sqlite.getAllAsync(
              "SELECT id, name as title, sku as subtitle, stock_quantity, unit FROM items WHERE name LIKE ? OR sku LIKE ? LIMIT 6",
              [q, q]
            ),
            sqlite.getAllAsync(
              "SELECT id, invoice_no as title, party_name as subtitle, invoice_type, total, currency_code FROM invoices WHERE invoice_no LIKE ? OR party_name LIKE ? ORDER BY created_at DESC LIMIT 8",
              [q, q]
            ),
            sqlite.getAllAsync(
              "SELECT id, voucher_no as title, party_name as subtitle, voucher_type, amount, currency_code, description FROM vouchers WHERE voucher_no LIKE ? OR party_name LIKE ? OR description LIKE ? ORDER BY created_at DESC LIMIT 6",
              [q, q, q]
            ),
            sqlite.getAllAsync(
              "SELECT id, entry_no as title, description as subtitle, total_debit FROM journal_entries WHERE entry_no LIKE ? OR description LIKE ? ORDER BY created_at DESC LIMIT 6",
              [q, q]
            ),
          ]);

        const allResults: SearchResult[] = [
          ...(customers || []).map((c: any) => ({
            id: String(c.id),
            type: "customer" as const,
            title: String(c.title || ""),
            subtitle: `${c.subtitle || ""}${c.phone ? ` · ${c.phone}` : ""}`,
            meta: "كشف حساب",
          })),
          ...(suppliers || []).map((s: any) => ({
            id: String(s.id),
            type: "supplier" as const,
            title: String(s.title || ""),
            subtitle: `${s.subtitle || ""}${s.phone ? ` · ${s.phone}` : ""}`,
            meta: "كشف حساب",
          })),
          ...(items || []).map((i: any) => ({
            id: String(i.id),
            type: "item" as const,
            title: String(i.title || ""),
            subtitle: `${i.subtitle || ""} · المتوفر: ${Number(i.stock_quantity || 0)} ${i.unit || ""}`,
          })),
          ...(invoices || []).map((inv: any) => ({
            id: String(inv.id),
            type: "invoice" as const,
            title: `${inv.title || ""} · ${inv.subtitle || "—"}`,
            subtitle: `${inv.invoice_type === "purchase" ? "مشتريات" : "مبيعات"} · ${Number(inv.total || 0).toFixed(2)} ${inv.currency_code || "YER"}`,
            meta: "👁️ استعراض",
          })),
          ...(vouchers || []).map((v: any) => ({
            id: String(v.id),
            type: "voucher" as const,
            title: `${v.title || ""} · ${v.subtitle || v.description || "—"}`,
            subtitle: `${v.voucher_type === "payment" ? "سند دفع" : "سند قبض"} · ${Number(v.amount || 0).toFixed(2)} ${v.currency_code || "YER"}`,
            meta: "👁️ استعراض",
          })),
          ...(journals || []).map((j: any) => ({
            id: String(j.id),
            type: "journal" as const,
            title: `${j.title || ""} · ${j.subtitle || "—"}`,
            subtitle: `قيد يومية · ${Number(j.total_debit || 0).toFixed(2)}`,
            meta: "👁️ استعراض",
          })),
        ];

        setResults(allResults);
      } catch (e) {
        console.log("Search error", e);
      } finally {
        setLoading(false);
      }
    }, 300);

    return () => clearTimeout(delayDebounceFn);
  }, [query]);

  const openInvoicePreview = async (invoiceId: string) => {
    try {
      const inv: any = await sqlite.getFirstAsync("SELECT * FROM invoices WHERE id = ?", [invoiceId]);
      if (!inv) return Alert.alert("تنبيه", "الفاتورة غير موجودة");
      const invLines: any[] = await sqlite.getAllAsync(
        `SELECT l.*, i.name as item_name, i.sku as item_sku, i.unit as item_unit
         FROM invoice_lines l LEFT JOIN items i ON i.id = l.item_id WHERE l.invoice_id = ?`,
        [invoiceId]
      );
      const cur: any = await sqlite.getFirstAsync("SELECT * FROM currencies WHERE code = ?", [inv.currency_code || ""]);
      let cashboxName: string | undefined;
      if (inv.cashbox_id) {
        const cb: any = await sqlite.getFirstAsync("SELECT name FROM cashboxes WHERE id = ?", [inv.cashbox_id]);
        cashboxName = cb?.name;
      }
      let partyPhone: string | undefined;
      if (inv.party_id) {
        const tbl = inv.invoice_type === "purchase" ? "suppliers" : "customers";
        const pRow: any = await sqlite.getFirstAsync(`SELECT phone FROM ${tbl} WHERE id = ?`, [inv.party_id]);
        partyPhone = pRow?.phone || undefined;
      }
      const isPurchase = inv.invoice_type === "purchase";
      setPreviewInvoice({
        type: isPurchase ? "purchase" : "sales",
        invoiceNo: String(inv.invoice_no || ""),
        createdAt: Number(inv.created_at) || Date.now(),
        partyLabel: isPurchase ? "المورد" : "العميل",
        partyName: String(inv.party_name || ""),
        partyPhone,
        currencyCode: inv.currency_code || "YER",
        currencySymbol: cur?.symbol || inv.currency_code || "YER",
        exchangeRate: Number(inv.exchange_rate) || 1,
        isBase: !!(cur?.is_base ?? cur?.isBase),
        paymentType: inv.payment_type === "credit" ? "credit" : "cash",
        cashboxName,
        lines: (invLines || []).map((l: any) => ({
          itemName: l.item_name || l.description || "—",
          itemSku: l.item_sku || "",
          unit: l.item_unit || "",
          quantity: Number(l.quantity) || 0,
          unitPrice: Number(l.unit_price) || 0,
        })),
        subtotal: Number(inv.subtotal) || Number(inv.total) || 0,
        discountType: inv.discount_type || null,
        discountValue: Number(inv.discount_value) || 0,
        discountAmount: Number(inv.discount_amount) || 0,
        total: Number(inv.total) || 0,
        notes: inv.notes || undefined,
      });
    } catch (e) {
      Alert.alert("خطأ", String(e));
    }
  };

  const openVoucherPreview = async (voucherId: string) => {
    try {
      const v: any = await sqlite.getFirstAsync("SELECT * FROM vouchers WHERE id = ?", [voucherId]);
      if (!v) return Alert.alert("تنبيه", "السند غير موجود");
      let cashboxName = "—";
      if (v.cashbox_id) {
        const cb: any = await sqlite.getFirstAsync("SELECT name FROM cashboxes WHERE id = ?", [v.cashbox_id]);
        if (cb?.name) cashboxName = cb.name;
      }
      setPreviewVoucher({
        voucherNo: String(v.voucher_no || ""),
        voucherType: v.voucher_type === "payment" ? "payment" : "receipt",
        createdAt: Number(v.created_at) || Date.now(),
        partyName: v.party_name || "—",
        cashboxName,
        amount: Number(v.amount) || 0,
        currencySymbol: v.currency_code || "YER",
        description: v.description || "",
        partyType: v.party_type || null,
        partyAmount: v.party_amount != null ? Number(v.party_amount) : null,
        partyCurrencyCode: v.party_currency_code || null,
        partyExchangeRate: v.party_exchange_rate != null ? Number(v.party_exchange_rate) : null,
        exchangeRate: v.exchange_rate != null ? Number(v.exchange_rate) : null,
      });
    } catch (e) {
      Alert.alert("خطأ", String(e));
    }
  };

  const openJournalPreview = async (entryId: string) => {
    try {
      const h: any = await sqlite.getFirstAsync("SELECT * FROM journal_entries WHERE id = ?", [entryId]);
      if (!h) return Alert.alert("تنبيه", "القيد غير موجود");
      const dbLines: any[] = await sqlite.getAllAsync(
        "SELECT account_code, account_name, debit, credit, party_type, party_name, line_desc, currency_code, foreign_debit, foreign_credit FROM journal_lines WHERE entry_id = ? ORDER BY id",
        [entryId]
      );
      const baseCur: any = await sqlite.getFirstAsync("SELECT code FROM currencies WHERE is_base = 1 LIMIT 1");
      const isAuto = !!(h.source_type && h.source_type !== "manual");
      const srcLabel = isAuto ? SOURCE_LABELS[String(h.source_type)] || "قيد آلي" : "يدوي";
      setPreviewJournal({
        entryNo: String(h.entry_no || ""),
        createdAt: Number(h.created_at) || Date.now(),
        description: String(h.description || ""),
        totalDebit: Number(h.total_debit) || 0,
        totalCredit: Number(h.total_credit) || 0,
        sourceLabel: srcLabel,
        isAuto,
        baseCurrencyCode: String(baseCur?.code || "YER"),
        lines: (dbLines || []).map((l: any) => ({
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
        })),
      });
    } catch (e) {
      Alert.alert("خطأ", String(e));
    }
  };

  const handleSelect = (item: SearchResult) => {
    if (item.type === "invoice") {
      void openInvoicePreview(item.id);
      return;
    }
    if (item.type === "voucher") {
      void openVoucherPreview(item.id);
      return;
    }
    if (item.type === "journal") {
      void openJournalPreview(item.id);
      return;
    }
    if (!onNavigate) return;
    onClose();
    if (item.type === "customer") onNavigate({ type: "customer_statement", id: item.id });
    else if (item.type === "supplier") onNavigate({ type: "supplier_statement", id: item.id });
    else if (item.type === "item") onNavigate({ type: "item", id: item.id });
  };

  const runInvoiceTemplate = async (
    tpl: InvoiceTemplate,
    req: { data: InvoicePrintData; mode: "print" | "share"; fileName: string }
  ) => {
    setTplPicker(null);
    try {
      const html = await buildInvoiceHtml({ ...req.data, template: tpl });
      const res =
        req.mode === "share"
          ? await shareHtmlAsPdf(html, req.fileName)
          : await printHtml(html);
      if (!res.success && res.error) Alert.alert("خطأ", res.error);
    } catch (e) {
      Alert.alert("خطأ", String(e));
    }
  };

  const getIcon = (type: SearchResult["type"]) => {
    switch (type) {
      case "customer": return "account";
      case "supplier": return "truck";
      case "item": return "package-variant";
      case "invoice": return "receipt";
      case "voucher": return "swap-horizontal-bold";
      case "journal": return "book-open-page-variant";
      default: return "magnify";
    }
  };

  const getLabel = (type: SearchResult["type"]) => {
    switch (type) {
      case "customer": return "عميل";
      case "supplier": return "مورد";
      case "item": return "صنف";
      case "invoice": return "فاتورة";
      case "voucher": return "سند";
      case "journal": return "قيد";
      default: return "";
    }
  };

  return (
    <Modal visible={visible} animationType="fade" transparent={true} onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={[styles.modalContent, { backgroundColor: colors.surface }, isTabletOrDex && { width: "92%", maxWidth: modalMaxWidth, alignSelf: "center", marginHorizontal: 0 }]}>
          <View style={[styles.searchBar, { backgroundColor: colors.bg, borderColor: colors.border }]}>
            <MaterialCommunityIcons name="magnify" size={24} color={colors.textMuted} />
            <TextInput
              style={[styles.input, { color: colors.text }]}
              placeholder="ابحث عن عميل، مورد، صنف، فاتورة، سند، قيد..."
              placeholderTextColor={colors.textMuted}
              value={query}
              onChangeText={setQuery}
              autoFocus={true}
              textAlign="right"
            />
            {query.length > 0 && (
              <Pressable onPress={() => setQuery("")} style={{ padding: 4 }}>
                <MaterialCommunityIcons name="backspace-outline" size={20} color={colors.textMuted} />
              </Pressable>
            )}
            <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} onPress={onClose} style={{ padding: 4 }}>
              <MaterialCommunityIcons name="close" size={24} color={colors.textMuted} />
            </Pressable>
          </View>

          {loading ? (
            <ActivityIndicator size="large" color={colors.blue} style={{ marginTop: 20 }} />
          ) : (
            <ScrollView style={{ maxHeight: isTabletOrDex ? Math.min(Math.round(height * 0.62), 580) : 420, marginTop: 10 }} keyboardShouldPersistTaps="handled">
              {results.length === 0 && query.length >= 2 ? (
                <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد نتائج مطابقة</Text>
              ) : results.length === 0 ? (
                <Text style={[styles.empty, { color: colors.textMuted }]}>
                  اكتب حرفين على الأقل للانتقال المباشر أو استعراض المستندات
                </Text>
              ) : (
                results.map((item, index) => (
                  <Pressable
                    key={`${item.type}-${item.id}-${index}`}
                    android_ripple={{ color: "rgba(0,0,0,0.06)" }}
                    onPress={() => handleSelect(item)}
                    style={[styles.resultRow, { borderBottomColor: colors.border }]}
                  >
                    <View style={[styles.iconPill, { backgroundColor: colors.isDark ? "#1E293B" : "#F2F5F8" }]}>
                      <MaterialCommunityIcons name={getIcon(item.type) as any} size={18} color={colors.blue} />
                    </View>
                    <View style={{ flex: 1, alignItems: "flex-end", marginHorizontal: 10 }}>
                      <Text style={[styles.resultTitle, { color: colors.text }]} numberOfLines={1}>
                        {item.title}
                      </Text>
                      <Text style={[styles.resultSubtitle, { color: colors.textMuted }]} numberOfLines={1}>
                        {item.subtitle}
                      </Text>
                    </View>
                    <View style={{ flexDirection: "row-reverse", alignItems: "center", gap: 6 }}>
                      {(item.type === "customer" || item.type === "supplier") && onNavigate && (
                        <Pressable
                          onPress={(e) => {
                            e.stopPropagation();
                            onClose();
                            onNavigate({
                              type: item.type === "customer" ? "customer_edit" : "supplier_edit",
                              id: item.id,
                            });
                          }}
                          style={({ pressed }) => [styles.editMini, { backgroundColor: "transparent" }, pressed && { opacity: 0.5 }]}
                        >
                          <MaterialCommunityIcons name="pencil-outline" size={17} color={colors.isDark ? "#94A3B8" : "#8A9BB0"} />
                        </Pressable>
                      )}
                      <View style={[styles.badge, { backgroundColor: colors.isDark ? "#1E293B" : "#F2F5F8" }]}>
                        <Text style={{ fontSize: 10.5, fontWeight: "700", color: colors.blue }}>
                          {getLabel(item.type)}
                        </Text>
                      </View>
                    </View>
                  </Pressable>
                ))
              )}
            </ScrollView>
          )}
        </View>
      </View>

      {/* استعراض الفاتورة مباشرة */}
      <InvoicePreviewModal
        visible={!!previewInvoice}
        data={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
        onPrint={() => {
          if (!previewInvoice) return;
          const d = previewInvoice;
          setPreviewInvoice(null);
          setTplPicker({ data: d, mode: "print", fileName: `فاتورة-${d.invoiceNo}.pdf` });
        }}
        onSharePdf={() => {
          if (!previewInvoice) return;
          const d = previewInvoice;
          setPreviewInvoice(null);
          setTplPicker({ data: d, mode: "share", fileName: `فاتورة-${d.invoiceNo}.pdf` });
        }}
      />

      {/* نافذة اختيار نموذج الطباعة للفاتورة */}
      <Modal visible={!!tplPicker} transparent animationType="fade" onRequestClose={() => setTplPicker(null)}>
        <View style={styles.tplOverlay}>
          <View style={[styles.tplBox, { backgroundColor: colors.surface }, isTabletOrDex && { maxWidth: Math.min(modalMaxWidth, 540), alignSelf: "center" }]}>
            <Text style={[styles.tplTitle, { color: colors.text }]}>
              {tplPicker?.mode === "share" ? "اختر نموذج الفاتورة (PDF)" : "اختر نموذج الفاتورة للطباعة"}
            </Text>
            {tplPicker && (
              <View style={{ gap: 8 }}>
                {([
                  { key: "modern" as InvoiceTemplate, title: "📱 عرض الهاتف (الأصلي كما هو)", accent: colors.blue },
                  { key: "a4_print" as InvoiceTemplate, title: "🖨️ طباعة A4 (خطوط مصغّرة)", accent: colors.orange },
                  { key: "a5" as InvoiceTemplate, title: "📄 طباعة A5 (خطوط مصغّرة)", accent: colors.orange },
                  { key: "thermal80" as InvoiceTemplate, title: "🧾 طباعة حراري (80mm)", accent: "#059669" },
                ]).map((opt) => (
                  <Pressable
                    key={opt.key}
                    onPress={() => runInvoiceTemplate(opt.key, tplPicker)}
                    style={[
                      styles.tplOpt,
                      {
                        borderColor: colors.border,
                        borderRightColor: opt.accent,
                        backgroundColor: colors.isDark ? "#0F172A" : "#F8FAFC",
                      },
                    ]}
                  >
                    <Text style={{ fontSize: 13.5, fontWeight: "800", color: colors.text, textAlign: "right" }}>
                      {opt.title}
                    </Text>
                  </Pressable>
                ))}
                <Pressable
                  onPress={() => setTplPicker(null)}
                  style={[styles.tplCancel, { backgroundColor: colors.textMuted }]}
                >
                  <Text style={{ color: "#FFF", fontWeight: "800" }}>إلغاء</Text>
                </Pressable>
              </View>
            )}
          </View>
        </View>
      </Modal>

      {/* استعراض السند مباشرة */}
      <VoucherPreviewModal
        visible={!!previewVoucher}
        data={previewVoucher}
        onClose={() => setPreviewVoucher(null)}
        onPrint={async () => {
          if (!previewVoucher) return;
          const d = previewVoucher;
          setPreviewVoucher(null);
          const res = await printHtml(await buildVoucherHtml(d));
          if (!res.success && res.error) Alert.alert("خطأ", res.error);
        }}
        onSharePdf={async () => {
          if (!previewVoucher) return;
          const d = previewVoucher;
          setPreviewVoucher(null);
          const res = await shareHtmlAsPdf(await buildVoucherHtml(d), `سند-${d.voucherNo}.pdf`);
          if (!res.success && res.error) Alert.alert("خطأ", res.error);
        }}
      />

      {/* استعراض قيد اليومية مباشرة */}
      <JournalPreviewModal
        visible={!!previewJournal}
        data={previewJournal}
        onClose={() => setPreviewJournal(null)}
        onPrint={async () => {
          if (!previewJournal) return;
          const d = previewJournal;
          setPreviewJournal(null);
          const html = await buildJournalHtml({
            entryNo: d.entryNo,
            createdAt: d.createdAt,
            description: d.description,
            totalDebit: d.totalDebit,
            totalCredit: d.totalCredit,
            lines: d.lines.map((l) => ({
              accountCode: l.accountCode,
              accountName: l.accountName,
              debit: l.debit,
              credit: l.credit,
            })),
          });
          const res = await printHtml(html);
          if (!res.success && res.error) Alert.alert("خطأ", res.error);
        }}
        onSharePdf={async () => {
          if (!previewJournal) return;
          const d = previewJournal;
          setPreviewJournal(null);
          const html = await buildJournalHtml({
            entryNo: d.entryNo,
            createdAt: d.createdAt,
            description: d.description,
            totalDebit: d.totalDebit,
            totalCredit: d.totalCredit,
            lines: d.lines.map((l) => ({
              accountCode: l.accountCode,
              accountName: l.accountName,
              debit: l.debit,
              credit: l.credit,
            })),
          });
          const res = await shareHtmlAsPdf(html, `قيد-${d.entryNo}.pdf`);
          if (!res.success && res.error) Alert.alert("خطأ", res.error);
        }}
      />
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-start", paddingTop: 64 },
  modalContent: {
    marginHorizontal: 16,
    borderRadius: 16,
    padding: 14,
    minHeight: 180,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.15,
    shadowRadius: 20,
    elevation: 10,
  },
  searchBar: { flexDirection: "row-reverse", alignItems: "center", borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, height: 48 },
  input: { flex: 1, fontSize: 14, marginHorizontal: 8 },
  empty: { textAlign: "center", marginVertical: 20, fontSize: 13 },
  resultRow: { flexDirection: "row-reverse", alignItems: "center", paddingVertical: 11, borderBottomWidth: 1 },
  iconPill: { width: 34, height: 34, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  resultTitle: { fontSize: 13.5, fontWeight: "700", textAlign: "right" },
  resultSubtitle: { fontSize: 11.5, marginTop: 2, textAlign: "right" },
  badge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  editMini: { paddingHorizontal: 7, paddingVertical: 4, borderRadius: 6 },
  tplOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", alignItems: "center", padding: 20 },
  tplBox: { width: "100%", borderRadius: 16, padding: 18, elevation: 12 },
  tplTitle: { fontSize: 16, fontWeight: "800", textAlign: "center", marginBottom: 14 },
  tplOpt: { borderWidth: 1.2, borderRightWidth: 4, borderRadius: 10, paddingVertical: 11, paddingHorizontal: 12 },
  tplCancel: { paddingVertical: 11, borderRadius: 10, alignItems: "center", marginTop: 4 },
});
