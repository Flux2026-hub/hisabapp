import { useEffect, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "./components/AutoGradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import BrandBanner from "./components/BrandBanner";
import DateRangePicker from "./reports/components/DateRangePicker";
import { sqlite } from "../db/local";
import {
  postFiscalClosingEntry,
  previewFiscalClosing,
  removeFiscalClosingEntry,
  type FiscalClosingPreview,
} from "../utils/accountingPostings";
import { exportBackup } from "../utils/backup";
import { useTheme } from "./ThemeContext";
import { dayEndMs, dayStartMs, firstOfYearStr, fmt, fmtDate, localDateStr } from "./reports/reportUtils";

type EquityAcc = { code: string; name: string };
type ClosingHistoryRow = { id: string; entry_no: string; source_id: string; description: string; total_debit: number; created_at: number };

export default function FiscalClosingScreen({ onBack, isActive = true }: { onBack: () => void; isActive?: boolean }) {
  const { colors } = useTheme();
  const currentYear = new Date().getFullYear();
  const [from, setFrom] = useState(firstOfYearStr());
  const [to, setTo] = useState(localDateStr());

  const [equityAccounts, setEquityAccounts] = useState<EquityAcc[]>([]);
  const [targetCode, setTargetCode] = useState("3102");
  const [showAccPicker, setShowAccPicker] = useState(false);

  const [preview, setPreview] = useState<FiscalClosingPreview | null>(null);
  const [history, setHistory] = useState<ClosingHistoryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [closing, setClosing] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      if (from > to) throw new Error("تاريخ البداية يجب أن يكون قبل تاريخ النهاية");
      const [eqRows, prev, histRows]: any[] = await Promise.all([
        sqlite.getAllAsync(
          `SELECT a.code, a.name FROM accounts a
           WHERE LOWER(a.account_type) = 'equity'
             AND NOT EXISTS (SELECT 1 FROM accounts c WHERE c.parent_code = a.code)
           ORDER BY a.code`
        ),
        previewFiscalClosing(dayStartMs(from), dayEndMs(to)),
        sqlite.getAllAsync(
          `SELECT id, entry_no, COALESCE(source_id, '') source_id, description, COALESCE(total_debit, 0) total_debit, created_at
           FROM journal_entries
           WHERE source_type = 'fiscal_closing'
           ORDER BY created_at DESC`
        ),
      ]);

      const eqList: EquityAcc[] = (eqRows || []).map((r: any) => ({ code: String(r.code), name: String(r.name || "") }));
      setEquityAccounts(eqList);
      if (eqList.length > 0 && !eqList.some((e) => e.code === targetCode)) {
        const def = eqList.find((e) => e.code === "3102") || eqList[0];
        if (def) setTargetCode(def.code);
      }
      setPreview(prev);
      setHistory((histRows || []) as ClosingHistoryRow[]);
    } catch (e) {
      Alert.alert("تعذر التحميل", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isActive) void loadAll();
  }, [isActive, from, to]);

  const handleBackupFirst = async () => {
    try {
      const res = await exportBackup();
      if (res.success) Alert.alert("تم التصدير ✅", "تم إنشاء ومشاركة النسخة الاحتياطية بنجاح.");
      else if (res.error !== "تم الإلغاء") Alert.alert("خطأ", res.error || "تعذر التصدير");
    } catch (e) {
      Alert.alert("خطأ", String(e));
    }
  };

  const targetAcc = equityAccounts.find((e) => e.code === targetCode);

  const confirmCloseStep1 = () => {
    if (!preview || (preview.revenueAccounts.length === 0 && preview.expenseAccounts.length === 0)) {
      return Alert.alert("لا توجد أرصدة", "لا توجد أرصدة إيرادات أو مصروفات مفتوحة في هذه الفترة لإقفالها.");
    }
    const base = preview.baseCode;
    const profitLabel = preview.netProfit >= 0 ? `صافي ربح: ${fmt(preview.netProfit)} ${base}` : `صافي خسارة: ${fmt(Math.abs(preview.netProfit))} ${base}`;
    const overlapWarn =
      preview.existingClosingsInRange.length > 0
        ? `\n\n⚠️ تنبيه: يوجد بالفعل قيد إقفال مسجل ضمن هذه الفترة (${preview.existingClosingsInRange[0].entry_no}).`
        : "";

    Alert.alert(
      "الخطوة 1 من 2 — مراجعة الإقفال",
      `الفترة: ${from} إلى ${to}\nالإيرادات: ${fmt(preview.totalRevenue)} ${base}\nالمصروفات: ${fmt(preview.totalExpense)} ${base}\n${profitLabel}\nحساب الترحيل: ${targetAcc ? `${targetAcc.name} (${targetAcc.code})` : targetCode}${overlapWarn}\n\nهل أخذت نسخة احتياطية وتريد المتابعة؟`,
      [
        { text: "إلغاء", style: "cancel" },
        { text: "متابعة للتأكيد النهائي", onPress: confirmCloseStep2 },
      ]
    );
  };

  const confirmCloseStep2 = () => {
    if (!preview) return;
    Alert.alert(
      "الخطوة 2 من 2 — اعتماد قيد الإقفال",
      `سيتم إنشاء قيد إقفال متوازن بتاريخ ${to} لتصفير ${preview.revenueAccounts.length + preview.expenseAccounts.length} حساب إيراد ومصروف وترحيل الصافي إلى (${targetCode}).\n\nيمكنك دائماً عكس قيد الإقفال من السجل أدناه إذا احتجت تعديل الفترة لاحقاً.`,
      [
        { text: "تراجع", style: "cancel" },
        { text: "تنفيذ الإقفال الآن", style: "destructive", onPress: doExecuteClose },
      ]
    );
  };

  const doExecuteClose = async () => {
    setClosing(true);
    try {
      const res = await postFiscalClosingEntry({
        fromDate: from,
        toDate: to,
        fromMs: dayStartMs(from),
        toMs: dayEndMs(to),
        retainedEarningsCode: targetCode,
      });
      await loadAll();
      Alert.alert(
        "تم إقفال الفترة بنجاح ✅",
        `رقم قيد الإقفال: ${res.entryNo}\nعدد السطور: ${res.linesCount}\nتم ترحيل ${res.netProfit >= 0 ? "صافي الربح" : "صافي الخسارة"} (${fmt(Math.abs(res.netProfit))} ${preview?.baseCode || "YER"}) إلى الحساب ${targetCode}.`
      );
    } catch (e) {
      Alert.alert("تعذر الإقفال", String(e));
    } finally {
      setClosing(false);
    }
  };

  const handleReopen = (row: ClosingHistoryRow) => {
    Alert.alert(
      "إعادة فتح الفترة (عكس الإقفال)",
      `هل تريد حذف قيد الإقفال ${row.entry_no}؟\n(${row.description})\n\nسيتم إلغاء ترحيل صافي الربح وإعادة أرصدة الإيرادات والمصروفات كما كانت قبل الإقفال.`,
      [
        { text: "إلغاء", style: "cancel" },
        {
          text: "عكس الإقفال",
          style: "destructive",
          onPress: async () => {
            try {
              if (row.source_id) {
                await removeFiscalClosingEntry(row.source_id);
              } else {
                await sqlite.withTransactionAsync(async () => {
                  await sqlite.runAsync("DELETE FROM journal_lines WHERE entry_id = ?", [row.id]);
                  await sqlite.runAsync("DELETE FROM journal_entries WHERE id = ?", [row.id]);
                });
              }
              await loadAll();
              Alert.alert("تم بنجاح", "تم عكس قيد الإقفال وإعادة فتح الفترة.");
            } catch (e) {
              Alert.alert("تعذر العكس", String(e));
            }
          },
        },
      ]
    );
  };

  const baseCode = preview?.baseCode || "YER";

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.container}>
      <Pressable onPress={onBack} style={styles.backWrap}>
        <Text style={[styles.back, { color: colors.blue }]}>‹ العودة إلى الوحدات المحاسبية</Text>
      </Pressable>

      <BrandBanner />
      <Text style={[styles.screenTitle, { color: colors.text }]}>إقفال الفترة / السنة المالية</Text>
      <Text style={[styles.hint, { color: colors.textMuted }]}>
        ترحيل صافي الربح أو الخسارة تلقائياً إلى الأرباح المحتجزة (3102) وتصفير حسابات الإيرادات والمصروفات لبدء فترة مالية جديدة بأرصدة نظيفة.
      </Text>

      <View style={[styles.backupCard, { backgroundColor: colors.isDark ? "#1E293B" : "#FFF7ED", borderColor: colors.orange }]}>
        <Text style={{ fontSize: 12.5, fontWeight: "700", color: colors.orange, textAlign: "right", lineHeight: 19 }}>
          🛡️ يُنصح بشدة بتصدير نسخة احتياطية كاملة قبل تنفيذ إقفال السنة المالية.
        </Text>
        <Pressable
          android_ripple={{ color: "rgba(0,0,0,0.08)" }}
          onPress={handleBackupFirst}
          style={[styles.backupBtn, { backgroundColor: colors.navy }]}
        >
          <MaterialCommunityIcons name="cloud-download-outline" size={17} color="#FFFFFF" />
          <Text style={styles.backupBtnText}>تصدير نسخة احتياطية الآن</Text>
        </Pressable>
      </View>

      <View style={styles.yearQuickRow}>
        <Pressable
          onPress={() => { setFrom(`${currentYear}-01-01`); setTo(`${currentYear}-12-31`); }}
          style={[styles.yearChip, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <Text style={{ fontSize: 12, fontWeight: "800", color: colors.blue }}>سنة {currentYear} كاملة</Text>
        </Pressable>
        <Pressable
          onPress={() => { setFrom(`${currentYear - 1}-01-01`); setTo(`${currentYear - 1}-12-31`); }}
          style={[styles.yearChip, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <Text style={{ fontSize: 12, fontWeight: "800", color: colors.text }}>سنة {currentYear - 1} كاملة</Text>
        </Pressable>
      </View>

      <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />

      <Text style={[styles.label, { color: colors.textMuted }]}>حساب ترحيل صافي الربح / الخسارة</Text>
      <Pressable
        onPress={() => setShowAccPicker((v) => !v)}
        style={[styles.picker, { backgroundColor: colors.surface, borderColor: colors.border }]}
      >
        <Text style={{ flex: 1, textAlign: "right", color: colors.text, fontWeight: "700", fontSize: 13.5 }}>
          {targetAcc ? `${targetAcc.name} (${targetAcc.code})` : `${targetCode} — أرباح محتجزة`}
        </Text>
        <Text style={{ color: colors.textMuted, fontSize: 11 }}>▼</Text>
      </Pressable>
      {showAccPicker && (
        <View style={[styles.pickerList, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          {equityAccounts.map((acc) => (
            <Pressable
              key={acc.code}
              onPress={() => { setTargetCode(acc.code); setShowAccPicker(false); }}
              style={[
                styles.pickerItem,
                { borderBottomColor: colors.border },
                acc.code === targetCode && { backgroundColor: colors.isDark ? "#1E3A5F" : "#EFF6FF" },
              ]}
            >
              <Text style={{ fontWeight: "700", fontSize: 13, color: colors.text, textAlign: "right" }}>
                {acc.name} ({acc.code})
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {preview && (
        <View style={[styles.summaryCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={styles.sumRow}>
            <Text style={[styles.sumLbl, { color: colors.textMuted }]}>إجمالي الإيرادات ({preview.revenueAccounts.length} حساب)</Text>
            <Text style={[styles.sumVal, { color: colors.success }]}>{fmt(preview.totalRevenue)} {baseCode}</Text>
          </View>
          <View style={styles.sumRow}>
            <Text style={[styles.sumLbl, { color: colors.textMuted }]}>إجمالي المصروفات والتكاليف ({preview.expenseAccounts.length} حساب)</Text>
            <Text style={[styles.sumVal, { color: colors.danger }]}>{fmt(preview.totalExpense)} {baseCode}</Text>
          </View>
          <View style={[styles.sumRow, styles.sumGrand, { borderTopColor: colors.border }]}>
            <Text style={[styles.sumLbl, { color: colors.text, fontWeight: "800" }]}>
              {preview.netProfit >= 0 ? "صافي الربح للترحيل" : "صافي الخسارة للترحيل"}
            </Text>
            <Text style={[styles.sumVal, { fontSize: 16, color: preview.netProfit >= 0 ? colors.success : colors.danger }]}>
              {fmt(preview.netProfit)} {baseCode}
            </Text>
          </View>

          {preview.existingClosingsInRange.length > 0 && (
            <View style={[styles.warnStrip, { backgroundColor: colors.isDark ? "#431407" : "#FEF2F2", borderColor: "#FCA5A5" }]}>
              <Text style={{ fontSize: 11.5, fontWeight: "700", color: colors.danger, textAlign: "right" }}>
                ⚠️ يوجد بالفعل قيد إقفال مسجّل ضمن هذه الفترة ({preview.existingClosingsInRange.map((x) => x.entry_no).join("، ")}).
              </Text>
            </View>
          )}

          <Pressable
            android_ripple={{ color: "rgba(0,0,0,0.12)" }}
            onPress={confirmCloseStep1}
            disabled={closing || loading}
            style={[styles.closeBtn, { backgroundColor: colors.orange }, (closing || loading) && { opacity: 0.5 }]}
          >
            <MaterialCommunityIcons name="lock-check-outline" size={19} color="#FFFFFF" />
            <Text style={styles.closeBtnText}>{closing ? "جارٍ الإقفال..." : "تنفيذ إقفال الفترة وترحيل الصافي"}</Text>
          </Pressable>
        </View>
      )}

      {preview && (preview.revenueAccounts.length > 0 || preview.expenseAccounts.length > 0) && (
        <View style={[styles.listCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.listHead, { color: colors.text, borderBottomColor: colors.border }]}>
            الحسابات المشمولة في قيد الإقفال ({preview.revenueAccounts.length + preview.expenseAccounts.length})
          </Text>
          {preview.revenueAccounts.map((r) => (
            <View key={`rev-${r.code}`} style={[styles.accLine, { borderBottomColor: colors.isDark ? "rgba(148,163,184,0.12)" : "#F1F5F9" }]}>
              <View style={{ flex: 1, alignItems: "flex-end" }}>
                <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text }}>{r.name}</Text>
                <Text style={{ fontSize: 10.5, color: colors.textMuted }}>{r.code} · إيراد</Text>
              </View>
              <Text style={{ fontSize: 13, fontWeight: "800", color: colors.success }}>{fmt(r.netAmount)} {baseCode}</Text>
            </View>
          ))}
          {preview.expenseAccounts.map((e) => (
            <View key={`exp-${e.code}`} style={[styles.accLine, { borderBottomColor: colors.isDark ? "rgba(148,163,184,0.12)" : "#F1F5F9" }]}>
              <View style={{ flex: 1, alignItems: "flex-end" }}>
                <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text }}>{e.name}</Text>
                <Text style={{ fontSize: 10.5, color: colors.textMuted }}>{e.code} · مصروف</Text>
              </View>
              <Text style={{ fontSize: 13, fontWeight: "800", color: colors.danger }}>{fmt(e.netAmount)} {baseCode}</Text>
            </View>
          ))}
        </View>
      )}

      <Text style={[styles.sectionTitle, { color: colors.text }]}>سجل قيود الإقفال السابقة ({history.length})</Text>
      {history.length === 0 ? (
        <Text style={[styles.empty, { color: colors.textMuted }]}>لم يتم تنفيذ أي إقفال مالي بعد.</Text>
      ) : (
        <View style={{ gap: 8 }}>
          {history.map((h) => (
            <View key={h.id} style={[styles.histCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Pressable
                android_ripple={{ color: "rgba(239,68,68,0.16)", borderless: true }}
                accessibilityLabel="عكس الإقفال"
                onPress={() => handleReopen(h)}
                style={{ padding: 8 }}
              >
                <MaterialCommunityIcons name="lock-open-variant-outline" size={20} color={colors.isDark ? "#F87171" : "#E57373"} />
              </Pressable>
              <View style={{ flex: 1, alignItems: "flex-end" }}>
                <Text style={{ fontWeight: "700", fontSize: 13.5, color: colors.text, textAlign: "right" }}>{h.description}</Text>
                <Text style={{ fontSize: 11, color: colors.textMuted, marginTop: 3, textAlign: "right" }}>
                  {h.entry_no} · بتاريخ {fmtDate(h.created_at)} · إجمالي القيد: {fmt(h.total_debit)} {baseCode}
                </Text>
              </View>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 10, paddingTop: 12, paddingBottom: 40 },
  backWrap: { paddingVertical: 8, alignSelf: "flex-start" },
  back: { fontWeight: "700", fontSize: 13 },
  screenTitle: { fontSize: 21, marginBottom: 4, textAlign: "left", width: "100%", fontFamily: "IBMPlexSansArabic-Bold" },
  hint: { fontSize: 12, lineHeight: 18, marginBottom: 12, textAlign: "left", width: "100%" },
  backupCard: { borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12, gap: 10 },
  backupBtn: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 10, borderRadius: 9 },
  backupBtnText: { color: "#FFFFFF", fontWeight: "800", fontSize: 13 },
  yearQuickRow: { flexDirection: "row-reverse", gap: 8, marginBottom: 6 },
  yearChip: { flex: 1, borderWidth: 1, borderRadius: 9, paddingVertical: 8, alignItems: "center" },
  label: { fontSize: 12, fontWeight: "700", textAlign: "right", marginTop: 10, marginBottom: 4, width: "100%" },
  picker: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, flexDirection: "row-reverse", alignItems: "center", gap: 8 },
  pickerList: { borderWidth: 1, borderRadius: 10, marginTop: 4, overflow: "hidden" },
  pickerItem: { padding: 11, borderBottomWidth: 1 },
  summaryCard: { borderWidth: 1, borderRadius: 12, padding: 14, marginTop: 14 },
  sumRow: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", paddingVertical: 5, gap: 8 },
  sumGrand: { borderTopWidth: 1, marginTop: 6, paddingTop: 10 },
  sumLbl: { fontSize: 12.5, fontWeight: "600", textAlign: "right", flex: 1 },
  sumVal: { fontSize: 14, fontWeight: "800" },
  warnStrip: { borderWidth: 1, borderRadius: 8, padding: 9, marginTop: 10 },
  closeBtn: { marginTop: 14, paddingVertical: 13, borderRadius: 10, flexDirection: "row-reverse", justifyContent: "center", alignItems: "center", gap: 7 },
  closeBtnText: { color: "#FFFFFF", fontWeight: "800", fontSize: 14.5 },
  listCard: { borderWidth: 1, borderRadius: 12, marginTop: 14, overflow: "hidden" },
  listHead: { fontSize: 13.5, fontWeight: "800", paddingHorizontal: 12, paddingVertical: 10, textAlign: "right", borderBottomWidth: 1 },
  accLine: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 12, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth },
  sectionTitle: { fontSize: 15, fontFamily: "CodecBold", marginTop: 20, marginBottom: 8, textAlign: "right", width: "100%" },
  empty: { textAlign: "center", fontSize: 12, paddingVertical: 14 },
  histCard: { borderWidth: 1, borderRadius: 10, padding: 11, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
});
