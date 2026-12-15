import { db, sqlite } from "../db/local";
import { syncQueue, items } from "../db/schema";
import {
  accountTransfers,
  accounts,
  cashboxes,
  currencies,
  customers,
  defaultAccounts,
  invoices,
  invoiceLines,
  journalEntries,
  journalLines,
  suppliers,
  vouchers,
} from "../db/accounting-schema";
import { eq } from "drizzle-orm";
import { accountOpeningBalances, itemOpeningBalances, reportSettings } from "../db/settings-schema";

const id = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const queue = async (entityType: string, entityId: string, operationType: string, payload: unknown, now: Date) =>
  db.insert(syncQueue).values({
    operationId: id(),
    entityType,
    entityId,
    operationType,
    payload: JSON.stringify(payload),
    status: "pending",
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  });

async function hasAny(sql: string, params: any[] = []): Promise<boolean> {
  const row: any = await sqlite.getFirstAsync(sql, params);
  return !!row;
}

export async function listCustomers() { return db.select().from(customers); }
export async function updateCustomer(entityId: string, input: { code: string; name: string; phone?: string; address?: string; category?: string; accountCode?: string }) {
  const now = new Date();
  await db.update(customers).set(input).where(eq(customers.id, entityId));
  await queue("customer", entityId, "update", input, now);
}
export async function deleteCustomer(entityId: string) {
  const cust: any = await sqlite.getFirstAsync("SELECT id, balance, balance_yer, balance_sar FROM customers WHERE id = ? LIMIT 1", [entityId]);
  if (!cust) return;
  if (
    Math.abs(Number(cust.balance || 0)) > 0.005 ||
    Math.abs(Number(cust.balance_yer || 0)) > 0.005 ||
    Math.abs(Number(cust.balance_sar || 0)) > 0.005
  ) {
    throw new Error("لا يمكن حذف عميل لديه رصيد غير صفري");
  }
  const [hasInv, hasRet, hasVou, hasJl] = await Promise.all([
    hasAny("SELECT 1 FROM invoices WHERE party_id = ? AND invoice_type = 'sales' LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM sales_returns WHERE customer_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM vouchers WHERE party_type = 'customer' AND party_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM journal_lines WHERE party_type = 'customer' AND party_id = ? LIMIT 1", [entityId]),
  ]);
  if (hasInv || hasRet || hasVou || hasJl) {
    throw new Error("لا يمكن حذف هذا العميل لوجود فواتير أو مرتجعات أو سندات أو قيود مرتبطة به");
  }
  const now = new Date();
  await db.delete(customers).where(eq(customers.id, entityId));
  await queue("customer", entityId, "delete", {}, now);
}

export async function listSuppliers() { return db.select().from(suppliers); }
export async function updateSupplier(entityId: string, input: { code: string; name: string; phone?: string; address?: string; category?: string; accountCode?: string }) {
  const now = new Date();
  await db.update(suppliers).set(input).where(eq(suppliers.id, entityId));
  await queue("supplier", entityId, "update", input, now);
}
export async function deleteSupplier(entityId: string) {
  const supp: any = await sqlite.getFirstAsync("SELECT id, balance, balance_yer, balance_sar FROM suppliers WHERE id = ? LIMIT 1", [entityId]);
  if (!supp) return;
  if (
    Math.abs(Number(supp.balance || 0)) > 0.005 ||
    Math.abs(Number(supp.balance_yer || 0)) > 0.005 ||
    Math.abs(Number(supp.balance_sar || 0)) > 0.005
  ) {
    throw new Error("لا يمكن حذف مورد لديه رصيد غير صفري");
  }
  const [hasInv, hasRet, hasVou, hasJl] = await Promise.all([
    hasAny("SELECT 1 FROM invoices WHERE party_id = ? AND invoice_type = 'purchase' LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM purchase_returns WHERE supplier_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM vouchers WHERE party_type = 'supplier' AND party_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM journal_lines WHERE party_type = 'supplier' AND party_id = ? LIMIT 1", [entityId]),
  ]);
  if (hasInv || hasRet || hasVou || hasJl) {
    throw new Error("لا يمكن حذف هذا المورد لوجود فواتير أو مرتجعات أو سندات أو قيود مرتبطة به");
  }
  const now = new Date();
  await db.delete(suppliers).where(eq(suppliers.id, entityId));
  await queue("supplier", entityId, "delete", {}, now);
}

