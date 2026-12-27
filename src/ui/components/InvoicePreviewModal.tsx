import React, { useEffect, useState } from "react";
import { Image, Modal, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "./AutoGradient";
import { InvoicePrintData, InvoicePrintLine } from "../../utils/printDocument";
import { AppSettings, DEFAULT_SETTINGS, getSettings } from "../../utils/getSettings";
import { getLogoBase64 } from "../../utils/logoBase64";
import { useResponsive } from "../useResponsive";
import AppShell from "../AppShell";

type Props = {
  visible: boolean;
  data: InvoicePrintData | null;
  onClose: () => void;
  onPrint?: () => void;
  onSharePdf?: () => void;
  onWhatsApp?: () => void;
};

function fmtMoney(v: unknown, decimals = 2): string {
  const n = Number(v);
  const safe = Number.isFinite(n) ? n : 0;
  return safe.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  const d = new Date(ts);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

export default function InvoicePreviewModal({
  visible,
  data,
  onClose,
  onPrint,
  onSharePdf,
  onWhatsApp,
}: Props) {
  const { isTabletOrDex, modalMaxWidth } = useResponsive();
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [logoUri, setLogoUri] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    let mounted = true;
    (async () => {
      try {
        const s = await getSettings();
        if (!mounted) return;
        setSettings(s);
        const logo = s.showLogo ? await getLogoBase64() : null;
        if (mounted) setLogoUri(logo);
      } catch {
        // ignore
      }
    })();
    return () => {
      mounted = false;
    };
  }, [visible]);

  if (!data) return null;

  const sAny = settings as any;
  const companyDesc = String(sAny.companyDescription || "").trim();
  const phones = [settings.companyPhone1, settings.companyPhone2].filter(Boolean).join(" / ");
  const docTitle =
    data.type === "sales"
      ? (settings.invoiceHeaderTitle || "").trim() || "فاتورة مبيعات"
      : (settings.purchaseInvoiceHeaderTitle || "").trim() || "فاتورة مشتريات";
  const partyTitle = data.type === "sales" ? "بيانات العميل" : "بيانات المورد";
  const dateStr = fmtDate(data.createdAt);
  const symbol = data.currencySymbol || data.currencyCode;
  const paidAmt = data.paymentType === "credit" ? Math.max(0, Number(data.paidAmount || 0)) : 0;
  const remainingAmt = Math.max(0, Number(data.total || 0) - paidAmt);
  const paymentLabel = data.paymentType === "cash" ? "نقدي" : paidAmt > 0 ? "آجل (بدفعة مقدمة)" : "آجل";
  const discountAmt = Number(data.discountAmount || 0);
  const subtotalAmt =
    data.subtotal !== undefined && data.subtotal !== null
      ? Number(data.subtotal)
      : Number(data.total) + discountAmt;
  const cleanNotes = (data.notes || "").trim();

  const contactLines: string[] = [];
  if (settings.companyAddress) contactLines.push(settings.companyAddress);
  if (phones) contactLines.push(`هاتف: ${phones}`);
  if (settings.companyEmail) contactLines.push(settings.companyEmail);
  if (settings.companyWebsite) contactLines.push(settings.companyWebsite);
  if (settings.taxNumber) contactLines.push(`الرقم الضريبي: ${settings.taxNumber}`);
  if (settings.commercialRegister)
    contactLines.push(`السجل التجاري: ${settings.commercialRegister}`);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <AppShell>
      <SafeAreaView style={styles.root}>
        {/* الشريط العلوي للتحكم السريع */}
        <View style={styles.topBar}>
          <View style={styles.topTitleWrap}>
            <Text style={styles.topTitle}>استعراض الفاتورة</Text>
            <Text style={styles.topSub}>{data.invoiceNo}</Text>
          </View>
          <View style={styles.topActions}>
            {onWhatsApp && (
              <Pressable onPress={onWhatsApp} style={[styles.topBtn, styles.topBtnGreen]}>
                <Text style={styles.topBtnText}>واتساب</Text>
              </Pressable>
            )}
            {onSharePdf && (
              <Pressable onPress={onSharePdf} style={styles.topBtn}>
                <Text style={styles.topBtnText}>📄 PDF</Text>
              </Pressable>
            )}
            {onPrint && (
              <Pressable onPress={onPrint} style={[styles.topBtn, styles.topBtnOrange]}>
                <Text style={styles.topBtnText}>🖨️ طباعة</Text>
              </Pressable>
            )}
            <Pressable onPress={onClose} style={[styles.topBtn, styles.topBtnClose]}>
              <Text style={styles.topBtnText}>✕</Text>
            </Pressable>
          </View>
        </View>

        {/* ورقة الفاتورة */}
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scrollBody}>
          <View style={[styles.paper, isTabletOrDex && { width: "100%", maxWidth: modalMaxWidth, alignSelf: "center" }]}>
            {/* شريط علوي زخرفي بلون الهوية */}
            <View style={styles.accentStrip}>
              <View style={styles.accentNavy} />
              <View style={styles.accentOrange} />
            </View>

            {/* الترويسة: بيانات الشركة + الشعار */}
            <View style={styles.headerRow}>
              <View style={styles.companyCol}>
                <Text style={styles.companyName}>
                  {settings.companyNameAr || "فلوكس"}
                </Text>
                {!!settings.companyNameEn && (
                  <View style={styles.subWrap}>
                    <Text style={styles.companySub}>{settings.companyNameEn}</Text>
                  </View>
                )}
                {!!companyDesc && <Text style={styles.companyDesc}>{companyDesc}</Text>}
                {contactLines.map((line, idx) => (
                  <Text key={idx} style={styles.contactLine}>
                    {line}
                  </Text>
                ))}
              </View>
              {logoUri ? (
                <View style={styles.logoWrap}>
                  <Image
                    source={{ uri: logoUri }}
                    style={styles.logoImg}
                    resizeMode="contain"
                  />
                </View>
              ) : null}
            </View>

            {/* عنوان الفاتورة وبطاقة البيانات */}
            <View style={styles.metaBand}>
              <View style={styles.docTitleWrap}>
                <Text style={styles.docTitle}>{docTitle}</Text>
              </View>
              <View style={styles.miniCard}>
                <View style={styles.miniRow}>
                  <Text style={styles.miniLbl}>رقم الفاتورة</Text>
                  <Text style={[styles.miniVal, styles.miniValOrange]}>
                    {data.invoiceNo}
                  </Text>
                </View>
                <View style={[styles.miniRow, styles.miniRowLast]}>
                  <Text style={styles.miniLbl}>التاريخ</Text>
                  <Text style={styles.miniVal}>{dateStr}</Text>
                </View>
              </View>
            </View>

            {/* بطاقة العميل وتفاصيل السداد */}
            <View style={styles.partyCard}>
              <View style={styles.partySection}>
                <Text style={styles.secTitle}>{partyTitle}</Text>
                <View style={styles.kvRow}>
                  <Text style={styles.kvLbl}>الاسم:</Text>
                  <Text style={styles.kvVal}>{data.partyName || "—"}</Text>
                </View>
                {!!data.partyPhone && (
                  <View style={styles.kvRow}>
                    <Text style={styles.kvLbl}>الجوال:</Text>
                    <Text style={styles.kvVal}>{data.partyPhone}</Text>
                  </View>
                )}
              </View>

              <View style={styles.partyDivider} />

              <View style={styles.partySection}>
                <Text style={styles.secTitle}>تفاصيل السداد</Text>
                <View style={styles.kvRow}>
                  <Text style={styles.kvLbl}>الدفع:</Text>
                  <View
                    style={[
                      styles.payBadge,
                      data.paymentType === "cash" ? styles.payCash : styles.payCredit,
                    ]}
                  >
                    <Text
                      style={[
                        styles.payBadgeText,
                        data.paymentType === "cash"
                          ? styles.payCashText
                          : styles.payCreditText,
                      ]}
                    >
                      {paymentLabel}
                      {data.cashboxName ? ` · ${data.cashboxName}` : ""}
                    </Text>
                  </View>
                </View>
                <View style={styles.kvRow}>
                  <Text style={styles.kvLbl}>العملة:</Text>
                  <Text style={styles.kvVal}>
                    {data.currencyCode}
                    {!data.isBase
                      ? ` · الصرف: ${Number(data.exchangeRate || 1).toFixed(4)}`
                      : ` (${symbol})`}
                  </Text>
                </View>
              </View>
            </View>

            {/* جدول الأصناف */}
            <View style={styles.tableWrap}>
              <View style={styles.tableHead}>
                <Text style={[styles.th, styles.colIdx]}>#</Text>
                <Text style={[styles.th, styles.colItem, { textAlign: "right" }]}>
                  الصنف
                </Text>
                <Text style={[styles.th, styles.colQty]}>الكمية</Text>
                <Text style={[styles.th, styles.colPrice]}>السعر</Text>
                <Text style={[styles.th, styles.colTotal]}>الإجمالي</Text>
              </View>

              {data.lines.map((l: InvoicePrintLine, idx: number) => (
                <View
                  key={idx}
                  style={[
                    styles.tableRow,
                    idx % 2 === 1 && styles.tableRowAlt,
                    idx === data.lines.length - 1 && styles.tableRowLast,
                  ]}
                >
                  <Text style={[styles.td, styles.colIdx, styles.tdIdx]}>
                    {idx + 1}
                  </Text>
                  <View style={styles.colItem}>
                    <Text style={styles.itemTitle}>{l.itemName}</Text>
                    {!!l.itemSku && <Text style={styles.itemSku}>{l.itemSku}</Text>}
                  </View>
                  <Text style={[styles.td, styles.colQty]}>
                    {l.quantity} {l.unit}
                  </Text>
                  <Text style={[styles.td, styles.colPrice]}>
                    {fmtMoney(l.unitPrice)}
                  </Text>
                  <Text style={[styles.td, styles.colTotal, styles.tdTotal]}>
                    {fmtMoney(l.quantity * l.unitPrice)}
                  </Text>
                </View>
              ))}
            </View>

            {/* الإجماليات */}
            <View style={styles.totalsWrap}>
              {discountAmt > 0 && (
                <>
                  <View style={styles.totRow}>
                    <Text style={styles.totLbl}>الإجمالي الفرعي</Text>
                    <Text style={styles.totVal}>
                      {fmtMoney(subtotalAmt)} {symbol}
                    </Text>
                  </View>
                  <View style={styles.totRow}>
                    <Text style={[styles.totLbl, { color: "#DC2626" }]}>
                      الخصم
                      {data.discountType === "percent"
                        ? ` (${data.discountValue ?? 0}%)`
                        : ""}
                    </Text>
                    <Text style={[styles.totVal, { color: "#DC2626" }]}>
                      - {fmtMoney(discountAmt)} {symbol}
                    </Text>
                  </View>
                </>
              )}
              <View style={styles.grandRow}>
                <View style={styles.grandLblBox}>
                  <Text style={styles.grandLbl}>الإجمالي النهائي</Text>
                </View>
                <View style={styles.grandValBox}>
                  <Text style={styles.grandVal}>
                    {fmtMoney(data.total)} {symbol}
                  </Text>
                </View>
              </View>
              {paidAmt > 0 && (
                <>
                  <View style={styles.totRow}>
                    <Text style={[styles.totLbl, { color: "#059669" }]}>الدفعة المقدمة</Text>
                    <Text style={[styles.totVal, { color: "#059669" }]}>
                      {fmtMoney(paidAmt)} {symbol}
                    </Text>
                  </View>
                  <View style={[styles.totRow, { borderBottomWidth: 0, backgroundColor: "#FFF7ED" }]}>
                    <Text style={[styles.totLbl, { color: "#C2410C", fontWeight: "800" }]}>المتبقي آجل</Text>
                    <Text style={[styles.totVal, { color: "#C2410C", fontWeight: "800" }]}>
                      {fmtMoney(remainingAmt)} {symbol}
                    </Text>
                  </View>
                </>
              )}
            </View>

            {/* الملاحظات */}
            {!!cleanNotes && (
              <View style={styles.notesCard}>
                <Text style={styles.notesTitle}>ملاحظات</Text>
                <Text style={styles.notesText}>{cleanNotes}</Text>
              </View>
            )}

            {/* التوقيعات */}
            {settings.showSignatures && (
              <View style={styles.sigRow}>
                <View style={styles.sigCol}>
                  <Text style={styles.sigTitle}>
                    {settings.signatureRight || "ختم الشركة وتوقيع المسؤول"}
                  </Text>
                  <View style={styles.sigBox} />
                </View>
                <View style={styles.sigCol}>
                  <Text style={styles.sigTitle}>
                    {settings.signatureLeft || "توقيع المستلم"}
                  </Text>
                  <View style={styles.sigBox} />
                </View>
              </View>
            )}

            {/* التذييل */}
            <View style={styles.footerWrap}>
              <View style={styles.thanksRow}>
                <View style={styles.thanksLine} />
                <Text style={styles.thanksText}>
                  {settings.invoiceFooterText || "شكراً لتعاملكم معنا"}
                </Text>
                <View style={styles.thanksLine} />
              </View>
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
      </AppShell>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#E8EEF5" },
  topBar: {
    backgroundColor: "#0B2545",
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  topTitleWrap: { alignItems: "flex-end", flex: 1 },
  topTitle: { color: "#FFFFFF", fontSize: 15, fontWeight: "800" },
  topSub: { color: "#93C5FD", fontSize: 11, fontWeight: "700", marginTop: 1 },
  topActions: { flexDirection: "row-reverse", alignItems: "center", gap: 6 },
  topBtn: {
    backgroundColor: "#1E3A5F",
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
  },
  topBtnGreen: { backgroundColor: "#16A34A" },
  topBtnOrange: { backgroundColor: "#F97316" },
  topBtnClose: { backgroundColor: "#334155", paddingHorizontal: 12 },
  topBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },

  scrollBody: { padding: 12, paddingBottom: 32 },
  paper: {
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    overflow: "hidden",
    paddingBottom: 18,
    elevation: 3,
    shadowColor: "#0B2545",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
  },
  accentStrip: { flexDirection: "row-reverse", height: 6 },
  accentNavy: { flex: 3, backgroundColor: "#0B2545" },
  accentOrange: { flex: 1, backgroundColor: "#F97316" },

  headerRow: {
    flexDirection: "row-reverse",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#E5EBF1",
    gap: 10,
  },
  companyCol: { flex: 1, alignItems: "flex-end" },
  companyName: { fontSize: 19, fontWeight: "800", color: "#102338", textAlign: "right" },
  subWrap: {
    borderBottomWidth: 1.8,
    borderBottomColor: "#1C3854",
    paddingBottom: 3,
    marginTop: 2,
    marginBottom: 4,
  },
  companySub: { fontSize: 12, fontWeight: "700", color: "#C2410C", textAlign: "right" },
  companyDesc: {
    fontSize: 12,
    fontWeight: "700",
    color: "#1C3854",
    textAlign: "right",
    marginBottom: 4,
  },
  contactLine: { fontSize: 11, color: "#475569", textAlign: "right", marginTop: 2 },
  logoWrap: { width: 82, height: 82, alignItems: "center", justifyContent: "center" },
  logoImg: { width: 80, height: 80 },

  metaBand: {
    paddingHorizontal: 14,
    paddingTop: 12,
    gap: 10,
  },
  docTitleWrap: {
    alignSelf: "flex-end",
    borderBottomWidth: 2.5,
    borderBottomColor: "#F97316",
    paddingBottom: 4,
  },
  docTitle: { fontSize: 17, fontWeight: "800", color: "#102338" },
  miniCard: {
    borderWidth: 1,
    borderColor: "#C5D1DE",
    borderRadius: 10,
    overflow: "hidden",
  },
  miniRow: {
    flexDirection: "row-reverse",
    borderBottomWidth: 1,
    borderBottomColor: "#E5EBF1",
  },
  miniRowLast: { borderBottomWidth: 0 },
  miniLbl: {
    width: "38%",
    backgroundColor: "#F2F5F8",
    paddingVertical: 7,
    paddingHorizontal: 10,
    fontSize: 12,
    fontWeight: "700",
    color: "#315577",
    textAlign: "right",
  },
  miniVal: {
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 10,
    fontSize: 12,
    fontWeight: "800",
    color: "#102338",
    textAlign: "left",
  },
  miniValOrange: { color: "#C2410C", fontSize: 13 },

  partyCard: {
    marginHorizontal: 14,
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#C5D1DE",
    borderRadius: 10,
    padding: 12,
    backgroundColor: "#FFFFFF",
  },
  partySection: { gap: 4 },
  partyDivider: { height: 1, backgroundColor: "#E5EBF1", marginVertical: 8 },
  secTitle: {
    fontSize: 12.5,
    fontWeight: "800",
    color: "#1C3854",
    textAlign: "right",
    marginBottom: 2,
  },
  kvRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  kvLbl: { fontSize: 12, fontWeight: "700", color: "#5E7A99" },
  kvVal: { fontSize: 12, fontWeight: "700", color: "#102338", flex: 1, textAlign: "left" },
  payBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  payCash: { backgroundColor: "#DCFCE7" },
  payCredit: { backgroundColor: "#FFF7ED", borderWidth: 1, borderColor: "#FED7AA" },
  payBadgeText: { fontSize: 11.5, fontWeight: "800" },
  payCashText: { color: "#059669" },
  payCreditText: { color: "#C2410C" },

  tableWrap: {
    marginHorizontal: 14,
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#C5D1DE",
    borderRadius: 10,
    overflow: "hidden",
  },
  tableHead: {
    flexDirection: "row-reverse",
    backgroundColor: "#F2F5F8",
    borderBottomWidth: 2,
    borderBottomColor: "#F97316",
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  th: { fontSize: 11, fontWeight: "800", color: "#102338", textAlign: "center" },
  tableRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    borderBottomColor: "#E5EBF1",
    backgroundColor: "#FFFFFF",
  },
  tableRowAlt: { backgroundColor: "#FAFBFD" },
  tableRowLast: { borderBottomWidth: 0 },
  td: { fontSize: 11, color: "#102338", textAlign: "center", fontWeight: "600" },
  tdIdx: { color: "#315577", fontWeight: "800" },
  tdTotal: { fontWeight: "800", color: "#102338" },
  colIdx: { width: 22 },
  colItem: { flex: 2.2, paddingHorizontal: 4, alignItems: "flex-end" },
  colQty: { flex: 1.1 },
  colPrice: { flex: 1.2 },
  colTotal: { flex: 1.3 },
  itemTitle: { fontSize: 11.5, fontWeight: "700", color: "#102338", textAlign: "right" },
  itemSku: { fontSize: 10, color: "#5E7A99", textAlign: "right", marginTop: 1 },

  totalsWrap: {
    marginHorizontal: 14,
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#C5D1DE",
    borderRadius: 10,
    overflow: "hidden",
  },
  totRow: {
    flexDirection: "row-reverse",
    justifyContent: "space-between",
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#E5EBF1",
    backgroundColor: "#FFFFFF",
  },
  totLbl: { fontSize: 12, fontWeight: "700", color: "#1C3854" },
  totVal: { fontSize: 12, fontWeight: "800", color: "#102338" },
  grandRow: {
    flexDirection: "row-reverse",
    borderTopWidth: 2,
    borderTopColor: "#F97316",
  },
  grandLblBox: {
    flex: 1,
    backgroundColor: "#1C3854",
    paddingVertical: 9,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  grandLbl: { color: "#FFFFFF", fontSize: 12.5, fontWeight: "800" },
  grandValBox: {
    flex: 1.2,
    backgroundColor: "#FFF7ED",
    paddingVertical: 9,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  grandVal: { color: "#C2410C", fontSize: 14, fontWeight: "800" },

  notesCard: {
    marginHorizontal: 14,
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#C5D1DE",
    borderRightWidth: 3.5,
    borderRightColor: "#1C3854",
    borderRadius: 10,
    padding: 10,
    backgroundColor: "#FAFBFD",
  },
  notesTitle: { fontSize: 12, fontWeight: "800", color: "#1C3854", textAlign: "right" },
  notesText: {
    fontSize: 12,
    color: "#315577",
    textAlign: "right",
    marginTop: 3,
    lineHeight: 18,
  },

  sigRow: {
    flexDirection: "row-reverse",
    gap: 10,
    marginHorizontal: 14,
    marginTop: 14,
  },
  sigCol: { flex: 1 },
  sigTitle: {
    fontSize: 11,
    fontWeight: "800",
    color: "#244667",
    textAlign: "center",
    marginBottom: 5,
  },
  sigBox: {
    height: 48,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "#91A7BD",
    borderRadius: 8,
    backgroundColor: "#FFFFFF",
  },

  footerWrap: { marginHorizontal: 14, marginTop: 16 },
  thanksRow: { flexDirection: "row-reverse", alignItems: "center", gap: 8 },
  thanksLine: { flex: 1, height: 1.5, backgroundColor: "#FED7AA" },
  thanksText: { fontSize: 12.5, fontWeight: "800", color: "#1C3854", textAlign: "center" },
});
