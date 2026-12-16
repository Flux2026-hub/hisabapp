import { sqlite } from "../db/local";

export type PartyCurrencySummary = {
  byParty: Record<string, Record<string, number>>;
  baseByParty: Record<string, number>;
  currencies: string[];
  baseCode: string;
  rates: Record<string, number>;
};

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * حساب أرصدة جميع العملاء أو الموردين ديناميكياً لكل عملة مسجّلة (YER, SAR, USD, ...)
 * من الفواتير الآجلة (بعد خصم الدفعات المقدمة)، والمرتجعات الآجلة، والسندات، والقيود اليدوية.
 */
export async function computeAllPartyCurrencyBalances(
  kind: "customer" | "supplier"
): Promise<PartyCurrencySummary> {
  const curRows: any[] = (await sqlite.getAllAsync(
    "SELECT code, exchange_rate, is_base FROM currencies ORDER BY is_base DESC, code ASC"
  )) || [];
  let baseCode = "YER";
  const rates: Record<string, number> = {};
  const registeredCurrencies: string[] = [];

  for (const c of curRows) {
    const code = String(c.code || "").toUpperCase();
    if (!code) continue;
    registeredCurrencies.push(code);
    if (c.is_base) {
      baseCode = code;
      rates[code] = 1;
    } else {
      rates[code] = n(c.exchange_rate) || 1;
    }
  }
  if (!rates[baseCode]) rates[baseCode] = 1;

  const invType = kind === "customer" ? "sales" : "purchase";
  const retTable = kind === "customer" ? "sales_returns" : "purchase_returns";
  const retPartyCol = kind === "customer" ? "customer_id" : "supplier_id";
  const vouReduceType = kind === "customer" ? "receipt" : "payment";
  const jlExpr =
    kind === "customer"
      ? `CASE WHEN COALESCE(jl.foreign_debit,0) > 0 OR COALESCE(jl.foreign_credit,0) > 0
              THEN COALESCE(jl.foreign_debit,0) - COALESCE(jl.foreign_credit,0)
              ELSE COALESCE(jl.debit,0) - COALESCE(jl.credit,0) END`
      : `CASE WHEN COALESCE(jl.foreign_debit,0) > 0 OR COALESCE(jl.foreign_credit,0) > 0
              THEN COALESCE(jl.foreign_credit,0) - COALESCE(jl.foreign_debit,0)
              ELSE COALESCE(jl.credit,0) - COALESCE(jl.debit,0) END`;

  const [invRows, retRows, vouRows, jlRows]: any[] = await Promise.all([
    sqlite.getAllAsync(
      `SELECT party_id, COALESCE(NULLIF(currency_code,''), ?) cur,
              COALESCE(SUM(CASE WHEN total - COALESCE(paid_amount, 0) > 0 THEN total - COALESCE(paid_amount, 0) ELSE 0 END), 0) amt
       FROM invoices
       WHERE party_id IS NOT NULL AND invoice_type = ?
         AND COALESCE(payment_type, 'credit') <> 'cash'
         AND COALESCE(status, 'posted') NOT IN ('cancelled', 'draft')
       GROUP BY party_id, COALESCE(NULLIF(currency_code,''), ?)`,
      [baseCode, invType, baseCode]
    ),
    sqlite.getAllAsync(
      `SELECT ${retPartyCol} party_id, COALESCE(NULLIF(currency_code,''), ?) cur,
              COALESCE(SUM(-total), 0) amt
       FROM ${retTable}
       WHERE ${retPartyCol} IS NOT NULL AND COALESCE(refund_type, 'credit') <> 'cash'
       GROUP BY ${retPartyCol}, COALESCE(NULLIF(currency_code,''), ?)`,
      [baseCode, baseCode]
    ),
    sqlite.getAllAsync(
      `SELECT party_id,
              COALESCE(NULLIF(party_currency_code,''), NULLIF(currency_code,''), ?) cur,
              COALESCE(SUM(CASE WHEN voucher_type = ? THEN -COALESCE(party_amount, amount) ELSE COALESCE(party_amount, amount) END), 0) amt
       FROM vouchers
       WHERE party_type = ? AND party_id IS NOT NULL
       GROUP BY party_id, COALESCE(NULLIF(party_currency_code,''), NULLIF(currency_code,''), ?)`,
      [baseCode, vouReduceType, kind, baseCode]
    ),
    sqlite.getAllAsync(
      `SELECT jl.party_id, COALESCE(NULLIF(jl.currency_code,''), ?) cur,
              COALESCE(SUM(${jlExpr}), 0) amt
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.entry_id
       WHERE jl.party_type = ? AND jl.party_id IS NOT NULL
         AND (je.source_type IS NULL OR je.source_type = '' OR je.source_type = 'manual')
       GROUP BY jl.party_id, COALESCE(NULLIF(jl.currency_code,''), ?)`,
      [baseCode, kind, baseCode]
    ),
  ]);

  const byParty: Record<string, Record<string, number>> = {};
  const usedCurrencies = new Set<string>();

  const addRows = (rows: any[]) => {
    for (const r of rows || []) {
      const pid = String(r.party_id || "");
      if (!pid) continue;
      const cur = String(r.cur || baseCode).toUpperCase();
      const val = n(r.amt);
      if (!byParty[pid]) byParty[pid] = {};
      byParty[pid][cur] = n(byParty[pid][cur]) + val;
      if (Math.abs(val) > 0.004) usedCurrencies.add(cur);
    }
  };

  addRows(invRows);
  addRows(retRows);
  addRows(vouRows);
  addRows(jlRows);

  const baseByParty: Record<string, number> = {};
  for (const [pid, curMap] of Object.entries(byParty)) {
    let baseSum = 0;
    for (const [cur, val] of Object.entries(curMap)) {
      if (Math.abs(val) < 0.004) {
        delete curMap[cur];
        continue;
      }
      usedCurrencies.add(cur);
      const rate = cur === baseCode ? 1 : rates[cur] || 1;
      baseSum += val * rate;
    }
    baseByParty[pid] = baseSum;
  }

  // ترتيب العملات: الأساسية أولاً ثم المسجلة ثم أي عملة أخرى لها رصيد
  const ordered = [
    baseCode,
    ...registeredCurrencies.filter((c) => c !== baseCode && (c === "SAR" || usedCurrencies.has(c))),
    ...Array.from(usedCurrencies).filter((c) => c !== baseCode && !registeredCurrencies.includes(c)),
  ];

  return {
    byParty,
    baseByParty,
    currencies: Array.from(new Set(ordered)),
    baseCode,
    rates,
  };
}