export async function createCustomer(input: { code: string; name: string; phone?: string; address?: string; category?: string; accountCode?: string }) {
  const duplicate = await db.select().from(customers).where(eq(customers.name, input.name));
  if (duplicate.length) throw new Error("هذا العميل مسجل مسبقًا");
  const entityId = id(), now = new Date();
  await db.insert(customers).values({ id: entityId, ...input, createdAt: now });
  await queue("customer", entityId, "create", input, now);
  return entityId;
}
export async function createSupplier(input: { code: string; name: string; phone?: string; address?: string; category?: string; accountCode?: string }) {
  const duplicate = await db.select().from(suppliers).where(eq(suppliers.name, input.name));
  if (duplicate.length) throw new Error("هذا المورد مسجل مسبقًا");
  const entityId = id(), now = new Date();
  await db.insert(suppliers).values({ id: entityId, ...input, createdAt: now });
  await queue("supplier", entityId, "create", input, now);
  return entityId;
}

type CashboxInput = { code: string; name: string; parentId?: string | null; cashboxType: string; accountCode?: string | null; balance?: number; currencyCode?: string };
async function validateCashboxInput(input: CashboxInput, entityId?: string) {
  const type = input.cashboxType;
  const currency = input.currencyCode || "YER";
  if (!["main", "sub", "analytical"].includes(type)) throw new Error("نوع الصندوق غير صالح");
  if (type === "main" && input.parentId) throw new Error("الصندوق الرئيسي لا يمكن أن يكون تابعًا لصندوق آخر");
  if (type !== "main" && !input.parentId) throw new Error("الصندوق الفرعي أو التحليلي يحتاج إلى صندوق أب");
  if (Number(input.balance || 0) < 0) throw new Error("الرصيد الافتتاحي لا يمكن أن يكون سالبًا");
  if (input.parentId) {
    if (entityId && input.parentId === entityId) throw new Error("لا يمكن أن يكون الصندوق أبًا لنفسه");
    if (entityId) {
      let cursor: string | null | undefined = input.parentId;
      for (let i = 0; cursor && i < 100; i++) {
        if (cursor === entityId) throw new Error("لا يمكن إنشاء دورة في شجرة الصناديق");
        const ancestor: { parentId: string | null } | undefined = (await db.select({ parentId: cashboxes.parentId }).from(cashboxes).where(eq(cashboxes.id, cursor)).limit(1))[0];
        cursor = ancestor?.parentId;
      }
    }
    const parent = (await db.select().from(cashboxes).where(eq(cashboxes.id, input.parentId)).limit(1))[0];
    if (!parent) throw new Error("الصندوق الأب غير موجود");
    if (type === "sub" && parent.cashboxType !== "main") throw new Error("الصندوق الفرعي يجب أن يتبع صندوقًا رئيسيًا");
    if (type === "analytical" && !["main", "sub"].includes(parent.cashboxType)) throw new Error("الصندوق التحليلي يجب أن يتبع رئيسيًا أو فرعيًا");
    if ((parent.currencyCode || "YER") !== currency) throw new Error("عملة الصندوق يجب أن تطابق عملة الصندوق الأب");
  }
  if (input.accountCode) {
    const account = (await db.select().from(accounts).where(eq(accounts.code, input.accountCode)).limit(1))[0];
    if (!account || account.accountType !== "asset") throw new Error("يجب ربط الصندوق بحساب أصول تفصيلي موجود");
    const child = await db.select().from(accounts).where(eq(accounts.parentCode, account.code)).limit(1);
    if (child.length) throw new Error("لا يمكن ربط الصندوق بحساب تجميعي؛ اختر حسابًا تفصيليًا");
  }
}

