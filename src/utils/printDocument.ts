import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { Asset } from "expo-asset";
import * as FileSystem from "expo-file-system/legacy";
import { getSettings } from "./getSettings";
import { getLogoBase64 } from "./logoBase64";

function buildInvoiceQrSvg(payload: string, px = 86): string {
  try {
    const QRCore = require("qrcode/lib/core/qrcode");
    const qr = QRCore.create(payload, { errorCorrectionLevel: "M" });
    const size = qr.modules.size;
    const pad = 2;
    let d = "";
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (qr.modules.get(r, c)) d += `M${c + pad},${r + pad}h1v1h-1z`;
      }
    }
    const vb = size + pad * 2;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${vb} ${vb}" shape-rendering="crispEdges"><rect width="${vb}" height="${vb}" fill="#FFFFFF"/><path d="${d}" fill="#102338"/></svg>`;
  } catch {
    return "";
  }
}

function buildInvoiceQrPayload(s: any, data: InvoicePrintData, dateStr: string): string {
  return [
    `الشركة: ${s.companyNameAr || "فلوكس"}`,
    `الفاتورة: ${data.invoiceNo}`,
    `التاريخ: ${dateStr}`,
    `الطرف: ${data.partyName}`,
    `الإجمالي: ${fmtMoney(data.total)} ${data.currencyCode}`,
    s.taxNumber ? `الرقم الضريبي: ${s.taxNumber}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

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
    font-family: "IBM Plex Sans Arabic", "Cairo", "Noto Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif;
    direction: rtl; text-align: right; color: #102338;
    font-size: 16px; margin: 0; padding: 0; line-height: 1.6;
    min-height: 268mm; display: flex; flex-direction: column;
  }
  h1 { font-size: 26px; margin: 0 0 6px; color: #1C3854; }
  h2 { font-size: 18px; margin: 22px 0 10px; border-bottom: 1.5px solid #C5D1DE;
       padding-bottom: 6px; color: #1C3854; }
  .header { display: flex; justify-content: space-between; align-items: flex-start;
            padding-bottom: 14px; border-bottom: 2px solid #F97316; margin-bottom: 18px; }
  .brand { font-size: 24px; font-weight: 800; color: #102338; letter-spacing: 0.3px; }
  .brand-sub { display: inline-block; font-size: 15px; color: #C2410C; font-weight: 700; margin-top: 2px; padding-bottom: 5px; margin-bottom: 6px; border-bottom: 1.8px solid #1C3854; }
  .brand-desc { font-size: 14px; color: #1C3854; font-weight: 700; margin-top: 2px; margin-bottom: 4px; }
  .qr-box { margin-top: 16px; display: flex; align-items: center; gap: 12px; padding: 10px 12px; border: 1px solid #C5D1DE; border-radius: 10px; background: #FAFBFD; page-break-inside: avoid; }
  .company-info { font-size: 15px; color: #5E7A99; margin-top: 4px; line-height: 1.5; }
  .doc-title { font-size: 22px; font-weight: 800; color: #102338; }
  .meta { font-size: 15px; color: #244667; margin-top: 5px; font-weight: 700; }
  .info-grid { display: flex; gap: 10px; margin-bottom: 16px; }
  .info-cell { flex: 1; background: #F2F5F8; border: 1px solid #C5D1DE;
               border-radius: 10px; padding: 10px 12px; }
  .info-label { font-size: 13px; color: #5E7A99; margin-bottom: 4px; font-weight: 700; }
  .info-value { font-size: 20px; font-weight: 800; color: #102338; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; font-variant-numeric: tabular-nums; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  th { background: #F2F5F8; color: #102338; padding: 11px 10px; font-size: 16px;
       text-align: right; font-weight: 800; border-bottom: 2.5px solid #F97316; border-top: 1px solid #C5D1DE; }
  td { padding: 11px 10px; border-bottom: 1px solid #E5EBF1; font-size: 16px;
       text-align: right; color: #102338; }
  tr:nth-child(even) td { background: #FAFBFD; }
  .totals { margin-top: 18px; display: flex; justify-content: flex-end; }
  .totals-box { width: 62%; }
  .total-row { display: flex; justify-content: space-between; padding: 8px 0;
               border-bottom: 1px dashed #C5D1DE; font-size: 17px; color: #102338; }
  .total-row.grand { border-top: 2px solid #F97316; border-bottom: none;
                     font-size: 22px; font-weight: 800; color: #C2410C;
                     padding-top: 12px; margin-top: 6px; }
  .notes { margin-top: 20px; padding: 12px 14px; background: #F2F5F8;
           border-right: 4px solid #1C3854; border-radius: 8px;
           font-size: 16px; color: #102338; }
  .signature { margin-top: 46px; display: flex; justify-content: space-between;
               font-size: 15px; color: #5E7A99; }
  .signature .line { border-top: 1px dashed #91A7BD; padding-top: 6px;
                     width: 200px; text-align: center; font-weight: 700; }
  .totals, .notes, .signature { margin-bottom: 18px; }
  .footer { margin-top: auto; padding-top: 12px; border-top: 1px solid #E5EBF1;
            font-size: 15px; color: #5E7A99; text-align: center; font-weight: 600; }
  .badge { display: inline-block; padding: 4px 12px; border-radius: 6px;
           font-size: 15px; font-weight: 800; }
  .badge-cash { background: #DCFCE7; color: #059669; }
  .badge-credit { background: #FFF7ED; color: #C2410C; border: 1px solid #FED7AA; }
`;
}

let cachedFontCss: string | null = null;

async function loadFontBase64(mod: number): Promise<string | null> {
  try {
    const asset = Asset.fromModule(mod);
    if (!asset.localUri) {
      await asset.downloadAsync();
    }
    const uri = asset.localUri || asset.uri;
    if (!uri) return null;
    return await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
  } catch {
    return null;
  }
}

async function getEmbeddedFontCss(): Promise<string> {
  if (cachedFontCss !== null) return cachedFontCss;
  const [plexReg, plexBold, cairoBold] = await Promise.all([
    loadFontBase64(require("../../assets/fonts/IBMPlexSansArabic-Regular.ttf")),
    loadFontBase64(require("../../assets/fonts/IBMPlexSansArabic-Bold.ttf")),
    loadFontBase64(require("../../assets/fonts/Cairo-Bold.ttf")),
  ]);
  const rules: string[] = [];
  if (plexReg) {
    rules.push(`@font-face { font-family: "IBM Plex Sans Arabic"; src: url("data:font/ttf;base64,${plexReg}") format("truetype"); font-weight: 400; font-style: normal; }`);
    rules.push(`@font-face { font-family: "IBM Plex Sans Arabic"; src: url("data:font/ttf;base64,${plexReg}") format("truetype"); font-weight: 500; font-style: normal; }`);
  }
  if (plexBold) {
    rules.push(`@font-face { font-family: "IBM Plex Sans Arabic"; src: url("data:font/ttf;base64,${plexBold}") format("truetype"); font-weight: 600; font-style: normal; }`);
    rules.push(`@font-face { font-family: "IBM Plex Sans Arabic"; src: url("data:font/ttf;base64,${plexBold}") format("truetype"); font-weight: 700; font-style: normal; }`);
    rules.push(`@font-face { font-family: "IBM Plex Sans Arabic"; src: url("data:font/ttf;base64,${plexBold}") format("truetype"); font-weight: 800; font-style: normal; }`);
  }
  if (cairoBold) {
    rules.push(`@font-face { font-family: "Cairo"; src: url("data:font/ttf;base64,${cairoBold}") format("truetype"); font-weight: 700; font-style: normal; }`);
    rules.push(`@font-face { font-family: "Cairo"; src: url("data:font/ttf;base64,${cairoBold}") format("truetype"); font-weight: 800; font-style: normal; }`);
  }
  const css = rules.join("\n");
  if (css) cachedFontCss = css;
  return css;
}

async function injectEmbeddedFonts(html: string): Promise<string> {
  if (html.includes('id="embedded-app-fonts"')) return html;
  const css = await getEmbeddedFontCss();
  if (!css) return html;
  const styleTag = `<style id="embedded-app-fonts">\n${css}\n</style>`;
  if (html.includes("</head>")) {
    return html.replace("</head>", `${styleTag}\n</head>`);
  }
  return `${styleTag}\n${html}`;
}

export async function printHtml(html: string): Promise<PrintResult> {
  try {
    const finalHtml = await injectEmbeddedFonts(html);
    await Print.printAsync({ html: finalHtml });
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
    const finalHtml = await injectEmbeddedFonts(html);
    const sizeMatch = finalHtml.match(/<!--PDF_SIZE:(\d+)x(\d+)-->/);
    const pdfOpts: any = { html: finalHtml };
    if (sizeMatch) {
      pdfOpts.width = Number(sizeMatch[1]);
      pdfOpts.height = Number(sizeMatch[2]);
    }
    const { uri } = await Print.printToFileAsync(pdfOpts);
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
        <div class="brand">${escHtml(s.companyNameAr || "حلول النظافة العصرية")}</div>
        ${s.companyNameEn ? `<div class="brand-sub">${escHtml(s.companyNameEn)}</div>` : ""}
        ${s.companyDescription?.trim() ? `<div class="brand-desc">${escHtml(s.companyDescription.trim())}</div>` : ""}
        <div class="company-info">${contactLines.join("<br/>")}</div>
      </div>
      <div style="text-align:left;">
        ${logo ? `<img src="${logo}" style="height:78px; object-fit:contain; display:block; margin-right:auto; margin-bottom:8px;" />` : ""}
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

export type InvoiceTemplate = "modern" | "a4_print" | "a5" | "thermal80" | "classic";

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
  paidAmount?: number;
  notes?: string;
  template?: InvoiceTemplate;
};

export async function buildInvoiceHtml(data: InvoicePrintData): Promise<string> {
  if (data.template === "thermal80") return buildThermal80InvoiceHtml(data);
  if (data.template === "a5") return buildModernInvoiceHtml(data, "a5");
  if (data.template === "a4_print") return buildModernInvoiceHtml(data, "a4_print");
  if (data.template === "modern" || !data.template) return buildModernInvoiceHtml(data, "screen");
  const s = await getSettings();
  const docTitle = data.type === "sales" ? (s.invoiceHeaderTitle?.trim() || "فاتورة مبيعات") : (s.purchaseInvoiceHeaderTitle?.trim() || "فاتورة مشتريات");
  const dateStr = fmtDocDate(data.createdAt);
  const paidAmtClassic = data.paymentType === "credit" ? Math.max(0, Number(data.paidAmount || 0)) : 0;
  const remainingClassic = Math.max(0, Number(data.total || 0) - paidAmtClassic);
  const paymentLabel = data.paymentType === "cash" ? "نقدي" : paidAmtClassic > 0 ? "آجل (بدفعة مقدمة)" : "آجل";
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

  const cleanNotes = (data.notes || "").trim();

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
        ${paidAmtClassic > 0 ? `
        <div class="total-row" style="color:#059669;font-weight:700;">
          <span>الدفعة المقدمة</span>
          <span>${fmtMoney(paidAmtClassic)} ${escHtml(symbol)}</span>
        </div>
        <div class="total-row" style="color:#C2410C;font-weight:800;border-bottom:none;">
          <span>المتبقي آجل</span>
          <span>${fmtMoney(remainingClassic)} ${escHtml(symbol)}</span>
        </div>` : ""}
      </div>
    </div>

    ${cleanNotes ? `<div class="notes"><strong>ملاحظات:</strong> ${escHtml(cleanNotes)}</div>` : ""}
    ${s.showQR ? (() => { const svg = buildInvoiceQrSvg(buildInvoiceQrPayload(s, data, dateStr), 86); return svg ? `<div class="qr-box">${svg}<div><div style="font-weight:800;color:#102338;font-size:14px;">رمز التحقق الإلكتروني (QR)</div><div style="font-size:12px;color:#5E7A99;">امسح الرمز للتحقق من بيانات الفاتورة رقم ${escHtml(data.invoiceNo)}</div></div></div>` : ""; })() : ""}
    ${s.showSignatures ? `<div class="signature"><div class="line">${escHtml(s.signatureRight || "ختم الشركة وتوقيع المسؤول")}</div><div class="line">${escHtml(s.signatureLeft || "توقيع المستلم")}</div></div>` : ""}

    <div class="footer">${escHtml(s.invoiceFooterText || s.companyNameAr || "حلول النظافة العصرية")}</div>
  </body>
  </html>`;
}

function buildCompactPrintOverrides(variant: "screen" | "a4_print" | "a5"): string {
  if (variant === "screen") return "";
  if (variant === "a4_print") {
    return `<style id="compact-a4-print">
  @page { size: A4 portrait; margin: 0; }
  html, body { -webkit-text-size-adjust: 100%; font-size: 9.8px; line-height: 1.42; }
  .page { padding: 11mm 12mm 10mm 12mm; min-height: 294mm; }
  .corner-decor { width: 205px; height: 136px; }
  .header-table { margin-bottom: 13px; }
  .v-sep { height: 76px; }
  .logo-img { height: 84px; max-width: 196px; }
  .company-name { font-size: 17px; }
  .company-sub { font-size: 9.5px; margin-bottom: 6px; padding-bottom: 4px; }
  .company-desc { font-size: 9.6px; margin-bottom: 5px; }
  .contact-item { font-size: 9.2px; margin-top: 3px; }
  .meta-band { margin-bottom: 11px; }
  .doc-title { font-size: 16.5px; padding-bottom: 4px; }
  .mini-table td { padding: 5px 9px; font-size: 9.5px; }
  .mini-val.orange { font-size: 10.5px; }
  .party-card { padding: 9px 12px; margin-bottom: 12px; }
  .party-sep { height: 64px; }
  .sec-head { margin-bottom: 5px; }
  .sec-head td.title-col { font-size: 10.5px; }
  .icon-badge { width: 22px; height: 22px; line-height: 20px; }
  .field-row td { padding: 3px 0; font-size: 9.5px; }
  .field-lbl { width: 70px; }
  .items-wrap { margin-bottom: 12px; }
  table.items thead th { font-size: 9.5px; padding: 7px 7px; }
  table.items tbody td { font-size: 9.8px; padding: 7px 7px; }
  .item-title { font-size: 10px; }
  .item-sku { font-size: 8.5px; }
  .summary-grid { margin-bottom: 14px; }
  .side-card { padding: 8px 11px; }
  .side-val { font-size: 9.5px; line-height: 1.45; }
  table.totals td { padding: 6px 9px; font-size: 9.8px; }
  tr.t-grand td.t-lbl { font-size: 10.5px; }
  tr.t-grand td.t-val { font-size: 11.5px; }
  .sig-row-grid { margin-bottom: 14px; }
  .stamp-title { font-size: 9.5px; margin-bottom: 4px; }
  .stamp-box { height: 58px; }
  .qr-strip { margin-top: 9px; padding: 6px 8px; }
  .qr-strip svg { width: 62px; height: 62px; }
  .page-footer-anchor { padding-top: 10px; }
  .thanks-table { margin-top: 10px; margin-bottom: 8px; }
  .thanks-text { font-size: 11px; }
  .footer-strip { padding-top: 7px; }
  .footer-strip td { font-size: 9px; }
</style>`;
  }
  return `<!--PDF_SIZE:420x595--><style id="compact-a5-print">
  @page { size: A5 portrait; margin: 0; }
  html, body { -webkit-text-size-adjust: 100%; font-size: 8.5px; line-height: 1.38; }
  .page { padding: 8mm 9mm 7mm 9mm; min-height: 207mm; }
  .corner-decor { width: 155px; height: 102px; }
  .header-table { margin-bottom: 9px; }
  .v-sep { height: 60px; }
  .logo-img { height: 62px; max-width: 146px; }
  .company-name { font-size: 14px; }
  .company-sub { font-size: 8.3px; margin-top: 2px; margin-bottom: 5px; padding-bottom: 3px; }
  .company-desc { font-size: 8.4px; margin-top: -2px; margin-bottom: 4px; }
  .contact-item { font-size: 7.9px; margin-top: 2px; }
  .c-icon { width: 9px; height: 9px; margin-left: 4px; }
  .meta-band { margin-bottom: 8px; }
  .doc-title { font-size: 13.5px; padding-bottom: 3px; border-bottom-width: 2px; }
  .mini-card { border-radius: 7px; }
  .mini-table td { padding: 4px 7px; font-size: 8.2px; }
  .mini-val.orange { font-size: 9px; }
  .party-card { padding: 7px 10px; margin-bottom: 9px; border-radius: 7px; }
  .party-sep { height: 52px; }
  .sec-head { margin-bottom: 4px; }
  .sec-head td.icon-col { width: 20px; }
  .sec-head td.gap-col { width: 5px; }
  .sec-head td.title-col { font-size: 9px; }
  .icon-badge { width: 20px; height: 20px; line-height: 18px; border-radius: 5px; }
  .icon-badge svg { width: 11px; height: 11px; }
  .field-row td { padding: 2px 0; font-size: 8.2px; }
  .field-lbl { width: 60px; }
  .items-wrap { margin-bottom: 9px; border-radius: 7px; }
  table.items thead th { font-size: 8.2px; padding: 5.5px 5px; border-bottom-width: 2px; }
  .num-head-pill { padding: 0 6px; }
  table.items tbody td { font-size: 8.4px; padding: 5.5px 5px; }
  .item-title { font-size: 8.7px; }
  .item-sku { font-size: 7.4px; }
  .summary-grid { margin-bottom: 10px; }
  .side-card { padding: 6px 9px; border-radius: 7px; }
  .side-val { font-size: 8.1px; line-height: 1.4; }
  .totals-wrap { border-radius: 7px; }
  table.totals td { padding: 4.5px 7px; font-size: 8.4px; }
  tr.t-grand td.t-lbl { font-size: 8.9px; }
  tr.t-grand td.t-val { font-size: 9.8px; }
  .sig-row-grid { margin-bottom: 9px; }
  .stamp-title { font-size: 8.2px; margin-bottom: 3px; }
  .stamp-box { height: 44px; border-radius: 7px; }
  .qr-strip { margin-top: 7px; padding: 5px 7px; gap: 7px; border-radius: 6px; }
  .qr-strip svg { width: 52px; height: 52px; }
  .page-footer-anchor { padding-top: 7px; }
  .thanks-table { margin-top: 7px; margin-bottom: 6px; }
  .thanks-text { font-size: 9.5px; padding: 0 9px; }
  .footer-strip { padding-top: 5px; }
  .footer-strip td { font-size: 7.8px; }
  .orange-badge { width: 17px; height: 17px; line-height: 15px; border-radius: 4px; margin-left: 4px; }
  .orange-badge svg { width: 10px; height: 10px; }
</style>`;
}

async function buildThermal80InvoiceHtml(data: InvoicePrintData): Promise<string> {
  const s = await getSettings();
  const logo = s.showLogo ? await getLogoBase64() : null;
  const phones = [s.companyPhone1, s.companyPhone2].filter(Boolean).join(" / ");
  const docTitle = data.type === "sales" ? (s.invoiceHeaderTitle?.trim() || "فاتورة مبيعات") : (s.purchaseInvoiceHeaderTitle?.trim() || "فاتورة مشتريات");
  const dateStr = fmtDocDate(data.createdAt);
  const symbol = data.currencySymbol || data.currencyCode;
  const paidAmtThermal = data.paymentType === "credit" ? Math.max(0, Number(data.paidAmount || 0)) : 0;
  const remainingThermal = Math.max(0, Number(data.total || 0) - paidAmtThermal);
  const paymentLabel = data.paymentType === "cash" ? "نقدي" : paidAmtThermal > 0 ? "آجل (دفعة مقدمة)" : "آجل";
  const discountAmt = Number(data.discountAmount || 0);
  const subtotalAmt =
    data.subtotal !== undefined && data.subtotal !== null
      ? Number(data.subtotal)
      : Number(data.total) + discountAmt;
  const cleanNotes = (data.notes || "").trim();
  const qrSvg = s.showQR ? buildInvoiceQrSvg(buildInvoiceQrPayload(s, data, dateStr), 92) : "";

  const rows = data.lines
    .map(
      (l: InvoicePrintLine, idx: number) => `
      <tr>
        <td style="text-align:right;">
          <div class="it-name">${idx + 1}. ${escHtml(l.itemName)}</div>
          <div class="it-sub">${l.quantity} ${escHtml(l.unit)} × ${fmtMoney(l.unitPrice)}</div>
        </td>
        <td style="text-align:left; font-weight:800; white-space:nowrap;">${fmtMoney(l.quantity * l.unitPrice)}</td>
      </tr>`
    )
    .join("");

  const estHeightPt = Math.min(1800, Math.max(400, 320 + data.lines.length * 30 + (qrSvg ? 110 : 0) + (cleanNotes ? 45 : 0)));

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>${escHtml(docTitle)} ${escHtml(data.invoiceNo)}</title>
<!--PDF_SIZE:227x${estHeightPt}-->
<style>
  @page { size: 80mm auto; margin: 0; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #FFFFFF;
    color: #000000;
    font-family: "IBM Plex Sans Arabic", "Cairo", "Noto Sans Arabic", Tahoma, Arial, sans-serif;
    direction: rtl;
    -webkit-text-size-adjust: 100%;
    font-size: 9.5px;
    line-height: 1.35;
  }
  .receipt { width: 74mm; margin: 0 auto; padding: 3mm 1.5mm 6mm; }
  .center { text-align: center; }
  .logo { max-height: 44px; max-width: 54mm; object-fit: contain; display: block; margin: 0 auto 4px; }
  .co-ar { font-size: 13.5px; font-weight: 800; color: #000; }
  .co-en { font-size: 9.5px; font-weight: 700; color: #222; }
  .co-desc { font-size: 9px; font-weight: 700; color: #111; margin-top: 1px; }
  .co-meta { font-size: 8.2px; color: #222; margin-top: 2px; line-height: 1.35; }
  .sep { border-top: 1px dashed #000; margin: 6px 0; }
  .sep-solid { border-top: 1.5px solid #000; margin: 6px 0; }
  .doc-title { font-size: 11.5px; font-weight: 800; text-align: center; padding: 3px 0; border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; margin: 6px 0; }
  .kv { width: 100%; border-collapse: collapse; margin-bottom: 4px; }
  .kv td { padding: 1.5px 0; font-size: 8.8px; vertical-align: top; }
  .kv td.k { color: #222; font-weight: 700; width: 34%; }
  .kv td.v { color: #000; font-weight: 800; text-align: left; }
  .ltr { direction: ltr; unicode-bidi: embed; display: inline-block; }
  table.items { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  table.items thead th { font-size: 8.8px; font-weight: 800; padding: 4px 2px; border-top: 1px solid #000; border-bottom: 1px solid #000; }
  table.items tbody td { padding: 4px 2px; border-bottom: 1px dotted #666; vertical-align: top; font-size: 9px; }
  .it-name { font-weight: 700; color: #000; }
  .it-sub { font-size: 8px; color: #333; margin-top: 1px; }
  .tot { width: 100%; border-collapse: collapse; margin-top: 5px; font-variant-numeric: tabular-nums; }
  .tot td { padding: 2.5px 0; font-size: 9.2px; }
  .tot tr.grand td { font-size: 11.5px; font-weight: 800; border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; padding: 5px 0; }
  .notes { margin-top: 6px; padding: 4px 5px; border: 1px dashed #000; font-size: 8.5px; }
  .qr-wrap { text-align: center; margin-top: 8px; }
  .qr-wrap svg { display: block; margin: 0 auto; }
  .footer { text-align: center; margin-top: 8px; padding-top: 5px; border-top: 1px dashed #000; font-size: 8.8px; font-weight: 700; }
</style>
</head>
<body>
  <div class="receipt">
    <div class="center">
      ${logo ? `<img class="logo" src="${logo}" />` : ""}
      <div class="co-ar">${escHtml(s.companyNameAr || "فلوكس")}</div>
      ${s.companyNameEn ? `<div class="co-en">${escHtml(s.companyNameEn)}</div>` : ""}
      ${s.companyDescription?.trim() ? `<div class="co-desc">${escHtml(s.companyDescription.trim())}</div>` : ""}
      <div class="co-meta">
        ${s.companyAddress ? `<div>${escHtml(s.companyAddress)}</div>` : ""}
        ${phones ? `<div>هاتف: <span class="ltr">${escHtml(phones)}</span></div>` : ""}
        ${s.taxNumber ? `<div>الرقم الضريبي: <span class="ltr">${escHtml(s.taxNumber)}</span></div>` : ""}
        ${s.commercialRegister ? `<div>السجل التجاري: <span class="ltr">${escHtml(s.commercialRegister)}</span></div>` : ""}
      </div>
    </div>

    <div class="doc-title">${escHtml(docTitle)}</div>

    <table class="kv">
      <tr><td class="k">رقم الفاتورة:</td><td class="v"><span class="ltr">${escHtml(data.invoiceNo)}</span></td></tr>
      <tr><td class="k">التاريخ:</td><td class="v"><span class="ltr">${escHtml(dateStr)}</span></td></tr>
      <tr><td class="k">${escHtml(data.partyLabel)}:</td><td class="v">${escHtml(data.partyName)}</td></tr>
      ${data.partyPhone ? `<tr><td class="k">الجوال:</td><td class="v"><span class="ltr">${escHtml(data.partyPhone)}</span></td></tr>` : ""}
      <tr><td class="k">الدفع:</td><td class="v">${paymentLabel}${data.cashboxName ? ` · ${escHtml(data.cashboxName)}` : ""}</td></tr>
      <tr><td class="k">العملة:</td><td class="v"><span class="ltr">${escHtml(data.currencyCode)}</span>${!data.isBase ? ` (صرف ${Number(data.exchangeRate || 1).toFixed(4)})` : ""}</td></tr>
    </table>

    <table class="items">
      <thead>
        <tr>
          <th style="text-align:right;">الصنف / الكمية × السعر</th>
          <th style="text-align:left;">الإجمالي</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>

    <table class="tot">
      ${discountAmt > 0 ? `
      <tr><td>المجموع الفرعي</td><td style="text-align:left; font-weight:700;">${fmtMoney(subtotalAmt)} ${escHtml(symbol)}</td></tr>
      <tr><td>الخصم${data.discountType === "percent" ? ` (${data.discountValue ?? 0}%)` : ""}</td><td style="text-align:left; font-weight:700;">- ${fmtMoney(discountAmt)} ${escHtml(symbol)}</td></tr>` : ""}
      <tr class="grand">
        <td>الإجمالي النهائي</td>
        <td style="text-align:left;">${fmtMoney(data.total)} ${escHtml(symbol)}</td>
      </tr>
      ${paidAmtThermal > 0 ? `
      <tr><td>الدفعة المقدمة</td><td style="text-align:left; font-weight:700;">${fmtMoney(paidAmtThermal)} ${escHtml(symbol)}</td></tr>
      <tr><td style="font-weight:800;">المتبقي آجل</td><td style="text-align:left; font-weight:800;">${fmtMoney(remainingThermal)} ${escHtml(symbol)}</td></tr>` : ""}
    </table>

    ${cleanNotes ? `<div class="notes"><strong>ملاحظات:</strong> ${escHtml(cleanNotes)}</div>` : ""}
    ${qrSvg ? `<div class="qr-wrap">${qrSvg}<div style="font-size:7.8px;margin-top:2px;">رمز التحقق الإلكتروني</div></div>` : ""}
    <div class="footer">${escHtml(s.invoiceFooterText || "شكراً لتعاملكم معنا")}</div>
  </div>
</body>
</html>`;
}

async function buildModernInvoiceHtml(data: InvoicePrintData, variant: "screen" | "a4_print" | "a5" = "screen"): Promise<string> {
  const s = await getSettings();
  const logo = s.showLogo ? await getLogoBase64() : null;
  const phones = [s.companyPhone1, s.companyPhone2].filter(Boolean).join(" / ");
  const docTitle = data.type === "sales" ? (s.invoiceHeaderTitle?.trim() || "فاتورة مبيعات") : (s.purchaseInvoiceHeaderTitle?.trim() || "فاتورة مشتريات");
  const partySectionTitle = data.type === "sales" ? "بيانات العميل" : "بيانات المورد";
  const partyNameLabel = data.type === "sales" ? "اسم العميل :" : "اسم المورد :";
  const dateStr = fmtDocDate(data.createdAt);
  const symbol = data.currencySymbol || data.currencyCode;
  const paidAmtModern = data.paymentType === "credit" ? Math.max(0, Number(data.paidAmount || 0)) : 0;
  const remainingModern = Math.max(0, Number(data.total || 0) - paidAmtModern);
  const paymentLabel = data.paymentType === "cash" ? "نقدي" : paidAmtModern > 0 ? "آجل (بدفعة مقدمة)" : "آجل";
  const discountAmt = Number(data.discountAmount || 0);
  const subtotalAmt =
    data.subtotal !== undefined && data.subtotal !== null
      ? Number(data.subtotal)
      : Number(data.total) + discountAmt;

  const cleanNotes = (data.notes || "").trim();
  const sigStampTitle = s.signatureRight || "ختم الشركة وتوقيع المسؤول";
  const sigReceiverTitle = s.signatureLeft || "توقيع المستلم";
  const footerThanks = s.invoiceFooterText || "شكراً لثقتكم بنا";

  const cornerSvg = `<svg class="corner-decor" width="248" height="164" viewBox="0 0 248 164" xmlns="http://www.w3.org/2000/svg">
    <g fill="#F97316" opacity="0.28">
      <circle cx="18" cy="108" r="2.4"/><circle cx="32" cy="94" r="2.2"/><circle cx="48" cy="80" r="1.9"/><circle cx="66" cy="67" r="1.7"/><circle cx="86" cy="56" r="1.5"/>
      <circle cx="16" cy="125" r="2.1"/><circle cx="30" cy="111" r="1.8"/><circle cx="46" cy="97" r="1.6"/><circle cx="64" cy="84" r="1.4"/><circle cx="82" cy="73" r="1.2"/>
      <circle cx="14" cy="141" r="1.7"/><circle cx="28" cy="127" r="1.5"/><circle cx="44" cy="113" r="1.3"/><circle cx="60" cy="101" r="1.1"/>
    </g>
    <path d="M0,0 L236,0 C162,12 46,28 0,118 Z" fill="#E6EEF6" opacity="0.95"/>
    <path d="M0,0 L204,0 C138,10 34,22 0,98 Z" fill="#FED7AA" opacity="0.92"/>
    <path d="M0,0 L174,0 C114,7 24,16 0,74 Z" fill="#F97316" opacity="0.92"/>
    <path d="M0,96 C36,28 134,12 222,0" fill="none" stroke="#F97316" stroke-width="1.6" stroke-opacity="0.34"/>
  </svg>`;

  const contactItems: string[] = [];
  if (s.companyAddress) {
    contactItems.push(`<div class="contact-item">
      <svg class="c-icon" width="12" height="12" viewBox="0 0 24 24" fill="#EA580C"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/></svg>
      <span>${escHtml(s.companyAddress)}</span>
    </div>`);
  }
  if (phones) {
    contactItems.push(`<div class="contact-item">
      <svg class="c-icon" width="12" height="12" viewBox="0 0 24 24" fill="#EA580C"><path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.61 21 3 13.39 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.46.57 3.58a1 1 0 0 1-.25 1.01l-2.2 2.2z"/></svg>
      <span class="ltr">${escHtml(phones)}</span>
    </div>`);
  }
  if (s.companyEmail) {
    contactItems.push(`<div class="contact-item">
      <svg class="c-icon" width="12" height="12" viewBox="0 0 24 24" fill="#EA580C"><path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z"/></svg>
      <span class="ltr">${escHtml(s.companyEmail)}</span>
    </div>`);
  }
  if (s.companyWebsite) {
    contactItems.push(`<div class="contact-item">
      <svg class="c-icon" width="12" height="12" viewBox="0 0 24 24" fill="#EA580C"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z"/></svg>
      <span class="ltr">${escHtml(s.companyWebsite)}</span>
    </div>`);
  }
  if (s.taxNumber) {
    contactItems.push(`<div class="contact-item">
      <span>الرقم الضريبي: <span class="ltr">${escHtml(s.taxNumber)}</span></span>
    </div>`);
  }
  if (s.commercialRegister) {
    contactItems.push(`<div class="contact-item">
      <span>السجل التجاري: <span class="ltr">${escHtml(s.commercialRegister)}</span></span>
    </div>`);
  }

  const currencyInfo = !data.isBase
    ? `<span class="ltr">${escHtml(data.currencyCode)}</span> · الصرف: <span class="ltr">${Number(data.exchangeRate || 1).toFixed(4)}</span>`
    : `<span class="ltr">${escHtml(data.currencyCode)}</span> (${escHtml(symbol)})`;

  const rows = data.lines
    .map(
      (l: InvoicePrintLine, index: number) => `
      <tr>
        <td style="text-align:center; font-weight:800; color:#315577;">${index + 1}</td>
        <td style="text-align:right;">
          <div class="item-title">${escHtml(l.itemName)}</div>
          ${l.itemSku ? `<div class="item-sku">${escHtml(l.itemSku)}</div>` : ""}
        </td>
        <td style="text-align:center; font-weight:700;">${l.quantity} ${escHtml(l.unit)}</td>
        <td style="text-align:center; font-weight:700;">${fmtMoney(l.unitPrice)} ${escHtml(symbol)}</td>
        <td style="text-align:center; font-weight:800; color:#102338;">${fmtMoney(l.quantity * l.unitPrice)} ${escHtml(symbol)}</td>
      </tr>`
    )
    .join("");

  const notesCardHtml = cleanNotes
    ? `<div class="side-card">
        <table class="sec-head" style="margin-bottom:4px;">
          <tr>
            <td class="icon-col">
              <div class="icon-badge">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="#1C3854" style="vertical-align:middle;"><path d="M14 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"/></svg>
              </div>
            </td>
            <td class="gap-col"></td>
            <td class="title-col">ملاحظات</td>
          </tr>
        </table>
        <div class="side-val">${escHtml(cleanNotes)}</div>
      </div>`
    : "";

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>${escHtml(docTitle)} ${escHtml(data.invoiceNo)}</title>
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; box-shadow: none !important; }
  body {
    font-family: "IBM Plex Sans Arabic", "Cairo", "Noto Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif;
    direction: rtl;
    color: #102338;
    background: #FFFFFF;
    margin: 0;
    padding: 0;
    font-size: 12.5px;
    line-height: 1.5;
  }
  .page { position: relative; padding: 14mm 15mm 12mm 15mm; min-height: 295mm; display: flex; flex-direction: column; }
  .corner-decor { position: fixed; top: 0; left: 0; width: 248px; height: 164px; pointer-events: none; z-index: 0; }
  .content { position: relative; z-index: 1; flex: 1; display: flex; flex-direction: column; }
  .page-footer-anchor { margin-top: auto; padding-top: 14px; page-break-inside: avoid; break-inside: avoid; }

  .header-table { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
  .header-table td { vertical-align: middle; padding: 0; }
  .company-cell { width: 54%; text-align: right; }
  .v-sep-wrap { width: 4%; text-align: center; }
  .v-sep { width: 1px; height: 92px; background: #C5D1DE; margin: 0 auto; }
  .logo-cell { width: 42%; text-align: center; }
  .company-name { font-size: 23px; font-weight: 800; color: #102338; line-height: 1.25; }
  .company-sub { display: inline-block; font-size: 12px; font-weight: 700; color: #C2410C; margin-top: 3px; margin-bottom: 9px; padding-bottom: 5px; border-bottom: 1.8px solid #1C3854; }
  .company-desc { font-size: 12.2px; font-weight: 700; color: #1C3854; margin-top: -3px; margin-bottom: 7px; }
  .qr-strip { display: flex; align-items: center; justify-content: flex-start; gap: 10px; margin-top: 12px; padding: 8px 10px; border: 1px solid #C5D1DE; border-radius: 8px; background: #FAFBFD; page-break-inside: avoid; }
  .contact-item { font-size: 11.8px; font-weight: 600; color: #244667; margin-top: 4px; }
  .c-icon { display: inline-block; vertical-align: -2px; margin-left: 7px; }
  .ltr { direction: ltr; unicode-bidi: embed; display: inline-block; }
  .logo-img { height: 108px; max-width: 248px; width: auto; object-fit: contain; }

  .meta-band { width: 100%; border-collapse: collapse; margin-bottom: 15px; }
  .meta-band > tbody > tr > td { vertical-align: middle; padding: 0; }
  .doc-title {
    font-size: 22px;
    font-weight: 800;
    color: #102338;
    display: inline-block;
    padding-bottom: 6px;
    border-bottom: 2.5px solid #F97316;
  }
  .mini-card {
    width: 100%;
    border: 1px solid #C5D1DE;
    border-radius: 10px;
    overflow: hidden;
    background: #FFFFFF;
  }
  .mini-table { width: 100%; border-collapse: collapse; }
  .mini-table td {
    padding: 7px 12px;
    font-size: 12.2px;
    border-bottom: 1px solid #E5EBF1;
    vertical-align: middle;
  }
  .mini-table tr:last-child td { border-bottom: none; }
  .mini-lbl { font-weight: 700; color: #315577; text-align: right; width: 42%; background: #F2F5F8; border-left: 1px solid #E5EBF1; }
  .mini-val { font-weight: 800; text-align: left; color: #102338; }
  .mini-val.orange { color: #C2410C; font-size: 13.5px; }

  .party-card {
    border: 1px solid #C5D1DE;
    border-radius: 10px;
    padding: 12px 16px;
    background: #FFFFFF;
    margin-bottom: 16px;
  }
  .party-grid { width: 100%; border-collapse: collapse; }
  .party-grid > tbody > tr > td { vertical-align: top; padding: 0; }
  .party-sep { width: 1px; background: #E5EBF1; height: 80px; margin: 0 auto; }
  .sec-head { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
  .sec-head td.icon-col { width: 26px; padding: 0; vertical-align: middle; }
  .sec-head td.gap-col { width: 8px; padding: 0; }
  .sec-head td.title-col {
    padding: 0;
    vertical-align: middle;
    font-size: 13.5px;
    font-weight: 800;
    color: #1C3854;
    text-align: right;
  }
  .icon-badge {
    width: 26px;
    height: 26px;
    background: #F2F5F8;
    border: 1px solid #C5D1DE;
    border-radius: 6px;
    text-align: center;
    line-height: 24px;
  }
  .field-row { width: 100%; border-collapse: collapse; margin-top: 4px; }
  .field-row td { padding: 4px 0; font-size: 12.2px; vertical-align: bottom; }
  .field-lbl { width: 82px; font-weight: 700; color: #5E7A99; white-space: nowrap; }
  .field-val { font-weight: 700; color: #102338; border-bottom: 1px dotted #C5D1DE; padding-bottom: 2px; }

  .items-wrap {
    border: 1px solid #C5D1DE;
    border-radius: 10px;
    overflow: hidden;
    margin-bottom: 16px;
  }
  table.items { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  table.items thead { display: table-header-group; }
  table.items tr { page-break-inside: avoid; }
  table.items thead th {
    background: #F2F5F8;
    color: #102338;
    font-size: 12.2px;
    font-weight: 800;
    padding: 10px 10px;
    text-align: center;
    border-bottom: 2.5px solid #F97316;
    border-left: 1px solid #E5EBF1;
  }
  table.items thead th:last-child { border-left: none; }
  .num-head-pill {
    display: inline-block;
    border: 1px solid #FED7AA;
    background: #FFF7ED;
    color: #C2410C;
    border-radius: 5px;
    padding: 1px 9px;
    font-weight: 800;
  }
  table.items tbody td {
    padding: 11px 10px;
    font-size: 12.5px;
    color: #102338;
    border-bottom: 1px solid #E5EBF1;
    border-left: 1px solid #E5EBF1;
    vertical-align: middle;
  }
  table.items tbody td:last-child { border-left: none; }
  table.items tbody tr:last-child td { border-bottom: none; }
  table.items tbody tr:nth-child(even) td { background: #FAFBFD; }
  .item-title { font-weight: 700; color: #102338; font-size: 13px; }
  .item-sku { font-size: 11px; color: #5E7A99; font-weight: 600; margin-top: 2px; }

  .summary-grid { width: 100%; border-collapse: collapse; margin-bottom: 22px; }
  .summary-grid > tbody > tr > td { vertical-align: top; padding: 0; }
  .side-card {
    border: 1px solid #C5D1DE;
    border-radius: 10px;
    padding: 10px 14px;
    background: #FFFFFF;
  }
  .side-val {
    font-size: 12px;
    font-weight: 600;
    color: #315577;
    margin-top: 4px;
    line-height: 1.6;
  }
  .totals-wrap {
    border: 1px solid #C5D1DE;
    border-radius: 10px;
    overflow: hidden;
  }
  table.totals { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  table.totals td {
    padding: 8.5px 12px;
    font-size: 12.3px;
    border-bottom: 1px solid #E5EBF1;
    vertical-align: middle;
  }
  table.totals tr:last-child td { border-bottom: none; }
  td.t-lbl {
    width: 50%;
    background: #F2F5F8;
    color: #1C3854;
    font-weight: 700;
    text-align: center;
    border-left: 1px solid #E5EBF1;
  }
  td.t-val {
    width: 50%;
    background: #FFFFFF;
    color: #102338;
    font-weight: 800;
    text-align: center;
  }
  tr.t-grand td.t-lbl {
    background: #1C3854;
    color: #FFFFFF;
    font-size: 13px;
    font-weight: 800;
    border-top: 2px solid #F97316;
    border-left: none;
  }
  tr.t-grand td.t-val {
    background: #FFF7ED;
    color: #C2410C;
    font-size: 14.5px;
    font-weight: 800;
    border-top: 2px solid #F97316;
  }

  .sig-row-grid { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
  .sig-row-grid > tbody > tr > td { vertical-align: top; padding: 0; }
  .stamp-title {
    font-size: 12px;
    font-weight: 800;
    color: #244667;
    text-align: center;
    margin-bottom: 6px;
  }
  .stamp-box {
    border: 1px dashed #91A7BD;
    border-radius: 10px;
    height: 74px;
    background: #FFFFFF;
  }

  .thanks-table { width: 100%; border-collapse: collapse; margin-top: 16px; margin-bottom: 12px; }
  .thanks-table td { vertical-align: middle; padding: 0; }
  .thanks-line { height: 1.5px; background: #FED7AA; }
  .thanks-text { font-size: 14px; font-weight: 800; color: #1C3854; text-align: center; padding: 0 14px; white-space: nowrap; }
  .footer-strip { border-top: 1px solid #E5EBF1; padding-top: 10px; width: 100%; border-collapse: collapse; }
  .footer-strip td { vertical-align: middle; padding: 0 4px; font-size: 11.5px; color: #5E7A99; }
  .orange-badge {
    display: inline-block;
    width: 22px;
    height: 22px;
    background: #FFF7ED;
    border: 1px solid #FED7AA;
    border-radius: 6px;
    text-align: center;
    line-height: 20px;
    vertical-align: middle;
    margin-left: 6px;
  }
</style>
${buildCompactPrintOverrides(variant)}
</head>
<body>
  ${cornerSvg}
  <div class="page">
    <div class="content">
      <table class="header-table">
        <tr>
          <td class="company-cell">
            <div class="company-name">${escHtml(s.companyNameAr || "حلول النظافة العصرية")}</div>
            ${s.companyNameEn ? `<div class="company-sub">${escHtml(s.companyNameEn)}</div>` : ""}
            ${s.companyDescription?.trim() ? `<div class="company-desc">${escHtml(s.companyDescription.trim())}</div>` : ""}
            ${contactItems.join("")}
          </td>
          ${logo ? `<td class="v-sep-wrap"><div class="v-sep"></div></td><td class="logo-cell"><img class="logo-img" src="${logo}" alt="logo" /></td>` : ""}
        </tr>
      </table>

      <table class="meta-band">
        <tr>
          <td style="width: 50%; text-align: right;">
            <div class="doc-title">${escHtml(docTitle)}</div>
          </td>
          <td style="width: 4%;"></td>
          <td style="width: 46%;">
            <div class="mini-card">
              <table class="mini-table">
                <tr>
                  <td class="mini-lbl">رقم الفاتورة :</td>
                  <td class="mini-val orange"><span class="ltr">${escHtml(data.invoiceNo)}</span></td>
                </tr>
                <tr>
                  <td class="mini-lbl">التاريخ :</td>
                  <td class="mini-val"><span class="ltr">${escHtml(dateStr)}</span></td>
                </tr>
              </table>
            </div>
          </td>
        </tr>
      </table>

      <div class="party-card">
        <table class="party-grid">
          <tr>
            <td style="width: 56%;">
              <table class="sec-head">
                <tr>
                  <td class="icon-col">
                    <div class="icon-badge">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="#1C3854" style="vertical-align:middle;"><path d="M12 12c2.76 0 5-2.24 5-5s-2.24-5-5-5-5 2.24-5 5 2.24 5 5 5zm0 2c-3.33 0-10 1.67-10 5v3h20v-3c0-3.33-6.67-5-10-5z"/></svg>
                    </div>
                  </td>
                  <td class="gap-col"></td>
                  <td class="title-col">${escHtml(partySectionTitle)}</td>
                </tr>
              </table>
              <table class="field-row">
                <tr>
                  <td class="field-lbl">${escHtml(partyNameLabel)}</td>
                  <td class="field-val">${escHtml(data.partyName)}</td>
                </tr>
                <tr>
                  <td class="field-lbl">رقم الجوال :</td>
                  <td class="field-val"><span class="ltr">${escHtml(data.partyPhone || "—")}</span></td>
                </tr>
              </table>
            </td>
            <td style="width: 4%;"><div class="party-sep"></div></td>
            <td style="width: 40%;">
              <table class="sec-head">
                <tr>
                  <td class="icon-col">
                    <div class="icon-badge">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="#1C3854" style="vertical-align:middle;"><path d="M20 4H4c-1.11 0-1.99.89-1.99 2L2 18c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V6c0-1.11-.89-2-2-2zm0 14H4v-6h16v6zm0-10H4V6h16v2z"/></svg>
                    </div>
                  </td>
                  <td class="gap-col"></td>
                  <td class="title-col">تفاصيل السداد</td>
                </tr>
              </table>
              <table class="field-row">
                <tr>
                  <td class="field-lbl">طريقة الدفع :</td>
                  <td class="field-val">${paymentLabel}${data.cashboxName ? ` · ${escHtml(data.cashboxName)}` : ""}</td>
                </tr>
                <tr>
                  <td class="field-lbl">العملة :</td>
                  <td class="field-val">${currencyInfo}</td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </div>

      <div class="items-wrap">
        <table class="items">
          <thead>
            <tr>
              <th style="width: 8%;"><span class="num-head-pill">م</span></th>
              <th style="width: 44%;">البيان (الصنف والرمز)</th>
              <th style="width: 14%;">الكمية</th>
              <th style="width: 16%;">سعر الوحدة</th>
              <th style="width: 18%;">القيمة الإجمالية</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>

      <table class="summary-grid">
        <tr>
          <td style="width: 50%;">${notesCardHtml}</td>
          <td style="width: 4%;"></td>
          <td style="width: 46%;">
            <div class="totals-wrap">
              <table class="totals">
                <tr>
                  <td class="t-lbl">المجموع الفرعي</td>
                  <td class="t-val">${fmtMoney(subtotalAmt)} ${escHtml(symbol)}</td>
                </tr>
                <tr>
                  <td class="t-lbl">الخصم${discountAmt > 0 && data.discountType === "percent" ? ` (${data.discountValue ?? 0}%)` : ""}</td>
                  <td class="t-val"${discountAmt > 0 ? ' style="color:#DC2626;"' : ""}>${discountAmt > 0 ? "- " : ""}${fmtMoney(discountAmt)} ${escHtml(symbol)}</td>
                </tr>
                <tr class="t-grand">
                  <td class="t-lbl">المبلغ الإجمالي</td>
                  <td class="t-val">${fmtMoney(data.total)} ${escHtml(symbol)}</td>
                </tr>
                ${paidAmtModern > 0 ? `
                <tr>
                  <td class="t-lbl" style="color:#059669;">الدفعة المقدمة</td>
                  <td class="t-val" style="color:#059669;">${fmtMoney(paidAmtModern)} ${escHtml(symbol)}</td>
                </tr>
                <tr>
                  <td class="t-lbl" style="color:#C2410C;font-weight:800;">المتبقي آجل</td>
                  <td class="t-val" style="color:#C2410C;font-weight:800;">${fmtMoney(remainingModern)} ${escHtml(symbol)}</td>
                </tr>` : ""}
              </table>
            </div>
          </td>
        </tr>
      </table>

      ${s.showSignatures ? `<table class="sig-row-grid">
        <tr>
          <td style="width: 46%;">
            <div class="stamp-title">${escHtml(sigStampTitle)}</div>
            <div class="stamp-box"></div>
          </td>
          <td style="width: 8%;"></td>
          <td style="width: 46%;">
            <div class="stamp-title">${escHtml(sigReceiverTitle)}</div>
            <div class="stamp-box"></div>
          </td>
        </tr>
      </table>` : ""}
      ${s.showQR ? (() => { const svg = buildInvoiceQrSvg(buildInvoiceQrPayload(s, data, dateStr), 78); return svg ? `<div class="qr-strip">${svg}<div><div style="font-size:12px;font-weight:800;color:#102338;">رمز التحقق الإلكتروني (QR)</div><div style="font-size:10.8px;color:#5E7A99;">فاتورة رقم <span class="ltr">${escHtml(data.invoiceNo)}</span> · ${escHtml(dateStr)}</div></div></div>` : ""; })() : ""}

      <div class="page-footer-anchor">
      <table class="thanks-table">
        <tr>
          <td style="width: 36%;"><div class="thanks-line"></div></td>
          <td class="thanks-text">${escHtml(footerThanks)}</td>
          <td style="width: 36%;"><div class="thanks-line"></div></td>
        </tr>
      </table>

      <table class="footer-strip">
        <tr>
          <td style="text-align: right; width: 52%;">
            <strong style="color:#102338;">${escHtml(s.companyNameAr || "حلول النظافة العصرية")}</strong>
          </td>
          <td style="text-align: left; width: 48%;">
            ${
              phones
                ? `<span class="orange-badge">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="#EA580C" style="vertical-align:middle;"><path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.61 21 3 13.39 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.46.57 3.58a1 1 0 0 1-.25 1.01l-2.2 2.2z"/></svg>
                  </span>
                  <span style="font-weight:700; color:#1C3854;">خدمة العملاء: </span>
                  <span class="ltr" style="font-weight:800; color:#C2410C;">${escHtml(phones)}</span>`
                : ""
            }
          </td>
        </tr>
      </table>
      </div>
    </div>
  </div>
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

  <div style="margin-top:26px; padding:24px; background:#F2F5F8; border:1px solid #C5D1DE;
              border-top:3px solid #F97316; border-radius:12px; text-align:center;">
    <div class="info-label" style="font-size:14px;">المبلغ</div>
    <div style="font-size:36px; font-weight:800; color:#C2410C; margin-top:8px;">
      ${fmtMoney(data.amount)} ${escHtml(data.currencySymbol)}
    </div>
    <div style="margin-top:10px;">
      <span class="badge ${badgeClass}">${escHtml(title)}</span>
    </div>
  </div>

  ${data.description ? `<div class="notes"><strong>البيان:</strong> ${escHtml(data.description)}</div>` : ""}

  ${signaturesHtml}

  <div class="footer">${escHtml(s.invoiceFooterText || s.companyNameAr || "حلول النظافة العصرية")}</div>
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
      <tr style="background:#F2F5F8; font-weight:800; color:#1C3854;">
        <td colspan="2" style="text-align:right; font-size:16px;">الإجمالي</td>
        <td style="font-size:16px;">${fmtMoney(data.totalDebit)}</td>
        <td style="font-size:16px;">${fmtMoney(data.totalCredit)}</td>
      </tr>
    </tfoot>
  </table>

  <div class="footer">${escHtml(s.invoiceFooterText || s.companyNameAr || "حلول النظافة العصرية")}</div>
</body>
</html>`;
}
