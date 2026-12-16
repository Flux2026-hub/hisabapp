import { sqlite } from "../db/local";

export type PartyDiff = {
  partyType: "customer" | "supplier";
  id: string;
  name: string;
  oldBase: number;
  newBase: number;
  oldYer: number;
  newYer: number;
  oldSar: number;
  newSar: number;
};

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

async function getBaseCurrencyCode(): Promise<string> {
  const row: any = await sqlite.getFirstAsync("SELECT code FROM currencies WHERE is_base = 1 LIMIT 1");
  return String(row?.code || "YER");
}

async function computePartyBalances() {
  const baseCode = await getBaseCurrencyCode();
  const customers: any[] = (await sqlite.getAllAsync("SELECT id, name, balance, balance_yer, balance_sar FROM customers")) || [];
  const suppliers: any[] = (await sqlite.getAllAsync("SELECT id, name, balance, balance_yer, balance_sar FROM suppliers")) || [];

  const diffs: PartyDiff[] = [];
  const updates: Array<{ table: "customers" | "suppliers"; id: string; base: number; yer: number; sar: number }> = [];

  // 1) العملاء
  for (const c of customers) {
    let base = 0;
    let yer = 0;
    let sar = 0;

    const add = (foreignAmt: number, baseAmt: number, cur: string) => {
      base += baseAmt;
      if (cur === "SAR") sar += foreignAmt;
      else yer += foreignAmt;
    };

    const invs: any[] = (await sqlite.getAllAsync(
      "SELECT total, COALESCE(paid_amount, 0) as paid_amount, COALESCE(currency_code, ?) as currency_code, COALESCE(exchange_rate, 1) as exchange_rate FROM invoices WHERE party_id = ? AND invoice_type = 'sales' AND payment_type = 'credit'",
      [baseCode, c.id]
    )) || [];
    for (const inv of invs) {
      const cur = String(inv.currency_code || baseCode);
      const amt = Math.max(0, num(inv.total) - num(inv.paid_amount));
      const rate = cur === baseCode ? 1 : num(inv.exchange_rate) || 1;
      add(amt, amt * rate, cur);
    }

    const rets: any[] = (await sqlite.getAllAsync(
      "SELECT total, COALESCE(currency_code, ?) as currency_code, COALESCE(exchange_rate, 1) as exchange_rate FROM sales_returns WHERE customer_id = ? AND refund_type = 'credit'",
      [baseCode, c.id]
    )) || [];
    for (const r of rets) {
      const cur = String(r.currency_code || baseCode);
      const amt = num(r.total);
      const rate = cur === baseCode ? 1 : num(r.exchange_rate) || 1;
      add(-amt, -(amt * rate), cur);
    }

    const vous: any[] = (await sqlite.getAllAsync(
      "SELECT voucher_type, COALESCE(party_amount, amount) as p_amt, COALESCE(party_currency_code, currency_code, ?) as p_cur, COALESCE(party_exchange_rate, exchange_rate, 1) as p_rate FROM vouchers WHERE party_type = 'customer' AND party_id = ?",
      [baseCode, c.id]
    )) || [];
    for (const v of vous) {
      const cur = String(v.p_cur || baseCode);
      const amt = num(v.p_amt);
      const rate = cur === baseCode ? 1 : num(v.p_rate) || 1;
      const sign = v.voucher_type === "receipt" ? -1 : 1;
      add(sign * amt, sign * amt * rate, cur);
    }

    const jls: any[] = (await sqlite.getAllAsync(
      `SELECT jl.debit, jl.credit, jl.foreign_debit, jl.foreign_credit, COALESCE(jl.currency_code, ?) as currency_code
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.entry_id
       WHERE jl.party_type = 'customer' AND jl.party_id = ? AND (je.source_type IS NULL OR je.source_type = '')`,
      [baseCode, c.id]
    )) || [];
    for (const j of jls) {
      const cur = String(j.currency_code || baseCode);
      const bDelta = num(j.debit) - num(j.credit);
      const fDelta = (num(j.foreign_debit) || num(j.debit)) - (num(j.foreign_credit) || num(j.credit));
      add(fDelta, bDelta, cur);
    }

    updates.push({ table: "customers", id: c.id, base, yer, sar });

    const oldBase = num(c.balance);
    const oldYer = num(c.balance_yer);
    const oldSar = num(c.balance_sar);
    if (
      Math.abs(oldBase - base) > 0.01 ||
      Math.abs(oldYer - yer) > 0.01 ||
      Math.abs(oldSar - sar) > 0.01
    ) {
      diffs.push({
        partyType: "customer",
        id: c.id,
        name: String(c.name || ""),
        oldBase,
        newBase: base,
        oldYer,
        newYer: yer,
        oldSar,
        newSar: sar,
      });
    }
  }

  // 2) الموردون
  for (const s of suppliers) {
    let base = 0;
    let yer = 0;
    let sar = 0;

    const add = (foreignAmt: number, baseAmt: number, cur: string) => {
      base += baseAmt;
      if (cur === "SAR") sar += foreignAmt;
      else yer += foreignAmt;
    };

    const invs: any[] = (await sqlite.getAllAsync(
      "SELECT total, COALESCE(paid_amount, 0) as paid_amount, COALESCE(currency_code, ?) as currency_code, COALESCE(exchange_rate, 1) as exchange_rate FROM invoices WHERE party_id = ? AND invoice_type = 'purchase' AND payment_type = 'credit'",
      [baseCode, s.id]
    )) || [];
    for (const inv of invs) {
      const cur = String(inv.currency_code || baseCode);
      const amt = Math.max(0, num(inv.total) - num(inv.paid_amount));
      const rate = cur === baseCode ? 1 : num(inv.exchange_rate) || 1;
      add(amt, amt * rate, cur);
    }

    const rets: any[] = (await sqlite.getAllAsync(
      "SELECT total, COALESCE(currency_code, ?) as currency_code, COALESCE(exchange_rate, 1) as exchange_rate FROM purchase_returns WHERE supplier_id = ? AND refund_type = 'credit'",
      [baseCode, s.id]
    )) || [];
    for (const r of rets) {
      const cur = String(r.currency_code || baseCode);
      const amt = num(r.total);
      const rate = cur === baseCode ? 1 : num(r.exchange_rate) || 1;
      add(-amt, -(amt * rate), cur);
    }

    const vous: any[] = (await sqlite.getAllAsync(
      "SELECT voucher_type, COALESCE(party_amount, amount) as p_amt, COALESCE(party_currency_code, currency_code, ?) as p_cur, COALESCE(party_exchange_rate, exchange_rate, 1) as p_rate FROM vouchers WHERE party_type = 'supplier' AND party_id = ?",
      [baseCode, s.id]
    )) || [];
    for (const v of vous) {
      const cur = String(v.p_cur || baseCode);
      const amt = num(v.p_amt);
      const rate = cur === baseCode ? 1 : num(v.p_rate) || 1;
      const sign = v.voucher_type === "payment" ? -1 : 1;
      add(sign * amt, sign * amt * rate, cur);
    }

    const jls: any[] = (await sqlite.getAllAsync(
      `SELECT jl.debit, jl.credit, jl.foreign_debit, jl.foreign_credit, COALESCE(jl.currency_code, ?) as currency_code
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.entry_id
       WHERE jl.party_type = 'supplier' AND jl.party_id = ? AND (je.source_type IS NULL OR je.source_type = '')`,
      [baseCode, s.id]
    )) || [];
    for (const j of jls) {
      const cur = String(j.currency_code || baseCode);
      const bDelta = num(j.credit) - num(j.debit);
      const fDelta = (num(j.foreign_credit) || num(j.credit)) - (num(j.foreign_debit) || num(j.debit));
      add(fDelta, bDelta, cur);
    }

    updates.push({ table: "suppliers", id: s.id, base, yer, sar });

    const oldBase = num(s.balance);
    const oldYer = num(s.balance_yer);
    const oldSar = num(s.balance_sar);
    if (
      Math.abs(oldBase - base) > 0.01 ||
      Math.abs(oldYer - yer) > 0.01 ||
      Math.abs(oldSar - sar) > 0.01
    ) {
      diffs.push({
        partyType: "supplier",
        id: s.id,
        name: String(s.name || ""),
        oldBase,
        newBase: base,
        oldYer,
        newYer: yer,
        oldSar,
        newSar: sar,
      });
    }
  }

  return { diffs, updates };
}

export async function previewPartyReconciliation(): Promise<PartyDiff[]> {
  const { diffs } = await computePartyBalances();
  return diffs;
}

export async function applyPartyReconciliation(): Promise<{ updatedCount: number }> {
  const { diffs, updates } = await computePartyBalances();
  await sqlite.withTransactionAsync(async () => {
    for (const u of updates) {
      await sqlite.runAsync(
        `UPDATE ${u.table} SET balance = ?, balance_yer = ?, balance_sar = ? WHERE id = ?`,
        [u.base, u.yer, u.sar, u.id]
      );
    }
  });
  return { updatedCount: diffs.length };
}