export async function createCashbox(input: CashboxInput) {
  await validateCashboxInput(input);
  const entityId = id(), now = new Date();
  await db.insert(cashboxes).values({ id: entityId, ...input, currencyCode: input.currencyCode || "YER", balance: Number(input.balance || 0), createdAt: now });
  await queue("cashbox", entityId, "create", input, now);
  return entityId;
}
export async function listCashboxes() { return db.select().from(cashboxes); }
export async function updateCashbox(entityId: string, input: CashboxInput) {
  const current = (await db.select().from(cashboxes).where(eq(cashboxes.id, entityId)).limit(1))[0];
  if (!current) throw new Error("الصندوق غير موجود");
  const children = await db.select().from(cashboxes).where(eq(cashboxes.parentId, entityId));
  if (children.length && input.cashboxType === "analytical") throw new Error("لا يمكن تحويل صندوق له أبناء إلى صندوق تحليلي");
  if (children.length && input.parentId !== current.parentId) throw new Error("لا يمكن تغيير أب صندوق له أبناء");
  const [hasV, hasI, hasT, hasSr, hasPr, hasJl] = await Promise.all([
    hasAny("SELECT 1 FROM vouchers WHERE cashbox_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM invoices WHERE cashbox_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM account_transfers WHERE from_cashbox_id = ? OR to_cashbox_id = ? LIMIT 1", [entityId, entityId]),
    hasAny("SELECT 1 FROM sales_returns WHERE cashbox_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM purchase_returns WHERE cashbox_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM journal_lines WHERE account_code = ? LIMIT 1", [current.accountCode || "__none__"]),
  ]);
  const used = hasV || hasI || hasT || hasSr || hasPr || hasJl;
  if (used && (input.currencyCode || "YER") !== (current.currencyCode || "YER")) throw new Error("لا يمكن تغيير عملة صندوق له حركات");
  if (used && (input.accountCode || null) !== (current.accountCode || null)) throw new Error("لا يمكن تغيير الحساب المرتبط بصندوق له حركات");
  await validateCashboxInput({ ...input, balance: used ? current.balance : input.balance }, entityId);
  const now = new Date();
  await db.update(cashboxes).set({ ...input, currencyCode: input.currencyCode || "YER", balance: used ? current.balance : Number(input.balance || 0) }).where(eq(cashboxes.id, entityId));
  await queue("cashbox", entityId, "update", input, now);
}
export async function deleteCashbox(entityId: string) {
  const current: any = await sqlite.getFirstAsync("SELECT id, balance FROM cashboxes WHERE id = ? LIMIT 1", [entityId]);
  if (!current) return;
  const children = await db.select().from(cashboxes).where(eq(cashboxes.parentId, entityId));
  if (children.length) throw new Error("لا يمكن حذف صندوق له صناديق فرعية");
  if (Math.abs(Number(current.balance || 0)) > 0.005) throw new Error("لا يمكن حذف صندوق رصيده غير صفري");
  const [hasV, hasI, hasT, hasSr, hasPr] = await Promise.all([
    hasAny("SELECT 1 FROM vouchers WHERE cashbox_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM invoices WHERE cashbox_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM account_transfers WHERE from_cashbox_id = ? OR to_cashbox_id = ? LIMIT 1", [entityId, entityId]),
    hasAny("SELECT 1 FROM sales_returns WHERE cashbox_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM purchase_returns WHERE cashbox_id = ? LIMIT 1", [entityId]),
  ]);
  if (hasV || hasI || hasT || hasSr || hasPr) {
    throw new Error("لا يمكن حذف صندوق له سندات أو فواتير أو تحويلات أو مرتجعات مرتبطة به");
  }
  const now = new Date();
  await db.delete(cashboxes).where(eq(cashboxes.id, entityId));
  await queue("cashbox", entityId, "delete", {}, now);
}

