import { sqlite } from "../db/local";

type PostingLine = {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  currencyCode?: string;
  exchangeRate?: number;
  foreignDebit?: number;
  foreignCredit?: number;
  partyType?: string;
  partyId?: string | null;
  partyName?: string | null;
  lineDesc?: string | null;
};

type Source = {
  sourceType: string;
  sourceId: string;
  description: string;
  createdAt?: number;
};

const id = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export async function replaceJournalPosting(source: Source, lines: PostingLine[]) {
  const debit = lines.reduce((sum, line) => sum + Number(line.debit || 0), 0);
  const credit = lines.reduce((sum, line) => sum + Number(line.credit || 0), 0);
  if (!lines.length || Math.abs(debit - credit) > 0.001) {
    throw new Error("لا يمكن ترحيل قيد غير متوازن");
  }

  const oldEntries: any[] = await sqlite.getAllAsync(
    "SELECT id FROM journal_entries WHERE source_type = ? AND source_id = ?",
    [source.sourceType, source.sourceId]
  );
  for (const entry of oldEntries) {
    await sqlite.runAsync("DELETE FROM journal_lines WHERE entry_id = ?", [entry.id]);
    await sqlite.runAsync("DELETE FROM journal_entries WHERE id = ?", [entry.id]);
  }

  const entryId = id();
  const entryNo = `JE-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const createdAt = source.createdAt || Date.now();
  await sqlite.runAsync(
    `INSERT INTO journal_entries
      (id, entry_no, description, total_debit, total_credit, created_at, source_type, source_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [entryId, entryNo, source.description, debit, credit, createdAt, source.sourceType, source.sourceId]
  );

  for (const line of lines) {
    await sqlite.runAsync(
      `INSERT INTO journal_lines
        (id, entry_id, account_code, account_name, currency_code, exchange_rate,
         debit, credit, foreign_debit, foreign_credit, party_type, party_id, party_name, line_desc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id(),
        entryId,
        line.accountCode,
        line.accountName,
        line.currencyCode || null,
        Number(line.exchangeRate || 1),
        Number(line.debit || 0),
        Number(line.credit || 0),
        Number(line.foreignDebit || 0),
        Number(line.foreignCredit || 0),
        line.partyType || null,
        line.partyId || null,
        line.partyName || null,
        line.lineDesc || null,
      ]
    );
  }

  return { entryId, entryNo };
}

export async function removeJournalPosting(sourceType: string, sourceId: string) {
  const oldEntries: any[] = await sqlite.getAllAsync(
    "SELECT id FROM journal_entries WHERE source_type = ? AND source_id = ?",
    [sourceType, sourceId]
  );
  for (const entry of oldEntries) {
    await sqlite.runAsync("DELETE FROM journal_lines WHERE entry_id = ?", [entry.id]);
    await sqlite.runAsync("DELETE FROM journal_entries WHERE id = ?", [entry.id]);
  }
}

async function getDefaultMapping() {
  return await sqlite.getFirstAsync<any>("SELECT * FROM default_accounts WHERE id = 'default'");
}

async function getAccount(code: string | null | undefined) {
  if (!code) return null;
  return await sqlite.getFirstAsync<any>("SELECT code, name FROM accounts WHERE code = ?", [code]);
}

async function isAggregateAccount(code: string): Promise<boolean> {
  const child = await sqlite.getFirstAsync<any>("SELECT 1 as x FROM accounts WHERE parent_code = ? LIMIT 1", [code]);
  return !!child;
}

async function resolveFirstDetailAccount(codes: Array<string | null | undefined>) {
  let fallback: any = null;
  for (const code of codes) {
    const acc = await getAccount(code);
    if (!acc) continue;
    if (!fallback) fallback = acc;
    if (!(await isAggregateAccount(acc.code))) return acc;
  }
  return fallback;
}

function requirePostingAccount(account: any, message: string) {
  if (!account) throw new Error(message);
  return account;
}

async function resolvePartyAccount(partyType: "customer" | "supplier", partyId: string | null | undefined, fallbackCode: string | null | undefined) {
  if (partyId) {
    const table = partyType === "customer" ? "customers" : "suppliers";
    const party: any = await sqlite.getFirstAsync(`SELECT account_code FROM ${table} WHERE id = ?`, [partyId]);
    if (party?.account_code) return await getAccount(party.account_code);
  }
  return await getAccount(fallbackCode);
}

export async function postSalesInvoice(
  sourceId: string,
  customerId: string | null,
  cashboxId: string | null,
  totalBase: number,
  createdAt: number,
  cogsTotal = 0,
  commissionBase = 0,
  paidAmountBase = 0,
) {
  if (totalBase <= 0) throw new Error("قيمة فاتورة المبيعات يجب أن تكون أكبر من صفر");
  const defaults: any = await getDefaultMapping();
  const revenue = requirePostingAccount(
    await getAccount(defaults?.sales_revenue_account),
    "الحساب الافتراضي لإيرادات المبيعات غير مضبوط"
  );

  const lines: PostingLine[] = [];
  const isPartial = !!customerId && !!cashboxId && paidAmountBase > 0.001 && paidAmountBase < totalBase - 0.001;

  if (isPartial) {
    const cashAccount = requirePostingAccount(
      await sqlite.getFirstAsync<any>("SELECT a.code, a.name FROM cashboxes c JOIN accounts a ON a.code = c.account_code WHERE c.id = ?", [cashboxId]),
      "الصندوق غير مرتبط بحساب محاسبي"
    );
    const customerAccount = requirePostingAccount(
      await resolvePartyAccount("customer", customerId, defaults?.customer_account),
      "حساب العميل غير موجود"
    );
    const remainingBase = totalBase - paidAmountBase;
    lines.push({ accountCode: cashAccount.code, accountName: cashAccount.name, debit: paidAmountBase, credit: 0, lineDesc: "دفعة مقدمة على فاتورة مبيعات" });
    lines.push({ accountCode: customerAccount.code, accountName: customerAccount.name, debit: remainingBase, credit: 0, lineDesc: "المتبقي آجل على العميل" });
  } else {
    const debitAccount = cashboxId
      ? await sqlite.getFirstAsync<any>("SELECT a.code, a.name FROM cashboxes c JOIN accounts a ON a.code = c.account_code WHERE c.id = ?", [cashboxId])
      : await resolvePartyAccount("customer", customerId, defaults?.customer_account);
    requirePostingAccount(debitAccount, cashboxId ? "الصندوق غير مرتبط بحساب محاسبي" : "حساب العميل غير موجود");
    lines.push({ accountCode: debitAccount.code, accountName: debitAccount.name, debit: totalBase, credit: 0 });
  }

  lines.push({ accountCode: revenue.code, accountName: revenue.name, debit: 0, credit: totalBase });

  if (cogsTotal > 0) {
    const cogs = requirePostingAccount(await getAccount(defaults?.cogs_account), "الحساب الافتراضي لتكلفة المبيعات غير مضبوط");
    const inventory = requirePostingAccount(
      await resolveFirstDetailAccount([defaults?.finished_inventory_account, "110402", defaults?.inventory_account]),
      "الحساب الافتراضي لمخزون الإنتاج التام غير مضبوط"
    );
    lines.push({ accountCode: cogs.code, accountName: cogs.name, debit: cogsTotal, credit: 0 });
    lines.push({ accountCode: inventory.code, accountName: inventory.name, debit: 0, credit: cogsTotal });
  }
  if (commissionBase > 0) {
    const ce = requirePostingAccount((await getAccount(defaults?.commission_account)) || (await getAccount("5111")), "حساب عمولات المناديب غير مضبوط");
    const cp = requirePostingAccount((await getAccount("2104")) || (await getAccount("2102")), "حساب عمولات المناديب المستحقة غير مضبوط");
    lines.push({ accountCode: ce.code, accountName: ce.name, debit: commissionBase, credit: 0 });
    lines.push({ accountCode: cp.code, accountName: cp.name, debit: 0, credit: commissionBase });
  }
  return replaceJournalPosting(
    { sourceType: "sales_invoice", sourceId, description: "قيد فاتورة مبيعات", createdAt },
    lines
  );
}

export async function postPurchaseInvoice(
  sourceId: string,
  supplierId: string | null,
  cashboxId: string | null,
  totalBase: number,
  createdAt: number,
  paidAmountBase = 0,
) {
  if (totalBase <= 0) throw new Error("قيمة فاتورة المشتريات يجب أن تكون أكبر من صفر");
  const defaults: any = await getDefaultMapping();
  const debit = requirePostingAccount(
    await resolveFirstDetailAccount([
      defaults?.purchase_account,
      defaults?.raw_inventory_account,
      "110401",
      defaults?.inventory_account,
    ]),
    "الحساب الافتراضي للمشتريات أو مخزون المواد الخام غير مضبوط"
  );

  const lines: PostingLine[] = [{ accountCode: debit.code, accountName: debit.name, debit: totalBase, credit: 0 }];
  const isPartial = !!supplierId && !!cashboxId && paidAmountBase > 0.001 && paidAmountBase < totalBase - 0.001;

  if (isPartial) {
    const cashAccount = requirePostingAccount(
      await sqlite.getFirstAsync<any>("SELECT a.code, a.name FROM cashboxes c JOIN accounts a ON a.code = c.account_code WHERE c.id = ?", [cashboxId]),
      "الصندوق غير مرتبط بحساب محاسبي"
    );
    const supplierAccount = requirePostingAccount(
      await resolvePartyAccount("supplier", supplierId, defaults?.supplier_account),
      "حساب المورد غير موجود"
    );
    const remainingBase = totalBase - paidAmountBase;
    lines.push({ accountCode: cashAccount.code, accountName: cashAccount.name, debit: 0, credit: paidAmountBase, lineDesc: "دفعة مقدمة على فاتورة مشتريات" });
    lines.push({ accountCode: supplierAccount.code, accountName: supplierAccount.name, debit: 0, credit: remainingBase, lineDesc: "المتبقي آجل للمورد" });
  } else {
    const creditAccount = cashboxId
      ? await sqlite.getFirstAsync<any>("SELECT a.code, a.name FROM cashboxes c JOIN accounts a ON a.code = c.account_code WHERE c.id = ?", [cashboxId])
      : await resolvePartyAccount("supplier", supplierId, defaults?.supplier_account);
    requirePostingAccount(creditAccount, cashboxId ? "الصندوق غير مرتبط بحساب محاسبي" : "حساب المورد غير موجود");
    lines.push({ accountCode: creditAccount.code, accountName: creditAccount.name, debit: 0, credit: totalBase });
  }

  return replaceJournalPosting(
    { sourceType: "purchase_invoice", sourceId, description: "قيد فاتورة مشتريات", createdAt },
    lines
  );
}

export async function postProductionOrder(
  sourceId: string,
  finishedItemName: string,
  qty: number,
  unit: string,
  totalCostBase: number,
  createdAt: number,
) {
  if (!Number.isFinite(totalCostBase) || totalCostBase <= 0) return null;
  const defaults: any = await getDefaultMapping();
  const rawAcc = requirePostingAccount(
    await resolveFirstDetailAccount([
      defaults?.raw_inventory_account,
      defaults?.purchase_account,
      "110401",
      defaults?.inventory_account,
    ]),
    "الحساب الافتراضي لمخزون المواد الخام / تحت التشغيل غير مضبوط"
  );
  const finAcc = requirePostingAccount(
    await resolveFirstDetailAccount([
      defaults?.finished_inventory_account,
      "110402",
      defaults?.inventory_account,
    ]),
    "الحساب الافتراضي لمخزون الإنتاج التام غير مضبوط"
  );
  const baseCur: any = await sqlite.getFirstAsync("SELECT code FROM currencies WHERE is_base = 1 LIMIT 1");
  const baseCode = String(baseCur?.code || "YER");
  return replaceJournalPosting(
    {
      sourceType: "production",
      sourceId,
      description: `قيد أمر إنتاج ${qty} ${unit} من «${finishedItemName}»`,
      createdAt,
    },
    [
      {
        accountCode: finAcc.code,
        accountName: finAcc.name,
        debit: totalCostBase,
        credit: 0,
        currencyCode: baseCode,
        exchangeRate: 1,
        foreignDebit: totalCostBase,
        foreignCredit: 0,
        lineDesc: `إضافة إنتاج تام: ${finishedItemName}`,
      },
      {
        accountCode: rawAcc.code,
        accountName: rawAcc.name,
        debit: 0,
        credit: totalCostBase,
        currencyCode: baseCode,
        exchangeRate: 1,
        foreignDebit: 0,
        foreignCredit: totalCostBase,
        lineDesc: `صرف مواد خام لإنتاج: ${finishedItemName}`,
      },
    ]
  );
}

export async function postVoucher(
  sourceId: string,
  voucherType: "receipt" | "payment",
  partyType: "customer" | "supplier" | "account" | "none",
  partyId: string | null,
  cashboxId: string,
  amountBase: number,
  createdAt: number,
  multiCurrency?: {
    cashAmount: number;
    cashCurrency: string;
    cashRate: number;
    partyAmount: number;
    partyCurrency: string;
    partyRate: number;
    partyName?: string | null;
  },
) {
  if (partyType === "none") throw new Error("يجب اختيار حساب مقابل للسند");
  if (!Number.isFinite(amountBase) || amountBase <= 0) throw new Error("قيمة السند يجب أن تكون أكبر من صفر");
  const cashAccount: any = await sqlite.getFirstAsync("SELECT a.code, a.name FROM cashboxes c JOIN accounts a ON a.code = c.account_code WHERE c.id = ?", [cashboxId]);
  let partyAccount: any = null;
  if (partyType === "account") partyAccount = await sqlite.getFirstAsync<any>("SELECT code, name FROM accounts WHERE id = ? OR code = ? LIMIT 1", [partyId, partyId]);
  else {
    const defaults: any = await getDefaultMapping();
    partyAccount = await resolvePartyAccount(
      partyType,
      partyId,
      partyType === "customer" ? defaults?.customer_account : defaults?.supplier_account
    );
  }
  requirePostingAccount(cashAccount, "الصندوق غير مرتبط بحساب محاسبي");
  requirePostingAccount(partyAccount, "الحساب المقابل للسند غير موجود");
  const cashBase = multiCurrency ? multiCurrency.cashAmount * multiCurrency.cashRate : amountBase;
  const partyBase = multiCurrency ? multiCurrency.partyAmount * multiCurrency.partyRate : amountBase;
  if (!Number.isFinite(cashBase) || !Number.isFinite(partyBase) || cashBase <= 0 || partyBase <= 0) throw new Error("قيم العملات غير صالحة");
  if (Math.abs(cashBase - partyBase) > 0.001) throw new Error("قيد السند غير متوازن بعد تحويل العملات");
  const cashLine = { accountCode: cashAccount.code, accountName: cashAccount.name, debit: voucherType === "receipt" ? cashBase : 0, credit: voucherType === "payment" ? cashBase : 0, currencyCode: multiCurrency?.cashCurrency, exchangeRate: multiCurrency?.cashRate, foreignDebit: voucherType === "receipt" ? multiCurrency?.cashAmount : 0, foreignCredit: voucherType === "payment" ? multiCurrency?.cashAmount : 0 };
  const partyLine = { accountCode: partyAccount.code, accountName: partyAccount.name, debit: voucherType === "payment" ? partyBase : 0, credit: voucherType === "receipt" ? partyBase : 0, currencyCode: multiCurrency?.partyCurrency, exchangeRate: multiCurrency?.partyRate, foreignDebit: voucherType === "payment" ? multiCurrency?.partyAmount : 0, foreignCredit: voucherType === "receipt" ? multiCurrency?.partyAmount : 0, partyType, partyId, partyName: multiCurrency?.partyName || null };
  const lines = [cashLine, partyLine];
  return replaceJournalPosting({ sourceType: "voucher", sourceId, description: voucherType === "receipt" ? "قيد سند قبض" : "قيد سند دفع", createdAt }, lines);
}

export async function postSalesReturn(sourceId: string, customerId: string | null, cashboxId: string | null, totalBase: number, createdAt: number, returnedCostBase = 0, commissionBase = 0) {
  const defaults: any = await getDefaultMapping();
  const returnAccount = await getAccount(defaults?.sales_return_account || defaults?.sales_revenue_account);
  const creditAccount = cashboxId
    ? await sqlite.getFirstAsync<any>("SELECT a.code, a.name FROM cashboxes c JOIN accounts a ON a.code = c.account_code WHERE c.id = ?", [cashboxId])
    : await resolvePartyAccount("customer", customerId, defaults?.customer_account);
  if (totalBase <= 0) throw new Error("قيمة مرتجع المبيعات يجب أن تكون أكبر من صفر");
  requirePostingAccount(returnAccount, "الحساب الافتراضي لمردودات المبيعات غير مضبوط");
  requirePostingAccount(creditAccount, cashboxId ? "الصندوق غير مرتبط بحساب محاسبي" : "حساب العميل غير موجود");
  const lines: PostingLine[] = [
    { accountCode: returnAccount.code, accountName: returnAccount.name, debit: totalBase, credit: 0 },
    { accountCode: creditAccount.code, accountName: creditAccount.name, debit: 0, credit: totalBase },
  ];
  if (returnedCostBase > 0) {
    const cogs = requirePostingAccount(await getAccount(defaults?.cogs_account), "الحساب الافتراضي لتكلفة المبيعات غير مضبوط");
    const inventory = requirePostingAccount(
      await resolveFirstDetailAccount([defaults?.finished_inventory_account, "110402", defaults?.inventory_account]),
      "الحساب الافتراضي لمخزون الإنتاج التام غير مضبوط"
    );
    lines.push({ accountCode: inventory.code, accountName: inventory.name, debit: returnedCostBase, credit: 0 });
    lines.push({ accountCode: cogs.code, accountName: cogs.name, debit: 0, credit: returnedCostBase });
  }
  if (commissionBase > 0) {
    const ce = requirePostingAccount((await getAccount(defaults?.commission_account)) || (await getAccount("5111")), "حساب عمولات المناديب غير مضبوط");
    const cp = requirePostingAccount((await getAccount("2104")) || (await getAccount("2102")), "حساب عمولات المناديب المستحقة غير مضبوط");
    lines.push({ accountCode: cp.code, accountName: cp.name, debit: commissionBase, credit: 0 });
    lines.push({ accountCode: ce.code, accountName: ce.name, debit: 0, credit: commissionBase });
  }
  return replaceJournalPosting(
    { sourceType: "sales_return", sourceId, description: "قيد مرتجع مبيعات", createdAt },
    lines
  );
}

export async function postPurchaseReturn(sourceId: string, supplierId: string | null, cashboxId: string | null, totalBase: number, createdAt: number) {
  const defaults: any = await getDefaultMapping();
  const debitAccount = cashboxId
    ? await sqlite.getFirstAsync<any>("SELECT a.code, a.name FROM cashboxes c JOIN accounts a ON a.code = c.account_code WHERE c.id = ?", [cashboxId])
    : await resolvePartyAccount("supplier", supplierId, defaults?.supplier_account);
  const returnAccount = await resolveFirstDetailAccount([
    defaults?.purchase_return_account,
    defaults?.raw_inventory_account,
    defaults?.purchase_account,
    "110401",
    defaults?.inventory_account,
  ]);
  if (totalBase <= 0) throw new Error("قيمة مرتجع المشتريات يجب أن تكون أكبر من صفر");
  requirePostingAccount(debitAccount, cashboxId ? "الصندوق غير مرتبط بحساب محاسبي" : "حساب المورد غير موجود");
  requirePostingAccount(returnAccount, "الحساب الافتراضي لمردودات المشتريات غير مضبوط");
  return replaceJournalPosting(
    { sourceType: "purchase_return", sourceId, description: "قيد مرتجع مشتريات", createdAt },
    [
      { accountCode: debitAccount.code, accountName: debitAccount.name, debit: totalBase, credit: 0 },
      { accountCode: returnAccount.code, accountName: returnAccount.name, debit: 0, credit: totalBase },
    ]
  );
}

async function getCurrencyBaseRate(code: string | null | undefined) {
  if (!code) return 1;
  const currency: any = await sqlite.getFirstAsync("SELECT is_base, exchange_rate FROM currencies WHERE code = ?", [code]);
  return currency?.is_base ? 1 : Number(currency?.exchange_rate) || 1;
}

export async function postCashboxTransfer(
  sourceId: string,
  fromCashboxId: string,
  toCashboxId: string,
  sourceAmount: number,
  targetAmount: number,
  fromCurrency: string,
  toCurrency: string,
  createdAt: number,
) {
  if (sourceAmount <= 0 || targetAmount <= 0) throw new Error("قيمة التحويل يجب أن تكون أكبر من صفر");
  const fromAccount: any = await sqlite.getFirstAsync("SELECT a.code, a.name FROM cashboxes c JOIN accounts a ON a.code = c.account_code WHERE c.id = ?", [fromCashboxId]);
  const toAccount: any = await sqlite.getFirstAsync("SELECT a.code, a.name FROM cashboxes c JOIN accounts a ON a.code = c.account_code WHERE c.id = ?", [toCashboxId]);
  requirePostingAccount(fromAccount, "الصندوق المصدر غير مرتبط بحساب محاسبي");
  requirePostingAccount(toAccount, "الصندوق الهدف غير مرتبط بحساب محاسبي");

  const sourceBase = sourceAmount * await getCurrencyBaseRate(fromCurrency);
  const targetBase = targetAmount * await getCurrencyBaseRate(toCurrency);
  const difference = targetBase - sourceBase;
  const lines: PostingLine[] = [
    { accountCode: toAccount.code, accountName: toAccount.name, debit: targetBase, credit: 0 },
    { accountCode: fromAccount.code, accountName: fromAccount.name, debit: 0, credit: sourceBase },
  ];

  if (Math.abs(difference) > 0.001) {
    const differenceAccount = await getAccount(difference > 0 ? "4201" : "5201");
    requirePostingAccount(differenceAccount, "حساب فروق العملة غير موجود في دليل الحسابات");
    if (difference > 0) lines.push({ accountCode: differenceAccount.code, accountName: differenceAccount.name, debit: 0, credit: difference });
    else lines.push({ accountCode: differenceAccount.code, accountName: differenceAccount.name, debit: -difference, credit: 0 });
  }

  return replaceJournalPosting(
    { sourceType: "cashbox_transfer", sourceId, description: "قيد تحويل بين الصناديق", createdAt },
    lines,
  );
}

export async function postOpeningBalancesJournal(createdAt: number) {
  const rows: any[] = (await sqlite.getAllAsync(
    `SELECT ob.account_code, ob.debit, ob.credit, COALESCE(NULLIF(ob.currency_code, ''), 'YER') currency_code,
            a.name account_name
     FROM account_opening_balances ob
     LEFT JOIN accounts a ON a.code = ob.account_code
     WHERE ABS(COALESCE(ob.debit, 0)) > 0.004 OR ABS(COALESCE(ob.credit, 0)) > 0.004
     ORDER BY ob.account_code`
  )) || [];

  if (!rows.length) {
    await removeJournalPosting("opening_balance", "opening_master");
    return null;
  }

  const baseCur: any = await sqlite.getFirstAsync("SELECT code FROM currencies WHERE is_base = 1 LIMIT 1");
  const baseCode = String(baseCur?.code || "YER");
  const lines: PostingLine[] = [];
  let sumDebit = 0;
  let sumCredit = 0;

  for (const r of rows) {
    const code = String(r.account_code || "").trim();
    const acc = r.account_name ? { code, name: String(r.account_name) } : await getAccount(code);
    if (!acc) continue;
    const curCode = String(r.currency_code || baseCode).toUpperCase();
    const rate = curCode === baseCode ? 1 : await getCurrencyBaseRate(curCode);
    const fDebit = Math.max(0, Number(r.debit) || 0);
    const fCredit = Math.max(0, Number(r.credit) || 0);
    const bDebit = fDebit * rate;
    const bCredit = fCredit * rate;
    if (bDebit > 0.001) {
      sumDebit += bDebit;
      lines.push({
        accountCode: acc.code,
        accountName: acc.name,
        debit: bDebit,
        credit: 0,
        currencyCode: curCode,
        exchangeRate: rate,
        foreignDebit: fDebit,
        foreignCredit: 0,
        lineDesc: "رصيد افتتاحي مدين",
      });
    }
    if (bCredit > 0.001) {
      sumCredit += bCredit;
      lines.push({
        accountCode: acc.code,
        accountName: acc.name,
        debit: 0,
        credit: bCredit,
        currencyCode: curCode,
        exchangeRate: rate,
        foreignDebit: 0,
        foreignCredit: fCredit,
        lineDesc: "رصيد افتتاحي دائن",
      });
    }
  }

  if (!lines.length) {
    await removeJournalPosting("opening_balance", "opening_master");
    return null;
  }

  const diff = sumDebit - sumCredit;
  let offsetAmount = 0;
  if (Math.abs(diff) > 0.005) {
    offsetAmount = diff;
    const offsetAcc = requirePostingAccount(
      (await getAccount("3105")) || (await getAccount("3101")),
      "حساب الأرصدة الافتتاحية الوسيط (3105) أو رأس المال (3101) غير موجود"
    );
    if (diff > 0) {
      lines.push({
        accountCode: offsetAcc.code,
        accountName: offsetAcc.name,
        debit: 0,
        credit: diff,
        currencyCode: baseCode,
        exchangeRate: 1,
        foreignDebit: 0,
        foreignCredit: diff,
        lineDesc: "موازنة القيد الافتتاحي",
      });
    } else {
      lines.push({
        accountCode: offsetAcc.code,
        accountName: offsetAcc.name,
        debit: -diff,
        credit: 0,
        currencyCode: baseCode,
        exchangeRate: 1,
        foreignDebit: -diff,
        foreignCredit: 0,
        lineDesc: "موازنة القيد الافتتاحي",
      });
    }
  }

  const res = await replaceJournalPosting(
    {
      sourceType: "opening_balance",
      sourceId: "opening_master",
      description: "القيد الافتتاحي للأرصدة",
      createdAt,
    },
    lines
  );
  return { ...res, linesCount: lines.length, offsetAmount };
}

export async function postStockAdjustment(
  sourceId: string,
  adjType: "count" | "damage" | "sample" | "gain",
  itemName: string,
  itemType: string,
  qtyChange: number,
  totalValueBase: number,
  createdAt: number,
  counterAccountCode?: string | null,
) {
  if (!Number.isFinite(totalValueBase) || totalValueBase <= 0.001 || Math.abs(qtyChange) < 0.0001) {
    return null;
  }
  const defaults: any = await getDefaultMapping();
  const isFinished = itemType === "finished_product" || itemType === "compound_finished";
  const invAcc = requirePostingAccount(
    await resolveFirstDetailAccount(
      isFinished
        ? [defaults?.finished_inventory_account, "110402", defaults?.inventory_account]
        : [defaults?.raw_inventory_account, defaults?.purchase_account, "110401", defaults?.inventory_account]
    ),
    "الحساب الافتراضي للمخزون غير مضبوط"
  );

  const isIncrease = qtyChange > 0;
  const fallbackCounterCodes = isIncrease
    ? [counterAccountCode, "4106", "4104"]
    : adjType === "sample"
      ? [counterAccountCode, "5106", "5114", "5110"]
      : [counterAccountCode, "5114", "5110"];

  const counterAcc = requirePostingAccount(
    await resolveFirstDetailAccount(fallbackCounterCodes),
    "الحساب المقابل للتسوية المخزنية غير موجود في دليل الحسابات"
  );

  const baseCur: any = await sqlite.getFirstAsync("SELECT code FROM currencies WHERE is_base = 1 LIMIT 1");
  const baseCode = String(baseCur?.code || "YER");

  const labelMap: Record<string, string> = {
    count: isIncrease ? "زيادة جرد مخزني" : "عجز جرد مخزني",
    damage: "إتلاف / بضاعة تالفة",
    sample: "عينات مجانية / دعاية",
    gain: "فائض مخزني",
  };
  const label = labelMap[adjType] || "تسوية مخزنية";

  const lines: PostingLine[] = isIncrease
    ? [
        {
          accountCode: invAcc.code,
          accountName: invAcc.name,
          debit: totalValueBase,
          credit: 0,
          currencyCode: baseCode,
          exchangeRate: 1,
          foreignDebit: totalValueBase,
          foreignCredit: 0,
          lineDesc: `${label}: ${itemName}`,
        },
        {
          accountCode: counterAcc.code,
          accountName: counterAcc.name,
          debit: 0,
          credit: totalValueBase,
          currencyCode: baseCode,
          exchangeRate: 1,
          foreignDebit: 0,
          foreignCredit: totalValueBase,
          lineDesc: `${label}: ${itemName}`,
        },
      ]
    : [
        {
          accountCode: counterAcc.code,
          accountName: counterAcc.name,
          debit: totalValueBase,
          credit: 0,
          currencyCode: baseCode,
          exchangeRate: 1,
          foreignDebit: totalValueBase,
          foreignCredit: 0,
          lineDesc: `${label}: ${itemName}`,
        },
        {
          accountCode: invAcc.code,
          accountName: invAcc.name,
          debit: 0,
          credit: totalValueBase,
          currencyCode: baseCode,
          exchangeRate: 1,
          foreignDebit: 0,
          foreignCredit: totalValueBase,
          lineDesc: `${label}: ${itemName}`,
        },
      ];

  return replaceJournalPosting(
    {
      sourceType: "stock_adjustment",
      sourceId,
      description: `قيد ${label} — ${itemName}`,
      createdAt,
    },
    lines
  );
}

export type FiscalClosingPreview = {
  baseCode: string;
  revenueAccounts: Array<{ code: string; name: string; netAmount: number }>;
  expenseAccounts: Array<{ code: string; name: string; netAmount: number }>;
  totalRevenue: number;
  totalExpense: number;
  netProfit: number;
  existingClosingsInRange: Array<{ id: string; entry_no: string; description: string; created_at: number; source_id: string }>;
};

export async function previewFiscalClosing(fromMs: number, toMs: number): Promise<FiscalClosingPreview> {
  const baseCur: any = await sqlite.getFirstAsync("SELECT code FROM currencies WHERE is_base = 1 LIMIT 1");
  const baseCode = String(baseCur?.code || "YER");

  const [rows, existingClosings]: any[] = await Promise.all([
    sqlite.getAllAsync(
      `SELECT jl.account_code,
              COALESCE(a.name, MAX(jl.account_name), jl.account_code) account_name,
              LOWER(COALESCE(a.account_type, '')) account_type,
              COALESCE(SUM(jl.debit), 0) sum_d,
              COALESCE(SUM(jl.credit), 0) sum_c
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.entry_id
       LEFT JOIN accounts a ON a.code = jl.account_code
       WHERE je.created_at >= ? AND je.created_at <= ?
         AND COALESCE(je.source_type, '') <> 'fiscal_closing'
       GROUP BY jl.account_code`,
      [fromMs, toMs]
    ),
    sqlite.getAllAsync(
      `SELECT id, entry_no, description, created_at, COALESCE(source_id, '') source_id
       FROM journal_entries
       WHERE source_type = 'fiscal_closing'
         AND created_at >= ? AND created_at <= ?
       ORDER BY created_at DESC`,
      [fromMs, toMs]
    ),
  ]);

  const revenueAccounts: Array<{ code: string; name: string; netAmount: number }> = [];
  const expenseAccounts: Array<{ code: string; name: string; netAmount: number }> = [];
  let totalRevenue = 0;
  let totalExpense = 0;

  for (const r of rows || []) {
    const code = String(r.account_code || "").trim();
    const name = String(r.account_name || code);
    let t = String(r.account_type || "").toLowerCase();
    if (!t) {
      if (code.startsWith("4")) t = "revenue";
      else if (code.startsWith("5")) t = "expense";
    }
    const d = Number(r.sum_d) || 0;
    const c = Number(r.sum_c) || 0;

    if (t === "revenue" || t === "income") {
      const net = c - d;
      if (Math.abs(net) > 0.004) {
        revenueAccounts.push({ code, name, netAmount: net });
        totalRevenue += net;
      }
    } else if (t === "expense") {
      const net = d - c;
      if (Math.abs(net) > 0.004) {
        expenseAccounts.push({ code, name, netAmount: net });
        totalExpense += net;
      }
    }
  }

  revenueAccounts.sort((a, b) => a.code.localeCompare(b.code));
  expenseAccounts.sort((a, b) => a.code.localeCompare(b.code));

  return {
    baseCode,
    revenueAccounts,
    expenseAccounts,
    totalRevenue,
    totalExpense,
    netProfit: totalRevenue - totalExpense,
    existingClosingsInRange: (existingClosings || []).map((x: any) => ({
      id: String(x.id),
      entry_no: String(x.entry_no || ""),
      description: String(x.description || ""),
      created_at: Number(x.created_at) || 0,
      source_id: String(x.source_id || ""),
    })),
  };
}

export async function postFiscalClosingEntry(params: {
  fromDate: string;
  toDate: string;
  fromMs: number;
  toMs: number;
  retainedEarningsCode?: string;
}) {
  const preview = await previewFiscalClosing(params.fromMs, params.toMs);
  if (preview.revenueAccounts.length === 0 && preview.expenseAccounts.length === 0) {
    throw new Error("لا توجد أرصدة إيرادات أو مصروفات في هذه الفترة لإقفالها");
  }

  const targetCode = (params.retainedEarningsCode || "3102").trim() || "3102";
  const retainedAcc = requirePostingAccount(
    (await getAccount(targetCode)) || (await getAccount("3102")) || (await getAccount("3101")),
    "حساب الأرباح المحتجزة (3102) غير موجود في دليل الحسابات"
  );

  const baseCode = preview.baseCode;
  const lines: PostingLine[] = [];

  for (const rev of preview.revenueAccounts) {
    if (rev.netAmount > 0.004) {
      lines.push({
        accountCode: rev.code,
        accountName: rev.name,
        debit: rev.netAmount,
        credit: 0,
        currencyCode: baseCode,
        exchangeRate: 1,
        foreignDebit: rev.netAmount,
        foreignCredit: 0,
        lineDesc: `إقفال إيرادات الفترة (${params.fromDate} → ${params.toDate})`,
      });
    } else if (rev.netAmount < -0.004) {
      const abs = -rev.netAmount;
      lines.push({
        accountCode: rev.code,
        accountName: rev.name,
        debit: 0,
        credit: abs,
        currencyCode: baseCode,
        exchangeRate: 1,
        foreignDebit: 0,
        foreignCredit: abs,
        lineDesc: `إقفال مردودات/خصومات الفترة (${params.fromDate} → ${params.toDate})`,
      });
    }
  }

  for (const exp of preview.expenseAccounts) {
    if (exp.netAmount > 0.004) {
      lines.push({
        accountCode: exp.code,
        accountName: exp.name,
        debit: 0,
        credit: exp.netAmount,
        currencyCode: baseCode,
        exchangeRate: 1,
        foreignDebit: 0,
        foreignCredit: exp.netAmount,
        lineDesc: `إقفال مصروفات الفترة (${params.fromDate} → ${params.toDate})`,
      });
    } else if (exp.netAmount < -0.004) {
      const abs = -exp.netAmount;
      lines.push({
        accountCode: exp.code,
        accountName: exp.name,
        debit: abs,
        credit: 0,
        currencyCode: baseCode,
        exchangeRate: 1,
        foreignDebit: abs,
        foreignCredit: 0,
        lineDesc: `إقفال رصيد مصروف دائن (${params.fromDate} → ${params.toDate})`,
      });
    }
  }

  const sumD = lines.reduce((s, l) => s + l.debit, 0);
  const sumC = lines.reduce((s, l) => s + l.credit, 0);
  const netProfit = sumD - sumC;

  if (netProfit > 0.004) {
    lines.push({
      accountCode: retainedAcc.code,
      accountName: retainedAcc.name,
      debit: 0,
      credit: netProfit,
      currencyCode: baseCode,
      exchangeRate: 1,
      foreignDebit: 0,
      foreignCredit: netProfit,
      lineDesc: `ترحيل صافي ربح الفترة (${params.fromDate} → ${params.toDate})`,
    });
  } else if (netProfit < -0.004) {
    const loss = -netProfit;
    lines.push({
      accountCode: retainedAcc.code,
      accountName: retainedAcc.name,
      debit: loss,
      credit: 0,
      currencyCode: baseCode,
      exchangeRate: 1,
      foreignDebit: loss,
      foreignCredit: 0,
      lineDesc: `ترحيل صافي خسارة الفترة (${params.fromDate} → ${params.toDate})`,
    });
  }

  const sourceId = `close-${params.fromDate}_${params.toDate}`;
  const res = await replaceJournalPosting(
    {
      sourceType: "fiscal_closing",
      sourceId,
      description: `قيد إقفال الفترة المالية (${params.fromDate} إلى ${params.toDate})`,
      createdAt: params.toMs,
    },
    lines
  );
  return { ...res, sourceId, netProfit, linesCount: lines.length };
}

export async function removeFiscalClosingEntry(sourceId: string) {
  await removeJournalPosting("fiscal_closing", sourceId);
}
