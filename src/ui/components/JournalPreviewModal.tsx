import React, { useEffect, useState } from "react";
import { Image, Modal, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "./AutoGradient";
import { AppSettings, DEFAULT_SETTINGS, getSettings } from "../../utils/getSettings";
import { getLogoBase64 } from "../../utils/logoBase64";
import { useResponsive } from "../useResponsive";
import AppShell from "../AppShell";

export type JournalPreviewLine = {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  partyType?: string | null;
  partyName?: string | null;
  lineDesc?: string | null;
  currencyCode?: string | null;
  foreignDebit?: number | null;
  foreignCredit?: number | null;
};

export type JournalPreviewData = {
  entryNo: string;
  createdAt: number;
  description: string;
  totalDebit: number;
  totalCredit: number;
  sourceLabel?: string;
  isAuto?: boolean;
  baseCurrencyCode?: string;
  lines: JournalPreviewLine[];
};

type Props = {
  visible: boolean;
  data: JournalPreviewData | null;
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

function partyKindAr(pt?: string | null): string {
  if (pt === "cashbox") return "صندوق";
  if (pt === "customer") return "عميل";
  if (pt === "supplier") return "مورد";
  return "";
}

export default function JournalPreviewModal({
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
  const dateStr = fmtDate(data.createdAt);
  const baseCur = data.baseCurrencyCode || "YER";
  const isBalanced = Math.abs(Number(data.totalDebit) - Number(data.totalCredit)) < 0.01;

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
            <Text style={styles.topTitle}>استعراض قيد اليومية</Text>
            <Text style={styles.topSub}>{data.entryNo}</Text>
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

        {/* ورقة القيد */}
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

            {/* عنوان القيد وبطاقة الرقم والتاريخ */}
            <View style={styles.metaBand}>
              <View style={styles.docTitleRow}>
                <View style={styles.docTitleWrap}>
                  <Text style={styles.docTitle}>قيد يومية</Text>
                </View>
                {!!data.sourceLabel && (
                  <View
                    style={[
                      styles.srcBadge,
                      data.isAuto ? styles.srcAuto : styles.srcManual,
                    ]}
                  >
                    <Text
                      style={[
                        styles.srcBadgeText,
                        data.isAuto ? styles.srcAutoText : styles.srcManualText,
                      ]}
                    >
                      {data.sourceLabel}
                    </Text>
                  </View>
                )}
              </View>

              <View style={styles.miniCard}>
                <View style={styles.miniRow}>
                  <Text style={styles.miniLbl}>رقم القيد</Text>
                  <Text style={[styles.miniVal, styles.miniValOrange]}>
                    {data.entryNo}
                  </Text>
                </View>
                <View style={[styles.miniRow, styles.miniRowLast]}>
                  <Text style={styles.miniLbl}>التاريخ</Text>
                  <Text style={styles.miniVal}>{dateStr}</Text>
                </View>
              </View>
            </View>

            {/* البيان */}
            {!!(data.description || "").trim() && (
              <View style={styles.notesCard}>
                <Text style={styles.notesTitle}>البيان</Text>
                <Text style={styles.notesText}>{data.description}</Text>
              </View>
            )}

            {/* جدول سطور القيد */}
            <View style={styles.tableWrap}>
              <View style={styles.tableHead}>
                <Text style={[styles.th, styles.colIdx]}>#</Text>
                <Text style={[styles.th, styles.colAcc, { textAlign: "right" }]}>
                  الحساب
                </Text>
                <Text style={[styles.th, styles.colNum]}>مدين</Text>
                <Text style={[styles.th, styles.colNum]}>دائن</Text>
              </View>

              {data.lines.map((l, idx) => {
                const pt = partyKindAr(l.partyType);
                const showForeignD =
                  l.currencyCode &&
                  l.currencyCode !== baseCur &&
                  Number(l.foreignDebit || 0) > 0;
                const showForeignC =
                  l.currencyCode &&
                  l.currencyCode !== baseCur &&
                  Number(l.foreignCredit || 0) > 0;

                return (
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
                    <View style={styles.colAcc}>
                      <Text style={styles.accName}>{l.accountName}</Text>
                      <Text style={styles.accCode}>{l.accountCode}</Text>
                      {!!l.partyName && (
                        <Text style={styles.accParty}>
                          {pt ? `${pt}: ` : ""}
                          {l.partyName}
                        </Text>
                      )}
                      {!!(l.lineDesc || "").trim() && (
                        <Text style={styles.accDesc}>{l.lineDesc}</Text>
                      )}
                    </View>
                    <View style={styles.colNum}>
                      <Text
                        style={[
                          styles.tdNum,
                          l.debit > 0 ? styles.debitVal : styles.dashVal,
                        ]}
                      >
                        {l.debit > 0 ? fmtMoney(l.debit) : "—"}
                      </Text>
                      {showForeignD && (
                        <Text style={styles.foreignVal}>
                          {fmtMoney(l.foreignDebit)} {l.currencyCode}
                        </Text>
                      )}
                    </View>
                    <View style={styles.colNum}>
                      <Text
                        style={[
                          styles.tdNum,
                          l.credit > 0 ? styles.creditVal : styles.dashVal,
                        ]}
                      >
                        {l.credit > 0 ? fmtMoney(l.credit) : "—"}
                      </Text>
                      {showForeignC && (
                        <Text style={styles.foreignVal}>
                          {fmtMoney(l.foreignCredit)} {l.currencyCode}
                        </Text>
                      )}
                    </View>
                  </View>
                );
              })}

              {/* صف الإجماليات */}
              <View style={styles.tableFoot}>
                <View style={styles.footLabelCol}>
                  <Text style={styles.footLabel}>الإجمالي ({baseCur})</Text>
                  <Text
                    style={[
                      styles.balTag,
                      { color: isBalanced ? "#86EFAC" : "#FCA5A5" },
                    ]}
                  >
                    {isBalanced ? "متزن ✓" : "غير متزن"}
                  </Text>
                </View>
                <Text style={[styles.footNum, styles.colNum]}>
                  {fmtMoney(data.totalDebit)}
                </Text>
                <Text style={[styles.footNum, styles.colNum]}>
                  {fmtMoney(data.totalCredit)}
                </Text>
              </View>
            </View>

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
                    {settings.signatureLeft || "توقيع المحاسب"}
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
                  {settings.invoiceFooterText || settings.companyNameAr || "نظام فلوكس المحاسبي"}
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
  srcBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  srcAuto: { backgroundColor: "#F2F5F8", borderWidth: 1, borderColor: "#CBD5E1" },
  srcManual: { backgroundColor: "#FFF7ED", borderWidth: 1, borderColor: "#FED7AA" },
  srcBadgeText: { fontSize: 11.5, fontWeight: "800" },
  srcAutoText: { color: "#1C3854" },
  srcManualText: { color: "#C2410C" },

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
  colIdx: { width: 22 },
  colAcc: { flex: 2.6, paddingHorizontal: 4, alignItems: "flex-end" },
  colNum: { flex: 1.25, alignItems: "center", justifyContent: "center" },
  accName: { fontSize: 12, fontWeight: "700", color: "#102338", textAlign: "right" },
  accCode: { fontSize: 10, color: "#5E7A99", fontWeight: "700", textAlign: "right", marginTop: 1 },
  accParty: { fontSize: 10.5, color: "#1E40AF", fontWeight: "700", textAlign: "right", marginTop: 1 },
  accDesc: { fontSize: 10, color: "#64748B", textAlign: "right", marginTop: 1 },
  tdNum: { fontSize: 11.5, fontWeight: "800", textAlign: "center" },
  debitVal: { color: "#059669" },
  creditVal: { color: "#C2410C" },
  dashVal: { color: "#94A3B8" },
  foreignVal: { fontSize: 9.5, color: "#64748B", fontWeight: "600", marginTop: 2, textAlign: "center" },

  tableFoot: {
    flexDirection: "row-reverse",
    alignItems: "center",
    backgroundColor: "#1C3854",
    borderTopWidth: 2,
    borderTopColor: "#F97316",
    paddingVertical: 9,
    paddingHorizontal: 6,
  },
  footLabelCol: { flex: 2.6, paddingRight: 26, alignItems: "flex-end" },
  footLabel: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  balTag: { fontSize: 10, fontWeight: "700", marginTop: 1 },
  footNum: { color: "#FFF7ED", fontSize: 12, fontWeight: "800", textAlign: "center" },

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