export async function listAccounts() { return db.select().from(accounts); }
export async function createAccount(input: { code: string; name: string; accountType: string; parentCode?: string }) {
  const entityId = id(), now = new Date();
  await db.insert(accounts).values({ id: entityId, ...input, createdAt: now });
  await queue("account", entityId, "create", input, now);
  return entityId;
}
export async function updateAccount(entityId: string, input: { code: string; name: string; accountType: string; parentCode?: string }) {
  const now = new Date();
  await db.update(accounts).set(input).where(eq(accounts.id, entityId));
  await queue("account", entityId, "update", input, now);
}
export async function deleteAccount(entityId: string) {
  const acc: any = await sqlite.getFirstAsync("SELECT id, code, balance FROM accounts WHERE id = ? LIMIT 1", [entityId]);
  if (!acc) return;
  const code = String(acc.code);
  if (Math.abs(Number(acc.balance || 0)) > 0.005) {
    throw new Error("لا يمكن حذف حساب رصيده غير صفري");
  }
  const [hasChild, hasJl, hasCb, hasCu, hasSu, hasDef, hasOp, hasVou] = await Promise.all([
    hasAny("SELECT 1 FROM accounts WHERE parent_code = ? LIMIT 1", [code]),
    hasAny("SELECT 1 FROM journal_lines WHERE account_code = ? LIMIT 1", [code]),
    hasAny("SELECT 1 FROM cashboxes WHERE account_code = ? LIMIT 1", [code]),
    hasAny("SELECT 1 FROM customers WHERE account_code = ? LIMIT 1", [code]),
    hasAny("SELECT 1 FROM suppliers WHERE account_code = ? LIMIT 1", [code]),
    hasAny(
      `SELECT 1 FROM default_accounts WHERE
        inventory_account = ? OR raw_inventory_account = ? OR finished_inventory_account = ? OR
        sales_revenue_account = ? OR cogs_account = ? OR commission_account = ? OR
        customer_account = ? OR supplier_account = ? OR purchase_account = ? OR
        sales_return_account = ? OR purchase_return_account = ? LIMIT 1`,
      [code, code, code, code, code, code, code, code, code, code, code]
    ),
    hasAny("SELECT 1 FROM account_opening_balances WHERE account_code = ? AND (ABS(debit) > 0.005 OR ABS(credit) > 0.005) LIMIT 1", [code]),
    hasAny("SELECT 1 FROM vouchers WHERE party_type = 'account' AND (party_id = ? OR party_id = ?) LIMIT 1", [entityId, code]),
  ]);
  if (hasChild) throw new Error("توجد حسابات فرعية تحت هذا الحساب؛ احذفها أولاً");
  if (hasDef) throw new Error("لا يمكن حذف حساب مضبوط ضمن الحسابات الافتراضية؛ غيّر الربط أولاً");
  if (hasJl || hasCb || hasCu || hasSu || hasOp || hasVou) {
    throw new Error("لا يمكن حذف حساب عليه قيود أو أرصدة افتتاحية أو مرتبط بصندوق أو عميل أو مورد أو سند");
  }
  const now = new Date();
  await db.delete(accounts).where(eq(accounts.id, entityId));
  await queue("account", entityId, "delete", {}, now);
}

export async function listItems() { return db.select().from(items); }
export async function createItem(input: { sku: string; name: string; itemType: string; unit: string }) {
  const entityId = id(), now = new Date();
  await db.insert(items).values({ id: entityId, ...input, stockQuantity: 0, averageCost: 0, updatedAt: now });
  await queue("item", entityId, "create", input, now);
  return entityId;
}
export async function updateItem(entityId: string, input: { sku: string; name: string; itemType: string; unit: string }) {
  const now = new Date();
  await db.update(items).set({ ...input, updatedAt: now }).where(eq(items.id, entityId));
  await queue("item", entityId, "update", input, now);
}
export async function deleteItem(entityId: string) {
  const item: any = await sqlite.getFirstAsync("SELECT id, stock_quantity FROM items WHERE id = ? LIMIT 1", [entityId]);
  if (!item) return;
  if (Math.abs(Number(item.stock_quantity || 0)) > 0.0001) {
    throw new Error("لا يمكن حذف صنف لديه كمية متوفرة في المخزون");
  }
  const [hasInv, hasSRet, hasPRet, hasMov, hasRec, hasBom, hasBomLine, hasOp] = await Promise.all([
    hasAny("SELECT 1 FROM invoice_lines WHERE item_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM sales_return_lines WHERE item_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM purchase_return_lines WHERE item_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM stock_movements WHERE item_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM stock_receipt_lines WHERE item_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM product_boms WHERE finished_item_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM product_bom_lines WHERE component_item_id = ? LIMIT 1", [entityId]),
    hasAny("SELECT 1 FROM item_opening_balances WHERE item_id = ? AND ABS(quantity) > 0.0001 LIMIT 1", [entityId]),
  ]);
  if (hasInv || hasSRet || hasPRet || hasMov || hasRec || hasBom || hasBomLine || hasOp) {
    throw new Error("لا يمكن حذف الصنف لارتباطه بفواتير أو حركات مخزون أو تركيبات إنتاج أو أرصدة افتتاحية");
  }
  const now = new Date();
  await db.delete(items).where(eq(items.id, entityId));
  await queue("item", entityId, "delete", {}, now);
}

