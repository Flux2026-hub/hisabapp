import { getSettings } from "../../utils/getSettings";
import { getLogoBase64 } from "../../utils/logoBase64";

export const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export const fmt = (v: unknown, decimals = 2): string => num(v).toFixed(decimals);

export const localDateStr = (d: Date = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const parseLocalDate = (dateStr: string): Date => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || "").trim());
  if (!m) return new Date();
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
};

export const dayStartMs = (dateStr: string): number => {
  const d = parseLocalDate(dateStr);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export const dayEndMs = (dateStr: string): number => {
  const d = parseLocalDate(dateStr);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
};

export const nextDayStartMs = (dateStr: string): number => {
  const d = parseLocalDate(dateStr);
  d.setDate(d.getDate() + 1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export const firstOfMonthStr = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};

export const firstOfYearStr = (): string => `${new Date().getFullYear()}-01-01`;

export const firstOfLastMonthStr = (): string => {
  const d = new Date();
  const dt = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return localDateStr(dt);
};

export const lastOfLastMonthStr = (): string => {
  const d = new Date();
  const dt = new Date(d.getFullYear(), d.getMonth(), 0);
  return localDateStr(dt);
};

export const fmtDate = (ts: number): string => {
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  const d = new Date(ts);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
};

export const escHtml = (v: unknown): string =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const csvCell = (v: unknown): string => {
  const raw = String(v ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
};

export const buildCsv = (headers: string[], rows: unknown[][]): string => {
  const lines = [
    headers.map(csvCell).join(","),
    ...rows.map((row) => row.map(csvCell).join(",")),
  ];
  return `\uFEFF${lines.join("\r\n")}`;
};

export type PdfKpi = {
  label: string;
  value: string;
  tone?: "default" | "success" | "danger" | "accent";
};

export type PdfTableSection = {
  title?: string;
  subtitle?: string;
  columns: Array<{ label: string; align?: "right" | "center" | "left" }>;
  rows: Array<Array<string | number>>;
  footerRow?: Array<string | number>;
  emptyText?: string;
};

export type PdfReportOptions = {
  title: string;
  subtitle?: string;
  periodText?: string;
  currencyText?: string;
  kpis?: PdfKpi[];
  sections: PdfTableSection[];
  footerNote?: string;
};

export async function buildReportPdfHtml(opts: PdfReportOptions): Promise<string> {
  const s: any = (await getSettings()) || {};
  const showLogo = s.reportShowLogo ?? s.showLogo ?? true;
  const logo = showLogo ? await getLogoBase64() : "";
  const companyName = s.reportHeaderTitle || s.companyNameAr || "فلوكس";
  const companySub = s.companyNameEn || "";
  const companyDesc = (s.companyDescription || "").trim();
  const phones = [s.companyPhone1, s.companyPhone2].filter(Boolean).join(" / ");
  const contactParts = [
    phones ? `هاتف: ${phones}` : "",
    s.companyAddress || "",
    s.taxNumber ? `الرقم الضريبي: ${s.taxNumber}` : "",
    s.commercialRegister ? `السجل التجاري: ${s.commercialRegister}` : "",
  ].filter(Boolean);

  const printedAt = `${localDateStr(new Date())} ${new Date().toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  })}`;

  const kpiHtml =
    opts.kpis && opts.kpis.length > 0
      ? `<div class="kpi-grid">${opts.kpis
          .map((k) => {
            const cls =
              k.tone === "success"
                ? "kpi-val success"
                : k.tone === "danger"
                ? "kpi-val danger"
                : k.tone === "accent"
                ? "kpi-val accent"
                : "kpi-val";
            return `<div class="kpi-card"><div class="kpi-label">${escHtml(k.label)}</div><div class="${cls}">${escHtml(k.value)}</div></div>`;
          })
          .join("")}</div>`
      : "";

  const sectionsHtml = opts.sections
    .map((sec) => {
      const ths = sec.columns
        .map((c) => `<th style="text-align:${c.align || "right"}">${escHtml(c.label)}</th>`)
        .join("");
      const tbody =
        sec.rows.length > 0
          ? sec.rows
              .map(
                (r) =>
                  `<tr>${r
                    .map(
                      (cell, idx) =>
                        `<td style="text-align:${sec.columns[idx]?.align || "right"}">${escHtml(cell)}</td>`
                    )
                    .join("")}</tr>`
              )
              .join("")
          : `<tr><td colspan="${sec.columns.length}" class="empty-cell">${escHtml(
              sec.emptyText || "لا توجد بيانات"
            )}</td></tr>`;
      const tfoot = sec.footerRow
        ? `<tfoot><tr>${sec.footerRow
            .map(
              (cell, idx) =>
                `<td style="text-align:${sec.columns[idx]?.align || "right"}">${escHtml(cell)}</td>`
            )
            .join("")}</tr></tfoot>`
        : "";
      return `
        <div class="section">
          ${sec.title ? `<div class="sec-title">${escHtml(sec.title)}</div>` : ""}
          ${sec.subtitle ? `<div class="sec-sub">${escHtml(sec.subtitle)}</div>` : ""}
          <table>
            <thead><tr>${ths}</tr></thead>
            <tbody>${tbody}</tbody>
            ${tfoot}
          </table>
        </div>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", Tahoma, Arial, sans-serif; direction: rtl; color: #0F172A; font-size: 12px; margin: 0; padding: 0; line-height: 1.5; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #F97316; padding-bottom: 12px; margin-bottom: 14px; }
  .brand-wrap { display: flex; align-items: center; gap: 10px; }
  .logo { width: 56px; height: 56px; object-fit: contain; }
  .company-name { font-size: 18px; font-weight: 800; color: #0B2545; }
  .company-sub { font-size: 11px; color: #64748B; margin-top: 2px; }
  .doc-meta { text-align: left; }
  .doc-title { font-size: 17px; font-weight: 800; color: #1E40AF; }
  .doc-sub { font-size: 11px; color: #475569; margin-top: 2px; }
  .meta-line { font-size: 10px; color: #64748B; margin-top: 4px; }
  .kpi-grid { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
  .kpi-card { flex: 1 1 22%; min-width: 120px; background: #F8FAFC; border: 1px solid #CBD5E1; border-right: 3px solid #1E40AF; border-radius: 6px; padding: 8px 10px; }
  .kpi-label { font-size: 10px; color: #475569; font-weight: 700; }
  .kpi-val { font-size: 14px; font-weight: 800; color: #0F172A; margin-top: 3px; font-variant-numeric: tabular-nums; }
  .kpi-val.success { color: #059669; }
  .kpi-val.danger { color: #DC2626; }
  .kpi-val.accent { color: #F97316; }
  .section { margin-top: 14px; }
  .sec-title { font-size: 13px; font-weight: 800; color: #0B2545; margin-bottom: 3px; padding-right: 6px; border-right: 3px solid #F97316; }
  .sec-sub { font-size: 10px; color: #64748B; margin-bottom: 6px; }
  table { width: 100%; border-collapse: collapse; margin-top: 4px; font-variant-numeric: tabular-nums; }
  thead { display: table-header-group; }
  tfoot { display: table-row-group; }
  tr { page-break-inside: avoid; }
  th { background: #0B2545; color: #FFFFFF; padding: 7px 8px; font-size: 11px; font-weight: 700; border: 1px solid #0B2545; }
  td { padding: 6px 8px; font-size: 11px; border: 1px solid #E2E8F0; color: #0F172A; }
  tbody tr:nth-child(even) td { background: #F8FAFC; }
  tfoot td { background: #EFF6FF; font-weight: 800; color: #0B2545; border-top: 2px solid #1E40AF; }
  .empty-cell { text-align: center !important; color: #64748B; padding: 12px; }
  .note { margin-top: 12px; padding: 8px 10px; background: #FFF7ED; border: 1px solid #FED7AA; border-radius: 6px; font-size: 11px; color: #9A3412; }
  .footer { margin-top: 18px; padding-top: 8px; border-top: 1px solid #CBD5E1; display: flex; justify-content: space-between; font-size: 10px; color: #64748B; }
</style>
</head>
<body>
  <div class="header">
    <div class="brand-wrap">
      ${logo ? `<img class="logo" src="${logo}" />` : ""}
      <div>
        <div class="company-name">${escHtml(companyName)}</div>
        ${companySub ? `<div class="company-sub">${escHtml(companySub)}</div>` : ""}
        ${companyDesc ? `<div class="meta-line" style="font-weight:700;color:#1E40AF;margin-top:2px;">${escHtml(companyDesc)}</div>` : ""}
        ${contactParts.length ? `<div class="meta-line">${escHtml(contactParts.join(" · "))}</div>` : ""}
      </div>
    </div>
    <div class="doc-meta">
      <div class="doc-title">${escHtml(opts.title)}</div>
      ${opts.subtitle ? `<div class="doc-sub">${escHtml(opts.subtitle)}</div>` : ""}
      ${opts.periodText ? `<div class="meta-line">الفترة: ${escHtml(opts.periodText)}</div>` : ""}
      ${opts.currencyText ? `<div class="meta-line">العملة: ${escHtml(opts.currencyText)}</div>` : ""}
    </div>
  </div>
  ${kpiHtml}
  ${sectionsHtml}
  ${opts.footerNote ? `<div class="note">${escHtml(opts.footerNote)}</div>` : ""}
  <div class="footer">
    <span>${escHtml(s.reportFooterText || s.invoiceFooterText || companyName)}</span>
    <span>تاريخ الطباعة: ${escHtml(printedAt)}</span>
  </div>
</body>
</html>`;
}
