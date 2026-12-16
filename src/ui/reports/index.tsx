import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/AutoGradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import SalesReport from "./SalesReport";
import PurchaseReport from "./PurchaseReport";
import InventoryReport from "./InventoryReport";
import CustomersReport from "./CustomersReport";
import SuppliersReport from "./SuppliersReport";
import CashboxesReport from "./CashboxesReport";
import AccountsReport from "./AccountsReport";
import TrialBalanceScreen from "./TrialBalanceScreen";
import CommissionsReport from "./CommissionsReport";
import ProfitLossReport from "./ProfitLossReport";
import StockCardReport from "./StockCardReport";
import AgingReport from "./AgingReport";
import BalanceSheetReport from "./BalanceSheetReport";
import { useTheme } from "../ThemeContext";

export type ReportKey =
  | "menu"
  | "sales"
  | "purchase"
  | "inventory"
  | "customers"
  | "suppliers"
  | "cashboxes"
  | "accounts"
  | "commissions"
  | "trial"
  | "profitLoss"
  | "stockCard"
  | "aging"
  | "balanceSheet";

type MenuCard = {
  key: Exclude<ReportKey, "menu">;
  label: string;
  desc: string;
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  accent: string;
};

const MENU: MenuCard[] = [
  { key: "sales", label: "تقرير المبيعات", desc: "الفواتير والمرتجعات وصافي البيع", icon: "chart-line", accent: "#1E40AF" },
  { key: "purchase", label: "تقرير المشتريات", desc: "فواتير ومرتجعات المشتريات", icon: "cart-outline", accent: "#F97316" },
  { key: "inventory", label: "تقرير المخزون", desc: "الأرصدة والتكاليف وتنبيهات النفاد", icon: "package-variant-closed", accent: "#0284C7" },
  { key: "customers", label: "كشوف العملاء", desc: "الأرصدة وكشف الحساب بالعملات", icon: "account-group-outline", accent: "#059669" },
  { key: "suppliers", label: "كشوف الموردين", desc: "أرصدة الموردين وكشف الحساب", icon: "truck-delivery-outline", accent: "#0B2545" },
  { key: "cashboxes", label: "حركة الصناديق", desc: "السيولة والوارد والصادر لكل صندوق", icon: "wallet-outline", accent: "#1E40AF" },
  { key: "accounts", label: "أرصدة الحسابات", desc: "الدليل المحاسبي وتجميع الأرصدة", icon: "file-tree-outline", accent: "#475569" },
  { key: "trial", label: "ميزان المراجعة", desc: "افتتاحي وحركة وختامي والتحقق", icon: "scale-balance", accent: "#0B2545" },
  { key: "profitLoss", label: "الأرباح والخسائر", desc: "مجمل الربح وصافي الربح والهوامش", icon: "finance", accent: "#059669" },
  { key: "balanceSheet", label: "الميزانية العمومية", desc: "المركز المالي: الأصول = الخصوم + الملكية", icon: "bank-outline", accent: "#1E40AF" },
  { key: "commissions", label: "عمولات المناديب", desc: "صافي المبيعات والعمولة بعد المرتجع", icon: "account-tie-outline", accent: "#F97316" },
  { key: "stockCard", label: "بطاقة حركة الصنف", desc: "وارد وصادر والرصيد التراكمي لكل صنف", icon: "clipboard-text-clock-outline", accent: "#0284C7" },
  { key: "aging", label: "أعمار الديون", desc: "المستحقات المتأخرة (30 / 60 / 90+ يوماً)", icon: "clock-alert-outline", accent: "#DC2626" },
];

export default function ReportsIndex({
  onBack,
  activeKey,
  onKeyChange,
  initialTargetId,
  targetNonce,
}: {
  onBack: () => void;
  activeKey?: ReportKey;
  onKeyChange?: (next: ReportKey) => void;
  initialTargetId?: string | null;
  targetNonce?: number;
}) {
  const { colors } = useTheme() as any;
  const [localKey, setLocalKey] = useState<ReportKey>(activeKey || "menu");
  const key = activeKey !== undefined ? activeKey : localKey;
  const setKey = (next: ReportKey) => {
    setLocalKey(next);
    if (onKeyChange) onKeyChange(next);
  };
  const goMenu = () => setKey("menu");

  if (key === "sales") return <SalesReport onBack={goMenu} />;
  if (key === "purchase") return <PurchaseReport onBack={goMenu} />;
  if (key === "inventory") return <InventoryReport onBack={goMenu} />;
  if (key === "customers")
    return (
      <CustomersReport
        onBack={goMenu}
        initialCustomerId={initialTargetId}
        targetNonce={targetNonce}
      />
    );
  if (key === "suppliers")
    return (
      <SuppliersReport
        onBack={goMenu}
        initialSupplierId={initialTargetId}
        targetNonce={targetNonce}
      />
    );
  if (key === "cashboxes") return <CashboxesReport onBack={goMenu} />;
  if (key === "accounts") return <AccountsReport onBack={goMenu} />;
  if (key === "trial") return <TrialBalanceScreen onBack={goMenu} />;
  if (key === "commissions") return <CommissionsReport onBack={goMenu} />;
  if (key === "profitLoss") return <ProfitLossReport onBack={goMenu} />;
  if (key === "stockCard") return <StockCardReport onBack={goMenu} />;
  if (key === "aging") return <AgingReport onBack={goMenu} />;
  if (key === "balanceSheet") return <BalanceSheetReport onBack={goMenu} />;

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scrollContainer}>
      <Pressable onPress={onBack} style={styles.back}>
        <Text style={[styles.backText, { color: colors.blue }]}>‹ العودة إلى المحاسبة</Text>
      </Pressable>
      <Text style={[styles.screenTitle, { color: colors.text }]}>التقارير المحاسبية</Text>
      <Text style={[styles.hint, { color: colors.textMuted }]}>
        جميع التقارير تعمل محلياً وتدعم التصدير الموحد إلى PDF وExcel.
      </Text>

      <View style={styles.grid}>
        {MENU.map((m) => (
          <Pressable
            key={m.key}
            onPress={() => setKey(m.key)}
            style={[
              styles.card,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View
              style={[
                styles.iconWrap,
                { backgroundColor: colors.isDark ? "#0F172A" : "#EFF6FF" },
              ]}
            >
              <MaterialCommunityIcons name={m.icon} size={24} color={m.accent} />
            </View>
            <Text style={[styles.cardTitle, { color: colors.text }]}>{m.label}</Text>
            <Text style={[styles.cardDesc, { color: colors.textMuted }]} numberOfLines={2}>
              {m.desc}
            </Text>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollContainer: { paddingHorizontal: 8, paddingTop: 12, paddingBottom: 40 },
  back: { paddingVertical: 8, alignSelf: "flex-end", marginBottom: 4 },
  backText: { fontWeight: "700", fontSize: 13 },
  screenTitle: { fontSize: 22, fontFamily: "IBMPlexSansArabic-Bold", textAlign: "right", width: "100%" },
  hint: { fontSize: 12, marginTop: 4, marginBottom: 14, textAlign: "right", width: "100%" },
  grid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 10 },
  card: {
    width: "48%",
    flexGrow: 1,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    alignItems: "flex-end",
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 10,
  },
  cardTitle: { fontSize: 14, fontFamily: "CodecBold", textAlign: "right", width: "100%" },
  cardDesc: { fontSize: 11, textAlign: "right", marginTop: 4, lineHeight: 16, width: "100%" },
});