export async function listCurrencies() { return db.select().from(currencies); }
export async function createCurrency(input: { code: string; name: string; symbol: string; exchangeRate: number; isBase: boolean }) {
  const duplicate = await db.select().from(currencies).where(eq(currencies.code, input.code));
  if (duplicate.length) throw new Error("رمز العملة مستخدم مسبقًا");
  const entityId = id(), now = new Date();
  await db.insert(currencies).values({ id: entityId, ...input, createdAt: now });
  await queue("currency", entityId, "create", input, now);
  return entityId;
}
export async function updateCurrency(entityId: string, input: { code: string; name: string; symbol: string; exchangeRate: number; isBase: boolean }) {
  const now = new Date();
  await db.update(currencies).set(input).where(eq(currencies.id, entityId));
  await queue("currency", entityId, "update", input, now);
}
export async function deleteCurrency(entityId: string) {
  const cur: any = await sqlite.getFirstAsync("SELECT id, code, is_base FROM currencies WHERE id = ? LIMIT 1", [entityId]);
  if (!cur) return;
  if (cur.is_base) throw new Error("لا يمكن حذف العملة الأساسية للتطبيق");
  const code = String(cur.code);
  const [hasCb, hasInv, hasVou, hasSr, hasPr, hasTr, hasJe, hasJl, hasOp] = await Promise.all([
    hasAny("SELECT 1 FROM cashboxes WHERE currency_code = ? LIMIT 1", [code]),
    hasAny("SELECT 1 FROM invoices WHERE currency_code = ? LIMIT 1", [code]),
    hasAny("SELECT 1 FROM vouchers WHERE currency_code = ? OR party_currency_code = ? LIMIT 1", [code, code]),
    hasAny("SELECT 1 FROM sales_returns WHERE currency_code = ? LIMIT 1", [code]),
    hasAny("SELECT 1 FROM purchase_returns WHERE currency_code = ? LIMIT 1", [code]),
    hasAny("SELECT 1 FROM account_transfers WHERE from_currency = ? OR to_currency = ? LIMIT 1", [code, code]),
    hasAny("SELECT 1 FROM journal_entries WHERE currency_code = ? LIMIT 1", [code]),
    hasAny("SELECT 1 FROM journal_lines WHERE currency_code = ? LIMIT 1", [code]),
    hasAny("SELECT 1 FROM account_opening_balances WHERE currency_code = ? LIMIT 1", [code]),
  ]);
  if (hasCb || hasInv || hasVou || hasSr || hasPr || hasTr || hasJe || hasJl || hasOp) {
    throw new Error("لا يمكن حذف العملة لارتباطها بصناديق أو فواتير أو سندات أو قيود مسجلة");
  }
  const now = new Date();
  await db.delete(currencies).where(eq(currencies.id, entityId));
  await queue("currency", entityId, "delete", {}, now);
}

export async function deleteSalesRep(entityId: string) {
  const hasInv = await hasAny("SELECT 1 FROM invoices WHERE sales_rep_id = ? LIMIT 1", [entityId]);
  if (hasInv) {
    throw new Error("لا يمكن حذف مندوب مرتبط بفواتير مبيعات؛ يمكنك تعطيل حالته (غير نشط) بدلاً من حذفه");
  }
  await sqlite.runAsync("DELETE FROM sales_reps WHERE id = ?", [entityId]);
  await queue("sales_rep", entityId, "delete", {}, new Date());
}

