import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { getSettings } from "./getSettings";
import { getLogoBase64 } from "./logoBase64";

export type PrintResult = { success: boolean; error?: string };

function baseStyles() {
  return `
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, "Segoe UI", Tahoma, Arial, sans-serif;
    direction: rtl; text-align: right; color: #0F172A;
    font-size: 17px; margin: 0; padding: 0; line-height: 1.6;
  }
  h1 { font-size: 28px; margin: 0 0 6px; color: #1E40AF; }
  h2 { font-size: 19px; margin: 22px 0 10px; border-bottom: 2px solid #D6E3F8;
       padding-bottom: 6px; color: #1E40AF; }
  .header { display: flex; justify-content: space-between; align-items: flex-start;
            padding-bottom: 16px; border-bottom: 3px solid #F97316; margin-bottom: 20px; }
  .brand { font-size: 26px; font-weight: 800; color: #1E40AF; letter-spacing: 0.5px; }
  .brand-sub { font-size: 18px; color: #8494B0; font-weight: 700; margin-top: 2px; }
  .company-info { font-size: 18px; color: #64748B; margin-top: 4px; line-height: 1.5; }
  .doc-title { font-size: 24px; font-weight: 700; color: #0F172A; }
  .meta { font-size: 16px; color: #0F172A; margin-top: 8px; font-weight: 800; }
  .info-grid { display: flex; gap: 10px; margin-bottom: 18px; }
  .info-cell { flex: 1; background: #EFF6FF; border: 1.5px solid #D6E3F8;
               border-radius: 10px; padding: 8px; }
  .info-label { font-size: 14px; color: #334155; margin-bottom: 5px; font-weight: 800; }
  .info-value { font-size: 22px; font-weight: 900; color: #0F172A; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th { background: #1E40AF; color: #FFFFFF; padding: 12px 10px; font-size: 18px;
       text-align: right; font-weight: 700; }
  td { padding: 11px 10px; border-bottom: 1.5px solid #E2E8F0; font-size: 18px;
       text-align: right; color: #0F172A; }
  tr:nth-child(even) td { background: #F8FAFC; }
  .totals { margin-top: 18px; display: flex; justify-content: flex-end; }
  .totals-box { width: 65%; }
  .total-row { display: flex; justify-content: space-between; padding: 8px 0;
               border-bottom: 1.5px dashed #D6E3F8; font-size: 18px; color: #0F172A; }
  .total-row.grand { border-top: 3px solid #F97316; border-bottom: none;
                     font-size: 24px; font-weight: 800; color: #F97316;
                     padding-top: 14px; margin-top: 6px; }
  .notes { margin-top: 22px; padding: 14px; background: #EFF6FF;
           border-left: 5px solid #1E40AF; border-radius: 8px;
           font-size: 18px; color: #0F172A; }
  .signature { margin-top: 50px; display: flex; justify-content: space-between;
               font-size: 17px; color: #64748B; }
  .signature .line { border-top: 1.5px solid #8494B0; padding-top: 6px;
                     width: 200px; text-align: center; font-weight: 600; }
  .footer { margin-top: 35px; padding-top: 12px; border-top: 1.5px solid #D6E3F8;
            font-size: 18px; color: #8494B0; text-align: center; font-weight: 600; }
  .badge { display: inline-block; padding: 4px 12px; border-radius: 6px;
           font-size: 17px; font-weight: 800; }
  .badge-cash { background: #DCFCE7; color: #059669; }
  .badge-credit { background: #FEF3C7; color: #D97706; }
`;
}

export async function printHtml(html: string): Promise<PrintResult> {
  try {
    await Print.printAsync({ html });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: String(e) };
  }
}

