import React, { useEffect, useState } from "react";
import { Image, Modal, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "./AutoGradient";
import { VoucherPrintData } from "../../utils/printDocument";
import { AppSettings, DEFAULT_SETTINGS, getSettings } from "../../utils/getSettings";
import { getLogoBase64 } from "../../utils/logoBase64";
import { useResponsive } from "../useResponsive";
import AppShell from "../AppShell";

export type VoucherPreviewData = VoucherPrintData & {
  partyType?: string | null;
  partyAmount?: number | null;
  partyCurrencyCode?: string | null;
  partyExchangeRate?: number | null;
  exchangeRate?: number | null;
};

type Props = {
  visible: boolean;
  data: VoucherPreviewData | null;
  onClose: () => void;
  onPrint?: () => void;
  onSharePdf?: () => void;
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

function partyTypeLabel(pt?: string | null): string {
  if (pt === "customer") return "عميل";
  if (pt === "supplier") return "مورد";
  if (pt === "account") return "حساب";
  return "";
}

export default function VoucherPreviewModal({
  visible,
  data,
  onClose,
  onPrint,
  onSharePdf,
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
  const isReceipt = data.voucherType === "receipt";
  const docTitle = isReceipt ? "سند قبض" : "سند دفع";
  const dateStr = fmtDate(data.createdAt);
  const cleanDesc = (data.description || "").trim();
  const ptLabel = partyTypeLabel(data.partyType);

  const hasDiffPartyAmount =
    data.partyAmount !== undefined &&
    data.partyAmount !== null &&
    (Math.abs(Number(data.partyAmount) - Number(data.amount)) > 0.005 ||
      (data.partyCurrencyCode && data.partyCurrencyCode !== data.currencySymbol));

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
        {/* الشريط العلوي */}
        <View style={styles.topBar}>
          <View style={styles.topTitleWrap}>
            <Text style={styles.topTitle}>استعراض السند</Text>
            <Text style={styles.topSub}>{data.voucherNo}</Text>
          </View>
          <View style={styles.topActions}>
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

        {/* ورقة السند */}
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scrollBody}>
          <View style={[styles.paper, isTabletOrDex && { width: "100%", maxWidth: modalMaxWidth, alignSelf: "center" }]}>
            <View style={styles.accentStrip}>
              <View style={styles.accentNavy} />
              <View style={styles.accentOrange} />
            </View>

            {/* الترويسة */}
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

            {/* عنوان السند وبطاقة الرقم والتاريخ */}
            <View style={styles.metaBand}>
              <View style={styles.docTitleRow}>
                <View style={styles.docTitleWrap}>
                  <Text style={styles.docTitle}>{docTitle}</Text>
                </View>
                <View
                  style={[
                    styles.typeBadge,
                    isReceipt ? styles.badgeReceipt : styles.badgePayment,
                  ]}
                >
                  <Text
                    style={[
                      styles.typeBadgeText,
                      isReceipt ? styles.badgeReceiptText : styles.badgePaymentText,
                    ]}
                  >
                    {isReceipt ? "قبض نقدي" : "دفع نقدي"}
                  </Text>
                </View>
              </View>

              <View style={styles.miniCard}>
                <View style={styles.miniRow}>
                  <Text style={styles.miniLbl}>رقم السند</Text>
                  <Text style={[styles.miniVal, styles.miniValOrange]}>
                    {data.voucherNo}
                  </Text>
                </View>
                <View style={[styles.miniRow, styles.miniRowLast]}>
                  <Text style={styles.miniLbl}>التاريخ</Text>
                  <Text style={styles.miniVal}>{dateStr}</Text>
                </View>
              </View>
            </View>

            {/* بطاقة المبلغ الرئيسية */}
            <View style={styles.amountBox}>
              <Text style={styles.amountLabel}>المبلغ</Text>
              <Text
                style={[
                  styles.amountValue,
                  { color: isReceipt ? "#059669" : "#C2410C" },
                ]}
              >
                {fmtMoney(data.amount)} {data.currencySymbol}
              </Text>
              {hasDiffPartyAmount && (
                <View style={styles.partyAmtPill}>
                  <Text style={styles.partyAmtText}>
                    في حساب الطرف: {fmtMoney(data.partyAmount)}{" "}
                    {data.partyCurrencyCode || data.currencySymbol}
                    {data.partyExchangeRate
                      ? ` · الصرف: ${Number(data.partyExchangeRate).toFixed(2)}`
                      : ""}
                  </Text>
                </View>
              )}
            </View>

            {/* تفاصيل الطرف والصندوق */}
            <View style={styles.infoCard}>
              <View style={styles.kvRow}>
                <Text style={styles.kvLbl}>
                  {isReceipt ? "استلمنا من" : "صرفنا إلى"}
                  {ptLabel ? ` (${ptLabel})` : ""}:
                </Text>
                <Text style={styles.kvVal}>{data.partyName || "—"}</Text>
              </View>
              <View style={styles.kvDivider} />
              <View style={styles.kvRow}>
                <Text style={styles.kvLbl}>الصندوق:</Text>
                <Text style={styles.kvVal}>{data.cashboxName || "—"}</Text>
              </View>
              <View style={styles.kvDivider} />
              <View style={styles.kvRow}>
                <Text style={styles.kvLbl}>العملة:</Text>
                <Text style={styles.kvVal}>
                  {data.currencySymbol}
                  {data.exchangeRate && Number(data.exchangeRate) !== 1
                    ? ` · الصرف: ${Number(data.exchangeRate).toFixed(2)}`
                    : ""}
                </Text>
              </View>
            </View>

            {/* البيان */}
            {!!cleanDesc && (
              <View style={styles.notesCard}>
                <Text style={styles.notesTitle}>البيان</Text>
                <Text style={styles.notesText}>{cleanDesc}</Text>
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

  metaBand: { paddingHorizontal: 14, paddingTop: 12, gap: 10 },
  docTitleRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
  },
  docTitleWrap: {
    borderBottomWidth: 2.5,
    borderBottomColor: "#F97316",
    paddingBottom: 4,
  },
  docTitle: { fontSize: 18, fontWeight: "800", color: "#102338" },
  typeBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  badgeReceipt: { backgroundColor: "#DCFCE7" },
  badgePayment: { backgroundColor: "#FFF7ED", borderWidth: 1, borderColor: "#FED7AA" },
  typeBadgeText: { fontSize: 12, fontWeight: "800" },
  badgeReceiptText: { color: "#059669" },
  badgePaymentText: { color: "#C2410C" },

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

  amountBox: {
    marginHorizontal: 14,
    marginTop: 14,
    paddingVertical: 16,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: "#F2F5F8",
    borderWidth: 1,
    borderColor: "#C5D1DE",
    borderTopWidth: 3,
    borderTopColor: "#F97316",
    alignItems: "center",
  },
  amountLabel: { fontSize: 12, fontWeight: "700", color: "#5E7A99" },
  amountValue: { fontSize: 26, fontWeight: "800", marginTop: 4 },
  partyAmtPill: {
    marginTop: 8,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  partyAmtText: { fontSize: 11.5, fontWeight: "700", color: "#315577", textAlign: "center" },

  infoCard: {
    marginHorizontal: 14,
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#C5D1DE",
    borderRadius: 10,
    padding: 12,
    backgroundColor: "#FFFFFF",
  },
  kvRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingVertical: 3,
  },
  kvDivider: { height: 1, backgroundColor: "#E5EBF1", marginVertical: 6 },
  kvLbl: { fontSize: 12, fontWeight: "700", color: "#5E7A99" },
  kvVal: { fontSize: 13, fontWeight: "800", color: "#102338", flex: 1, textAlign: "left" },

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
    fontSize: 12.5,
    color: "#315577",
    textAlign: "right",
    marginTop: 3,
    lineHeight: 19,
  },

  sigRow: {
    flexDirection: "row-reverse",
    gap: 10,
    marginHorizontal: 14,
    marginTop: 16,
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