export async function createInvoice(input: { invoiceType: string; partyName?: string; lines: Array<{ itemId: string; description: string; quantity: number; unitPrice: number }> }) {
  if (!input.lines.length) throw new Error("الفاتورة تحتاج بندًا واحدًا على الأقل");
  const entityId = id(), now = new Date(), subtotal = input.lines.reduce((n, l) => n + l.quantity * l.unitPrice, 0), invoiceNo = `INV-${Date.now()}`;
  await db.insert(invoices).values({ id: entityId, invoiceNo, invoiceType: input.invoiceType, partyName: input.partyName, status: "posted", subtotal, tax: 0, total: subtotal, createdAt: now });
  await db.insert(invoiceLines).values(input.lines.map(l => ({ id: id(), invoiceId: entityId, ...l, lineTotal: l.quantity * l.unitPrice })));
  await queue("invoice", entityId, "create", { ...input, invoiceNo, subtotal, total: subtotal }, now);
  return { entityId, invoiceNo };
}
export async function createVoucher(input: { voucherType: "receipt" | "payment"; cashboxId: string; partyName?: string; amount: number; description?: string }) {
  if (input.amount <= 0) throw new Error("المبلغ يجب أن يكون أكبر من صفر");
  const entityId = id(), now = new Date(), voucherNo = `${input.voucherType === "receipt" ? "RV" : "PV"}-${Date.now()}`;
  await db.insert(vouchers).values({ id: entityId, voucherNo, ...input, createdAt: now });
  await queue("voucher", entityId, "create", { ...input, voucherNo }, now);
  return { entityId, voucherNo };
}
export async function createJournal(input: { description: string; lines: Array<{ accountCode: string; accountName: string; debit: number; credit: number }> }) {
  const debit = input.lines.reduce((n, l) => n + l.debit, 0), credit = input.lines.reduce((n, l) => n + l.credit, 0);
  if (!input.lines.length || Math.abs(debit - credit) > 0.001) throw new Error("القيد غير متوازن؛ يجب أن يتساوى المدين مع الدائن");
  const entityId = id(), now = new Date(), entryNo = `JE-${Date.now()}`;
  await db.insert(journalEntries).values({ id: entityId, entryNo, description: input.description, totalDebit: debit, totalCredit: credit, createdAt: now });
  await db.insert(journalLines).values(input.lines.map(l => ({ id: id(), entryId: entityId, ...l })));
  await queue("journal_entry", entityId, "create", { ...input, entryNo, totalDebit: debit, totalCredit: credit }, now);
  return { entityId, entryNo };
}
export async function createTransfer(input: { fromAccount: string; toAccount: string; amount: number; description?: string }) {
  if (input.amount <= 0 || input.fromAccount === input.toAccount) throw new Error("تحقق من الحسابين والمبلغ");
  const entityId = id(), now = new Date(), transferNo = `TR-${Date.now()}`;
  await db.insert(accountTransfers).values({ id: entityId, transferNo, ...input, createdAt: now });
  await queue("account_transfer", entityId, "create", { ...input, transferNo }, now);
  return { entityId, transferNo };
}
export async function getReportSettings() {
  const rows = await db.select().from(reportSettings).limit(1);
  return rows[0] ?? { id: "default", headerTitle: "حساب", headerSubtitle: "نظام المحاسبة والمخزون", footerText: "تم إنشاء التقرير بواسطة حساب", logoUri: "" };
}
export async function saveReportSettings(input: { headerTitle: string; headerSubtitle?: string; footerText?: string; logoUri?: string }) {
  const now = new Date();
  const current = await db.select().from(reportSettings).limit(1);
  if (current.length) await db.update(reportSettings).set(input).where(eq(reportSettings.id, "default"));
  else await db.insert(reportSettings).values({ id: "default", ...input, updatedAt: now });
  await queue("report_settings", "default", current.length ? "update" : "create", input, now);
}
export async function listAccountOpeningBalances() { return db.select().from(accountOpeningBalances); }
export async function saveAccountOpeningBalance(input: { accountCode: string; debit: number; credit: number; currencyCode: string }) {
  const now = new Date(), existing = await db.select().from(accountOpeningBalances).where(eq(accountOpeningBalances.accountCode, input.accountCode));
  const entityId = existing[0]?.id ?? id();
  if (existing.length) await db.update(accountOpeningBalances).set({ ...input, updatedAt: now }).where(eq(accountOpeningBalances.accountCode, input.accountCode));
  else await db.insert(accountOpeningBalances).values({ id: entityId, ...input, updatedAt: now });
  await db.update(accounts).set({ balance: input.debit - input.credit }).where(eq(accounts.code, input.accountCode));
  await queue("account_opening_balance", entityId, existing.length ? "update" : "create", input, now);
}
export async function listItemOpeningBalances() { return db.select().from(itemOpeningBalances); }
export async function saveItemOpeningBalance(input: { itemId: string; quantity: number; unitCost: number; warehouseId: string }) {
  const now = new Date(), existing = await db.select().from(itemOpeningBalances).where(eq(itemOpeningBalances.itemId, input.itemId));
  const entityId = existing[0]?.id ?? id();
  if (existing.length) await db.update(itemOpeningBalances).set({ ...input, updatedAt: now }).where(eq(itemOpeningBalances.itemId, input.itemId));
  else await db.insert(itemOpeningBalances).values({ id: entityId, ...input, updatedAt: now });
  await db.update(items).set({ stockQuantity: input.quantity, averageCost: input.unitCost, updatedAt: now }).where(eq(items.id, input.itemId));
  await queue("item_opening_balance", entityId, existing.length ? "update" : "create", input, now);
}
export async function listCashboxMovements(from?: Date, to?: Date) {
  const rows = await db.select().from(vouchers);
  return rows
    .filter(r => (!from || r.createdAt >= from) && (!to || r.createdAt <= to))
    .map(r => ({
      id: r.id,
      date: r.createdAt,
      type: r.voucherType === "receipt" ? "قبض" : "صرف",
      reference: r.voucherNo,
      cashboxId: r.cashboxId,
      party: r.partyName || "-",
      description: r.description || "-",
      debit: r.voucherType === "receipt" ? r.amount : 0,
      credit: r.voucherType === "payment" ? r.amount : 0,
      amount: r.amount,
    }));
}
export async function listOpeningBalanceReport() {
  const [accountRows, itemRows] = await Promise.all([db.select().from(accountOpeningBalances), db.select().from(itemOpeningBalances)]);
  return {
    accounts: accountRows.map(r => ({ id: r.id, code: r.accountCode, debit: r.debit, credit: r.credit, currency: r.currencyCode, date: r.updatedAt })),
    items: itemRows.map(r => ({ id: r.id, itemId: r.itemId, quantity: r.quantity, unitCost: r.unitCost, totalValue: r.quantity * r.unitCost, warehouseId: r.warehouseId, date: r.updatedAt })),
  };
}

