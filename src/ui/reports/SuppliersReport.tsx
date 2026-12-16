import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "../components/AutoGradient";
import { sqlite } from "../../db/local";
import ReportHeader from "./components/ReportHeader";
import ReportSummary from "./components/ReportSummary";
import DateRangePicker from "./components/DateRangePicker";
import ReportActions, { exportCsv, exportPdf } from "./components/ReportActions";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useTheme } from "../ThemeContext";
import { sendStatementSummaryViaWhatsApp } from "../../utils/whatsapp";
import { computeAllPartyCurrencyBalances } from "../../utils/partyBalances";
import {
  buildCsv,
  buildReportPdfHtml,
  dayEndMs,
  dayStartMs,
  firstOfYearStr,
  fmt,
  fmtDate,
  localDateStr,
  num,
} from "./reportUtils";

type SupplierRow = {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  balance: number;
  balance_yer: number;
  balance_sar: number;
};

type Move = {
  id: string;
  kind: "invoice" | "voucher" | "purchase_return" | "journal";
  ref: string;
  note: string;
  currency: string;
  created_at: number;
  debit: number;
  credit: number;
  balance: number;
  desc: string;
};

export default function SuppliersReport({ onBack, initialSupplierId, targetNonce }: { onBack: () => void; initialSupplierId?: string | null; targetNonce?: number }) {
  const { colors } = useTheme() as any;
  const [from, setFrom] = useState(firstOfYearStr());
  const [to, setTo] = useState(localDateStr());
  const [baseCode, setBaseCode] = useState("YER");
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [dynBalances, setDynBalances] = useState<Record<string, Record<string, number>>>({});
  const [dynCurrencies, setDynCurrencies] = useState<string[]>(["YER", "SAR"]);
  const [selected, setSelected] = useState<SupplierRow | null>(null);
  const [moves, setMoves] = useState<Move[]>([]);
  const [opening, setOpening] = useState<Record<string, number>>({});
  const [balanceFilter, setBalanceFilter] = useState<"all" | "positive" | "negative">("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const reqIdRef = useRef(0);

  const loadSuppliers = async () => {
    setLoading(true);
    try {
      const [rows, curSummary]: any[] = await Promise.all([
        sqlite.getAllAsync(
          "SELECT id, code, name, phone, COALESCE(balance,0) balance, COALESCE(balance_yer,0) balance_yer, COALESCE(balance_sar,0) balance_sar FROM suppliers ORDER BY name"
        ),
        computeAllPartyCurrencyBalances("supplier"),
      ]);
      setBaseCode(curSummary.baseCode);
      setDynBalances(curSummary.byParty);
      setDynCurrencies(curSummary.currencies.length ? curSummary.currencies : [curSummary.baseCode]);
      setSuppliers((rows || []) as SupplierRow[]);
    } catch (e) {
      Alert.alert("تعذر التحميل", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSuppliers();
  }, []);

  useEffect(() => {
    if (!initialSupplierId) return;
    (async () => {
      try {
        const row: any = await sqlite.getFirstAsync(
          "SELECT id, code, name, phone, COALESCE(balance,0) balance, COALESCE(balance_yer,0) balance_yer, COALESCE(balance_sar,0) balance_sar FROM suppliers WHERE id = ?",
          [initialSupplierId]
        );
        if (row) void loadStatement(row as SupplierRow);
      } catch {}
    })();
  }, [initialSupplierId, targetNonce]);

  const loadStatement = async (supplier: SupplierRow) => {
    const rid = ++reqIdRef.current;
    setLoading(true);
    try {
      if (from > to) throw new Error("تاريخ البداية يجب أن يكون قبل تاريخ النهاية");
      const base: any = await sqlite.getFirstAsync("SELECT code FROM currencies WHERE is_base = 1 LIMIT 1");
      const curBase = String(base?.code || baseCode || "YER");
      setBaseCode(curBase);

      const s = dayStartMs(from);
      const e = dayEndMs(to);

      const [invBefore, vouBefore, retBefore, jeBefore, inv, vou, ret, je]: any[] = await Promise.all([
        sqlite.getAllAsync(
          `SELECT COALESCE(NULLIF(currency_code,''), ?) currency,
                  COALESCE(SUM(CASE WHEN total - COALESCE(paid_amount, 0) > 0 THEN total - COALESCE(paid_amount, 0) ELSE 0 END), 0) amount
           FROM invoices
           WHERE party_id = ? AND invoice_type = 'purchase'
             AND COALESCE(payment_type, 'credit') <> 'cash'
             AND COALESCE(status, 'posted') NOT IN ('cancelled', 'draft')
             AND created_at < ?
           GROUP BY COALESCE(NULLIF(currency_code,''), ?)`,
          [curBase, supplier.id, s, curBase]
        ),
        sqlite.getAllAsync(
          `SELECT COALESCE(NULLIF(party_currency_code,''), NULLIF(currency_code,''), ?) currency,
                  COALESCE(SUM(CASE WHEN voucher_type = 'payment' THEN -COALESCE(party_amount, amount) ELSE COALESCE(party_amount, amount) END), 0) amount
           FROM vouchers
           WHERE party_type = 'supplier' AND party_id = ? AND created_at < ?
           GROUP BY COALESCE(NULLIF(party_currency_code,''), NULLIF(currency_code,''), ?)`,
          [curBase, supplier.id, s, curBase]
        ),
        sqlite.getAllAsync(
          `SELECT COALESCE(NULLIF(currency_code,''), ?) currency, COALESCE(SUM(-total), 0) amount
           FROM purchase_returns
           WHERE supplier_id = ? AND COALESCE(refund_type, 'credit') <> 'cash' AND created_at < ?
           GROUP BY COALESCE(NULLIF(currency_code,''), ?)`,
          [curBase, supplier.id, s, curBase]
        ),
        sqlite.getAllAsync(
          `SELECT COALESCE(NULLIF(jl.currency_code,''), ?) currency,
                  COALESCE(SUM(
                    CASE WHEN COALESCE(jl.foreign_debit,0) > 0 OR COALESCE(jl.foreign_credit,0) > 0
                         THEN COALESCE(jl.foreign_credit,0) - COALESCE(jl.foreign_debit,0)
                         ELSE COALESCE(jl.credit,0) - COALESCE(jl.debit,0) END
                  ), 0) amount
           FROM journal_lines jl
           JOIN journal_entries je ON je.id = jl.entry_id
           WHERE jl.party_type = 'supplier' AND jl.party_id = ?
             AND (je.source_type IS NULL OR je.source_type = '' OR je.source_type = 'manual')
             AND je.created_at < ?
           GROUP BY COALESCE(NULLIF(jl.currency_code,''), ?)`,
          [curBase, supplier.id, s, curBase]
        ),
        sqlite.getAllAsync(
          `SELECT id, 'invoice' kind, invoice_no ref,
                  CASE WHEN total - COALESCE(paid_amount, 0) > 0 THEN total - COALESCE(paid_amount, 0) ELSE 0 END amount,
                  CASE WHEN COALESCE(paid_amount, 0) > 0 THEN ('إجمالي ' || printf('%.2f', total) || ' · دفعة مقدمة ' || printf('%.2f', paid_amount)) ELSE '' END note,
                  COALESCE(NULLIF(currency_code,''), ?) currency, created_at
           FROM invoices
           WHERE party_id = ? AND invoice_type = 'purchase'
             AND COALESCE(payment_type, 'credit') <> 'cash'
             AND COALESCE(status, 'posted') NOT IN ('cancelled', 'draft')
             AND created_at >= ? AND created_at <= ?`,
          [curBase, supplier.id, s, e]
        ),
        sqlite.getAllAsync(
          `SELECT id, 'voucher' kind, voucher_no ref, COALESCE(party_amount, amount) amount,
                  COALESCE(description, '') note,
                  COALESCE(NULLIF(party_currency_code,''), NULLIF(currency_code,''), ?) currency,
                  voucher_type, created_at
           FROM vouchers
           WHERE party_type = 'supplier' AND party_id = ?
             AND created_at >= ? AND created_at <= ?`,
          [curBase, supplier.id, s, e]
        ),
        sqlite.getAllAsync(
          `SELECT id, 'purchase_return' kind, return_no ref, total amount, '' note,
                  COALESCE(NULLIF(currency_code,''), ?) currency, created_at
           FROM purchase_returns
           WHERE supplier_id = ? AND COALESCE(refund_type, 'credit') <> 'cash'
             AND created_at >= ? AND created_at <= ?`,
          [curBase, supplier.id, s, e]
        ),
        sqlite.getAllAsync(
          `SELECT jl.id, 'journal' kind, je.entry_no ref,
                  COALESCE(NULLIF(jl.line_desc,''), je.description, '') note,
                  COALESCE(NULLIF(jl.currency_code,''), ?) currency,
                  CASE WHEN COALESCE(jl.foreign_debit,0) > 0 OR COALESCE(jl.foreign_credit,0) > 0
                       THEN COALESCE(jl.foreign_debit,0) ELSE COALESCE(jl.debit,0) END line_debit,
                  CASE WHEN COALESCE(jl.foreign_debit,0) > 0 OR COALESCE(jl.foreign_credit,0) > 0
                       THEN COALESCE(jl.foreign_credit,0) ELSE COALESCE(jl.credit,0) END line_credit,
                  je.created_at
           FROM journal_lines jl
           JOIN journal_entries je ON je.id = jl.entry_id
           WHERE jl.party_type = 'supplier' AND jl.party_id = ?
             AND (je.source_type IS NULL OR je.source_type = '' OR je.source_type = 'manual')
             AND je.created_at >= ? AND je.created_at <= ?`,
          [curBase, supplier.id, s, e]
        ),
      ]);

      if (rid !== reqIdRef.current) return;

      const openingMap: Record<string, number> = {};
      const addOpen = (rows: any[]) =>
        (rows || []).forEach((r) => {
          const c = String(r.currency || curBase);
          const val = num(r.amount);
          if (Math.abs(val) > 0.0001 || c in openingMap) {
            openingMap[c] = num(openingMap[c]) + val;
          }
        });
      addOpen(invBefore);
      addOpen(vouBefore);
      addOpen(retBefore);
      addOpen(jeBefore);

      const all: any[] = [...(inv || []), ...(vou || []), ...(ret || []), ...(je || [])].sort(
        (a, b) => num(a.created_at) - num(b.created_at) || String(a.id).localeCompare(String(b.id))
      );

      const running: Record<string, number> = { ...openingMap };
      const result: Move[] = all.map((m) => {
        const c = String(m.currency || curBase);
        if (!(c in running)) running[c] = 0;
        let debit = 0;
        let credit = 0;
        let desc = "";

        if (m.kind === "invoice") {
          credit = num(m.amount);
          desc = "فاتورة مشتريات آجلة";
        } else if (m.kind === "purchase_return") {
          debit = num(m.amount);
          desc = "مرتجع مشتريات آجل";
        } else if (m.kind === "journal") {
          debit = num(m.line_debit);
          credit = num(m.line_credit);
          desc = "قيد يومي يدوي";
        } else if (m.voucher_type === "payment") {
          debit = num(m.amount);
          desc = "سند دفع للمورد";
        } else {
          credit = num(m.amount);
          desc = "سند قبض من المورد";
        }

        running[c] += credit - debit;
        return {
          id: String(m.id),
          kind: m.kind,
          ref: String(m.ref || ""),
          note: String(m.note || ""),
          currency: c,
          created_at: num(m.created_at),
          debit,
          credit,
          balance: running[c],
          desc,
        };
      });

      setOpening(openingMap);
      setMoves(result);
      setSelected(supplier);
    } catch (e) {
      Alert.alert("تعذر تحميل كشف المورد", String(e));
    } finally {
      if (rid === reqIdRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (selected) void loadStatement(selected);
  }, [from, to]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => {
      const b = num(s.balance);
      const bY = num(s.balance_yer);
      const bS = num(s.balance_sar);
      const matchBal =
        balanceFilter === "positive"
          ? b > 0.005 || bY > 0.005 || bS > 0.005
          : balanceFilter === "negative"
          ? b < -0.005 || bY < -0.005 || bS < -0.005
          : true;
      const matchQ = !q || `${s.name} ${s.code} ${s.phone || ""}`.toLowerCase().includes(q);
      return matchBal && matchQ;
    });
  }, [suppliers, balanceFilter, search]);

  const listTotals = useMemo(() => {
    const byCur: Record<string, number> = {};
    for (const cur of dynCurrencies) byCur[cur] = 0;
    let base = 0;
    for (const s of filtered) {
      const m = dynBalances[s.id];
      if (m && Object.keys(m).length > 0) {
        for (const [cur, val] of Object.entries(m)) {
          byCur[cur] = num(byCur[cur]) + num(val);
        }
      } else {
        byCur["YER"] = num(byCur["YER"]) + num(s.balance_yer);
        if (Math.abs(num(s.balance_sar)) >= 0.005) byCur["SAR"] = num(byCur["SAR"]) + num(s.balance_sar);
      }
      base += num(s.balance);
    }
    return { yer: num(byCur["YER"]), sar: num(byCur["SAR"]), byCur, base };
  }, [filtered, dynBalances, dynCurrencies]);

  const grouped = useMemo(() => {
    const g: Record<string, Move[]> = {};
    Object.keys(opening).forEach((c) => {
      g[c] = [];
    });
    moves.forEach((m) => {
      if (!g[m.currency]) g[m.currency] = [];
      g[m.currency].push(m);
    });
    return g;
  }, [opening, moves]);

  const totals = useMemo(
    () =>
      Object.keys(grouped).map((currency) => {
        const openVal = num(opening[currency]);
        const debit = grouped[currency].reduce((a, m) => a + m.debit, 0);
        const credit = grouped[currency].reduce((a, m) => a + m.credit, 0);
        return { currency, openVal, debit, credit, closing: openVal + credit - debit };
      }),
    [grouped, opening]
  );

  const handleExportPdf = async () => {
    try {
      if (!selected) {
        const html = await buildReportPdfHtml({
          title: "تقرير أرصدة الموردين",
          subtitle: `عدد الموردين: ${filtered.length}`,
          currencyText: baseCode,
          kpis: [
            { label: "عدد الموردين", value: String(filtered.length) },
            ...dynCurrencies.slice(0, 2).map((cur) => ({
              label: `إجمالي أرصدة ${cur}`,
              value: `${fmt(listTotals.byCur[cur])} ${cur}`,
            })),
            { label: `الإجمالي بالأساسية (${baseCode})`, value: `${fmt(listTotals.base)} ${baseCode}`, tone: "accent" as const },
          ],
          sections: [
            {
              title: "قائمة الموردين",
              columns: [
                { label: "الرمز", align: "center" as const },
                { label: "اسم المورد" },
                { label: "الهاتف", align: "center" as const },
                ...dynCurrencies.map((cur) => ({ label: `رصيد ${cur}`, align: "left" as const })),
                { label: `المعادل (${baseCode})`, align: "left" as const },
              ],
              rows: filtered.map((s) => {
                const m = dynBalances[s.id];
                return [
                  s.code,
                  s.name,
                  s.phone || "—",
                  ...dynCurrencies.map((cur) =>
                    fmt(m && Object.keys(m).length > 0 ? m[cur] : cur === "SAR" ? s.balance_sar : cur === "YER" ? s.balance_yer : 0)
                  ),
                  fmt(s.balance),
                ];
              }),
              footerRow: ["", "الإجمالي", "", ...dynCurrencies.map((cur) => fmt(listTotals.byCur[cur])), fmt(listTotals.base)],
            },
          ],
        });
        await exportPdf(html, `أرصدة-الموردين-${localDateStr()}.pdf`);
        return;
      }

      const html = await buildReportPdfHtml({
        title: `كشف حساب المورد: ${selected.name}`,
        subtitle: `الرمز: ${selected.code}${selected.phone ? ` · الهاتف: ${selected.phone}` : ""}`,
        periodText: `${from} إلى ${to}`,
        kpis: totals.map((t) => ({
          label: `الرصيد الختامي (${t.currency})`,
          value: `${fmt(t.closing)} ${t.currency}`,
          tone: t.closing > 0 ? "danger" : t.closing < 0 ? "success" : "default",
        })),
        sections: totals.map((t) => ({
          title: `حركات العملة: ${t.currency}`,
          subtitle: `الرصيد الافتتاحي: ${fmt(t.openVal)} ${t.currency}`,
          columns: [
            { label: "التاريخ", align: "center" },
            { label: "نوع الحركة" },
            { label: "المرجع", align: "center" },
            { label: "البيان" },
            { label: "مدين", align: "left" },
            { label: "دائن", align: "left" },
            { label: "الرصيد", align: "left" },
          ],
          rows: [
            [from, "رصيد افتتاحي", "—", "رصيد سابق للفترة", "", "", fmt(t.openVal)],
            ...grouped[t.currency].map((m) => [
              fmtDate(m.created_at),
              m.desc,
              m.ref || "—",
              m.note || "—",
              m.debit > 0 ? fmt(m.debit) : "",
              m.credit > 0 ? fmt(m.credit) : "",
              fmt(m.balance),
            ]),
          ],
          footerRow: ["", "الإجمالي", "", "", fmt(t.debit), fmt(t.credit), fmt(t.closing)],
        })),
      });
      await exportPdf(html, `كشف-مورد-${selected.name}-${from}.pdf`);
    } catch (e) {
      Alert.alert("تعذر التصدير", String(e));
    }
  };

  const handleExportCsv = () => {
    if (!selected) {
      const content = buildCsv(
        ["الرمز", "الاسم", "الهاتف", ...dynCurrencies.map((cur) => `رصيد ${cur}`), `الرصيد بالأساسية (${baseCode})`],
        filtered.map((s) => {
          const m = dynBalances[s.id];
          return [
            s.code,
            s.name,
            s.phone || "",
            ...dynCurrencies.map((cur) =>
              fmt(m && Object.keys(m).length > 0 ? m[cur] : cur === "SAR" ? s.balance_sar : cur === "YER" ? s.balance_yer : 0)
            ),
            fmt(s.balance),
          ];
        })
      );
      void exportCsv(content, `أرصدة-الموردين-${localDateStr()}.csv`);
      return;
    }
    const rows: unknown[][] = [];
    totals.forEach((t) => {
      rows.push([from, "رصيد افتتاحي", "", "", "", "", t.currency, fmt(t.openVal)]);
      grouped[t.currency].forEach((m) => {
        rows.push([fmtDate(m.created_at), m.desc, m.ref, m.note, fmt(m.debit), fmt(m.credit), m.currency, fmt(m.balance)]);
      });
    });
    const content = buildCsv(["التاريخ", "نوع الحركة", "المرجع", "البيان", "مدين", "دائن", "العملة", "الرصيد"], rows);
    void exportCsv(content, `كشف-مورد-${selected.name}-${from}.csv`);
  };

  const back = () => {
    if (selected) {
      setSelected(null);
      setMoves([]);
      setOpening({});
    } else {
      onBack();
    }
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.container}>
      <Pressable onPress={back} style={styles.backWrap}>
        <Text style={[styles.back, { color: colors.blue }]}>
          ‹ {selected ? "العودة إلى قائمة الموردين" : "العودة إلى التقارير"}
        </Text>
      </Pressable>

      <ReportHeader
        title={selected ? `كشف حساب المورد: ${selected.name}` : "تقرير أرصدة الموردين"}
        subtitle={selected ? `${selected.code}${selected.phone ? ` · ${selected.phone}` : ""}` : "اضغط على أي مورد لعرض كشف الحساب التفصيلي شامل القيود اليدوية"}
        from={selected ? from : undefined}
        to={selected ? to : undefined}
        currencySymbol={selected ? undefined : baseCode}
      />

      {selected ? <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} /> : null}

      {!selected ? (
        <>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="ابحث بالاسم أو الرمز أو الهاتف..."
            placeholderTextColor={colors.textMuted}
            textAlign="right"
            style={[styles.searchInput, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
          />
          <View style={styles.filters}>
            {(
              [
                ["all", "الكل"],
                ["positive", "لهم رصيد (دائنون)"],
                ["negative", "عليهم رصيد (مدينون)"],
              ] as const
            ).map(([k, label]) => (
              <Pressable
                key={k}
                onPress={() => setBalanceFilter(k)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: balanceFilter === k ? colors.blue : colors.surface,
                    borderColor: balanceFilter === k ? colors.blue : colors.border,
                  },
                ]}
              >
                <Text style={{ color: balanceFilter === k ? "#FFFFFF" : colors.text, fontSize: 12, fontWeight: "700" }}>
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}

      <ReportActions
        loading={loading}
        onRefresh={() => (selected ? loadStatement(selected) : loadSuppliers())}
        onExportPdf={handleExportPdf}
        onExportCsv={handleExportCsv}
      />

      {!selected ? (
        <>
          <ReportSummary
            items={[
              { label: "عدد الموردين", value: String(filtered.length), color: colors.blue },
              ...dynCurrencies.map((cur) => ({
                label: `إجمالي ${cur}`,
                value: `${fmt(listTotals.byCur[cur])} ${cur}`,
                color: colors.text,
              })),
              { label: `المعادل (${baseCode})`, value: `${fmt(listTotals.base)} ${baseCode}`, color: "#F97316" },
            ]}
          />
          <Text style={[styles.section, { color: colors.text }]}>قائمة الموردين ({filtered.length})</Text>
          {filtered.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد سجلات مطابقة</Text>
          ) : (
            filtered.map((s) => {
              const m = dynBalances[s.id] || {};
              const dynEntries = Object.entries(m).filter(([, v]) => Math.abs(num(v)) >= 0.005);
              const showFallback = dynEntries.length === 0 && Math.abs(num(s.balance_yer)) < 0.005 && Math.abs(num(s.balance_sar)) < 0.005 && Math.abs(num(s.balance)) >= 0.005;
              return (
                <Pressable
                  key={s.id}
                  onPress={() => loadStatement(s)}
                  style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}
                >
                  <View style={styles.rowRight}>
                    <Text style={[styles.name, { color: colors.text }]}>{s.name}</Text>
                    <Text style={[styles.meta, { color: colors.textMuted }]}>
                      {s.code} · {s.phone || "—"}
                    </Text>
                  </View>
                  <View style={styles.rowLeft}>
                    {dynEntries.length > 0 ? (
                      dynEntries.map(([cur, val], idx) => (
                        <Text
                          key={cur}
                          style={[
                            idx === 0 ? styles.amount : styles.subAmount,
                            { color: num(val) > 0 ? colors.danger : num(val) < 0 ? colors.success : colors.textMuted },
                          ]}
                        >
                          {fmt(val)} {cur}
                        </Text>
                      ))
                    ) : showFallback ? (
                      <Text style={[styles.amount, { color: num(s.balance) > 0 ? colors.danger : colors.success }]}>
                        {fmt(s.balance)} {baseCode}
                      </Text>
                    ) : (
                      <>
                        <Text style={[styles.amount, { color: num(s.balance_yer) > 0 ? colors.danger : num(s.balance_yer) < 0 ? colors.success : colors.textMuted }]}>
                          {fmt(s.balance_yer)} YER
                        </Text>
                        {Math.abs(num(s.balance_sar)) >= 0.005 ? (
                          <Text style={[styles.subAmount, { color: num(s.balance_sar) > 0 ? colors.danger : colors.success }]}>
                            {fmt(s.balance_sar)} SAR
                          </Text>
                        ) : null}
                      </>
                    )}
                  </View>
                </Pressable>
              );
            })
          )}
        </>
      ) : (
        <>
          <Pressable
            onPress={() =>
              void sendStatementSummaryViaWhatsApp({
                kind: "supplier",
                name: selected.name,
                phone: selected.phone,
                from,
                to,
                totals,
              })
            }
            style={{
              flexDirection: "row-reverse",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              backgroundColor: colors.isDark ? "#064E3B" : "#DCFCE7",
              borderWidth: 1,
              borderColor: colors.isDark ? "#059669" : "#86EFAC",
              borderRadius: 10,
              paddingVertical: 9,
              marginBottom: 8,
            }}
          >
            <MaterialCommunityIcons name="whatsapp" size={18} color={colors.isDark ? "#4ADE80" : "#15803D"} />
            <Text style={{ fontSize: 13, fontWeight: "800", color: colors.isDark ? "#4ADE80" : "#15803D" }}>
              إرسال ملخص الكشف عبر واتساب
            </Text>
          </Pressable>
          <ReportSummary
            items={
              totals.length > 0
                ? totals.map((t) => ({
                    label: `الرصيد الختامي (${t.currency})`,
                    value: `${fmt(t.closing)} ${t.currency}`,
                    color: t.closing > 0 ? colors.danger : t.closing < 0 ? colors.success : colors.blue,
                  }))
                : [{ label: "الرصيد الختامي", value: `0.00 ${baseCode}`, color: colors.textMuted }]
            }
          />
          {totals.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد حركات أو أرصدة لهذا المورد في هذه الفترة</Text>
          ) : (
            totals.map((t) => (
              <View key={t.currency} style={styles.currencyBlock}>
                <View style={[styles.curHeader, { backgroundColor: colors.isDark ? "#1E293B" : "#EFF6FF", borderColor: colors.border }]}>
                  <Text style={[styles.curTitle, { color: colors.blue }]}>العملة: {t.currency}</Text>
                  <Text style={[styles.curStats, { color: colors.textMuted }]}>
                    افتتاحي: {fmt(t.openVal)} · دائن: {fmt(t.credit)} · مدين: {fmt(t.debit)} · ختامي: {fmt(t.closing)}
                  </Text>
                </View>

                {grouped[t.currency].length === 0 ? (
                  <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد حركات خلال الفترة المحددة</Text>
                ) : (
                  grouped[t.currency].map((m) => {
                    const isCredit = m.credit >= m.debit;
                    const displayAmt = isCredit ? m.credit : m.debit;
                    return (
                      <View key={`${m.kind}-${m.id}`} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                        <View style={styles.rowRight}>
                          <View style={styles.titleLine}>
                            <Text style={[styles.name, { color: colors.text }]}>{m.desc}</Text>
                            <View
                              style={[
                                styles.badge,
                                { backgroundColor: isCredit ? "#FEE2E2" : "#DCFCE7" },
                              ]}
                            >
                              <Text style={[styles.badgeText, { color: isCredit ? "#DC2626" : "#059669" }]}>
                                {isCredit ? "دائن" : "مدين"}
                              </Text>
                            </View>
                          </View>
                          <Text style={[styles.meta, { color: colors.textMuted }]}>
                            {m.ref || "بدون مرجع"} · {fmtDate(m.created_at)}
                          </Text>
                          {m.note ? (
                            <Text style={[styles.noteText, { color: colors.textMuted }]} numberOfLines={2}>
                              {m.note}
                            </Text>
                          ) : null}
                        </View>
                        <View style={styles.rowLeft}>
                          <Text style={[styles.amount, { color: isCredit ? colors.danger : colors.success }]}>
                            {isCredit ? "+" : "−"}{fmt(displayAmt)} {m.currency}
                          </Text>
                          <Text style={[styles.subAmount, { color: colors.textMuted }]}>
                            الرصيد: {fmt(m.balance)}
                          </Text>
                        </View>
                      </View>
                    );
                  })
                )}
              </View>
            ))
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 8, paddingTop: 12, paddingBottom: 40 },
  backWrap: { paddingVertical: 8, alignSelf: "flex-end" },
  back: { fontWeight: "700", fontSize: 13 },
  searchInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 13, marginBottom: 8 },
  filters: { flexDirection: "row-reverse", gap: 6, flexWrap: "wrap", marginBottom: 4 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderWidth: 1, borderRadius: 8 },
  section: { fontSize: 15, fontFamily: "CodecBold", marginTop: 10, marginBottom: 8, textAlign: "right", width: "100%" },
  empty: { textAlign: "center", fontSize: 12, paddingVertical: 16 },
  currencyBlock: { marginTop: 10 },
  curHeader: { borderWidth: 1, borderRadius: 10, padding: 10, marginBottom: 8, alignItems: "flex-end" },
  curTitle: { fontSize: 14, fontFamily: "CodecBold", textAlign: "right" },
  curStats: { fontSize: 11, marginTop: 3, textAlign: "right" },
  row: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    flexDirection: "row-reverse",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
    gap: 10,
  },
  rowRight: { flex: 1, alignItems: "flex-end" },
  rowLeft: { alignItems: "flex-start" },
  titleLine: { flexDirection: "row-reverse", alignItems: "center", gap: 6 },
  name: { fontWeight: "700", fontSize: 14, textAlign: "right" },
  meta: { fontSize: 11, marginTop: 3, textAlign: "right" },
  noteText: { fontSize: 11, marginTop: 2, textAlign: "right" },
  badge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5 },
  badgeText: { fontSize: 10, fontWeight: "800" },
  amount: { fontWeight: "800", fontSize: 14, textAlign: "left" },
  subAmount: { fontSize: 11, fontWeight: "600", marginTop: 2, textAlign: "left" },
});
