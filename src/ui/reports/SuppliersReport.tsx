import { useEffect, useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { sqlite } from "../../db/local";
import ReportHeader from "./components/ReportHeader";
import ReportSummary from "./components/ReportSummary";
import DateRangePicker from "./components/DateRangePicker";
import ReportActions, { exportCsv, exportPdf } from "./components/ReportActions";
import { useTheme } from "../ThemeContext";

type AnyRow = any;
type Move = { id: string; kind: string; ref: string; amount: number; currency: string; created_at: number; debit: number; credit: number; balance: number; desc: string };
const num = (v: unknown) => Number.isFinite(Number(v)) ? Number(v) : 0;
const csv = (v: unknown) => `"${String(v ?? "").replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
const dayStart = (v: string) => new Date(`${v}T00:00:00`).getTime() || 0;
const dayEnd = (v: string) => new Date(`${v}T23:59:59.999`).getTime() || Date.now();

export default function SuppliersReport({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme(); const now = new Date(); const today = now.toISOString().slice(0, 10);
  const [from, setFrom] = useState(`${now.getFullYear()}-01-01`), [to, setTo] = useState(today);
  const [suppliers, setSuppliers] = useState<AnyRow[]>([]), [selected, setSelected] = useState<AnyRow | null>(null);
  const [moves, setMoves] = useState<Move[]>([]), [opening, setOpening] = useState<Record<string, number>>({}); const [balanceFilter, setBalanceFilter] = useState("all");
  const loadSuppliers = async () => { const rows: AnyRow[] = await sqlite.getAllAsync("SELECT id,code,name,phone,balance FROM suppliers ORDER BY name"); setSuppliers(rows || []); };
  useEffect(() => { loadSuppliers().catch(e => Alert.alert("تعذر التحميل", String(e))); }, []);
  const filtered = useMemo(() => suppliers.filter(s => balanceFilter === "positive" ? num(s.balance) > 0 : balanceFilter === "negative" ? num(s.balance) < 0 : true), [suppliers, balanceFilter]);

  const loadStatement = async (supplier: AnyRow) => {
    try {
      if (from > to) throw new Error("تاريخ البداية يجب أن يكون قبل تاريخ النهاية");
      const s = dayStart(from), e = dayEnd(to);
      const [invBefore, vouBefore, retBefore, inv, vou, ret] = await Promise.all([
        sqlite.getAllAsync(`SELECT COALESCE(currency_code,'YER') currency,COALESCE(SUM(total),0) amount FROM invoices WHERE party_id=? AND invoice_type='purchase' AND created_at<? GROUP BY COALESCE(currency_code,'YER')`, [supplier.id, s]),
        sqlite.getAllAsync(`SELECT COALESCE(currency_code,'YER') currency,COALESCE(SUM(CASE WHEN voucher_type='payment' THEN amount ELSE -amount END),0) amount FROM vouchers WHERE party_type='supplier' AND party_id=? AND created_at<? GROUP BY COALESCE(currency_code,'YER')`, [supplier.id, s]),
        sqlite.getAllAsync(`SELECT COALESCE(currency_code,'YER') currency,COALESCE(SUM(total),0) amount FROM purchase_returns WHERE supplier_id=? AND refund_type<>'cash' AND created_at<? GROUP BY COALESCE(currency_code,'YER')`, [supplier.id, s]),
        sqlite.getAllAsync(`SELECT id,'invoice' kind,invoice_no ref,total amount,COALESCE(currency_code,'YER') currency,created_at FROM invoices WHERE party_id=? AND invoice_type='purchase' AND created_at>=? AND created_at<=?`, [supplier.id, s, e]),
        sqlite.getAllAsync(`SELECT id,'voucher' kind,voucher_no ref,COALESCE(party_amount, amount) amount,COALESCE(party_currency_code, currency_code, 'YER') currency,voucher_type,created_at FROM vouchers WHERE party_type='supplier' AND party_id=? AND created_at>=? AND created_at<=?`, [supplier.id, s, e]),
        sqlite.getAllAsync(`SELECT id,'purchase_return' kind,return_no ref,total amount,COALESCE(currency_code,'YER') currency,created_at FROM purchase_returns WHERE supplier_id=? AND refund_type<>'cash' AND created_at>=? AND created_at<=?`, [supplier.id, s, e])
      ]);
      const openingMap: Record<string, number> = {};
      const addOpening = (rows: AnyRow[], sign = 1) => (rows || []).forEach(r => { const c = String(r.currency || "YER"); openingMap[c] = num(openingMap[c]) + sign * num(r.amount); });
      addOpening(invBefore, 1); addOpening(vouBefore, 1); addOpening(retBefore, -1);
      const all: AnyRow[] = [...(inv || []), ...(vou || []), ...(ret || [])].sort((a: AnyRow, b: AnyRow) => num(a.created_at) - num(b.created_at));
      const running = { ...openingMap }; const result: Move[] = all.map(m => { const c = String(m.currency || "YER"); if (!(c in running)) running[c] = 0; let debit = 0, credit = 0, desc = ""; if (m.kind === "invoice") { credit = num(m.amount); desc = "فاتورة مشتريات آجلة"; } else if (m.kind === "purchase_return") { debit = num(m.amount); desc = "مرتجع مشتريات آجل"; } else if (m.voucher_type === "payment") { debit = num(m.amount); desc = "سند دفع للمورد"; } else { credit = num(m.amount); desc = "سند قبض من المورد"; } running[c] += credit - debit; return { ...m, id: String(m.id), ref: String(m.ref || ""), amount: num(m.amount), currency: c, debit, credit, balance: running[c], desc }; });
      setOpening(openingMap); setMoves(result); setSelected(supplier);
    } catch (e) { Alert.alert("تعذر تحميل كشف المورد", String(e)); }
  };
  const grouped = useMemo(() => { const g: Record<string, Move[]> = {}; Object.keys(opening).forEach(c => g[c] = []); moves.forEach(m => (g[m.currency] ||= []).push(m)); return g; }, [opening, moves]);
  const totals = useMemo(() => Object.keys(grouped).map(currency => ({ currency, debit: grouped[currency].reduce((a, m) => a + m.debit, 0), credit: grouped[currency].reduce((a, m) => a + m.credit, 0), closing: num(opening[currency]) + grouped[currency].reduce((a, m) => a + m.credit - m.debit, 0) })), [grouped, opening]);
  const back = () => selected ? (setSelected(null), setMoves([]), setOpening({})) : onBack();
  const pdf = () => { const body = Object.keys(grouped).map(c => `<h3>العملة: ${c}</h3><p>الرصيد الافتتاحي: ${num(opening[c]).toFixed(2)} ${c}</p><table><tr><th>التاريخ</th><th>البيان</th><th>المرجع</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr>${grouped[c].map(m => `<tr><td>${new Date(m.created_at).toLocaleDateString("ar-EG")}</td><td>${m.desc}</td><td>${m.ref}</td><td>${m.debit.toFixed(2)}</td><td>${m.credit.toFixed(2)}</td><td>${m.balance.toFixed(2)}</td></tr>`).join("")}</table>`).join(""); return `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><style>body{font-family:Arial;padding:20px}table{width:100%;border-collapse:collapse;margin-bottom:20px}th{background:#0B2545;color:white;padding:7px}td{border:1px solid #ddd;padding:7px}</style><h2>كشف حساب المورد: ${selected?.name || ""}</h2><p>الفترة: ${from} إلى ${to}</p>${body}</html>`; };
  const csvFile = () => { if (!selected) return; const rows = ["التاريخ,البيان,المرجع,مدين,دائن,العملة,الرصيد", ...moves.map(m => [new Date(m.created_at).toLocaleDateString("ar-EG"), m.desc, m.ref, m.debit.toFixed(2), m.credit.toFixed(2), m.currency, m.balance.toFixed(2)].map(csv).join(","))]; exportCsv(rows.join("\n"), `كشف-مورد-${selected.name}.csv`); };
  return <ScrollView contentContainerStyle={styles.container}><Text style={[styles.back, { color: colors.blue }]} onPress={back}>‹ {selected ? "العودة إلى القائمة" : "العودة إلى التقارير"}</Text><ReportHeader title={selected ? `كشف حساب: ${selected.name}` : "تقرير الموردين"} subtitle="الأرصدة والحركات حسب العملة" from={from} to={to} currencySymbol="" /><DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />{!selected && <View style={styles.filters}>{["all", "positive", "negative"].map(k => <Pressable key={k} onPress={() => setBalanceFilter(k)} style={[styles.chip, { backgroundColor: balanceFilter === k ? colors.blue : colors.surface, borderColor: colors.border }]}><Text style={{ color: balanceFilter === k ? "#fff" : colors.text }}>{k === "all" ? "الكل" : k === "positive" ? "لهم رصيد" : "عليهم رصيد"}</Text></Pressable>)}</View>}<ReportActions onRefresh={() => selected ? loadStatement(selected) : loadSuppliers()} onExportPdf={() => exportPdf(pdf(), `كشف-مورد-${selected?.name || "الموردين"}.pdf`)} onExportCsv={csvFile} />{!selected ? <>{<Text style={[styles.section, { color: colors.blue }]}>قائمة الموردين ({filtered.length})</Text>}{filtered.map(s => <Pressable key={s.id} onPress={() => loadStatement(s)} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}><Text style={{ color: colors.blue, fontWeight: "800" }}>{num(s.balance).toFixed(2)}</Text><View><Text style={[styles.name, { color: colors.text }]}>{s.name}</Text><Text style={{ color: colors.textMuted }}>{s.code} · {s.phone || "—"}</Text></View></Pressable>)}</> : <>{<ReportSummary items={[{ label: "عدد الحركات", value: String(moves.length) }, ...totals.map(t => ({ label: `الرصيد الختامي ${t.currency}`, value: t.closing.toFixed(2) }))]} />}{totals.map(t => <View key={t.currency}><Text style={[styles.section, { color: colors.blue }]}>العملة: {t.currency}</Text><Text style={{ color: colors.textMuted }}>افتتاحي: {num(opening[t.currency]).toFixed(2)} · مدين: {t.debit.toFixed(2)} · دائن: {t.credit.toFixed(2)} · ختامي: {t.closing.toFixed(2)}</Text>{grouped[t.currency].map(m => <View key={m.id} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}><Text style={{ color: m.credit > 0 ? colors.success : colors.danger, fontWeight: "800" }}>{m.credit > 0 ? "+" : "−"}{m.amount.toFixed(2)}</Text><View><Text style={[styles.name, { color: colors.text }]}>{m.desc}</Text><Text style={{ color: colors.textMuted }}>{m.ref} · {new Date(m.created_at).toLocaleDateString("ar-EG")}</Text></View></View>)}</View>)}</>}</ScrollView>;
}
const styles = StyleSheet.create({ container: { padding: 10, paddingBottom: 40 }, back: { paddingVertical: 10, fontWeight: "700" }, filters: { flexDirection: "row", gap: 6, flexWrap: "wrap", marginVertical: 8 }, chip: { padding: 9, borderWidth: 1, borderRadius: 9 }, section: { fontSize: 16, fontWeight: "800", marginTop: 14, marginBottom: 8 }, row: { borderWidth: 1, borderRadius: 10, padding: 12, flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 7 }, name: { fontWeight: "700", textAlign: "right" } });
