import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/AutoGradient";
import { sqlite } from "../../db/local";
import ReportHeader from "./components/ReportHeader";
import ReportSummary from "./components/ReportSummary";
import DateRangePicker from "./components/DateRangePicker";
import ReportActions, { exportCsv, exportPdf } from "./components/ReportActions";
import { useTheme } from "../ThemeContext";
import {
  buildCsv,
  buildReportPdfHtml,
  dayStartMs,
  firstOfYearStr,
  fmt,
  fmtDate,
  localDateStr,
  nextDayStartMs,
  num,
} from "./reportUtils";

type CashboxRow = {
  id: string;
  code: string;
  name: string;
  cashbox_type: string;
  parent_id?: string | null;
  balance: number;
  currency_code: string;
  account_code: string;
};

type Move = {
  id: string;
  kind: string;
  ref: string;
  desc: string;
  party: string;
  note: string;
  counterpart: string;
  currency: string;
  inAmt: number;
  outAmt: number;
  balance: number;
  created_at: number;
};

export default function CashboxesReport({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme() as any;
  const [from, setFrom] = useState(firstOfYearStr());
  const [to, setTo] = useState(localDateStr());
  const [baseCode, setBaseCode] = useState("YER");
  const [rates, setRates] = useState<Record<string, number>>({ YER: 1 });
  const [cashboxes, setCashboxes] = useState<CashboxRow[]>([]);
  const [selected, setSelected] = useState<CashboxRow | null>(null);
  const [opening, setOpening] = useState<Record<string, number>>({});
  const [moves, setMoves] = useState<Move[]>([]);
  const [loading, setLoading] = useState(false);
  const reqIdRef = useRef(0);

  const loadCashboxes = async () => {
    setLoading(true);
    try {
      const curRows: any[] = await sqlite.getAllAsync("SELECT * FROM currencies");
      let curBase = "YER";
      const rateMap: Record<string, number> = { YER: 1 };
      (curRows || []).forEach((c) => {
        const code = String(c.code || "");
        if (!code) return;
        if (c.is_base) curBase = code;
        rateMap[code] = c.is_base ? 1 : num(c.rate_to_base ?? c.exchange_rate ?? c.rate, 1) || 1;
      });
      setBaseCode(curBase);
      setRates(rateMap);

      const rows: any[] = await sqlite.getAllAsync("SELECT * FROM cashboxes ORDER BY code");
      setCashboxes(
        (rows || []).map((r) => ({
          id: String(r.id),
          code: String(r.code || ""),
          name: String(r.name || ""),
          cashbox_type: String(r.cashbox_type || ""),
          parent_id: r.parent_id ?? null,
          balance: num(r.balance),
          currency_code: String(r.currency_code || curBase),
          account_code: String(r.account_code || ""),
        }))
      );
    } catch (e) {
      Alert.alert("تعذر تحميل الصناديق", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCashboxes();
  }, []);

  const parentIds = useMemo(() => {
    const s = new Set<string>();
    cashboxes.forEach((c) => {
      if (c.parent_id) s.add(String(c.parent_id));
    });
    return s;
  }, [cashboxes]);

  const leafCashboxes = useMemo(
    () => cashboxes.filter((c) => !parentIds.has(c.id) && c.cashbox_type !== "group" && c.cashbox_type !== "header"),
    [cashboxes, parentIds]
  );

  const listTotals = useMemo(() => {
    let baseTotal = 0;
    const byCur: Record<string, number> = {};
    for (const c of leafCashboxes) {
      byCur[c.currency_code] = num(byCur[c.currency_code]) + c.balance;
      const rate = c.currency_code === baseCode ? 1 : num(rates[c.currency_code], 1) || 1;
      baseTotal += c.balance * rate;
    }
    return { baseTotal, byCur };
  }, [leafCashboxes, baseCode, rates]);

  const loadMovements = async (box: CashboxRow) => {
    const rid = ++reqIdRef.current;
    setLoading(true);
    try {
      if (from > to) throw new Error("تاريخ البداية يجب أن يكون قبل تاريخ النهاية");
      const fallback = box.currency_code || baseCode || "YER";
      const start = dayStartMs(from);
      const end = nextDayStartMs(to);

      const jeOpenPromise = box.account_code
        ? sqlite.getAllAsync(
            `SELECT COALESCE(NULLIF(jl.currency_code,''), ?) currency_code,
                    COALESCE(SUM(
                      CASE WHEN COALESCE(jl.foreign_debit,0) > 0 OR COALESCE(jl.foreign_credit,0) > 0
                           THEN COALESCE(jl.foreign_debit,0) - COALESCE(jl.foreign_credit,0)
                           ELSE COALESCE(jl.debit,0) - COALESCE(jl.credit,0) END
                    ), 0) total
             FROM journal_lines jl
             JOIN journal_entries je ON je.id = jl.entry_id
             WHERE jl.account_code = ?
               AND (je.source_type IS NULL OR je.source_type = '' OR je.source_type = 'manual')
               AND je.created_at < ?
             GROUP BY COALESCE(NULLIF(jl.currency_code,''), ?)`,
            [fallback, box.account_code, start, fallback]
          )
        : Promise.resolve([]);

      const jeMovesPromise = box.account_code
        ? sqlite.getAllAsync(
            `SELECT jl.id, 'journal' kind, je.entry_no ref,
                    CASE WHEN COALESCE(jl.foreign_debit,0) > 0 OR COALESCE(jl.foreign_credit,0) > 0
                         THEN COALESCE(jl.foreign_debit,0) ELSE COALESCE(jl.debit,0) END line_debit,
                    CASE WHEN COALESCE(jl.foreign_debit,0) > 0 OR COALESCE(jl.foreign_credit,0) > 0
                         THEN COALESCE(jl.foreign_credit,0) ELSE COALESCE(jl.credit,0) END line_credit,
                    COALESCE(NULLIF(jl.line_desc,''), je.description, '') description,
                    COALESCE(NULLIF(jl.currency_code,''), ?) currency_code,
                    je.created_at, 'manual' source_type, je.id source_id
             FROM journal_lines jl
             JOIN journal_entries je ON je.id = jl.entry_id
             WHERE jl.account_code = ?
               AND (je.source_type IS NULL OR je.source_type = '' OR je.source_type = 'manual')
               AND je.created_at >= ? AND je.created_at < ?
             ORDER BY je.created_at, jl.id`,
            [fallback, box.account_code, start, end]
          )
        : Promise.resolve([]);

      const cpPromise = box.account_code
        ? sqlite.getAllAsync(
            `SELECT je.id entry_id, je.source_type, je.source_id, jl2.account_code, jl2.account_name
             FROM journal_entries je
             JOIN journal_lines jl1 ON jl1.entry_id = je.id AND jl1.account_code = ?
             JOIN journal_lines jl2 ON jl2.entry_id = je.id AND jl2.account_code <> ?
             WHERE je.created_at >= ? AND je.created_at < ?`,
            [box.account_code, box.account_code, start, end]
          )
        : Promise.resolve([]);

      const [
        vBefore,
        iBefore,
        srBefore,
        prBefore,
        tInBefore,
        tOutBefore,
        jBefore,
        vRows,
        iRows,
        srRows,
        prRows,
        tOutRows,
        tInRows,
        jRows,
        cpRows,
      ]: any[] = await Promise.all([
        sqlite.getAllAsync(
          `SELECT COALESCE(NULLIF(currency_code,''), ?) currency_code,
                  COALESCE(SUM(CASE WHEN voucher_type='receipt' THEN amount ELSE -amount END), 0) total
           FROM vouchers WHERE cashbox_id = ? AND created_at < ?
           GROUP BY COALESCE(NULLIF(currency_code,''), ?)`,
          [fallback, box.id, start, fallback]
        ),
        sqlite.getAllAsync(
          `SELECT COALESCE(NULLIF(currency_code,''), ?) currency_code,
                  COALESCE(SUM(
                    CASE WHEN invoice_type='sales'
                      THEN CASE WHEN payment_type='cash' THEN total ELSE COALESCE(paid_amount, 0) END
                      ELSE -(CASE WHEN payment_type='cash' THEN total ELSE COALESCE(paid_amount, 0) END)
                    END
                  ), 0) total
           FROM invoices
           WHERE cashbox_id = ?
             AND (payment_type = 'cash' OR COALESCE(paid_amount, 0) > 0)
             AND COALESCE(status,'posted') NOT IN ('cancelled','draft')
             AND created_at < ?
           GROUP BY COALESCE(NULLIF(currency_code,''), ?)`,
          [fallback, box.id, start, fallback]
        ),
        sqlite.getAllAsync(
          `SELECT COALESCE(NULLIF(currency_code,''), ?) currency_code, COALESCE(SUM(-total), 0) total
           FROM sales_returns WHERE cashbox_id = ? AND refund_type = 'cash' AND created_at < ?
           GROUP BY COALESCE(NULLIF(currency_code,''), ?)`,
          [fallback, box.id, start, fallback]
        ),
        sqlite.getAllAsync(
          `SELECT COALESCE(NULLIF(currency_code,''), ?) currency_code, COALESCE(SUM(total), 0) total
           FROM purchase_returns WHERE cashbox_id = ? AND refund_type = 'cash' AND created_at < ?
           GROUP BY COALESCE(NULLIF(currency_code,''), ?)`,
          [fallback, box.id, start, fallback]
        ),
        sqlite.getAllAsync(
          `SELECT COALESCE(NULLIF(to_currency,''), ?) currency_code,
                  COALESCE(SUM(amount * CASE WHEN from_currency = to_currency THEN 1 ELSE COALESCE(exchange_rate, 1) END), 0) total
           FROM account_transfers WHERE to_cashbox_id = ? AND created_at < ?
           GROUP BY COALESCE(NULLIF(to_currency,''), ?)`,
          [fallback, box.id, start, fallback]
        ),
        sqlite.getAllAsync(
          `SELECT COALESCE(NULLIF(from_currency,''), ?) currency_code, COALESCE(SUM(-amount), 0) total
           FROM account_transfers WHERE from_cashbox_id = ? AND created_at < ?
           GROUP BY COALESCE(NULLIF(from_currency,''), ?)`,
          [fallback, box.id, start, fallback]
        ),
        jeOpenPromise,
        sqlite.getAllAsync(
          `SELECT id, 'voucher' kind, voucher_no ref, amount, voucher_type, party_name, description, created_at,
                  COALESCE(NULLIF(currency_code,''), ?) currency_code, 'voucher' source_type, id source_id
           FROM vouchers WHERE cashbox_id = ? AND created_at >= ? AND created_at < ?`,
          [fallback, box.id, start, end]
        ),
        sqlite.getAllAsync(
          `SELECT id, 'invoice' kind, invoice_no ref,
                  CASE WHEN payment_type='cash' THEN total ELSE COALESCE(paid_amount, 0) END amount,
                  invoice_type, payment_type, party_name,
                  CASE WHEN payment_type <> 'cash' AND COALESCE(paid_amount, 0) > 0 THEN 'دفعة مقدمة على فاتورة آجلة' ELSE '' END description,
                  created_at,
                  COALESCE(NULLIF(currency_code,''), ?) currency_code,
                  CASE WHEN invoice_type='sales' THEN 'sales_invoice' ELSE 'purchase_invoice' END source_type, id source_id
           FROM invoices
           WHERE cashbox_id = ?
             AND (payment_type = 'cash' OR COALESCE(paid_amount, 0) > 0)
             AND COALESCE(status,'posted') NOT IN ('cancelled','draft')
             AND created_at >= ? AND created_at < ?`,
          [fallback, box.id, start, end]
        ),
        sqlite.getAllAsync(
          `SELECT id, 'sales_return' kind, return_no ref, total amount, customer_name party_name, '' description, created_at,
                  COALESCE(NULLIF(currency_code,''), ?) currency_code, 'sales_return' source_type, id source_id
           FROM sales_returns WHERE cashbox_id = ? AND refund_type = 'cash' AND created_at >= ? AND created_at < ?`,
          [fallback, box.id, start, end]
        ),
        sqlite.getAllAsync(
          `SELECT id, 'purchase_return' kind, return_no ref, total amount, supplier_name party_name, '' description, created_at,
                  COALESCE(NULLIF(currency_code,''), ?) currency_code, 'purchase_return' source_type, id source_id
           FROM purchase_returns WHERE cashbox_id = ? AND refund_type = 'cash' AND created_at >= ? AND created_at < ?`,
          [fallback, box.id, start, end]
        ),
        sqlite.getAllAsync(
          `SELECT id, 'transfer_out' kind, transfer_no ref, amount, to_account party_name, description, created_at,
                  COALESCE(NULLIF(from_currency,''), ?) currency_code, 'cashbox_transfer' source_type, id source_id
           FROM account_transfers WHERE from_cashbox_id = ? AND created_at >= ? AND created_at < ?`,
          [fallback, box.id, start, end]
        ),
        sqlite.getAllAsync(
          `SELECT id, 'transfer_in' kind, transfer_no ref,
                  amount * CASE WHEN from_currency = to_currency THEN 1 ELSE COALESCE(exchange_rate, 1) END amount,
                  from_account party_name, description, created_at,
                  COALESCE(NULLIF(to_currency,''), ?) currency_code, 'cashbox_transfer' source_type, id source_id
           FROM account_transfers WHERE to_cashbox_id = ? AND created_at >= ? AND created_at < ?`,
          [fallback, box.id, start, end]
        ),
        jeMovesPromise,
        cpPromise,
      ]);

      if (rid !== reqIdRef.current) return;

      const cpBySource: Record<string, string> = {};
      const cpByEntry: Record<string, string> = {};
      (cpRows || []).forEach((r: any) => {
        const label = `${r.account_code || ""} ${r.account_name || ""}`.trim();
        if (!label) return;
        if (r.source_type && r.source_id) {
          const k = `${r.source_type}:${r.source_id}`;
          if (!cpBySource[k]) cpBySource[k] = label;
        }
        if (r.entry_id && !cpByEntry[String(r.entry_id)]) {
          cpByEntry[String(r.entry_id)] = label;
        }
      });

      const openMap: Record<string, number> = { [fallback]: 0 };
      const addOpen = (arr: any[]) =>
        (arr || []).forEach((r) => {
          const c = String(r.currency_code || fallback);
          openMap[c] = num(openMap[c]) + num(r.total);
        });
      addOpen(vBefore);
      addOpen(iBefore);
      addOpen(srBefore);
      addOpen(prBefore);
      addOpen(tInBefore);
      addOpen(tOutBefore);
      addOpen(jBefore);

      const rawAll: any[] = [
        ...(vRows || []),
        ...(iRows || []),
        ...(srRows || []),
        ...(prRows || []),
        ...(tOutRows || []),
        ...(tInRows || []),
        ...(jRows || []),
      ].sort((a, b) => num(a.created_at) - num(b.created_at) || String(a.id).localeCompare(String(b.id)));

      const running: Record<string, number> = { ...openMap };
      const built: Move[] = rawAll.map((m) => {
        const cur = String(m.currency_code || fallback);
        if (!(cur in running)) running[cur] = 0;

        let inAmt = 0;
        let outAmt = 0;
        let desc = "";

        if (m.kind === "voucher") {
          if (m.voucher_type === "receipt") {
            inAmt = num(m.amount);
            desc = "سند قبض";
          } else {
            outAmt = num(m.amount);
            desc = "سند صرف";
          }
        } else if (m.kind === "invoice") {
          const isPartial = m.payment_type && m.payment_type !== "cash";
          if (m.invoice_type === "sales") {
            inAmt = num(m.amount);
            desc = isPartial ? "دفعة مقدمة (مبيعات)" : "مبيعات نقدية";
          } else {
            outAmt = num(m.amount);
            desc = isPartial ? "دفعة مقدمة (مشتريات)" : "مشتريات نقدية";
          }
        } else if (m.kind === "sales_return") {
          outAmt = num(m.amount);
          desc = "مرتجع مبيعات نقدي";
        } else if (m.kind === "purchase_return") {
          inAmt = num(m.amount);
          desc = "مرتجع مشتريات نقدي";
        } else if (m.kind === "transfer_in") {
          inAmt = num(m.amount);
          desc = "تحويل وارد";
        } else if (m.kind === "transfer_out") {
          outAmt = num(m.amount);
          desc = "تحويل صادر";
        } else if (m.kind === "journal") {
          inAmt = num(m.line_debit);
          outAmt = num(m.line_credit);
          desc = "قيد يومي يدوي";
        }

        running[cur] += inAmt - outAmt;
        const cp =
          m.kind === "journal"
            ? cpByEntry[String(m.source_id)] || "—"
            : cpBySource[`${m.source_type}:${m.source_id}`] || "—";

        return {
          id: String(m.id),
          kind: String(m.kind),
          ref: String(m.ref || ""),
          desc,
          party: String(m.party_name || ""),
          note: String(m.description || ""),
          counterpart: cp,
          currency: cur,
          inAmt,
          outAmt,
          balance: running[cur],
          created_at: num(m.created_at),
        };
      });

      setOpening(openMap);
      setMoves(built);
      setSelected(box);
    } catch (e) {
      Alert.alert("تعذر تحميل حركة الصندوق", String(e));
    } finally {
      if (rid === reqIdRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (selected) void loadMovements(selected);
  }, [from, to]);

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

  const moveTotals = useMemo(
    () =>
      Object.keys(grouped).map((currency) => {
        const openVal = num(opening[currency]);
        const inSum = grouped[currency].reduce((s, m) => s + m.inAmt, 0);
        const outSum = grouped[currency].reduce((s, m) => s + m.outAmt, 0);
        return { currency, openVal, inSum, outSum, closing: openVal + inSum - outSum };
      }),
    [grouped, opening]
  );

  const handleExportPdf = async () => {
    try {
      if (!selected) {
        const curKpis = Object.entries(listTotals.byCur).map(([cur, val]) => ({
          label: `إجمالي السيولة (${cur})`,
          value: `${fmt(val)} ${cur}`,
          tone: "default" as const,
        }));
        const html = await buildReportPdfHtml({
          title: "تقرير أرصدة الصناديق",
          subtitle: `عدد الصناديق النهائية: ${leafCashboxes.length}`,
          currencyText: baseCode,
          kpis: [
            { label: `إجمالي السيولة (${baseCode})`, value: `${fmt(listTotals.baseTotal)} ${baseCode}`, tone: "success" },
            ...curKpis,
          ],
          sections: [
            {
              title: "قائمة الصناديق",
              columns: [
                { label: "الرمز", align: "center" },
                { label: "اسم الصندوق" },
                { label: "النوع", align: "center" },
                { label: "العملة", align: "center" },
                { label: "الرصيد", align: "left" },
                { label: `المعادل (${baseCode})`, align: "left" },
              ],
              rows: leafCashboxes.map((c) => {
                const rate = c.currency_code === baseCode ? 1 : num(rates[c.currency_code], 1) || 1;
                return [c.code, c.name, c.cashbox_type || "صندوق", c.currency_code, fmt(c.balance), fmt(c.balance * rate)];
              }),
              footerRow: ["", "الإجمالي بالعملة الأساسية", "", "", "", fmt(listTotals.baseTotal)],
            },
          ],
        });
        await exportPdf(html, `تقرير-الصناديق-${localDateStr()}.pdf`);
        return;
      }

      const html = await buildReportPdfHtml({
        title: `كشف حركة الصندوق: ${selected.name}`,
        subtitle: `الرمز: ${selected.code}${selected.account_code ? ` · الحساب: ${selected.account_code}` : ""}`,
        periodText: `${from} إلى ${to}`,
        kpis: moveTotals.flatMap((t) => [
          { label: `الوارد (${t.currency})`, value: `${fmt(t.inSum)} ${t.currency}`, tone: "success" as const },
          { label: `الصادر (${t.currency})`, value: `${fmt(t.outSum)} ${t.currency}`, tone: "danger" as const },
          { label: `الختامي (${t.currency})`, value: `${fmt(t.closing)} ${t.currency}`, tone: "accent" as const },
        ]),
        sections: moveTotals.map((t) => ({
          title: `حركة الصندوق بالعملة: ${t.currency}`,
          subtitle: `الرصيد الافتتاحي: ${fmt(t.openVal)} ${t.currency}`,
          columns: [
            { label: "التاريخ", align: "center" },
            { label: "الحركة" },
            { label: "المرجع", align: "center" },
            { label: "الطرف / البيان" },
            { label: "الحساب المقابل" },
            { label: "وارد", align: "left" },
            { label: "صادر", align: "left" },
            { label: "الرصيد", align: "left" },
          ],
          rows: [
            [from, "رصيد افتتاحي", "—", "رصيد سابق", "—", "", "", fmt(t.openVal)],
            ...grouped[t.currency].map((m) => [
              fmtDate(m.created_at),
              m.desc,
              m.ref || "—",
              [m.party, m.note].filter(Boolean).join(" · ") || "—",
              m.counterpart,
              m.inAmt > 0 ? fmt(m.inAmt) : "",
              m.outAmt > 0 ? fmt(m.outAmt) : "",
              fmt(m.balance),
            ]),
          ],
          footerRow: ["", "الإجمالي", "", "", "", fmt(t.inSum), fmt(t.outSum), fmt(t.closing)],
        })),
      });
      await exportPdf(html, `حركة-صندوق-${selected.name}-${from}.pdf`);
    } catch (e) {
      Alert.alert("تعذر التصدير", String(e));
    }
  };

  const handleExportCsv = () => {
    if (!selected) {
      const content = buildCsv(
        ["الرمز", "اسم الصندوق", "النوع", "العملة", "الرصيد", `المعادل (${baseCode})`],
        leafCashboxes.map((c) => {
          const rate = c.currency_code === baseCode ? 1 : num(rates[c.currency_code], 1) || 1;
          return [c.code, c.name, c.cashbox_type, c.currency_code, fmt(c.balance), fmt(c.balance * rate)];
        })
      );
      void exportCsv(content, `تقرير-الصناديق-${localDateStr()}.csv`);
      return;
    }
    const rows: unknown[][] = [];
    moveTotals.forEach((t) => {
      rows.push([from, "رصيد افتتاحي", "", "", "", "", "", t.currency, fmt(t.openVal)]);
      grouped[t.currency].forEach((m) => {
        rows.push([fmtDate(m.created_at), m.desc, m.ref, m.party, m.note, m.counterpart, fmt(m.inAmt), fmt(m.outAmt), m.currency, fmt(m.balance)]);
      });
    });
    const content = buildCsv(["التاريخ", "نوع الحركة", "المرجع", "الطرف", "البيان", "الحساب المقابل", "وارد", "صادر", "العملة", "الرصيد"], rows);
    void exportCsv(content, `حركة-صندوق-${selected.name}-${from}.csv`);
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
          ‹ {selected ? "العودة إلى قائمة الصناديق" : "العودة إلى التقارير"}
        </Text>
      </Pressable>

      <ReportHeader
        title={selected ? `حركة الصندوق: ${selected.name}` : "تقرير الصناديق والسيولة"}
        subtitle={selected ? `${selected.code} · العملة الافتراضية: ${selected.currency_code}` : "اضغط على أي صندوق لاستعراض الوارد والصادر والقيود اليدوية"}
        from={selected ? from : undefined}
        to={selected ? to : undefined}
        currencySymbol={selected ? selected.currency_code : baseCode}
      />

      {selected ? <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} /> : null}

      <ReportActions
        loading={loading}
        onRefresh={() => (selected ? loadMovements(selected) : loadCashboxes())}
        onExportPdf={handleExportPdf}
        onExportCsv={handleExportCsv}
      />

      {!selected ? (
        <>
          <ReportSummary
            items={[
              { label: `إجمالي السيولة (${baseCode})`, value: `${fmt(listTotals.baseTotal)} ${baseCode}`, color: colors.success },
              { label: "عدد الصناديق", value: String(leafCashboxes.length), color: colors.blue },
              ...Object.entries(listTotals.byCur).map(([cur, val]) => ({
                label: `رصيد ${cur}`,
                value: `${fmt(val)} ${cur}`,
                color: val < 0 ? colors.danger : colors.text,
              })),
            ]}
          />

          <Text style={[styles.section, { color: colors.text }]}>الصناديق ({leafCashboxes.length})</Text>
          {leafCashboxes.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد صناديق مسجلة</Text>
          ) : (
            leafCashboxes.map((c) => (
              <Pressable
                key={c.id}
                onPress={() => loadMovements(c)}
                style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}
              >
                <View style={styles.rowRight}>
                  <Text style={[styles.name, { color: colors.text }]}>{c.name}</Text>
                  <Text style={[styles.meta, { color: colors.textMuted }]}>
                    {c.code}{c.account_code ? ` · حساب ${c.account_code}` : ""}
                  </Text>
                </View>
                <View style={styles.rowLeft}>
                  <Text style={[styles.amount, { color: c.balance < 0 ? colors.danger : colors.success }]}>
                    {fmt(c.balance)} {c.currency_code}
                  </Text>
                </View>
              </Pressable>
            ))
          )}
        </>
      ) : (
        <>
          <ReportSummary
            items={moveTotals.flatMap((t) => [
              { label: `إجمالي الوارد (${t.currency})`, value: `${fmt(t.inSum)} ${t.currency}`, color: colors.success },
              { label: `إجمالي الصادر (${t.currency})`, value: `${fmt(t.outSum)} ${t.currency}`, color: colors.danger },
              { label: `الرصيد الختامي (${t.currency})`, value: `${fmt(t.closing)} ${t.currency}`, color: colors.blue },
            ])}
          />

          {moveTotals.map((t) => (
            <View key={t.currency} style={styles.currencyBlock}>
              <View style={[styles.curHeader, { backgroundColor: colors.isDark ? "#1E293B" : "#EFF6FF", borderColor: colors.border }]}>
                <Text style={[styles.curTitle, { color: colors.blue }]}>العملة: {t.currency}</Text>
                <Text style={[styles.curStats, { color: colors.textMuted }]}>
                  افتتاحي: {fmt(t.openVal)} · وارد: {fmt(t.inSum)} · صادر: {fmt(t.outSum)} · ختامي: {fmt(t.closing)}
                </Text>
              </View>

              {grouped[t.currency].length === 0 ? (
                <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد حركات خلال هذه الفترة</Text>
              ) : (
                grouped[t.currency].map((m) => {
                  const isIn = m.inAmt >= m.outAmt;
                  const amt = isIn ? m.inAmt : m.outAmt;
                  return (
                    <View key={`${m.kind}-${m.id}`} style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                      <View style={styles.rowRight}>
                        <View style={styles.titleLine}>
                          <Text style={[styles.name, { color: colors.text }]}>{m.desc}</Text>
                          <View style={[styles.badge, { backgroundColor: isIn ? "#DCFCE7" : "#FEE2E2" }]}>
                            <Text style={[styles.badgeText, { color: isIn ? "#059669" : "#DC2626" }]}>
                              {isIn ? "وارد" : "صادر"}
                            </Text>
                          </View>
                        </View>
                        <Text style={[styles.meta, { color: colors.textMuted }]}>
                          {m.ref || "—"} · {fmtDate(m.created_at)}
                        </Text>
                        {m.party || m.note ? (
                          <Text style={[styles.meta, { color: colors.textMuted }]} numberOfLines={2}>
                            {[m.party, m.note].filter(Boolean).join(" · ")}
                          </Text>
                        ) : null}
                        {m.counterpart !== "—" ? (
                          <Text style={[styles.cpText, { color: colors.blue }]}>المقابل: {m.counterpart}</Text>
                        ) : null}
                      </View>
                      <View style={styles.rowLeft}>
                        <Text style={[styles.amount, { color: isIn ? colors.success : colors.danger }]}>
                          {isIn ? "+" : "−"}{fmt(amt)} {m.currency}
                        </Text>
                        <Text style={[styles.subAmount, { color: colors.textMuted }]}>الرصيد: {fmt(m.balance)}</Text>
                      </View>
                    </View>
                  );
                })
              )}
            </View>
          ))}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 8, paddingTop: 12, paddingBottom: 40 },
  backWrap: { paddingVertical: 8, alignSelf: "flex-end" },
  back: { fontWeight: "700", fontSize: 13 },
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
  meta: { fontSize: 11, marginTop: 2, textAlign: "right" },
  cpText: { fontSize: 10, fontWeight: "700", marginTop: 3, textAlign: "right" },
  badge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5 },
  badgeText: { fontSize: 10, fontWeight: "800" },
  amount: { fontWeight: "800", fontSize: 14, textAlign: "left" },
  subAmount: { fontSize: 11, fontWeight: "600", marginTop: 2, textAlign: "left" },
});