export async function getDefaultAccounts() {
  const rows = await db.select().from(defaultAccounts).limit(1);
  return rows[0] ?? {
    id: "default",
    inventoryAccount: null,
    rawInventoryAccount: null,
    finishedInventoryAccount: null,
    salesRevenueAccount: null,
    cogsAccount: null,
    commissionAccount: null,
    customerAccount: null,
    supplierAccount: null,
    purchaseAccount: null,
    salesReturnAccount: null,
    purchaseReturnAccount: null,
  };
}

const DEFAULT_ACCOUNT_RULES: Record<string, string[]> = {
  inventoryAccount: ["asset"],
  rawInventoryAccount: ["asset"],
  finishedInventoryAccount: ["asset"],
  salesRevenueAccount: ["revenue"],
  cogsAccount: ["expense"],
  commissionAccount: ["expense"],
  customerAccount: ["asset"],
  supplierAccount: ["liability"],
  purchaseAccount: ["asset", "expense"],
  salesReturnAccount: ["revenue", "expense"],
  purchaseReturnAccount: ["asset", "expense", "revenue"],
};

const PARENT_ALLOWED_DEFAULT_FIELDS = new Set(["customerAccount", "supplierAccount"]);

async function validateDefaultAccount(code: string | undefined, field: string) {
  if (!code) return;
  const rows = await db.select().from(accounts).where(eq(accounts.code, code)).limit(1);
  const account = rows[0];
  if (!account) throw new Error(`الحساب المحدد للحقل ${field} غير موجود في دليل الحسابات`);
  const allowed = DEFAULT_ACCOUNT_RULES[field] || [];
  if (allowed.length && !allowed.includes(account.accountType)) {
    throw new Error(`نوع الحساب ${code} غير مناسب للحقل ${field}`);
  }
  if (!PARENT_ALLOWED_DEFAULT_FIELDS.has(field)) {
    const child = await db.select().from(accounts).where(eq(accounts.parentCode, account.code)).limit(1);
    if (child.length) {
      throw new Error(`الحساب ${code} حساب تجميعي؛ اختر حساباً تفصيلياً للحقل ${field}`);
    }
  }
}

export async function saveDefaultAccounts(input: {
  inventoryAccount?: string;
  rawInventoryAccount?: string;
  finishedInventoryAccount?: string;
  salesRevenueAccount?: string;
  cogsAccount?: string;
  commissionAccount?: string;
  customerAccount?: string;
  supplierAccount?: string;
  purchaseAccount?: string;
  salesReturnAccount?: string;
  purchaseReturnAccount?: string;
}) {
  for (const [field, code] of Object.entries(input)) {
    await validateDefaultAccount(code, field);
  }
  const now = new Date();
  const current = await db.select().from(defaultAccounts).limit(1);
  if (current.length) {
    await db.update(defaultAccounts).set(input).where(eq(defaultAccounts.id, current[0].id));
  } else {
    await db.insert(defaultAccounts).values({ id: "default", ...input, createdAt: now });
  }
  await queue("default_accounts", "default", current.length ? "update" : "create", input, now);
}
