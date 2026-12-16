const fs = require("fs");
const path = require("path");

function findReportHelpers() {
  const candidates = [
    "src/ui/reports/index.tsx",
    "src/ui/reports/pdfReport.ts",
    "src/ui/reports/reportPdf.ts",
    "src/utils/pdfReport.ts",
    "src/utils/reportPdf.ts",
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      const txt = fs.readFileSync(c, "utf8");
      if (txt.includes("buildReportPdfHtml") || txt.includes("exportPdf")) {
        const rel = "./" + c.replace(/\.tsx?$/, "").replace(/^src\//, "../");
        return { file: c, rel, hasBuildHtml: txt.includes("buildReportPdfHtml"), hasExportPdf: txt.includes("exportPdf") };
      }
    }
  }
  return null;
}

function addPrintStatementToScreen(screenPath, kind) {
  if (!fs.existsSync(screenPath)) {
    console.log("SKIP (not found):", screenPath);
    return;
  }
  let s = fs.readFileSync(screenPath, "utf8");
  if (s.includes("handlePrintStatement") || s.includes("printStatement")) {
    console.log("OK (already has statement print):", screenPath);
    return;
  }

  const helper = findReportHelpers();
  const importStmt = helper
    ? `import { ${[helper.hasBuildHtml && "buildReportPdfHtml", helper.hasExportPdf && "exportPdf"].filter(Boolean).join(", ")} } from "${helper.rel}";\n`
    : "";

  if (importStmt && !s.includes("buildReportPdfHtml")) {
    s = importStmt + s;
  }

  // Ensure Alert is imported from react-native if needed
  if (!/\bAlert\b/.test(s)) {
    s = s.replace(
      /import\s*\{([^}]+)\}\s*from\s*["']react-native["'];?/,
      (m, inner) => {
        const parts = inner.split(",").map((x) => x.trim()).filter(Boolean);
        if (!parts.includes("Alert")) parts.push("Alert");
        return `import { ${parts.join(", ")} } from "react-native";`;
      }
    );
  }

  const handlerCode = `
  const handlePrintStatement = async (entity: any) => {
    try {
      const entityId = String(entity?.id || "");
      const entityName = String(entity?.name || entity?.title || "");
      const now = Date.now();
      const dateStr = new Date(now).toLocaleDateString("ar-YE");
      const fmtNum = (n: any) => (Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

      let rows: string[][] = [];
      let title = "كشف حساب";
      let subtitle = entityName + " · " + dateStr;
      let kpis: Array<{ label: string; value: string }> = [];

      if ("${kind}" === "customer") {
        title = "كشف حساب عميل";
        const invs: any[] = (await sqlite.getAllAsync(
          "SELECT invoice_no, invoice_type, total, COALESCE(currency_code,'YER') currency_code, created_at FROM invoices WHERE party_id = ? ORDER BY created_at ASC",
          [entityId]
        ).catch(() => [])) || [];
        const vcs: any[] = (await sqlite.getAllAsync(
          "SELECT voucher_no, voucher_type, amount, COALESCE(currency_code,'YER') currency_code, description, created_at FROM vouchers WHERE party_type = 'customer' AND party_id = ? ORDER BY created_at ASC",
          [entityId]
        ).catch(() => [])) || [];
        const entries = [
          ...invs.map((r) => ({
            ts: Number(r.created_at || 0),
            ref: r.invoice_no || "",
            desc: r.invoice_type === "purchase" ? "فاتورة مشتريات" : "فاتورة مبيعات",
            debit: r.invoice_type === "purchase" ? 0 : Number(r.total || 0),
            credit: r.invoice_type === "purchase" ? Number(r.total || 0) : 0,
          })),
          ...vcs.map((r) => ({
            ts: Number(r.created_at || 0),
            ref: r.voucher_no || "",
            desc: r.description || (r.voucher_type === "receipt" ? "سند قبض" : "سند صرف"),
            debit: r.voucher_type === "payment" ? Number(r.amount || 0) : 0,
            credit: r.voucher_type === "receipt" ? Number(r.amount || 0) : 0,
          })),
        ].sort((a, b) => a.ts - b.ts);
        let bal = 0;
        rows = entries.map((e) => {
          bal += e.debit - e.credit;
          return [new Date(e.ts).toLocaleDateString("ar-YE"), e.ref, e.desc, fmtNum(e.debit), fmtNum(e.credit), fmtNum(bal)];
        });
        kpis = [
          { label: "العميل", value: entityName },
          { label: "الرصيد الحالي", value: fmtNum(entity?.balance ?? bal) },
        ];
      } else if ("${kind}" === "supplier") {
        title = "كشف حساب مورد";
        const invs: any[] = (await sqlite.getAllAsync(
          "SELECT invoice_no, invoice_type, total, COALESCE(currency_code,'YER') currency_code, created_at FROM invoices WHERE party_id = ? ORDER BY created_at ASC",
          [entityId]
        ).catch(() => [])) || [];
        const vcs: any[] = (await sqlite.getAllAsync(
          "SELECT voucher_no, voucher_type, amount, COALESCE(currency_code,'YER') currency_code, description, created_at FROM vouchers WHERE party_type = 'supplier' AND party_id = ? ORDER BY created_at ASC",
          [entityId]
        ).catch(() => [])) || [];
        const entries = [
          ...invs.map((r) => ({
            ts: Number(r.created_at || 0),
            ref: r.invoice_no || "",
            desc: r.invoice_type === "sales" ? "مرتجع / مبيعات" : "فاتورة مشتريات",
            debit: r.invoice_type === "sales" ? Number(r.total || 0) : 0,
            credit: r.invoice_type === "sales" ? 0 : Number(r.total || 0),
          })),
          ...vcs.map((r) => ({
            ts: Number(r.created_at || 0),
            ref: r.voucher_no || "",
            desc: r.description || (r.voucher_type === "payment" ? "سند صرف" : "سند قبض"),
            debit: r.voucher_type === "payment" ? Number(r.amount || 0) : 0,
            credit: r.voucher_type === "payment" ? 0 : Number(r.amount || 0),
          })),
        ].sort((a, b) => a.ts - b.ts);
        let bal = 0;
        rows = entries.map((e) => {
          bal += e.credit - e.debit;
          return [new Date(e.ts).toLocaleDateString("ar-YE"), e.ref, e.desc, fmtNum(e.debit), fmtNum(e.credit), fmtNum(bal)];
        });
        kpis = [
          { label: "المورد", value: entityName },
          { label: "الرصيد المستحق", value: fmtNum(entity?.balance ?? bal) },
        ];
      } else {
        title = "كشف حركة الصندوق";
        const vcs: any[] = (await sqlite.getAllAsync(
          "SELECT voucher_no, voucher_type, amount, COALESCE(currency_code,'YER') currency_code, party_name, description, created_at FROM vouchers WHERE cashbox_id = ? ORDER BY created_at ASC",
          [entityId]
        ).catch(() => [])) || [];
        let bal = 0;
        rows = vcs.map((r: any) => {
          const isIn = r.voucher_type === "receipt";
          const amt = Number(r.amount || 0);
          bal += isIn ? amt : -amt;
          return [
            new Date(Number(r.created_at || 0)).toLocaleDateString("ar-YE"),
            r.voucher_no || "",
            [r.party_name, r.description].filter(Boolean).join(" - ") || (isIn ? "قبض" : "صرف"),
            fmtNum(isIn ? amt : 0),
            fmtNum(isIn ? 0 : amt),
            fmtNum(bal),
          ];
        });
        kpis = [
          { label: "الصندوق", value: entityName },
          { label: "الرصيد الحالي", value: fmtNum(entity?.balance ?? bal) },
        ];
      }

      if (typeof buildReportPdfHtml === "function" && typeof exportPdf === "function") {
        const html = await buildReportPdfHtml({
          title,
          subtitle,
          currencyText: entity?.currency_code || "YER",
          kpis,
          sections: [
            {
              title: "تفاصيل الحركات",
              columns: [
                { label: "التاريخ", align: "center" },
                { label: "المرجع", align: "center" },
                { label: "البيان" },
                { label: "مدين / وارد", align: "left" },
                { label: "دائن / صادر", align: "left" },
                { label: "الرصيد", align: "left" },
              ],
              rows,
            },
          ],
        });
        await exportPdf(html, title.replace(/\\s+/g, "-") + "-" + dateStr.replace(/\\//g, "-") + ".pdf");
      } else {
        Alert.alert(title, rows.length ? ("عدد الحركات: " + rows.length) : "لا توجد حركات مسجلة حتى الآن.");
      }
    } catch (e: any) {
      Alert.alert("تعذر الطباعة", String(e?.message || e));
    }
  };
`;

  // Inject handler inside the main exported component function
  const compRx = /(export default function \w+\([^)]*\)\s*\{)/;
  if (compRx.test(s)) {
    s = s.replace(compRx, `$1\n${handlerCode}`);
  }

  // Add a compact statement print button inside card action rows (after delete or edit/view icon button if present)
  const itemVarMatch = s.match(/\.map\(\s*\(?\s*([a-zA-Z0-9_]+)\s*(?::\s*any)?\s*\)?\s*=>/);
  const itemVar = itemVarMatch ? itemVarMatch[1] : "item";
  const printBtn = `
                <Pressable
                  accessibilityLabel="طباعة الكشف"
                  pressRetentionOffset={{ top: 4, bottom: 4, left: 6, right: 6 }}
                  onPress={() => handlePrintStatement(${itemVar})}
                  style={{ paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8, backgroundColor: "rgba(37, 99, 235, 0.12)", flexDirection: "row", alignItems: "center", gap: 4 }}
                >
                  <MaterialCommunityIcons name="printer-outline" size={16} color="#1E40AF" />
                  <Text style={{ fontSize: 11, fontWeight: "700", color: "#1E40AF" }}>كشف</Text>
                </Pressable>`;

  if (s.includes("MaterialCommunityIcons")) {
    // Place right before the closing of an action row or after a delete/edit pressable inside a map
    const actionIconRx = /(<Pressable[^>]*onPress=\{\(\)\s*=>\s*handleDelete[\s\S]*?<\/Pressable>)/;
    if (actionIconRx.test(s)) {
      s = s.replace(actionIconRx, `$1${printBtn}`);
    }
  }

  fs.writeFileSync(screenPath, s);
  console.log("OK:", screenPath, "(added direct statement print button)");
}

addPrintStatementToScreen("src/ui/CustomersScreen.tsx", "customer");
addPrintStatementToScreen("src/ui/SuppliersScreen.tsx", "supplier");
addPrintStatementToScreen("src/ui/CashboxesScreen.tsx", "cashbox");