export async function shareHtmlAsPdf(
  html: string,
  fileName: string
): Promise<PrintResult> {
  try {
    const { uri } = await Print.printToFileAsync({ html });
    const can = await Sharing.isAvailableAsync();
    if (!can) return { success: false, error: "المشاركة غير متوفرة" };
    await Sharing.shareAsync(uri, {
      mimeType: "application/pdf",
      dialogTitle: fileName,
      UTI: "com.adobe.pdf",
    });
    return { success: true };
  } catch (e: any) {
    return { success: false, error: String(e) };
  }
}
async function buildHeaderBlock(docTitle: string, docNumber: string, dateStr: string) {
  const s = await getSettings();
  const logo = s.showLogo ? await getLogoBase64() : null;

  const contactLines: string[] = [];
  const phones = [s.companyPhone1, s.companyPhone2].filter(Boolean).join(" / ");
  if (phones) contactLines.push("📞 " + phones);
  if (s.companyAddress) contactLines.push("📍 " + s.companyAddress);
  if (s.companyEmail) contactLines.push("✉️ " + s.companyEmail);
  if (s.companyWebsite) contactLines.push("🌐 " + s.companyWebsite);
  if (s.taxNumber) contactLines.push("الرقم الضريبي: " + s.taxNumber);
  if (s.commercialRegister) contactLines.push("السجل التجاري: " + s.commercialRegister);

  return `
    <div class="header">
      <div>
        ${logo ? `<img src="${logo}" style="height:100px; object-fit:contain; display:block; margin-bottom:12px;" />` : ""}
        <div class="brand">${s.companyNameAr || "فلوكس"}</div>
        <div class="brand-sub">${s.companyNameEn || ""}</div>
        <div class="company-info">${contactLines.join("<br/>")}</div>
      </div>
      <div style="text-align:left;">
        <div class="doc-title">${docTitle}</div>
        <div class="meta">رقم: ${docNumber}</div>
        <div class="meta">التاريخ: ${dateStr}</div>
      </div>
    </div>
  `;
}

export type InvoicePrintLine = {
  itemName: string;
  itemSku: string;
  unit: string;
  quantity: number;
  unitPrice: number;
};

export type InvoiceTemplate = "classic" | "modern";

export type InvoicePrintData = {
  type: "sales" | "purchase";
  invoiceNo: string;
  createdAt: number;
  partyLabel: string;
  partyName: string;
  partyPhone?: string;
  currencyCode: string;
  currencySymbol: string;
  exchangeRate: number;
  isBase: boolean;
  paymentType: "cash" | "credit";
  cashboxName?: string;
  lines: InvoicePrintLine[];
  subtotal?: number;
  discountType?: "percent" | "fixed" | null;
  discountValue?: number;
  discountAmount?: number;
  total: number;
  notes?: string;
  template?: InvoiceTemplate;
};

