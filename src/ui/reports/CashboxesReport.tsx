import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { sqlite } from "../../db/local";
import ReportHeader from "./components/ReportHeader";
import ReportSummary from "./components/ReportSummary";
import DateRangePicker from "./components/DateRangePicker";
import ReportActions, { exportCsv } from "./components/ReportActions";
import { printHtml } from "../../utils/printDocument";
import { getLogoBase64 } from "../../utils/logoBase64";
import { useTheme } from "../ThemeContext";

type Cashbox = { id: string; code: string; name: string; cashbox_type: string; balance: number; currency_code: string; account_code: string };
type Movement = { id?: string; kind: string; ref?: string; amount: number; voucher_type?: string; invoice_type?: string; party_name?: string; description?: string; created_at: number; currency_code?: string; debit: number; credit: number; desc: string; balance: number; originalAmount: number; originalCurrency: string; sourceType?: string; sourceId?: string; account: string };
const n = (v: unknown, d = 0) => Number.isFinite(Number(v)) ? Number(v) : d;
const money = (v: unknown) => n(v).toFixed(2);
const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;").replace(/'/g, "&#039;");
const cell = (v: unknown) => `"${String(v ?? "").replace(/^[=+\-@]/, "'$&").replace(/\"/g, '""')}"`;
const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export default function CashboxesReport({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme();
  const today = localDate(new Date());
  const [from, setFrom] = useState(`${new Date().getFullYear()}-01-01`), [to, setTo] = useState(today);
  const [cashboxes, setCashboxes] = useState<Cashbox[]>([]), [selected, setSelected] = useState<Cashbox | null>(null), [movements, setMovements] = useState<Movement[]>([]), [opening, setOpening] = useState<Record<string, number>>({});
  const request = useRef(0);

  const loadCashboxes = async () => {
    const rows: any[] = await sqlite.getAllAsync(`SELECT id,code,name,cashbox_type,balance,COALESCE(currency_code,'YER') currency_code,COALESCE(account_code,'') account_code FROM cashboxes ORDER BY code`);
    setCashboxes((rows || []).map((r: any) => ({ id: String(r.id), code: String(r.code || ""), name: String(r.name || ""), cashbox_type: String(r.cashbox_type || ""), balance: n(r.balance), currency_code: String(r.currency_code || "YER"), account_code: String(r.account_code || "") })));
  };
  useEffect(() => { loadCashboxes().catch(e => Alert.alert("تعذر التحميل", String(e))); }, []);

  const counterpart = async (m: any, box: Cashbox) => {
    if (!m.sourceType || !m.sourceId) return "—";
    const rows: any[] = await sqlite.getAllAsync(`SELECT jl.account_code, jl.account_name FROM journal_entries je JOIN journal_lines jl ON jl.entry_id=je.id WHERE je.source_type=? AND je.source_id=? AND jl.account_code<>? ORDER BY jl.id`, [m.sourceType, m.sourceId, box.account_code]);
    const unique = new Map<string, string>();
    (rows || []).forEach(r => unique.set(String(r.account_code), `${r.account_code} - ${r.account_name}`));
    return Array.from(unique.values()).join("، ") || "—";
  };

  const loadMovements = async (box: Cashbox) => {
    const rid = ++request.current;
    try {
      if (from > to) throw new Error("تاريخ البداية يجب أن يكون قبل تاريخ النهاية");
      const start = new Date(`${from}T00:00:00`).getTime();
      const endDate = new Date(`${to}T00:00:00`); endDate.setDate(endDate.getDate() + 1);
      const end = endDate.getTime(); const fallback = box.currency_code || "YER";
      const [pv, pi, psr, ppr, tin, tout, v, i, sr, pr, o, inn] = await Promise.all([
        sqlite.getAllAsync(`SELECT COALESCE(currency_code,?) currency_code,COALESCE(SUM(CASE WHEN voucher_type='receipt' THEN amount ELSE -amount END),0) total FROM vouchers WHERE cashbox_id=? AND created_at<? GROUP BY COALESCE(currency_code,?)`, [fallback, box.id, start, fallback]),
        sqlite.getAllAsync(`SELECT COALESCE(currency_code,?) currency_code,COALESCE(SUM(CASE WHEN invoice_type='sales' THEN total ELSE -total END),0) total FROM invoices WHERE cashbox_id=? AND payment_type='cash' AND created_at<? GROUP BY COALESCE(currency_code,?)`, [fallback, box.id, start, fallback]),
        sqlite.getAllAsync(`SELECT COALESCE(currency_code,?) currency_code,COALESCE(SUM(total),0) total FROM sales_returns WHERE cashbox_id=? AND refund_type='cash' AND created_at<? GROUP BY COALESCE(currency_code,?)`, [fallback, box.id, start, fallback]),
        sqlite.getAllAsync(`SELECT COALESCE(currency_code,?) currency_code,COALESCE(SUM(total),0) total FROM purchase_returns WHERE cashbox_id=? AND refund_type='cash' AND created_at<? GROUP BY COALESCE(currency_code,?)`, [fallback, box.id, start, fallback]),
        sqlite.getAllAsync(`SELECT COALESCE(to_currency,?) currency_code,COALESCE(SUM(amount*CASE WHEN from_currency=to_currency THEN 1 ELSE exchange_rate END),0) total FROM account_transfers WHERE to_cashbox_id=? AND created_at<? GROUP BY COALESCE(to_currency,?)`, [fallback, box.id, start, fallback]),
        sqlite.getAllAsync(`SELECT COALESCE(from_currency,?) currency_code,COALESCE(SUM(amount),0) total FROM account_transfers WHERE from_cashbox_id=? AND created_at<? GROUP BY COALESCE(from_currency,?)`, [fallback, box.id, start, fallback]),
        sqlite.getAllAsync(`SELECT id,'voucher' kind,voucher_no ref,amount,voucher_type,party_name,description,created_at,currency_code,'voucher' source_type,id source_id FROM vouchers WHERE cashbox_id=? AND created_at>=? AND created_at<? ORDER BY created_at,id`, [box.id, start, end]),
        sqlite.getAllAsync(`SELECT id,'invoice' kind,invoice_no ref,total amount,invoice_type,party_name,created_at,currency_code,CASE WHEN invoice_type='sales' THEN 'sales_invoice' ELSE 'purchase_invoice' END source_type,id source_id FROM invoices WHERE cashbox_id=? AND payment_type='cash' AND created_at>=? AND created_at<? ORDER BY created_at,id`, [box.id, start, end]),
        sqlite.getAllAsync(`SELECT id,'sales_return' kind,return_no ref,total amount,refund_type,customer_name party_name,created_at,currency_code,'sales_return' source_type,id source_id FROM sales_returns WHERE cashbox_id=? AND refund_type='cash' AND created_at>=? AND created_at<? ORDER BY created_at,id`, [box.id, start, end]),
        sqlite.getAllAsync(`SELECT id,'purchase_return' kind,return_no ref,total amount,refund_type,supplier_name party_name,created_at,currency_code,'purchase_return' source_type,id source_id FROM purchase_returns WHERE cashbox_id=? AND refund_type='cash' AND created_at>=? AND created_at<? ORDER BY created_at,id`, [box.id, start, end]),
        sqlite.getAllAsync(`SELECT id,'transfer_out' kind,transfer_no ref,amount,to_account party_name,description,created_at,from_currency currency_code,exchange_rate,'cashbox_transfer' source_type,id source_id FROM account_transfers WHERE from_cashbox_id=? AND created_at>=? AND created_at<? ORDER BY created_at,id`, [box.id, start, end]),
        sqlite.getAllAsync(`SELECT id,'transfer_in' kind,amount*CASE WHEN from_currency=to_currency THEN 1 ELSE exchange_rate END amount,transfer_no ref,from_account party_name,description,created_at,to_currency currency_code,exchange_rate,'cashbox_transfer' source_type,id source_id FROM account_transfers WHERE to_cashbox_id=? AND created_at>=? AND created_at<? ORDER BY created_at,id`, [box.id, start, end])
      ]);
      const openingMap: Record<string, number> = {};
      const add = (rows: any[], sign = 1) => (rows || []).forEach(r => { const c = String(r.currency_code || fallback); openingMap[c] = n(openingMap[c]) + sign * n(r.total); });
      add(pv); add(pi); add(psr, -1); add(ppr); add(tin); add(tout, -1);
      const running = { ...openingMap } as Record<string, number>;
      const all: any[] = [...(v || []), ...(i || []), ...(sr || []), ...(pr || []), ...(o || []), ...(inn || [])].sort((a: any, b: any) => n(a.created_at) - n(b.created_at) || String(a.id || "").localeCompare(String(b.id || "")));
      const normalized: Movement[] = [];
      for (const m of all) {
        const amount = n(m.amount), c = String(m.currency_code || fallback); if (!(c in running)) running[c] = 0;
        let debit = 0, credit = 0, desc = "";
        if (m.kind === "voucher") { debit = m.voucher_type === "receipt" ? amount : 0; credit = m.voucher_type === "receipt" ? 0 : amount; desc = m.voucher_type === "receipt" ? "سند قبض" : "سند دفع"; }
        else if (m.kind === "invoice") { debit = m.invoice_type === "sales" ? amount : 0; credit = m.invoice_type === "sales" ? 0 : amount; desc = m.invoice_type === "sales" ? "فاتورة مبيعات نقدية" : "فاتورة مشتريات نقدية"; }
        else if (m.kind === "sales_return") { credit = amount; desc = "مرتجع مبيعات نقدي"; }
        else if (m.kind === "purchase_return") { debit = amount; desc = "مرتجع مشتريات نقدي"; }
        else if (m.kind === "transfer_in") { debit = amount; desc = `تحويل من ${m.party_name || ""}`; }
        else { credit = amount; desc = `تحويل إلى ${m.party_name || ""}`; }
        running[c] += debit - credit;
        normalized.push({ ...m, amount, debit, credit, desc, balance: running[c], originalAmount: amount, originalCurrency: c, account: await counterpart(m, box) });
      }
      if (rid !== request.current) return; setOpening(openingMap); setMovements(normalized); setSelected(box);
    } catch (e) { Alert.alert("تعذر تحميل الحركات", String(e)); }
  };

  const byCurrency = useMemo(() => { const g: Record<string, Movement[]> = {}; Object.keys(opening).forEach(c => g[c] = []); movements.forEach(m => (g[m.originalCurrency] ||= []).push(m)); return g; }, [opening, movements]);
  const totalByCurrency = useMemo(() => cashboxes.filter(c => c.cashbox_type === "analytical").reduce((totals, c) => { const code = c.currency_code || "YER"; totals[code] = n(totals[code]) + n(c.balance); return totals; }, {} as Record<string, number>), [cashboxes]);
  const back = () => { if (selected) { setSelected(null); setMovements([]); setOpening({}); } else onBack(); };
  const pdf = async () => { if (!selected) throw new Error("اختر صندوقًا أولًا"); const logo = await getLogoBase64(); let tables = ""; Object.keys(byCurrency).forEach(c => { tables += `<h3>حركات العملة: ${esc(c)}</h3><table><thead><tr><th>التاريخ</th><th>البيان</th><th>المرجع</th><th>الحساب المقابل</th><th>النوع</th><th>المبلغ</th><th>الرصيد</th></tr></thead><tbody><tr><td colspan="6"><b>الرصيد الافتتاحي</b></td><td><b>${money(opening[c])} ${esc(c)}</b></td></tr>${byCurrency[c].map(m => `<tr><td>${new Date(m.created_at).toLocaleDateString("ar-EG")}</td><td>${esc(m.desc)}</td><td>${esc(m.ref)}</td><td>${esc(m.account)}</td><td>${m.debit > 0 ? "وارد" : "صادر"}</td><td>${money(m.originalAmount)} ${esc(c)}</td><td>${money(m.balance)} ${esc(c)}</td></tr>`).join("") || `<tr><td colspan="7">لا توجد حركات</td></tr>`}</tbody></table>`; }); return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>body{font-family:Arial;padding:20px}table{width:100%;border-collapse:collapse;margin-bottom:20px}th{background:#0B2545;color:white;padding:8px}td{border:1px solid #ddd;padding:8px}</style></head><body><h2>حركة الصندوق: ${esc(selected.name)}</h2><p>الفترة: ${esc(from)} → ${esc(to)}</p>${logo ? `<img height="60" src="${esc(logo)}">` : ""}${tables}</body></html>`; };
  const exportCsvFile = () => { if (!selected) return Alert.alert("اختر صندوقًا", "اختر صندوقًا أولًا"); const h = ["التاريخ", "البيان", "المرجع", "الحساب المقابل", "النوع", "المبلغ", "العملة", "الرصيد"].map(cell).join(","); const b = movements.map(m => [new Date(m.created_at).toLocaleDateString("ar-EG"), m.desc, m.ref, m.account, m.debit > 0 ? "وارد" : "صادر", money(m.originalAmount), m.originalCurrency, money(m.balance)].map(cell).join(",")); exportCsv([h, ...b].join("\n"), `حركة-${selected.name}.csv`); };

  return <ScrollView contentContainerStyle={s.container} keyboardShouldPersistTaps="handled"><Pressable onPress={back}><Text style={[s.back, { color: colors.blue }]}>‹ {selected ? "العودة إلى القائمة" : "العودة إلى التقارير"}</Text></Pressable><ReportHeader title={selected ? `حركة: ${selected.name}` : "تقرير الصناديق"} subtitle={selected ? "الحركات والأرصدة حسب العملة" : "أرصدة الصناديق"} from={from} to={to} currencySymbol="" /><DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} /><ReportActions onRefresh={() => selected ? loadMovements(selected) : loadCashboxes()} onExportPdf={async () => { try { await printHtml(await pdf()); } catch (e) { Alert.alert("خطأ في الطباعة", String(e)); } }} onExportCsv={exportCsvFile} />{!selected ? <><ReportSummary items={[{ label: "عدد الصناديق", value: String(cashboxes.length) }, ...Object.entries(totalByCurrency).map(([currency, value]) => ({ label: `إجمالي السيولة ${currency}`, value: `${money(value)} ${currency}` }))]} /><Text style={[s.section, { color: colors.blue }]}>قائمة الصناديق</Text>{cashboxes.map(c => <Pressable key={c.id} style={[s.row, { backgroundColor: colors.surface, borderColor: colors.border }]} onPress={() => loadMovements(c)}><View style={s.info}><Text style={[s.name, { color: colors.text }]}>{c.name}</Text><Text style={{ color: colors.textMuted }}>{c.code} · {c.currency_code}</Text></View><Text style={[s.amount, { color: colors.blue }]}>{money(c.balance)} {c.currency_code}</Text></Pressable>)}</> : <><ReportSummary items={[{ label: "الأرصدة الافتتاحية", value: Object.entries(opening).map(([c, v]) => `${money(v)} ${c}`).join(" | ") || "0.00" }, { label: "عدد الحركات", value: String(movements.length) }]} />{Object.keys(byCurrency).map(c => <View key={c}><Text style={[s.section, { color: colors.blue }]}>العملة: {c}</Text><Text style={{ color: colors.textMuted, textAlign: "right", padding: 8 }}>الرصيد الافتتاحي: {money(opening[c])} {c}</Text>{byCurrency[c].map((m, i) => <View key={`${m.id || i}-${m.created_at}`} style={[s.row, { backgroundColor: colors.surface, borderColor: colors.border }]}><View style={s.info}><Text style={[s.name, { color: colors.text }]}>{m.desc}</Text><Text style={{ color: colors.textMuted }}>{m.ref || "بدون مرجع"} · {new Date(m.created_at).toLocaleDateString("ar-EG")}</Text><Text style={{ color: colors.textMuted, fontSize: 11 }}>{m.account}</Text></View><View><Text style={{ color: m.debit > 0 ? colors.success : colors.danger, fontWeight: "800" }}>{m.debit > 0 ? "+" : "−"}{money(m.originalAmount)} {c}</Text><Text style={{ color: colors.textMuted, fontSize: 11 }}>الرصيد: {money(m.balance)} {c}</Text></View></View>)}</View>)}</>}</ScrollView>;
}
const s = StyleSheet.create({ container: { padding: 10, paddingBottom: 40 }, back: { paddingVertical: 10, fontWeight: "700" }, section: { fontSize: 16, fontWeight: "800", marginTop: 16, marginBottom: 8 }, row: { borderWidth: 1, borderRadius: 10, padding: 12, flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }, info: { flex: 1, alignItems: "flex-end", paddingRight: 10 }, name: { fontWeight: "700", textAlign: "right" }, amount: { fontWeight: "800" } });
