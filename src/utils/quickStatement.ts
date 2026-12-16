import { Alert } from "react-native";
import { sqlite } from "../db/local";
import { printHtml, shareHtmlAsPdf } from "./printDocument";
import { openWhatsAppChat } from "./whatsapp";

const esc = (v: unknown): string =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const fmtNum = (v: unknown): string => {
  const n = Number(v);
  return (Number.isFinite(n) ? n : 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

const fmtDate = (ts: unknown): string => {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return "—";
  const d = new Date(n);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

async function getTableColumns(table: string): Promise<Set<string>> {
  try {
    const info: any[] = (await sqlite.getAllAsync(`PRAGMA table_info(${table})`)) || [];
    return new Set(info.map((c) => String(c.name)));
  } catch {
    return new Set();
  }
}

async function getCompanyHeader(): Promise<{ name: string; subtitle: string; phone: string }> {
  try {
    const rows: any[] = (await sqlite.getAllAsync("SELECT key, value FROM settings")) || [];
    const map: Record<string, string> = {};
    for (const r of rows) map[String(r.key)] = String(r.value ?? "");
    return {
      name: map.company_name || map.companyName || "فلوكس",
      subtitle: map.company_address || map.companyAddress || "",
      phone: map.company_phone || map.companyPhone || "",
    };
  } catch {
    return { name: "فلوكس", subtitle: "", phone: "" };
  }
}

type StatementRow = {
  ts: number;
  ref: string;
  desc: string;
  debit: number;
  credit: number;
  currency?: string;
};

async function buildStatementHtml(params: {
  title: string;
  entityName: string;
  entityMeta?: string;
  currencyLabel: string;
  colInLabel: string;
  colOutLabel: string;
  openingBalance?: number;
  rows: StatementRow[];
  balanceMode?: "debit-minus-credit" | "credit-minus-debit";
  finalBalanceOverride?: number | null;
}): Promise<string> {
  const company = await getCompanyHeader();
  const today = fmtDate(Date.now());
  const mode = params.balanceMode || "debit-minus-credit";

  let running = Number(params.openingBalance || 0);
  let totalDebit = 0;
  let totalCredit = 0;

  const bodyRows = params.rows
    .map((r, idx) => {
      totalDebit += r.debit;
      totalCredit += r.credit;
      running += mode === "credit-minus-debit" ? r.credit - r.debit : r.debit - r.credit;
      return `
        <tr class="${idx % 2 === 1 ? "alt" : ""}">
          <td class="c">${esc(fmtDate(r.ts))}</td>
          <td class="c">${esc(r.ref || "—")}</td>
          <td class="r">${esc(r.desc || "—")}</td>
          <td class="num">${r.debit > 0 ? esc(fmtNum(r.debit)) : "—"}</td>
          <td class="num">${r.credit > 0 ? esc(fmtNum(r.credit)) : "—"}</td>
          <td class="num bold">${esc(fmtNum(running))}</td>
        </tr>`;
    })
    .join("");

  const finalBal =
    params.finalBalanceOverride !== undefined && params.finalBalanceOverride !== null
      ? Number(params.finalBalanceOverride)
      : running;

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  body { font-family: Arial, Tahoma, sans-serif; color: #0F172A; margin: 0; padding: 18px; direction: rtl; font-size: 12px; }
  .head { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #1E40AF; padding-bottom: 10px; margin-bottom: 14px; }
  .brand { font-size: 20px; font-weight: 800; color: #0B2545; }
  .brand-sub { font-size: 11px; color: #64748B; margin-top: 2px; }
  .doc-title { text-align: left; }
  .doc-title h1 { margin: 0; font-size: 17px; color: #EA580C; }
  .doc-title .dt { font-size: 11px; color: #475569; margin-top: 3px; }
  .info-grid { display: flex; flex-wrap: wrap; gap: 10px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px 12px; margin-bottom: 14px; }
  .info-item { flex: 1; min-width: 140px; }
  .info-lbl { font-size: 10px; color: #64748B; }
  .info-val { font-size: 13px; font-weight: 700; color: #0F172A; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; margin-top: 4px; }
  th { background: #0B2545; color: #FFFFFF; padding: 8px 6px; font-size: 11px; text-align: center; border: 1px solid #0B2545; }
  td { padding: 7px 6px; border: 1px solid #CBD5E1; font-size: 11px; }
  tr.alt td { background: #F8FAFC; }
  .c { text-align: center; }
  .r { text-align: right; }
  .num { text-align: left; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .bold { font-weight: 700; }
  .tot-row td { background: #EFF6FF; font-weight: 800; border-top: 2px solid #1E40AF; }
  .empty { text-align: center; padding: 20px; color: #64748B; }
  .foot { margin-top: 14px; font-size: 10px; color: #64748B; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <div class="head">
    <div>
      <div class="brand">${esc(company.name)}</div>
      <div class="brand-sub">${esc([company.subtitle, company.phone].filter(Boolean).join(" · "))}</div>
    </div>
    <div class="doc-title">
      <h1>${esc(params.title)}</h1>
      <div class="dt">تاريخ الطباعة: ${esc(today)}</div>
    </div>
  </div>

  <div class="info-grid">
    <div class="info-item">
      <div class="info-lbl">الاسم</div>
      <div class="info-val">${esc(params.entityName)}</div>
    </div>
    ${params.entityMeta ? `<div class="info-item"><div class="info-lbl">البيانات</div><div class="info-val">${esc(params.entityMeta)}</div></div>` : ""}
    <div class="info-item">
      <div class="info-lbl">العملة</div>
      <div class="info-val">${esc(params.currencyLabel)}</div>
    </div>
    <div class="info-item">
      <div class="info-lbl">الرصيد النهائي</div>
      <div class="info-val" style="color:${finalBal < 0 ? "#DC2626" : "#0B806C"}">${esc(fmtNum(finalBal))} ${esc(params.currencyLabel)}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:13%">التاريخ</th>
        <th style="width:14%">المرجع</th>
        <th>البيان</th>
        <th style="width:14%">${esc(params.colInLabel)}</th>
        <th style="width:14%">${esc(params.colOutLabel)}</th>
        <th style="width:15%">الرصيد</th>
      </tr>
    </thead>
    <tbody>
      ${bodyRows || `<tr><td colspan="6" class="empty">لا توجد حركات مسجلة حتى الآن</td></tr>`}
      <tr class="tot-row">
        <td colspan="3" class="r">الإجمالي (${params.rows.length} حركة)</td>
        <td class="num">${esc(fmtNum(totalDebit))}</td>
        <td class="num">${esc(fmtNum(totalCredit))}</td>
        <td class="num">${esc(fmtNum(finalBal))}</td>
      </tr>
    </tbody>
  </table>

  <div class="foot">
    <span>نظام فلوكس للمحاسبة</span>
    <span>${esc(today)}</span>
  </div>
</body>
</html>`;
}

function promptPrintOrShare(title: string, html: string, fileName: string) {
  Alert.alert(title, "اختر طريقة إخراج الكشف:", [
    { text: "إلغاء", style: "cancel" },
    {
      text: "مشاركة PDF",
      onPress: async () => {
        const res = await shareHtmlAsPdf(html, fileName);
        if (!res.success && res.error) Alert.alert("تعذر المشاركة", res.error);
      },
    },
    {
      text: "طباعة مباشرة",
      onPress: async () => {
        const res = await printHtml(html);
        if (!res.success && res.error) Alert.alert("تعذر الطباعة", res.error);
      },
    },
  ]);
}

export async function printPartyStatement(
  kind: "customer" | "supplier",
  party: { id: string; name: string; code?: string; phone?: string; balance?: number }
) {
  try {
    const pid = String(party.id);
    const rows: StatementRow[] = [];

    // 1) Sales invoices (for customers) or purchase invoices (for suppliers)
    const invCols = await getTableColumns("invoices");
    if (invCols.size > 0) {
      const partyCol = invCols.has("party_id")
        ? "party_id"
        : kind === "customer" && invCols.has("customer_id")
        ? "customer_id"
        : kind === "supplier" && invCols.has("supplier_id")
        ? "supplier_id"
        : null;
      if (partyCol) {
        const amtExpr = invCols.has("total_base")
          ? "COALESCE(total_base, total, 0)"
          : invCols.has("net_total")
          ? "COALESCE(net_total, total, 0)"
          : "COALESCE(total, 0)";
        const typeCol = invCols.has("invoice_type") ? "invoice_type" : "''";
        const noCol = invCols.has("invoice_no") ? "invoice_no" : "id";
        const invs: any[] =
          (await sqlite.getAllAsync(
            `SELECT ${noCol} AS no, ${typeCol} AS t, ${amtExpr} AS amt, created_at FROM invoices WHERE ${partyCol} = ? ORDER BY created_at ASC`,
            [pid]
          )) || [];
        for (const r of invs) {
          const t = String(r.t || "");
          const amt = Number(r.amt || 0);
          if (kind === "customer") {
            const isReturn = t.includes("return");
            rows.push({
              ts: Number(r.created_at || 0),
              ref: String(r.no || ""),
              desc: isReturn ? "مرتجع مبيعات" : "فاتورة مبيعات",
              debit: isReturn ? 0 : amt,
              credit: isReturn ? amt : 0,
            });
          } else {
            const isReturn = t.includes("return");
            rows.push({
              ts: Number(r.created_at || 0),
              ref: String(r.no || ""),
              desc: isReturn ? "مرتجع مشتريات" : "فاتورة مشتريات",
              debit: isReturn ? amt : 0,
              credit: isReturn ? 0 : amt,
            });
          }
        }
      }
    }

    // 2) Separate sales_invoices / purchase_invoices / returns tables if present
    for (const spec of [
      { table: "sales_invoices", idCol: "customer_id", forKind: "customer", label: "فاتورة مبيعات", isDebit: true },
      { table: "sales_returns", idCol: "customer_id", forKind: "customer", label: "مرتجع مبيعات", isDebit: false },
      { table: "purchase_invoices", idCol: "supplier_id", forKind: "supplier", label: "فاتورة مشتريات", isDebit: false },
      { table: "purchase_returns", idCol: "supplier_id", forKind: "supplier", label: "مرتجع مشتريات", isDebit: true },
    ] as const) {
      if (spec.forKind !== kind) continue;
      const cols = await getTableColumns(spec.table);
      if (!cols.has(spec.idCol)) continue;
      const amtExpr = cols.has("total_base")
        ? "COALESCE(total_base, total, 0)"
        : cols.has("net_total")
        ? "COALESCE(net_total, total, 0)"
        : "COALESCE(total, 0)";
      const noCol = cols.has("invoice_no") ? "invoice_no" : cols.has("return_no") ? "return_no" : "id";
      const list: any[] =
        (await sqlite.getAllAsync(
          `SELECT ${noCol} AS no, ${amtExpr} AS amt, created_at FROM ${spec.table} WHERE ${spec.idCol} = ? ORDER BY created_at ASC`,
          [pid]
        )) || [];
      for (const r of list) {
        const amt = Number(r.amt || 0);
        rows.push({
          ts: Number(r.created_at || 0),
          ref: String(r.no || ""),
          desc: spec.label,
          debit: spec.isDebit ? amt : 0,
          credit: spec.isDebit ? 0 : amt,
        });
      }
    }

    // 3) Vouchers
    const vCols = await getTableColumns("vouchers");
    if (vCols.size > 0 && vCols.has("party_id")) {
      const rateExpr = vCols.has("party_exchange_rate")
        ? "COALESCE(party_amount, amount, 0) * COALESCE(party_exchange_rate, exchange_rate, 1)"
        : vCols.has("exchange_rate")
        ? "COALESCE(amount, 0) * COALESCE(exchange_rate, 1)"
        : "COALESCE(amount, 0)";
      const vcs: any[] =
        (await sqlite.getAllAsync(
          `SELECT voucher_no, voucher_type, ${rateExpr} AS amt_base, description, created_at FROM vouchers WHERE party_type = ? AND party_id = ? ORDER BY created_at ASC`,
          [kind, pid]
        )) || [];
      for (const v of vcs) {
        const isReceipt = v.voucher_type === "receipt";
        const amt = Number(v.amt_base || 0);
        rows.push({
          ts: Number(v.created_at || 0),
          ref: String(v.voucher_no || ""),
          desc: v.description ? `${isReceipt ? "سند قبض" : "سند صرف"} - ${v.description}` : isReceipt ? "سند قبض" : "سند صرف",
          debit: isReceipt ? 0 : amt,
          credit: isReceipt ? amt : 0,
        });
      }
    }

    rows.sort((a, b) => a.ts - b.ts);

    const title = kind === "customer" ? "كشف حساب عميل" : "كشف حساب مورد";
    const html = await buildStatementHtml({
      title,
      entityName: String(party.name || ""),
      entityMeta: [party.code, party.phone].filter(Boolean).join(" · "),
      currencyLabel: "YER",
      colInLabel: "مدين",
      colOutLabel: "دائن",
      rows,
      balanceMode: kind === "customer" ? "debit-minus-credit" : "credit-minus-debit",
      finalBalanceOverride: party.balance !== undefined ? Number(party.balance) : null,
    });

    promptPrintOrShare(title, html, `${title}-${party.code || party.name}.pdf`);
  } catch (e: any) {
    Alert.alert("تعذر تجهيز الكشف", String(e?.message || e));
  }
}

export async function printCashboxStatement(cashbox: {
  id: string;
  name: string;
  code?: string;
  currencyCode?: string;
  currency_code?: string;
  balance?: number;
}) {
  try {
    const cid = String(cashbox.id);
    const cur = cashbox.currencyCode || cashbox.currency_code || "YER";
    const rows: StatementRow[] = [];

    const vcs: any[] =
      (await sqlite.getAllAsync(
        "SELECT voucher_no, voucher_type, amount, party_name, description, created_at FROM vouchers WHERE cashbox_id = ? ORDER BY created_at ASC",
        [cid]
      ).catch(() => [])) || [];
    for (const v of vcs) {
      const isIn = v.voucher_type === "receipt";
      const amt = Number(v.amount || 0);
      rows.push({
        ts: Number(v.created_at || 0),
        ref: String(v.voucher_no || ""),
        desc: [isIn ? "قبض" : "صرف", v.party_name, v.description].filter(Boolean).join(" - "),
        debit: isIn ? amt : 0,
        credit: isIn ? 0 : amt,
      });
    }

    // Transfers involving this cashbox
    const tCols = await getTableColumns("transfers");
    if (tCols.has("from_cashbox_id") && tCols.has("to_cashbox_id")) {
      const trs: any[] =
        (await sqlite.getAllAsync(
          "SELECT transfer_no, from_cashbox_id, to_cashbox_id, amount, notes, created_at FROM transfers WHERE from_cashbox_id = ? OR to_cashbox_id = ? ORDER BY created_at ASC",
          [cid, cid]
        ).catch(() => [])) || [];
      for (const t of trs) {
        const isIn = String(t.to_cashbox_id) === cid;
        const amt = Number(t.amount || 0);
        rows.push({
          ts: Number(t.created_at || 0),
          ref: String(t.transfer_no || "تحويل"),
          desc: [isIn ? "تحويل وارد" : "تحويل صادر", t.notes].filter(Boolean).join(" - "),
          debit: isIn ? amt : 0,
          credit: isIn ? 0 : amt,
        });
      }
    }

    rows.sort((a, b) => a.ts - b.ts);

    const title = "كشف حركة صندوق";
    const html = await buildStatementHtml({
      title,
      entityName: String(cashbox.name || ""),
      entityMeta: cashbox.code ? `رمز: ${cashbox.code}` : "",
      currencyLabel: cur,
      colInLabel: "وارد",
      colOutLabel: "صادر",
      rows,
      balanceMode: "debit-minus-credit",
      finalBalanceOverride: cashbox.balance !== undefined ? Number(cashbox.balance) : null,
    });

    promptPrintOrShare(title, html, `كشف-صندوق-${cashbox.code || cashbox.name}.pdf`);
  } catch (e: any) {
    Alert.alert("تعذر تجهيز الكشف", String(e?.message || e));
  }
}

export async function printAccountStatement(account: {
  id?: string;
  code: string;
  name: string;
  balance?: number;
}) {
  try {
    const rows: StatementRow[] = [];
    const jlCols = await getTableColumns("journal_lines");
    const jeCols = await getTableColumns("journal_entries");
    if (jlCols.size > 0 && jeCols.size > 0) {
      const codeCol = jlCols.has("account_code") ? "jl.account_code" : "jl.account_id";
      const matchVal = jlCols.has("account_code") ? account.code : account.id || account.code;
      const refCol = jeCols.has("entry_no") ? "je.entry_no" : "je.id";
      const descCol = jeCols.has("description") ? "je.description" : "''";
      const dateCol = jeCols.has("entry_date") ? "COALESCE(je.entry_date, je.created_at)" : "je.created_at";
      const list: any[] =
        (await sqlite.getAllAsync(
          `SELECT ${refCol} AS ref, ${descCol} AS descr, ${dateCol} AS ts, COALESCE(jl.debit,0) AS debit, COALESCE(jl.credit,0) AS credit
           FROM journal_lines jl
           JOIN journal_entries je ON je.id = jl.entry_id
           WHERE ${codeCol} = ?
           ORDER BY ts ASC`,
          [matchVal]
        ).catch(() => [])) || [];
      for (const r of list) {
        rows.push({
          ts: Number(r.ts || 0),
          ref: String(r.ref || ""),
          desc: String(r.descr || "قيد يومية"),
          debit: Number(r.debit || 0),
          credit: Number(r.credit || 0),
        });
      }
    }

    const title = "كشف حساب";
    const html = await buildStatementHtml({
      title,
      entityName: String(account.name || ""),
      entityMeta: `رقم الحساب: ${account.code}`,
      currencyLabel: "YER",
      colInLabel: "مدين",
      colOutLabel: "دائن",
      rows,
      balanceMode: "debit-minus-credit",
      finalBalanceOverride: account.balance !== undefined ? Number(account.balance) : null,
    });

    promptPrintOrShare(title, html, `كشف-حساب-${account.code}.pdf`);
  } catch (e: any) {
    Alert.alert("تعذر تجهيز الكشف", String(e?.message || e));
  }
}

export async function printItemStockStatement(item: {
  id: string;
  name: string;
  sku?: string;
  unit?: string;
  stockQuantity?: number;
  stock_quantity?: number;
}) {
  try {
    const rows: StatementRow[] = [];
    const smCols = await getTableColumns("stock_movements");
    if (smCols.size > 0 && smCols.has("item_id")) {
      const qtyCol = smCols.has("quantity_change")
        ? "quantity_change"
        : smCols.has("qty_change")
        ? "qty_change"
        : smCols.has("quantity")
        ? "quantity"
        : "0";
      const refCol = smCols.has("reference_no")
        ? "reference_no"
        : smCols.has("source_type")
        ? "source_type"
        : "id";
      const noteCol = smCols.has("notes")
        ? "notes"
        : smCols.has("movement_type")
        ? "movement_type"
        : "''";
      const list: any[] =
        (await sqlite.getAllAsync(
          `SELECT ${refCol} AS ref, ${noteCol} AS descr, ${qtyCol} AS qty, created_at FROM stock_movements WHERE item_id = ? ORDER BY created_at ASC`,
          [String(item.id)]
        ).catch(() => [])) || [];
      for (const r of list) {
        const q = Number(r.qty || 0);
        rows.push({
          ts: Number(r.created_at || 0),
          ref: String(r.ref || ""),
          desc: String(r.descr || (q >= 0 ? "وارد مخزون" : "منصرف مخزون")),
          debit: q > 0 ? q : 0,
          credit: q < 0 ? Math.abs(q) : 0,
        });
      }
    }

    const curQty = item.stockQuantity ?? item.stock_quantity ?? 0;
    const title = "بطاقة حركة الصنف";
    const html = await buildStatementHtml({
      title,
      entityName: String(item.name || ""),
      entityMeta: [item.sku ? `رمز: ${item.sku}` : "", item.unit ? `الوحدة: ${item.unit}` : ""].filter(Boolean).join(" · "),
      currencyLabel: item.unit || "وحدة",
      colInLabel: "وارد",
      colOutLabel: "منصرف",
      rows,
      balanceMode: "debit-minus-credit",
      finalBalanceOverride: Number(curQty),
    });

    promptPrintOrShare(title, html, `حركة-صنف-${item.sku || item.name}.pdf`);
  } catch (e: any) {
    Alert.alert("تعذر تجهيز الكشف", String(e?.message || e));
  }
}

export async function sendVoucherViaWhatsApp(voucher: any) {
  try {
    const isReceipt = voucher?.voucher_type === "receipt" || voucher?.voucherType === "receipt";
    const kindLabel = isReceipt ? "سند قبض" : "سند صرف";
    const no = voucher?.voucher_no || voucher?.voucherNo || "";
    const amt = fmtNum(voucher?.amount || 0);
    const cur = voucher?.currency_code || voucher?.currencyCode || "YER";
    const partyName = voucher?.party_name || voucher?.partyName || "";
    const desc = voucher?.description || "";
    const dt = fmtDate(voucher?.created_at || voucher?.createdAt || Date.now());

    let phone: string | null = voucher?.phone || null;
    const pType = voucher?.party_type || voucher?.partyType;
    const pId = voucher?.party_id || voucher?.partyId;
    if (!phone && pId) {
      if (pType === "customer") {
        const c: any = await sqlite.getFirstAsync("SELECT phone FROM customers WHERE id = ? LIMIT 1", [pId]).catch(() => null);
        if (c?.phone) phone = String(c.phone);
      } else if (pType === "supplier") {
        const s: any = await sqlite.getFirstAsync("SELECT phone FROM suppliers WHERE id = ? LIMIT 1", [pId]).catch(() => null);
        if (s?.phone) phone = String(s.phone);
      }
    }

    const company = await getCompanyHeader();
    const lines = [
      `*${company.name} — ${kindLabel}*`,
      no ? `رقم السند: ${no}` : "",
      `التاريخ: ${dt}`,
      partyName ? `الطرف/الحساب: ${partyName}` : "",
      `المبلغ: *${amt} ${cur}*`,
      desc ? `البيان: ${desc}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    await openWhatsAppChat(phone, lines);
  } catch (e: any) {
    Alert.alert("تعذر الإرسال عبر واتساب", String(e?.message || e));
  }
}