export async function buildInvoiceHtml(data: InvoicePrintData): Promise<string> {
  if (data.template === "modern") return buildModernInvoiceHtml(data);
  const s = await getSettings();
  const docTitle = data.type === "sales" ? "فاتورة مبيعات" : "فاتورة مشتريات";
  const dateStr = new Date(data.createdAt).toLocaleString("ar-EG");
  const paymentLabel = data.paymentType === "cash" ? "نقدي" : "أجل";
  const paymentClass = data.paymentType === "cash" ? "badge-cash" : "badge-credit";
  const symbol = data.currencySymbol || data.currencyCode;
  const baseTotal = data.isBase ? data.total : data.total * (Number(data.exchangeRate) || 1);

  const headerBlock = await buildHeaderBlock(docTitle, data.invoiceNo, dateStr);

  const rows = data.lines.map(l => `
    <tr>
      <td>${l.itemName}</td>
      <td>${l.itemSku || "—"}</td>
      <td>${l.quantity} ${l.unit}</td>
      <td>${l.unitPrice.toFixed(2)}</td>
      <td>${(l.quantity * l.unitPrice).toFixed(2)}</td>
    </tr>
  `).join("");

  return `<!DOCTYPE html>
  <html lang="ar" dir="rtl">
  <head><meta charset="utf-8" /><title>${docTitle}</title><style>${baseStyles()}</style></head>
  <body>
    ${headerBlock}

    <div class="info-grid">
      <div class="info-cell">
        <div class="info-label">${data.partyLabel}</div>
        <div class="info-value">${data.partyName}</div>
        ${data.partyPhone ? `<div class="info-label" style="margin-top:4px;">الهاتف: ${data.partyPhone}</div>` : ""}
      </div>
      <div class="info-cell">
        <div class="info-label">تفاصيل الدفع</div>
        <div class="info-value">
          <span class="badge ${paymentClass}">${paymentLabel}</span>
        </div>
        <div class="info-label" style="margin-top:4px;">العملة: ${data.currencyCode}</div>
        ${!data.isBase ? `<div class="info-label">سعر الصرف: ${Number(data.exchangeRate || 1).toFixed(4)}</div>` : ""}
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th>الصنف</th>
          <th>الرمز</th>
          <th>الكمية</th>
          <th>السعر</th>
          <th>الإجمالي</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>

    <div class="totals">
      <div class="totals-box">
        ${(data.discountAmount ?? 0) > 0 ? `
          <div class="total-row">
            <span>الإجمالي الفرعي</span>
            <span>${(data.subtotal ?? data.total).toFixed(2)} ${symbol}</span>
          </div>
          <div class="total-row" style="color:#DC2626;">
            <span>الخصم ${data.discountType === "percent" ? `(${data.discountValue}%)` : ""}</span>
            <span>- ${(data.discountAmount || 0).toFixed(2)} ${symbol}</span>
          </div>
        ` : ''}
        <div class="total-row grand">
          <span>الإجمالي النهائي</span>
          <span>${data.total.toFixed(2)} ${symbol}</span>
        </div>
      </div>
    </div>

    ${data.notes ? `<div class="notes"><strong>ملاحظات:</strong> ${data.notes}</div>` : ""}

    <div class="footer">${s.invoiceFooterText || s.companyNameAr}</div>
  </body>
  </html>`;
}

