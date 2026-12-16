import { useEffect, useMemo, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "../components/AutoGradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { sqlite } from "../../db/local";
import { computeAllPartyCurrencyBalances } from "../../utils/partyBalances";
import { sendOverdueReminderViaWhatsApp } from "../../utils/whatsapp";
import ReportHeader from "./components/ReportHeader";
import ReportSummary from "./components/ReportSummary";
import ReportActions, { exportCsv, exportPdf } from "./components/ReportActions";
import { useTheme } from "../ThemeContext";
import { buildCsv, buildReportPdfHtml, fmt, localDateStr, num } from "./reportUtils";

type AgingRow = {
  key: string;
  partyId: string;
  name: string;
  phone: string;
  currency: string;
  b0_30: number;
  b31_60: number;
  b61_90: number;
  b90plus: number;
  total: number;
  totalBase: number;
  oldestDays: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

export default function AgingReport({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme() as any;
  const [kind, setKind] = useState<"customer" | "supplier">("customer");
  const [rows, setRows] = useState<AgingRow[]>([]);
  const [baseCode, setBaseCode] = useState("YER");
  const [search, setSearch] = useState("");
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const table = kind === "customer" ? "customers" : "suppliers";
      const invType = kind === "customer" ? "sales" : "purchase";

      const [partyRows, invRows, balSummary]: any[] = await Promise.all([
        sqlite.getAllAsync(`SELECT id, code, name, phone FROM ${table} ORDER BY name`),
        sqlite.getAllAsync(
          `SELECT party_id, COALESCE(NULLIF(currency_code,''), 'YER') currency_code,
                  CASE WHEN total - COALESCE(paid_amount, 0) > 0 THEN total - COALESCE(paid_amount, 0) ELSE 0 END amt,
                  created_at
           FROM invoices
           WHERE party_id IS NOT NULL AND invoice_type = ?
             AND COALESCE(payment_type, 'credit') <> 'cash'
             AND COALESCE(status, 'posted') NOT IN ('cancelled', 'draft')
           ORDER BY created_at DESC`,
          [invType]
        ),
        computeAllPartyCurrencyBalances(kind),
      ]);

      setBaseCode(balSummary.baseCode);
      const now = Date.now();
      const invByPartyCur: Record<string, Array<{ amt: number; created_at: number }>> = {};
      for (const inv of invRows || []) {
        const pid = String(inv.party_id || "");
        const cur = String(inv.currency_code || balSummary.baseCode).toUpperCase();
        const amt = num(inv.amt);
        if (!pid || amt <= 0.004) continue;
        const k = `${pid}|${cur}`;
        if (!invByPartyCur[k]) invByPartyCur[k] = [];
        invByPartyCur[k].push({ amt, created_at: num(inv.created_at) });
      }

      const built: AgingRow[] = [];
      for (const p of partyRows || []) {
        const pid = String(p.id);
        const curMap = balSummary.byParty[pid] || {};
        for (const [cur, rawBalance] of Object.entries(curMap)) {
          const balance = num(rawBalance);
          if (balance <= 0.01) continue; // الديون المستحقة فقط
          let remainingToAllocate = balance;
          let b0_30 = 0, b31_60 = 0, b61_90 = 0, b90plus = 0;
          let oldestDays = 0;

          // توزيع FIFO من الأحدث إلى الأقدم: السدادات تُغلق أقدم الفواتير أولاً فيبقى الأحدث مفتوحاً، وما يتجاوز الفواتير يُسند إلى +90 يوماً
          const invList = invByPartyCur[`${pid}|${cur}`] || [];
          for (const inv of invList) {
            if (remainingToAllocate <= 0.004) break;
            const take = Math.min(remainingToAllocate, inv.amt);
            const ageDays = Math.max(0, Math.floor((now - inv.created_at) / DAY_MS));
            if (ageDays > oldestDays) oldestDays = ageDays;
            if (ageDays <= 30) b0_30 += take;
            else if (ageDays <= 60) b31_60 += take;
            else if (ageDays <= 90) b61_90 += take;
            else b90plus += take;
            remainingToAllocate -= take;
          }
          if (remainingToAllocate > 0.01) {
            b90plus += remainingToAllocate;
            if (oldestDays < 91) oldestDays = 91;
          }

          const rate = cur === balSummary.baseCode ? 1 : balSummary.rates[cur] || 1;
          built.push({
            key: `${pid}-${cur}`,
            partyId: pid,
            name: String(p.name || ""),
            phone: String(p.phone || ""),
            currency: cur,
            b0_30,
            b31_60,
            b61_90,
            b90plus,
            total: balance,
            totalBase: balance * rate,
            oldestDays,
          });
        }
      }

      built.sort((a, b) => (b.b90plus + b.b61_90) - (a.b90plus + a.b61_90) || b.totalBase - a.totalBase);
      setRows(built);
    } catch (e) {
      Alert.alert("تعذر تحميل أعمار الديون", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [kind]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (onlyOverdue && r.b31_60 + r.b61_90 + r.b90plus <= 0.01) return false;
      if (!q) return true;
      return `${r.name} ${r.phone} ${r.currency}`.toLowerCase().includes(q);
    });
  }, [rows, search, onlyOverdue]);

  const totalsBase = useMemo(() => {
    let b0 = 0, b31 = 0, b61 = 0, b90 = 0, grand = 0;
    for (const r of filtered) {
      const ratio = r.total > 0 ? r.totalBase / r.total : 1;
      b0 += r.b0_30 * ratio;
      b31 += r.b31_60 * ratio;
      b61 += r.b61_90 * ratio;
      b90 += r.b90plus * ratio;
      grand += r.totalBase;
    }
    return { b0, b31, b61, b90, grand };
  }, [filtered]);

  const titleLabel = kind === "customer" ? "أعمار ديون العملاء" : "أعمار مستحقات الموردين";

  const handleExportPdf = async () => {
    try {
      const html = await buildReportPdfHtml({
        title: titleLabel,
        subtitle: `حتى تاريخ ${localDateStr()} · عدد الحسابات المستحقة: ${filtered.length}`,
        currencyText: baseCode,
        kpis: [
          { label: "0–30 يوم (جاري)", value: `${fmt(totalsBase.b0)} ${baseCode}`, tone: "success" },
          { label: "31–60 يوم", value: `${fmt(totalsBase.b31)} ${baseCode}`, tone: "accent" },
          { label: "61–90 يوم", value: `${fmt(totalsBase.b61)} ${baseCode}`, tone: "danger" },
          { label: "+90 يوم (متعثر)", value: `${fmt(totalsBase.b90)} ${baseCode}`, tone: "danger" },
        ],
        sections: [
          {
            title: "توزيع أعمار الديون حسب الطرف والعملة",
            columns: [
              { label: kind === "customer" ? "العميل" : "المورد" },
              { label: "العملة", align: "center" },
              { label: "0-30 يوم", align: "left" },
              { label: "31-60 يوم", align: "left" },
              { label: "61-90 يوم", align: "left" },
              { label: "+90 يوم", align: "left" },
              { label: "الإجمالي", align: "left" },
            ],
            rows: filtered.map((r) => [
              r.name,
              r.currency,
              fmt(r.b0_30),
              fmt(r.b31_60),
              fmt(r.b61_90),
              fmt(r.b90plus),
              fmt(r.total),
            ]),
            footerRow: [
              `الإجمالي المعادل (${baseCode})`,
              baseCode,
              fmt(totalsBase.b0),
              fmt(totalsBase.b31),
              fmt(totalsBase.b61),
              fmt(totalsBase.b90),
              fmt(totalsBase.grand),
            ],
          },
        ],
      });
      await exportPdf(html, `أعمار-الديون-${localDateStr()}.pdf`);
    } catch (e) {
      Alert.alert("تعذر التصدير", String(e));
    }
  };

  const handleExportCsv = () => {
    const content = buildCsv(
      [kind === "customer" ? "العميل" : "المورد", "الهاتف", "العملة", "0-30 يوم", "31-60 يوم", "61-90 يوم", "+90 يوم", "الإجمالي", "أقدم فاتورة (يوم)"],
      filtered.map((r) => [r.name, r.phone, r.currency, fmt(r.b0_30), fmt(r.b31_60), fmt(r.b61_90), fmt(r.b90plus), fmt(r.total), r.oldestDays])
    );
    void exportCsv(content, `أعمار-الديون-${localDateStr()}.csv`);
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.container}>
      <Pressable onPress={onBack} style={styles.backWrap}>
        <Text style={[styles.back, { color: colors.blue }]}>‹ العودة إلى التقارير</Text>
      </Pressable>

      <ReportHeader
        title={titleLabel}
        subtitle="تصنيف الذمم المستحقة إلى شرائح زمنية (30 / 60 / 90+ يوماً) لمتابعة التحصيل"
        currencySymbol={baseCode}
      />

      <View style={styles.switchRow}>
        <Pressable
          onPress={() => setKind("customer")}
          style={[styles.switchBtn, { backgroundColor: kind === "customer" ? colors.blue : colors.surface, borderColor: kind === "customer" ? colors.blue : colors.border }]}
        >
          <Text style={{ fontWeight: "800", fontSize: 13, color: kind === "customer" ? "#FFF" : colors.text }}>ديون العملاء</Text>
        </Pressable>
        <Pressable
          onPress={() => setKind("supplier")}
          style={[styles.switchBtn, { backgroundColor: kind === "supplier" ? colors.blue : colors.surface, borderColor: kind === "supplier" ? colors.blue : colors.border }]}
        >
          <Text style={{ fontWeight: "800", fontSize: 13, color: kind === "supplier" ? "#FFF" : colors.text }}>مستحقات الموردين</Text>
        </Pressable>
      </View>

      <TextInput
        style={[styles.search, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
        value={search}
        onChangeText={setSearch}
        placeholder="بحث بالاسم أو العملة..."
        placeholderTextColor={colors.textMuted}
        textAlign="right"
      />

      <Pressable
        onPress={() => setOnlyOverdue((v) => !v)}
        style={[styles.filterBtn, { backgroundColor: onlyOverdue ? "#FEE2E2" : colors.surface, borderColor: onlyOverdue ? "#FCA5A5" : colors.border }]}
      >
        <Text style={{ fontSize: 12, fontWeight: "800", color: onlyOverdue ? "#DC2626" : colors.text }}>
          {onlyOverdue ? "✓ عرض المتأخرة لأكثر من 30 يوماً فقط" : "عرض المتأخرة لأكثر من 30 يوماً فقط"}
        </Text>
      </Pressable>

      <ReportActions loading={loading} onRefresh={load} onExportPdf={handleExportPdf} onExportCsv={handleExportCsv} />

      <ReportSummary
        items={[
          { label: "0–30 يوم", value: `${fmt(totalsBase.b0)} ${baseCode}`, color: colors.success },
          { label: "31–60 يوم", value: `${fmt(totalsBase.b31)} ${baseCode}`, color: "#F59E0B" },
          { label: "61–90 يوم", value: `${fmt(totalsBase.b61)} ${baseCode}`, color: "#F97316" },
          { label: "+90 يوم", value: `${fmt(totalsBase.b90)} ${baseCode}`, color: colors.danger },
        ]}
      />

      <Text style={[styles.section, { color: colors.text }]}>التفاصيل ({filtered.length})</Text>
      {filtered.length === 0 ? (
        <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد أرصدة مستحقة مطابقة</Text>
      ) : (
        filtered.map((r) => {
          const overdue = r.b31_60 + r.b61_90 + r.b90plus;
          return (
            <View key={r.key} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <View style={styles.cardTop}>
                <View style={{ flex: 1, alignItems: "flex-end" }}>
                  <Text style={[styles.name, { color: colors.text }]}>{r.name}</Text>
                  <Text style={[styles.meta, { color: colors.textMuted }]}>
                    العملة: {r.currency} · أقدم مستحق: {r.oldestDays} يوم
                  </Text>
                </View>
                <View style={{ alignItems: "flex-start" }}>
                  <Text style={[styles.total, { color: overdue > 0.01 ? colors.danger : colors.blue }]}>
                    {fmt(r.total)} {r.currency}
                  </Text>
                  {kind === "customer" && (
                    <Pressable
                      onPress={() =>
                        void sendOverdueReminderViaWhatsApp({
                          name: r.name,
                          phone: r.phone,
                          currency: r.currency,
                          totalDue: r.total,
                          overdueOver30: overdue,
                          oldestDays: r.oldestDays,
                        })
                      }
                      style={styles.waBtn}
                    >
                      <MaterialCommunityIcons name="whatsapp" size={14} color="#16A34A" />
                      <Text style={{ fontSize: 11, fontWeight: "800", color: "#16A34A" }}>تذكير واتساب</Text>
                    </Pressable>
                  )}
                </View>
              </View>

              <View style={[styles.buckets, { borderTopColor: colors.border }]}>
                <View style={styles.bucket}>
                  <Text style={[styles.bLbl, { color: colors.textMuted }]}>0-30</Text>
                  <Text style={[styles.bVal, { color: colors.success }]}>{fmt(r.b0_30)}</Text>
                </View>
                <View style={styles.bucket}>
                  <Text style={[styles.bLbl, { color: colors.textMuted }]}>31-60</Text>
                  <Text style={[styles.bVal, { color: "#F59E0B" }]}>{fmt(r.b31_60)}</Text>
                </View>
                <View style={styles.bucket}>
                  <Text style={[styles.bLbl, { color: colors.textMuted }]}>61-90</Text>
                  <Text style={[styles.bVal, { color: "#F97316" }]}>{fmt(r.b61_90)}</Text>
                </View>
                <View style={styles.bucket}>
                  <Text style={[styles.bLbl, { color: colors.textMuted }]}>+90</Text>
                  <Text style={[styles.bVal, { color: colors.danger }]}>{fmt(r.b90plus)}</Text>
                </View>
              </View>
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 8, paddingTop: 12, paddingBottom: 40 },
  backWrap: { paddingVertical: 8, alignSelf: "flex-end" },
  back: { fontWeight: "700", fontSize: 13 },
  switchRow: { flexDirection: "row-reverse", gap: 8, marginBottom: 8 },
  switchBtn: { flex: 1, paddingVertical: 10, borderRadius: 10, borderWidth: 1, alignItems: "center" },
  search: { borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 14, marginBottom: 8 },
  filterBtn: { borderWidth: 1, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12, alignItems: "center", marginBottom: 8 },
  section: { fontSize: 15, fontFamily: "CodecBold", marginTop: 10, marginBottom: 8, textAlign: "right", width: "100%" },
  empty: { textAlign: "center", fontSize: 12, paddingVertical: 18 },
  card: { borderWidth: 1, borderRadius: 10, padding: 11, marginBottom: 8 },
  cardTop: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "flex-start", gap: 10 },
  name: { fontWeight: "700", fontSize: 14, textAlign: "right" },
  meta: { fontSize: 11, marginTop: 3, textAlign: "right" },
  total: { fontWeight: "800", fontSize: 14, textAlign: "left" },
  waBtn: { flexDirection: "row-reverse", alignItems: "center", gap: 4, marginTop: 5 },
  buckets: { flexDirection: "row-reverse", justifyContent: "space-between", marginTop: 10, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  bucket: { flex: 1, alignItems: "center" },
  bLbl: { fontSize: 10, fontWeight: "700" },
  bVal: { fontSize: 11.5, fontWeight: "800", marginTop: 2 },
});
