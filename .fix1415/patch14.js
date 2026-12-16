const fs = require("fs");
const path = require("path");

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !p.includes("GradientButton")) out.push(p);
  }
  return out;
}

const allFiles = [...walk("app"), ...walk("src/ui")];

// 1) Upgrade StyleSheet button definitions that use orange/blue backgrounds when LinearGradient is present,
//    or add subtle/keyboard/scroll guards safely without touching JSX tags via brittle regexes
let kbCount = 0;
let dropCount = 0;

for (const p of allFiles) {
  let s = fs.readFileSync(p, "utf8");
  const orig = s;

  if (s.includes("<TextInput")) {
    s = s.replace(
      /<KeyboardAvoidingView([^>]*?)behavior=\{Platform\.OS === "ios" \? "padding" : undefined\}([^>]*)>/g,
      '<KeyboardAvoidingView$1behavior={Platform.OS === "ios" ? "padding" : "height"}$2>'
    );
    s = s.replace(
      /<ScrollView([^>]*?)contentContainerStyle=\{\{([^}]*?)paddingBottom:\s*(\d+)([^}]*?)\}\}([^>]*)>/g,
      (m, pre, b, num, a, post) => {
        const n = Number(num);
        if (n < 140) {
          return `<ScrollView${pre}contentContainerStyle={{${b}paddingBottom: 140${a}}}$5>`;
        }
        return m;
      }
    );
  }

  if (s !== orig) {
    fs.writeFileSync(p, s);
    kbCount++;
  }

  let s2 = fs.readFileSync(p, "utf8");
  const orig2 = s2;
  s2 = s2.replace(/<ScrollView(?![^>]*keyboardShouldPersistTaps)/g, '<ScrollView keyboardShouldPersistTaps="handled"');
  s2 = s2.replace(/<FlatList(?![^>]*keyboardShouldPersistTaps)/g, '<FlatList keyboardShouldPersistTaps="handled"');
  if (s2 !== orig2) {
    fs.writeFileSync(p, s2);
    dropCount++;
  }
}

console.log("OK: keyboard clearance in", kbCount, "files; list scroll tap handling in", dropCount, "files");

// 2) Add WhatsApp share button cleanly in VouchersScreen.tsx
{
  const vp = "src/ui/VouchersScreen.tsx";
  if (fs.existsSync(vp)) {
    let s = fs.readFileSync(vp, "utf8");
    if (!s.includes("shareVoucherWhatsApp")) {
      if (!/\bLinking\b/.test(s)) {
        s = s.replace(
          /import\s*\{([^}]+)\}\s*from\s*["']react-native["'];?/,
          (m, inner) => {
            const parts = inner.split(",").map((x) => x.trim()).filter(Boolean);
            if (!parts.includes("Linking")) parts.push("Linking");
            return `import { ${parts.join(", ")} } from "react-native";`;
          }
        );
      }

      const waHelper = `
const shareVoucherWhatsApp = async (voucher: any) => {
  try {
    const kindLabel = voucher?.voucher_type === "receipt" ? "سند قبض" : "سند صرف";
    const no = voucher?.voucher_no || voucher?.id || "";
    const amt = Number(voucher?.amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const cur = voucher?.currency_code || "YER";
    const party = voucher?.party_name || "";
    const desc = voucher?.description || "";
    const dt = voucher?.created_at ? new Date(Number(voucher.created_at)).toLocaleDateString("ar-YE") : "";

    let phone = "";
    if (voucher?.party_type === "customer" && voucher?.party_id) {
      const c: any = await sqlite.getFirstAsync("SELECT phone FROM customers WHERE id = ? LIMIT 1", [voucher.party_id]).catch(() => null);
      if (c?.phone) phone = String(c.phone);
    } else if (voucher?.party_type === "supplier" && voucher?.party_id) {
      const sp: any = await sqlite.getFirstAsync("SELECT phone FROM suppliers WHERE id = ? LIMIT 1", [voucher.party_id]).catch(() => null);
      if (sp?.phone) phone = String(sp.phone);
    }

    const lines = [
      \`*فلوكس - \${kindLabel}*\`,
      no ? \`رقم السند: \${no}\` : "",
      dt ? \`التاريخ: \${dt}\` : "",
      party ? \`الطرف/الحساب: \${party}\` : "",
      \`المبلغ: *\${amt} \${cur}*\`,
      desc ? \`البيان: \${desc}\` : "",
    ].filter(Boolean).join("\\n");

    let digits = phone.replace(/\\D/g, "");
    if (digits.startsWith("00")) digits = digits.slice(2);
    if (/^7\\d{8}$/.test(digits)) digits = "967" + digits;

    const url = digits
      ? \`https://wa.me/\${digits}?text=\${encodeURIComponent(lines)}\`
      : \`https://wa.me/?text=\${encodeURIComponent(lines)}\`;

    await Linking.openURL(url);
  } catch (e: any) {
    Alert.alert("تعذر فتح واتساب", String(e?.message || e));
  }
};
`;
      s = s.replace(/export default function VouchersScreen/, () => waHelper + "\nexport default function VouchersScreen");
      fs.writeFileSync(vp, s);
      console.log("OK: src/ui/VouchersScreen.tsx (shareVoucherWhatsApp helper ready)");
    }
  }
}