async function buildModernInvoiceHtml(data: InvoicePrintData): Promise<string> {
  const s = await getSettings();
  const logo = s.showLogo ? await getLogoBase64() : null;
  const phones = [s.companyPhone1, s.companyPhone2].filter(Boolean).join(" / ");
  const docTitle = data.type === "sales" ? "فاتورة مبيعات" : "فاتورة مشتريات";
  const dateStr = new Date(data.createdAt).toLocaleString("ar-EG");
  const symbol = data.currencySymbol || data.currencyCode;
  const paymentLabel = data.paymentType === "cash" ? "نقدي" : "أجل";
  const rows = data.lines.map((l, index) => `
    <tr>
      <td style="color:#64748B;">${index + 1}</td>
      <td><strong>${l.itemName}</strong><br/><small>${l.itemSku || "بدون رمز"}</small></td>
      <td>${l.quantity} ${l.unit}</td>
      <td>${l.unitPrice.toFixed(2)} ${symbol}</td>
      <td>${(l.quantity * l.unitPrice).toFixed(2)} ${symbol}</td>
    </tr>`).join("");

  return `<!DOCTYPE html>
  <html lang="ar" dir="rtl">
  <head><meta charset="utf-8" /><title>${docTitle} ${data.invoiceNo}</title>
    <style>
      @page { size: A4; margin: 10mm; }
      * { box-sizing: border-box; }
      body { font-family: -apple-system, "Segoe UI", Tahoma, Arial, sans-serif; direction: rtl; color:#172033; margin:0; font-size:16px; line-height:1.55; }
      .modern-head { background:#EFF6FF; color:#0F172A; border:1px solid #BFDBFE; border-top:6px solid #2563EB; border-radius:18px; padding:24px; margin-bottom:18px; }
      .modern-head .logo { height:72px; max-width:180px; object-fit:contain; margin-bottom:8px; }
      .modern-head .brand { font-size:28px; font-weight:900; color:#1E3A8A; }
      .modern-head .sub { color:#475569; margin-top:4px; }
      .modern-head .contact { color:#1D4ED8; font-size:13px; margin-top:8px; }
      .modern-title { margin-top:22px; display:flex; justify-content:space-between; align-items:end; }
      .modern-title h1 { margin:0; font-size:25px; color:#0F172A; }
      .modern-title div { color:#475569; font-size:14px; }
      .modern-cards { display:flex; gap:10px; margin-bottom:18px; }
      .modern-card { flex:1; border:1px solid #DBEAFE; border-radius:12px; padding:12px; background:#F8FAFC; }
      .modern-label { color:#64748B; font-size:12px; font-weight:700; }
      .modern-value { font-size:18px; font-weight:900; margin-top:3px; }
      table { width:100%; border-collapse:separate; border-spacing:0; overflow:hidden; border:1px solid #E2E8F0; border-radius:12px; }
      th { background:#2563EB; color:#fff; padding:12px 10px; text-align:right; }
      td { padding:12px 10px; border-bottom:1px solid #E2E8F0; }
      tr:last-child td { border-bottom:0; }
      .modern-total { margin-top:18px; margin-right:auto; width:58%; border-radius:14px; background:#EFF6FF; padding:14px 18px; }
      .modern-total-row { display:flex; justify-content:space-between; padding:6px 0; }
      .modern-total-row.grand { border-top:2px solid #2563EB; margin-top:6px; padding-top:12px; color:#1D4ED8; font-size:22px; font-weight:900; }
      .modern-note { margin-top:18px; padding:12px 14px; border-right:4px solid #F97316; background:#FFF7ED; border-radius:8px; }
      .modern-footer { margin-top:30px; border-top:1px solid #E2E8F0; padding-top:10px; text-align:center; color:#64748B; }
    </style>
  </head>
  <body>
    <div class="modern-head">
      ${logo ? `<img class="logo" src="${logo}" />` : ""}
      <div class="brand">${s.companyNameAr || "فلوكس"}</div>
      <div class="sub">${s.companyNameEn || ""}</div>
      ${phones ? `<div class="contact">☎ ${phones}</div>` : ""}
      <div class="modern-title"><h1>${docTitle}</h1><div>رقم ${data.invoiceNo}<br/>${dateStr}</div></div>
    </div>
    <div class="modern-cards">
      <div class="modern-card"><div class="modern-label">${data.partyLabel}</div><div class="modern-value">${data.partyName}</div>${data.partyPhone ? `<div class="modern-label">${data.partyPhone}</div>` : ""}</div>
      <div class="modern-card"><div class="modern-label">طريقة الدفع</div><div class="modern-value">${paymentLabel}</div><div class="modern-label">العملة: ${data.currencyCode}${!data.isBase ? ` · سعر الصرف ${Number(data.exchangeRate || 1).toFixed(4)}` : ""}</div></div>
    </div>
    <table><thead><tr><th>#</th><th>الصنف والرمز</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="modern-total">
      ${(data.discountAmount ?? 0) > 0 ? `<div class="modern-total-row"><span>الإجمالي الفرعي</span><span>${(data.subtotal ?? data.total).toFixed(2)} ${symbol}</span></div><div class="modern-total-row" style="color:#DC2626;"><span>الخصم ${data.discountType === "percent" ? `(${data.discountValue ?? 0}%)` : ""}</span><span>- ${(data.discountAmount || 0).toFixed(2)} ${symbol}</span></div>` : ""}
      <div class="modern-total-row grand"><span>الإجمالي</span><span>${data.total.toFixed(2)} ${symbol}</span></div>
    </div>
    ${data.notes ? `<div class="modern-note"><strong>ملاحظات:</strong> ${data.notes}</div>` : ""}
    <div class="modern-footer">${s.invoiceFooterText || s.companyNameAr}</div>
  </body></html>`;
}

export type VoucherPrintData = {
  voucherNo: string;
  voucherType: "receipt" | "payment";
  createdAt: number;
  partyName: string;
  cashboxName: string;
  amount: number;
  currencySymbol: string;
  description?: string;
};

