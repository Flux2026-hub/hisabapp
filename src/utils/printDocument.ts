import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { getSettings } from "./getSettings";
import { getLogoBase64 } from "./logoBase64";

export type PrintResult = { success: boolean; error?: string };

function escHtml(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtMoney(v: unknown, decimals = 2): string {
  const n = Number(v);
  const safe = Number.isFinite(n) ? n : 0;
  return safe.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtDocDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  const d = new Date(ts);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
}

function baseStyles() {
  return `
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; box-shadow: none !important; }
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
  table { width: 100%; border-collapse: collapse; margin-top: 12px; font-variant-numeric: tabular-nums; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  th { background: #EA580C; color: #FFFFFF; padding: 12px 10px; font-size: 18px;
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
  if (phones) contactLines.push("هاتف: " + escHtml(phones));
  if (s.companyAddress) contactLines.push("العنوان: " + escHtml(s.companyAddress));
  if (s.companyEmail) contactLines.push("البريد: " + escHtml(s.companyEmail));
  if (s.companyWebsite) contactLines.push("الموقع: " + escHtml(s.companyWebsite));
  if (s.taxNumber) contactLines.push("الرقم الضريبي: " + escHtml(s.taxNumber));
  if (s.commercialRegister) contactLines.push("السجل التجاري: " + escHtml(s.commercialRegister));

  return `
    <div class="header">
      <div>
        <div class="brand">${escHtml(s.companyNameAr || "فلوكس")}</div>
        ${s.companyNameEn ? `<div class="brand-sub">${escHtml(s.companyNameEn)}</div>` : ""}
        <div class="company-info">${contactLines.join("<br/>")}</div>
      </div>
      <div style="text-align:left;">
        ${logo ? `<img src="${logo}" style="height:72px; object-fit:contain; display:block; margin-right:auto; margin-bottom:10px;" />` : ""}
        <div class="doc-title">${escHtml(docTitle)}</div>
        <div class="meta">رقم: ${escHtml(docNumber)}</div>
        <div class="meta">التاريخ: ${escHtml(dateStr)}</div>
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
  const dateStr = fmtDocDate(data.createdAt);
  const paymentLabel = data.paymentType === "cash" ? "نقدي" : "آجل";
  const paymentClass = data.paymentType === "cash" ? "badge-cash" : "badge-credit";
  const symbol = data.currencySymbol || data.currencyCode;

  const headerBlock = await buildHeaderBlock(docTitle, data.invoiceNo, dateStr);

  const rows = data.lines
    .map(
      (l: InvoicePrintLine) => `
    <tr>
      <td>${escHtml(l.itemName)}</td>
      <td>${escHtml(l.itemSku || "—")}</td>
      <td>${l.quantity} ${escHtml(l.unit)}</td>
      <td>${fmtMoney(l.unitPrice)}</td>
      <td>${fmtMoney(l.quantity * l.unitPrice)}</td>
    </tr>`
    )
    .join("");

  return `<!DOCTYPE html>
  <html lang="ar" dir="rtl">
  <head><meta charset="utf-8" /><title>${escHtml(docTitle)}</title><style>${baseStyles()}</style></head>
  <body>
    ${headerBlock}

    <div class="info-grid">
      <div class="info-cell">
        <div class="info-label">${escHtml(data.partyLabel)}</div>
        <div class="info-value">${escHtml(data.partyName)}</div>
        ${data.partyPhone ? `<div class="info-label" style="margin-top:4px;">الهاتف: ${escHtml(data.partyPhone)}</div>` : ""}
      </div>
      <div class="info-cell">
        <div class="info-label">تفاصيل الدفع</div>
        <div class="info-value">
          <span class="badge ${paymentClass}">${paymentLabel}</span>
        </div>
        <div class="info-label" style="margin-top:4px;">العملة: ${escHtml(data.currencyCode)}</div>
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
        ${
          (data.discountAmount ?? 0) > 0
            ? `
          <div class="total-row">
            <span>الإجمالي الفرعي</span>
            <span>${fmtMoney(data.subtotal ?? data.total)} ${escHtml(symbol)}</span>
          </div>
          <div class="total-row" style="color:#DC2626;">
            <span>الخصم ${data.discountType === "percent" ? `(${data.discountValue ?? 0}%)` : ""}</span>
            <span>- ${fmtMoney(data.discountAmount || 0)} ${escHtml(symbol)}</span>
          </div>
        `
            : ""
        }
        <div class="total-row grand">
          <span>الإجمالي النهائي</span>
          <span>${fmtMoney(data.total)} ${escHtml(symbol)}</span>
        </div>
      </div>
    </div>

    ${data.notes ? `<div class="notes"><strong>ملاحظات:</strong> ${escHtml(data.notes)}</div>` : ""}

    <div class="footer">${escHtml(s.invoiceFooterText || s.companyNameAr || "فلوكس")}</div>
  </body>
  </html>`;
}

async function buildModernInvoiceHtml(data: InvoicePrintData): Promise<string> {
  const s = await getSettings();
  const logo = s.showLogo ? await getLogoBase64() : null;
  const phones = [s.companyPhone1, s.companyPhone2].filter(Boolean).join(" / ");
  const docTitle = data.type === "sales" ? "فاتورة مبيعات" : "فاتورة مشتريات";
  const dateStr = fmtDocDate(data.createdAt);
  const symbol = data.currencySymbol || data.currencyCode;
  const paymentLabel = data.paymentType === "cash" ? "نقدي" : "آجل";
  const hasDiscount = (data.discountAmount ?? 0) > 0;

  const sigRight = s.signatureRight || "توقيع البائع / المندوب";
  const sigLeft = s.signatureLeft || "توقيع المستلم";

  const rows = data.lines
    .map(
      (l: InvoicePrintLine, index: number) => `
      <tr>
        <td class="td-center" style="color:#64748B; font-weight:700;">${index + 1}</td>
        <td>
          <div class="item-name">${escHtml(l.itemName)}</div>
          ${l.itemSku ? `<div class="item-sku">${escHtml(l.itemSku)}</div>` : ""}
        </td>
        <td class="td-center" style="font-weight:700;">${l.quantity} ${escHtml(l.unit)}</td>
        <td class="td-left">${fmtMoney(l.unitPrice)} ${escHtml(symbol)}</td>
        <td class="td-left" style="color:#0B2545;">${fmtMoney(l.quantity * l.unitPrice)} ${escHtml(symbol)}</td>
      </tr>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>${escHtml(docTitle)} ${escHtml(data.invoiceNo)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; box-shadow: none !important; }
  body {
    font-family: -apple-system, "Segoe UI", Tahoma, Arial, sans-serif;
    direction: rtl;
    color: #0F172A;
    background: #FFFFFF;
    margin: 0;
    padding: 0;
    font-size: 13px;
    line-height: 1.5;
  }

  .header-card {
    background: #EFF6FF;
    border: 1px solid #DBEAFE;
    border-top: 4px solid #2563EB;
    border-radius: 12px;
    padding: 18px 22px 16px 22px;
    margin-bottom: 14px;
  }
  .layout-table { width: 100%; border-collapse: collapse; }
  .layout-table td { border: none; padding: 0; vertical-align: middle; }

  .brand-wrap {
    padding-bottom: 14px;
    border-bottom: 1px solid #DBEAFE;
  }
  .company-name {
    font-size: 20px;
    font-weight: 800;
    color: #0B2545;
    line-height: 1.3;
  }
  .company-en {
    font-size: 11px;
    font-weight: 600;
    color: #64748B;
    letter-spacing: 0.7px;
    margin-top: 2px;
  }
  .company-phone {
    font-size: 12.5px;
    font-weight: 700;
    color: #1E40AF;
    margin-top: 6px;
  }
  .phone-num {
    direction: ltr;
    unicode-bidi: embed;
    display: inline-block;
  }
  .phone-icon {
    display: inline-block;
    vertical-align: -2px;
    margin-left: 6px;
  }
  .logo-img {
    height: 62px;
    max-width: 150px;
    width: auto;
    object-fit: contain;
    display: block;
    margin-right: auto;
  }

  .doc-wrap { padding-top: 13px; }
  .doc-title {
    font-size: 19px;
    font-weight: 800;
    color: #0B2545;
  }
  .doc-meta { text-align: left; }
  .inv-no {
    font-size: 16px;
    font-weight: 800;
    color: #0B2545;
    line-height: 1.35;
  }
  .inv-no-val {
    color: #1E40AF;
    direction: ltr;
    unicode-bidi: embed;
    display: inline-block;
    margin-right: 4px;
  }
  .inv-date {
    font-size: 13.5px;
    font-weight: 700;
    color: #1E293B;
    margin-top: 2px;
  }
  .date-val {
    direction: ltr;
    unicode-bidi: embed;
    display: inline-block;
    margin-right: 4px;
  }

  .info-grid {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 16px;
  }
  .info-grid td { padding: 0; vertical-align: top; }
  .info-box {
    background: #FFFFFF;
    border: 1px solid #E2E8F0;
    border-radius: 10px;
    padding: 12px 16px;
    min-height: 82px;
  }
  .info-label {
    font-size: 11.5px;
    font-weight: 600;
    color: #64748B;
    margin-bottom: 3px;
  }
  .info-val {
    font-size: 15px;
    font-weight: 800;
    color: #0F172A;
  }
  .info-sub {
    font-size: 12px;
    font-weight: 700;
    color: #475569;
    margin-top: 3px;
  }

  .table-wrap {
    border: 1px solid #E2E8F0;
    border-radius: 10px;
    overflow: hidden;
    margin-bottom: 18px;
  }
  table.items {
    width: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }
  table.items thead { display: table-header-group; }
  table.items tr { page-break-inside: avoid; }
  table.items thead th {
    background: #EA580C;
    color: #FFFFFF;
    font-size: 13px;
    font-weight: 700;
    padding: 11px 14px;
    text-align: right;
  }
  table.items thead th.center { text-align: center; }
  table.items thead th.left { text-align: left; }
  table.items tbody td {
    padding: 13px 14px;
    font-size: 13.5px;
    color: #0F172A;
    border-bottom: 1px solid #F1F5F9;
    vertical-align: middle;
  }
  table.items tbody tr:last-child td { border-bottom: none; }
  .td-center { text-align: center; }
  .td-left { text-align: left; font-weight: 700; }
  .item-name { font-weight: 700; color: #0F172A; font-size: 14px; }
  .item-sku { font-size: 11.5px; color: #64748B; margin-top: 2px; font-weight: 600; }

  .total-outer {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 24px;
  }
  .total-outer td { border: none; padding: 0; }
  .total-card {
    background: #EFF6FF;
    border: 1px solid #DBEAFE;
    border-radius: 12px;
    padding: 16px 20px 18px 20px;
  }
  .sub-totals {
    margin-bottom: 10px;
  }
  .sub-row-table {
    width: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }
  .sub-row-table td {
    border: none;
    padding: 3px 0;
    font-size: 13px;
    font-weight: 700;
    color: #334155;
  }
  .sub-row-table td.val { text-align: left; }
  .sub-row-table tr.disc td { color: #DC2626; }
  .total-inner-wrap {
    border-top: 2px solid #2B5499;
    padding-top: 12px;
  }
  .total-inner { width: 100%; border-collapse: collapse; }
  .total-inner td { border: none; padding: 0; vertical-align: middle; }
  .total-label {
    font-size: 17px;
    font-weight: 800;
    color: #1E3A8A;
    text-align: right;
  }
  .total-val {
    font-size: 19px;
    font-weight: 800;
    color: #1E40AF;
    text-align: left;
    font-variant-numeric: tabular-nums;
  }

  .modern-note {
    margin-bottom: 22px;
    padding: 11px 14px;
    border: 1px solid #FED7AA;
    border-right: 4px solid #EA580C;
    background: #FFF7ED;
    border-radius: 8px;
    font-size: 12.5px;
    color: #7C2D12;
  }

  .sig-table {
    width: 100%;
    border-collapse: collapse;
    margin-top: 24px;
    margin-bottom: 24px;
  }
  .sig-table td { padding: 0; text-align: center; }
  .sig-line {
    border-bottom: 1px dashed #94A3B8;
    height: 28px;
    margin-bottom: 6px;
  }
  .sig-label {
    font-size: 12px;
    font-weight: 700;
    color: #475569;
  }

  .footer {
    border-top: 1px solid #E2E8F0;
    padding-top: 12px;
    text-align: center;
    font-size: 12.5px;
    font-weight: 600;
    color: #64748B;
  }
</style>
</head>
<body>
  <div class="header-card">
    <div class="brand-wrap">
      <table class="layout-table">
        <tr>
          <td style="text-align: right;">
            <div class="company-name">${escHtml(s.companyNameAr || "فلوكس")}</div>
            ${s.companyNameEn ? `<div class="company-en">${escHtml(s.companyNameEn)}</div>` : ""}
            ${
              phones
                ? `<div class="company-phone">
                    <svg class="phone-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#1E40AF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>
                    </svg>
                    <span class="phone-num">${escHtml(phones)}</span>
                  </div>`
                : ""
            }
          </td>
          ${
            logo
              ? `<td style="width: 140px; text-align: left;">
                  <img class="logo-img" src="${logo}" alt="logo" />
                </td>`
              : ""
          }
        </tr>
      </table>
    </div>

    <div class="doc-wrap">
      <table class="layout-table">
        <tr>
          <td style="text-align: right;">
            <div class="doc-title">${escHtml(docTitle)}</div>
          </td>
          <td class="doc-meta">
            <div class="inv-no">رقم الفاتورة:<span class="inv-no-val">${escHtml(data.invoiceNo)}</span></div>
            <div class="inv-date">التاريخ:<span class="date-val">${escHtml(dateStr)}</span></div>
          </td>
        </tr>
      </table>
    </div>
  </div>

  <table class="info-grid">
    <tr>
      <td style="width: 49%;">
        <div class="info-box">
          <div class="info-label">${escHtml(data.partyLabel)}</div>
          <div class="info-val">${escHtml(data.partyName)}</div>
          ${data.partyPhone ? `<div class="info-sub">الهاتف: ${escHtml(data.partyPhone)}</div>` : ""}
        </div>
      </td>
      <td style="width: 2%;"></td>
      <td style="width: 49%;">
        <div class="info-box">
          <div class="info-label">طريقة الدفع</div>
          <div class="info-val">${paymentLabel}</div>
          <div class="info-sub">العملة: ${escHtml(data.currencyCode)}${!data.isBase ? ` · الصرف: ${Number(data.exchangeRate || 1).toFixed(4)}` : ""}</div>
        </div>
      </td>
    </tr>
  </table>

  <div class="table-wrap">
    <table class="items">
      <thead>
        <tr>
          <th class="center" style="width: 7%;">#</th>
          <th style="width: 45%;">الصنف والرمز</th>
          <th class="center" style="width: 15%;">الكمية</th>
          <th class="left" style="width: 16%;">سعر الوحدة</th>
          <th class="left" style="width: 17%;">الإجمالي</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  </div>

  <table class="total-outer">
    <tr>
      <td style="width: 42%;"></td>
      <td style="width: 58%;">
        <div class="total-card">
          ${
            hasDiscount
              ? `<div class="sub-totals">
                  <table class="sub-row-table">
                    <tr>
                      <td>الإجمالي الفرعي</td>
                      <td class="val">${fmtMoney(data.subtotal ?? data.total)} ${escHtml(symbol)}</td>
                    </tr>
                    <tr class="disc">
                      <td>الخصم ${data.discountType === "percent" ? `(${data.discountValue ?? 0}%)` : ""}</td>
                      <td class="val">- ${fmtMoney(data.discountAmount || 0)} ${escHtml(symbol)}</td>
                    </tr>
                  </table>
                </div>`
              : ""
          }
          <div class="total-inner-wrap">
            <table class="total-inner">
              <tr>
                <td class="total-label">الإجمالي</td>
                <td class="total-val">${fmtMoney(data.total)} ${escHtml(symbol)}</td>
              </tr>
            </table>
          </div>
        </div>
      </td>
    </tr>
  </table>

  ${data.notes ? `<div class="modern-note"><strong>ملاحظات:</strong> ${escHtml(data.notes)}</div>` : ""}

  <table class="sig-table">
    <tr>
      <td style="width: 44%;">
        <div class="sig-line"></div>
        <div class="sig-label">${escHtml(sigRight)}</div>
      </td>
      <td style="width: 12%;"></td>
      <td style="width: 44%;">
        <div class="sig-line"></div>
        <div class="sig-label">${escHtml(sigLeft)}</div>
      </td>
    </tr>
  </table>

  <div class="footer">${escHtml(s.invoiceFooterText || s.companyNameAr || "فلوكس")}</div>
</body>
</html>`;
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
  const dateStr = fmtDocDate(data.createdAt);
  const badgeClass = data.voucherType === "receipt" ? "badge-cash" : "badge-credit";

  const signaturesHtml = s.showSignatures
    ? `<div class="signature">
         <div class="line">${escHtml(s.signatureRight || "توقيع المستلم")}</div>
         <div class="line">${escHtml(s.signatureLeft || "توقيع المسؤول")}</div>
       </div>`
    : "";

  const headerBlock = await buildHeaderBlock(title, data.voucherNo, dateStr);

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8" /><title>${escHtml(title)}</title><style>${baseStyles()}</style></head>
<body>
  ${headerBlock}

  <div class="info-grid">
    <div class="info-cell">
      <div class="info-label">الطرف</div>
      <div class="info-value">${escHtml(data.partyName)}</div>
    </div>
    <div class="info-cell">
      <div class="info-label">الصندوق</div>
      <div class="info-value">${escHtml(data.cashboxName)}</div>
    </div>
  </div>

  <div style="margin-top:30px; padding:26px; background:#EFF6FF; border:2px solid #D6E3F8;
              border-radius:12px; text-align:center;">
    <div class="info-label" style="font-size:14px;">المبلغ</div>
    <div style="font-size:38px; font-weight:800; color:#F97316; margin-top:10px;">
      ${fmtMoney(data.amount)} ${escHtml(data.currencySymbol)}
    </div>
    <div style="margin-top:12px;">
      <span class="badge ${badgeClass}">${escHtml(title)}</span>
    </div>
  </div>

  ${data.description ? `<div class="notes"><strong>البيان:</strong> ${escHtml(data.description)}</div>` : ""}

  ${signaturesHtml}

  <div class="footer">${escHtml(s.invoiceFooterText || s.companyNameAr || "فلوكس")}</div>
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
  const dateStr = fmtDocDate(data.createdAt);
  const rows = data.lines
    .map(
      (l: { accountCode: string; accountName: string; debit: number; credit: number }) => `
      <tr>
        <td style="font-family:monospace; font-weight:700;">${escHtml(l.accountCode)}</td>
        <td>${escHtml(l.accountName)}</td>
        <td style="width:110px; font-weight:700;">${l.debit > 0 ? fmtMoney(l.debit) : "-"}</td>
        <td style="width:110px; font-weight:700;">${l.credit > 0 ? fmtMoney(l.credit) : "-"}</td>
      </tr>`
    )
    .join("");

  const headerBlock = await buildHeaderBlock("قيد يومية", data.entryNo, dateStr);

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8" /><title>قيد ${escHtml(data.entryNo)}</title><style>${baseStyles()}</style></head>
<body>
  ${headerBlock}

  <div class="notes" style="margin-bottom:18px;">
    <strong>البيان:</strong> ${escHtml(data.description)}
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
        <td style="font-size:16px;">${fmtMoney(data.totalDebit)}</td>
        <td style="font-size:16px;">${fmtMoney(data.totalCredit)}</td>
      </tr>
    </tfoot>
  </table>

  <div class="footer">${escHtml(s.invoiceFooterText || s.companyNameAr || "فلوكس")}</div>
</body>
</html>`;
}
