import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { sqlite } from "../../db/local";
import { useTheme } from "../ThemeContext";
import DateRangePicker from "./components/DateRangePicker";

type TrialRow = {
  code: string;
  name: string;
  accountType: string;
  openingDebit: number;
  openingCredit: number;
  movementDebit: number;
  movementCredit: number;
  closingDebit: number;
  closingCredit: number;
};

type Totals = Omit<TrialRow, "code" | "name" | "accountType">;

const amount = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const sideBalance = (net: number) => ({
  debit: net > 0 ? net : 0,
  credit: net < 0 ? Math.abs(net) : 0,
});

export default function TrialBalanceScreen({ onBack }: { onBack: () => void }) {
  const { colors } = useTheme();
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(new Date().getFullYear() + "-01-01");
  const [to, setTo] = useState(today);
  const [rows, setRows] = useState<TrialRow[]>([]);
  const [totals, setTotals] = useState<Totals>({
    openingDebit: 0,
    openingCredit: 0,
    movementDebit: 0,
    movementCredit: 0,
    closingDebit: 0,
    closingCredit: 0,
  });
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      if (from > to) throw new Error("تاريخ البداية يجب أن يكون قبل تاريخ النهاية");
      const fromTs = new Date(`${from}T00:00:00`).getTime();
      const endDate = new Date(`${to}T00:00:00`);
      endDate.setDate(endDate.getDate() + 1);
      const endTs = endDate.getTime();
      if (!Number.isFinite(fromTs) || !Number.isFinite(endTs)) throw new Error("نطاق التاريخ غير صحيح");

      const data: any[] = await sqlite.getAllAsync(
        `SELECT a.code, a.name, a.account_type,
                COALESCE(SUM(CASE WHEN je.created_at < ? THEN jl.debit - jl.credit ELSE 0 END), 0) AS opening_net,
                COALESCE(SUM(CASE WHEN je.created_at >= ? AND je.created_at < ? THEN jl.debit ELSE 0 END), 0) AS movement_debit,
                COALESCE(SUM(CASE WHEN je.created_at >= ? AND je.created_at < ? THEN jl.credit ELSE 0 END), 0) AS movement_credit
         FROM accounts a
         LEFT JOIN journal_lines jl ON jl.account_code = a.code
         LEFT JOIN journal_entries je ON je.id = jl.entry_id
         GROUP BY a.code, a.name, a.account_type
         ORDER BY a.code`,
        [fromTs, fromTs, endTs, fromTs, endTs]
      );

      const processed: TrialRow[] = (data || [])
        .map((row: any) => {
          const opening = sideBalance(amount(row.opening_net));
          const movementDebit = amount(row.movement_debit);
          const movementCredit = amount(row.movement_credit);
          const closing = sideBalance(amount(row.opening_net) + movementDebit - movementCredit);
          return {
            code: String(row.code || ""),
            name: String(row.name || ""),
            accountType: String(row.account_type || ""),
            openingDebit: opening.debit,
            openingCredit: opening.credit,
            movementDebit,
            movementCredit,
            closingDebit: closing.debit,
            closingCredit: closing.credit,
          };
        })
        .filter((row) =>
          row.openingDebit !== 0 || row.openingCredit !== 0 ||
          row.movementDebit !== 0 || row.movementCredit !== 0 ||
          row.closingDebit !== 0 || row.closingCredit !== 0
        );

      const nextTotals = processed.reduce<Totals>((sum, row) => ({
        openingDebit: sum.openingDebit + row.openingDebit,
        openingCredit: sum.openingCredit + row.openingCredit,
        movementDebit: sum.movementDebit + row.movementDebit,
        movementCredit: sum.movementCredit + row.movementCredit,
        closingDebit: sum.closingDebit + row.closingDebit,
        closingCredit: sum.closingCredit + row.closingCredit,
      }), {
        openingDebit: 0,
        openingCredit: 0,
        movementDebit: 0,
        movementCredit: 0,
        closingDebit: 0,
        closingCredit: 0,
      });

      setRows(processed);
      setTotals(nextTotals);
    } catch (e) {
      Alert.alert("تعذر تحميل ميزان المراجعة", String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [from, to]);

  const balanced = (debit: number, credit: number) => Math.abs(debit - credit) < 0.01;

  return (
    <ScrollView contentContainerStyle={styles.scrollContainer} keyboardShouldPersistTaps="handled">
      <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={styles.back} onPress={onBack}>
        <Text style={[styles.backText, { color: colors.blue }]}>‹ العودة إلى التقارير</Text>
      </Pressable>

      <Text style={[styles.screenTitle, { color: colors.text }]}>ميزان المراجعة</Text>
      <Text style={[styles.hint, { color: colors.textMuted }]}>الأرصدة الافتتاحية وحركة الفترة والأرصدة الختامية من القيود اليومية.</Text>
      <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />

      <ScrollView horizontal showsHorizontalScrollIndicator>
        <View style={styles.table}>
          <View style={[styles.tableHeader, { backgroundColor: colors.blue, marginTop: 16 }]}>
            <Text style={[styles.accountHeader, styles.headerText]}>الحساب</Text>
            <Text style={[styles.amountHeader, styles.headerText]}>افتتاحي مدين</Text>
            <Text style={[styles.amountHeader, styles.headerText]}>افتتاحي دائن</Text>
            <Text style={[styles.amountHeader, styles.headerText]}>حركة مدين</Text>
            <Text style={[styles.amountHeader, styles.headerText]}>حركة دائن</Text>
            <Text style={[styles.amountHeader, styles.headerText]}>ختامي مدين</Text>
            <Text style={[styles.amountHeader, styles.headerText]}>ختامي دائن</Text>
          </View>

          {loading ? <Text style={[styles.empty, { color: colors.textMuted }]}>جارٍ التحميل...</Text> : rows.length === 0 ? <Text style={[styles.empty, { color: colors.textMuted }]}>لا توجد أرصدة أو حركات في هذه الفترة</Text> : rows.map((row) => (
            <View key={row.code} style={[styles.row, { backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
              <View style={styles.accountCell}>
                <Text style={[styles.rowName, { color: colors.text }]}>{row.name}</Text>
                <Text style={[styles.rowCode, { color: colors.textMuted }]}>{row.code}</Text>
              </View>
              <Text style={[styles.amount, { color: colors.text }]}>{row.openingDebit.toFixed(2)}</Text>
              <Text style={[styles.amount, { color: colors.text }]}>{row.openingCredit.toFixed(2)}</Text>
              <Text style={[styles.amount, { color: colors.text }]}>{row.movementDebit.toFixed(2)}</Text>
              <Text style={[styles.amount, { color: colors.text }]}>{row.movementCredit.toFixed(2)}</Text>
              <Text style={[styles.amount, { color: colors.text }]}>{row.closingDebit.toFixed(2)}</Text>
              <Text style={[styles.amount, { color: colors.text }]}>{row.closingCredit.toFixed(2)}</Text>
            </View>
          ))}

          <View style={[styles.totalRow, { backgroundColor: colors.isDark ? "#1E3A8A" : "#EFF6FF", borderColor: colors.blue }]}>
            <Text style={[styles.totalLabel, { color: colors.blue }]}>الإجمالي</Text>
            <Text style={[styles.totalAmount, { color: colors.blue }]}>{totals.openingDebit.toFixed(2)}</Text>
            <Text style={[styles.totalAmount, { color: colors.blue }]}>{totals.openingCredit.toFixed(2)}</Text>
            <Text style={[styles.totalAmount, { color: colors.blue }]}>{totals.movementDebit.toFixed(2)}</Text>
            <Text style={[styles.totalAmount, { color: colors.blue }]}>{totals.movementCredit.toFixed(2)}</Text>
            <Text style={[styles.totalAmount, { color: colors.blue }]}>{totals.closingDebit.toFixed(2)}</Text>
            <Text style={[styles.totalAmount, { color: colors.blue }]}>{totals.closingCredit.toFixed(2)}</Text>
          </View>
        </View>
      </ScrollView>

      <View style={[styles.statusBox, { backgroundColor: colors.surface }]}>
        <Text style={[styles.statusText, { color: balanced(totals.openingDebit, totals.openingCredit) ? colors.success : colors.danger }]}>
          {balanced(totals.openingDebit, totals.openingCredit) ? "الرصيد الافتتاحي متوازن" : "الرصيد الافتتاحي غير متوازن"}
        </Text>
        <Text style={[styles.statusText, { color: balanced(totals.movementDebit, totals.movementCredit) ? colors.success : colors.danger }]}>
          {balanced(totals.movementDebit, totals.movementCredit) ? "حركة الفترة متوازنة" : "حركة الفترة غير متوازنة"}
        </Text>
        <Text style={[styles.statusText, { color: balanced(totals.closingDebit, totals.closingCredit) ? colors.success : colors.danger }]}>
          {balanced(totals.closingDebit, totals.closingCredit) ? "الرصيد الختامي متوازن" : "الرصيد الختامي غير متوازن"}
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollContainer: { backgroundColor: "transparent", paddingHorizontal: 8, paddingTop: 16, paddingBottom: 40 },
  back: { paddingVertical: 10, alignSelf: "flex-start", marginBottom: 8 },
  backText: { textAlign: "left", fontWeight: "700" },
  screenTitle: { fontSize: 22, marginBottom: 6, textAlign: "left", width: "100%", fontFamily: "CodecBold" },
  hint: { fontSize: 12, marginBottom: 14, textAlign: "left", width: "100%" },
  table: { minWidth: 980 },
  tableHeader: { flexDirection: "row-reverse", padding: 10, borderTopLeftRadius: 8, borderTopRightRadius: 8 },
  headerText: { color: "#FFF", fontWeight: "700", textAlign: "center", fontSize: 11 },
  accountHeader: { width: 220, textAlign: "right" },
  amountHeader: { width: 120 },
  row: { flexDirection: "row-reverse", padding: 10, borderBottomWidth: 1, alignItems: "center" },
  accountCell: { width: 220, alignItems: "flex-end" },
  rowName: { fontWeight: "700", fontSize: 13, textAlign: "right" },
  rowCode: { fontSize: 11, marginTop: 2, textAlign: "right" },
  amount: { width: 120, textAlign: "center", fontSize: 12, alignSelf: "center" },
  totalRow: { flexDirection: "row-reverse", padding: 12, borderBottomLeftRadius: 8, borderBottomRightRadius: 8, borderWidth: 1, borderTopWidth: 0, marginTop: -1, alignItems: "center" },
  totalLabel: { width: 220, fontWeight: "800", fontSize: 14, textAlign: "right" },
  totalAmount: { width: 120, fontWeight: "800", fontSize: 12, textAlign: "center" },
  empty: { textAlign: "center", padding: 20, width: 980 },
  statusBox: { marginTop: 16, padding: 12, borderRadius: 8, alignItems: "center", gap: 4 },
  statusText: { fontWeight: "800", fontSize: 13, textAlign: "center" },
});