export async function buildVoucherHtml(data: VoucherPrintData): Promise<string> {
  const s = await getSettings();
  const title = data.voucherType === "receipt" ? "سند قبض" : "سند دفع";
  const dateStr = new Date(data.createdAt).toLocaleString("ar-EG");
  const badgeClass =
    data.voucherType === "receipt" ? "badge-cash" : "badge-credit";

  const signaturesHtml = s.showSignatures
    ? `<div class="signature">
         <div class="line">${s.signatureRight || "توقيع المستلم"}</div>
         <div class="line">${s.signatureLeft || "توقيع المسؤول"}</div>
       </div>`
    : "";

  const headerBlock = await buildHeaderBlock(title, data.voucherNo, dateStr);

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8" /><title>${title}</title><style>${baseStyles()}</style></head>
<body>
  ${headerBlock}

  <div class="info-grid">
    <div class="info-cell">
      <div class="info-label">الطرف</div>
      <div class="info-value">${data.partyName}</div>
    </div>
    <div class="info-cell">
      <div class="info-label">الصندوق</div>
      <div class="info-value">${data.cashboxName}</div>
    </div>
  </div>

  <div style="margin-top:30px; padding:26px; background:#EFF6FF; border:2px solid #D6E3F8;
              border-radius:12px; text-align:center;">
    <div class="info-label" style="font-size:14px;">المبلغ</div>
    <div style="font-size:38px; font-weight:800; color:#F97316; margin-top:10px;">
      ${data.amount.toFixed(2)} ${data.currencySymbol}
    </div>
    <div style="margin-top:12px;">
      <span class="badge ${badgeClass}">${title}</span>
    </div>
  </div>

  ${data.description ? `<div class="notes"><strong>البيان:</strong> ${data.description}</div>` : ""}

  ${signaturesHtml}

  <div class="footer">${s.invoiceFooterText || s.companyNameAr}</div>
</body>
</html>`;
}

export type JournalPrintData = {
  entryNo: string;
  createdAt: number;
  description: string;
  totalDebit: number;
  totalCredit: number;
  lines: Array<{
    accountCode: string;
    accountName: string;
    debit: number;
    credit: number;
  }>;
};

export async function buildJournalHtml(data: JournalPrintData): Promise<string> {
  const s = await getSettings();
  const dateStr = new Date(data.createdAt).toLocaleString("ar-EG");
  const rows = data.lines
    .map(
      (l) => `
      <tr>
        <td style="font-family:monospace; font-weight:700;">${l.accountCode}</td>
        <td>${l.accountName}</td>
        <td style="width:110px; font-weight:700;">${l.debit > 0 ? l.debit.toFixed(2) : "-"}</td>
        <td style="width:110px; font-weight:700;">${l.credit > 0 ? l.credit.toFixed(2) : "-"}</td>
      </tr>`
    )
    .join("");

  const headerBlock = await buildHeaderBlock("قيد يومية", data.entryNo, dateStr);

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8" /><title>قيد ${data.entryNo}</title><style>${baseStyles()}</style></head>
<body>
  ${headerBlock}

  <div class="notes" style="margin-bottom:18px;">
    <strong>البيان:</strong> ${data.description}
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:110px;">رمز الحساب</th>
        <th>اسم الحساب</th>
        <th>مدين</th>
        <th>دائن</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
    <tfoot>
      <tr style="background:#EFF6FF; font-weight:800; color:#1E40AF;">
        <td colspan="2" style="text-align:right; font-size:16px;">الإجمالي</td>
        <td style="font-size:16px;">${data.totalDebit.toFixed(2)}</td>
        <td style="font-size:16px;">${data.totalCredit.toFixed(2)}</td>
      </tr>
    </tfoot>
  </table>

  <div class="footer">${s.invoiceFooterText || s.companyNameAr}</div>
</body>
</html>`;
}
