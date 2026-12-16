import { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "./components/AutoGradient";
import { sqlite } from "../db/local";
import { postSalesReturn } from "../utils/accountingPostings";
import { useTheme } from "./ThemeContext";

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export default function SalesReturnScreen({ invoiceId, onBack }: { invoiceId: string; onBack: () => void }) {
  const { colors } = useTheme();
  const [invoice, setInvoice] = useState<any>(null);
  const [lines, setLines] = useState<any[]>([]);
  const [refundType, setRefundType] = useState<"cash" | "credit">("credit");
  const [cashboxes, setCashboxes] = useState<any[]>([]);
  const [cashbox, setCashbox] = useState<any>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const inv: any = await sqlite.getFirstAsync("SELECT * FROM invoices WHERE id = ?", [invoiceId]);
        if (!inv) return Alert.alert("خطأ", "الفاتورة غير موجودة");
        setInvoice(inv);

        const invLines: any[] = (await sqlite.getAllAsync("SELECT * FROM invoice_lines WHERE invoice_id = ?", [invoiceId])) || [];
        const prevRets: any[] = (await sqlite.getAllAsync(
          `SELECT rl.item_id, COALESCE(SUM(rl.quantity), 0) AS returned_qty
           FROM sales_return_lines rl
           JOIN sales_returns r ON r.id = rl.return_id
           WHERE r.invoice_id = ?
           GROUP BY rl.item_id`,
          [invoiceId]
        )) || [];
        const returnedMap = new Map<string, number>();
        for (const pr of prevRets) returnedMap.set(String(pr.item_id), Number(pr.returned_qty) || 0);

        setLines(
          invLines.map((l: any) => {
            const origQty = Number(l.quantity) || 0;
            const prevQty = returnedMap.get(String(l.item_id)) || 0;
            const remainingQty = Math.max(0, origQty - prevQty);
            return { ...l, prevReturned: prevQty, remainingQty, returnQty: "" };
          })
        );

        const cb: any[] = (await sqlite.getAllAsync(
          "SELECT id, name, balance, COALESCE(currency_code, 'YER') as currency_code FROM cashboxes c WHERE NOT EXISTS (SELECT 1 FROM cashboxes ch WHERE ch.parent_id = c.id) ORDER BY name"
        )) || [];
        setCashboxes(cb);
        const invCur = String(inv.currency_code || "YER").toUpperCase();
        const exactCb = cb.find((c) => c.id === inv.cashbox_id) || cb.find((c) => String(c.currency_code || "YER").toUpperCase() === invCur) || cb[0] || null;
        setCashbox(exactCb);
        setRefundType(inv.payment_type === "credit" ? "credit" : "cash");
      } catch (e) { Alert.alert("تعذر التحميل", String(e)); }
    })();
  }, [invoiceId]);

  const hasDiscount = !!invoice && Number(invoice.subtotal) > 0 && Number(invoice.discount_amount) > 0;
  const discountFactor = hasDiscount ? Number(invoice.total) / Number(invoice.subtotal) : 1;
  const totalReturnAmount = lines.reduce((sum, l) => sum + ((Number(l.returnQty) || 0) * Number(l.unit_price)), 0) * discountFactor;
  const hasItems = lines.some((l) => (Number(l.returnQty) || 0) > 0);
  const totalRemaining = lines.reduce((sum, l) => sum + (Number(l.remainingQty) || 0), 0);

  const fillAllRemaining = () => {
    setLines((prev) => prev.map((l) => ({ ...l, returnQty: l.remainingQty > 0 ? String(l.remainingQty) : "" })));
  };

  const save = async () => {
    if (!invoice || !hasItems) return Alert.alert("تنبيه", "أدخل كمية لصنف واحد على الأقل");
    if (refundType === "cash" && !cashbox) return Alert.alert("تنبيه", "اختر الصندوق");

    setSaving(true);
    try {
      const now = Date.now();
      const allRets: any = await sqlite.getAllAsync("SELECT return_no FROM sales_returns");
      let maxRetNum = 0;
      (allRets || []).forEach((r: any) => {
        const num = parseInt(String(r.return_no).replace(/\D/g, ""), 10);
        if (!Number.isNaN(num) && num > maxRetNum) maxRetNum = num;
      });
      const nextNum = maxRetNum + 1;
      const returnNo = `RET-${String(nextNum).padStart(3, "0")}`;
      const returnId = newId();

      await sqlite.withTransactionAsync(async () => {
        for (const l of lines) {
          const qty = Number(l.returnQty) || 0;
          if (qty <= 0) continue;
          const previous: any = await sqlite.getFirstAsync(
            `SELECT COALESCE(SUM(rl.quantity), 0) AS quantity FROM sales_return_lines rl JOIN sales_returns r ON r.id = rl.return_id WHERE r.invoice_id = ? AND rl.item_id = ?`,
            [invoice.id, l.item_id]
          );
          const available = Number(l.quantity) - Number(previous?.quantity || 0);
          if (qty > available + 0.000001) throw new Error(`كمية مرتجع ${l.description} تتجاوز الكمية المتبقية (${available})`);
        }

        const rate = Number(invoice.exchange_rate) || 1;
        await sqlite.runAsync(
          `INSERT INTO sales_returns (id, return_no, invoice_id, invoice_no, customer_id, customer_name, total, currency_code, exchange_rate, refund_type, cashbox_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [returnId, returnNo, invoice.id, invoice.invoice_no, invoice.party_id, invoice.party_name, totalReturnAmount, invoice.currency_code || "YER", rate, refundType, refundType === "cash" ? cashbox?.id : null, now]
        );

        let returnedCost = 0;
        for (const l of lines) {
          const qty = Number(l.returnQty) || 0;
          if (qty <= 0) continue;
          const lineTotal = qty * Number(l.unit_price);
          await sqlite.runAsync(
            `INSERT INTO sales_return_lines (id, return_id, item_id, item_name, quantity, unit_price, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [newId(), returnId, l.item_id, l.description, qty, l.unit_price, lineTotal]
          );
          const item: any = await sqlite.getFirstAsync("SELECT average_cost FROM items WHERE id = ?", [l.item_id]);
          const cost = Number(item?.average_cost) || 0;
          returnedCost += cost * qty;
          await sqlite.runAsync("UPDATE items SET stock_quantity = stock_quantity + ?, updated_at = ? WHERE id = ?", [qty, now, l.item_id]);
          await sqlite.runAsync(
            `INSERT INTO stock_movements (id, source_type, source_id, item_id, warehouse_id, movement_type, quantity_in, quantity_out, planned_quantity, waste_quantity, unit_cost, created_at) VALUES (?, 'sales_return', ?, ?, 'wh-final', 'return_in', ?, 0, 0, 0, ?, ?)`,
            [newId(), returnId, l.item_id, qty, cost, now]
          );
        }

        const curRow: any = await sqlite.getFirstAsync("SELECT is_base FROM currencies WHERE code = ?", [invoice.currency_code || "YER"]);
        const isBaseCur = !!(curRow?.is_base ?? 0) || (invoice.currency_code || "YER") === "YER";
        const baseReturnAmount = isBaseCur ? totalReturnAmount : totalReturnAmount * rate;
        if (refundType === "cash" && cashbox && cashbox.currency_code && String(cashbox.currency_code) !== String(invoice.currency_code || "YER")) {
          throw new Error(`عملة الصندوق (${cashbox.currency_code}) لا تطابق عملة الفاتورة (${invoice.currency_code || "YER"})`);
        }
        const curCode = String(invoice.currency_code || "YER").toUpperCase();
        if (refundType === "credit" && invoice.party_id) {
          if (curCode === "SAR") await sqlite.runAsync("UPDATE customers SET balance = COALESCE(balance,0) - ?, balance_sar = COALESCE(balance_sar,0) - ? WHERE id = ?", [baseReturnAmount, totalReturnAmount, invoice.party_id]);
          else if (curCode === "YER") await sqlite.runAsync("UPDATE customers SET balance = COALESCE(balance,0) - ?, balance_yer = COALESCE(balance_yer,0) - ? WHERE id = ?", [baseReturnAmount, totalReturnAmount, invoice.party_id]);
          else await sqlite.runAsync("UPDATE customers SET balance = COALESCE(balance,0) - ? WHERE id = ?", [baseReturnAmount, invoice.party_id]);
        } else if (refundType === "cash" && cashbox) {
          const cbRow: any = await sqlite.getFirstAsync("SELECT balance FROM cashboxes WHERE id = ?", [cashbox.id]);
          if ((Number(cbRow?.balance) || 0) < totalReturnAmount) throw new Error("رصيد الصندوق غير كافٍ لصرف قيمة المرتجع النقدي");
          await sqlite.runAsync("UPDATE cashboxes SET balance = balance - ? WHERE id = ?", [totalReturnAmount, cashbox.id]);
        }
        const invComm = Number(invoice.commission_amount) || 0;
        const invTotal = Number(invoice.total) || 0;
        const invCommRate = Number(invoice.commission_rate) || 0;
        const retCommOrig = invComm > 0 && invTotal > 0 ? Math.min(invComm, invComm * (totalReturnAmount / invTotal)) : (invCommRate > 0 ? totalReturnAmount * (invCommRate / 100) : 0);
        const retCommBase = retCommOrig > 0 ? (isBaseCur ? retCommOrig : retCommOrig * rate) : 0;
        await postSalesReturn(returnId, refundType === "credit" ? invoice.party_id : null, refundType === "cash" ? cashbox?.id : null, baseReturnAmount, now, returnedCost, retCommBase);
      });

      Alert.alert("تم بنجاح", `رقم المرتجع: ${returnNo}`);
      onBack();
    } catch (e) { Alert.alert("تعذر الحفظ", String(e)); } finally { setSaving(false); }
  };

  if (!invoice) {
    return (
      <View style={[styles.loadingWrap, { backgroundColor: colors.bg }]}>
        <Text style={{ color: colors.textMuted, fontSize: 14 }}>جارٍ التحميل...</Text>
      </View>
    );
  }

  const invCurrency = String(invoice.currency_code || "YER").toUpperCase();

  return (
    <KeyboardAvoidingView keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 80} style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <ScrollView contentContainerStyle={styles.scrollContainer} keyboardShouldPersistTaps="handled">
        <Pressable android_ripple={{ color: "rgba(0,0,0,0.1)" }} style={styles.back} onPress={onBack}>
          <Text style={[styles.backText, { color: colors.blue }]}>‹ العودة لسجل المبيعات</Text>
        </Pressable>

        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.screenTitle, { color: colors.text }]}>مرتجع مبيعات</Text>
          <Text style={[styles.hint, { color: colors.textMuted }]}>الفاتورة: {invoice.invoice_no} · العميل: {invoice.party_name || "—"} · العملة: {invCurrency}</Text>

          {hasDiscount && (
            <View style={[styles.infoBanner, { backgroundColor: colors.isDark ? "#1E3A5F" : "#EFF6FF", borderColor: colors.border }]}>
              <Text style={[styles.infoBannerText, { color: colors.blue }]}>
                ℹ️ الفاتورة الأصلية تحتوي على خصم — يتم احتساب قيمة المرتجع بنسبة الخصم تلقائياً.
              </Text>
            </View>
          )}

          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>البنود</Text>
            {totalRemaining > 0 && (
              <Pressable onPress={fillAllRemaining} style={[styles.quickBtn, { backgroundColor: colors.isDark ? "#1E3A5F" : "#EFF6FF", borderColor: colors.blue }]}>
                <Text style={[styles.quickBtnText, { color: colors.blue }]}>إرجاع الكل</Text>
              </Pressable>
            )}
          </View>

          {lines.map((l, idx) => {
            const fullyReturned = l.remainingQty <= 0;
            return (
              <View key={l.id} style={[styles.lineBox, { backgroundColor: colors.isDark ? "#0F172A" : "#F8FAFC", borderColor: colors.border }, fullyReturned && { opacity: 0.6 }]}>
                <View style={styles.lineTop}>
                  <Text style={[styles.lineName, { color: colors.text }]}>{l.description}</Text>
                  {!fullyReturned && (
                    <Pressable
                      onPress={() => {
                        const next = [...lines];
                        next[idx] = { ...next[idx], returnQty: String(l.remainingQty) };
                        setLines(next);
                      }}
                      style={[styles.miniFillBtn, { borderColor: colors.border, backgroundColor: colors.surface }]}
                    >
                      <Text style={{ fontSize: 11, fontWeight: "700", color: colors.blue }}>المتبقي ({l.remainingQty})</Text>
                    </Pressable>
                  )}
                </View>
                <Text style={[styles.lineMeta, { color: colors.textMuted }]}>
                  الأصلية: {l.quantity} · مرتجع سابقاً: {l.prevReturned} · المتبقي: {l.remainingQty} · السعر: {l.unit_price}
                </Text>
                <View style={styles.qtyRow}>
                  <Text style={[styles.qtyLabel, { color: colors.text }]}>الكمية المرتجعة:</Text>
                  <TextInput
                    style={[styles.input, { flex: 1, paddingVertical: 7, backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]}
                    value={l.returnQty}
                    onChangeText={(val) => {
                      const next = [...lines];
                      next[idx] = { ...next[idx], returnQty: val };
                      setLines(next);
                    }}
                    keyboardType="decimal-pad"
                    placeholder={fullyReturned ? "مُرتجع بالكامل" : "0"}
                    placeholderTextColor={colors.textMuted}
                    editable={!fullyReturned}
                    textAlign="center"
                  />
                </View>
              </View>
            );
          })}

          <Text style={[styles.sectionTitle, { color: colors.text, marginTop: 14 }]}>طريقة الاسترداد</Text>
          <View style={styles.typeRow}>
            <Pressable
              android_ripple={{ color: "rgba(0,0,0,0.1)" }}
              style={[styles.typeBtn, { backgroundColor: colors.surface, borderColor: colors.border }, refundType === "credit" && { backgroundColor: colors.blue, borderColor: colors.blue }]}
              onPress={() => setRefundType("credit")}
            >
              <Text style={[styles.typeText, { color: refundType === "credit" ? "#FFFFFF" : colors.text }]}>خصم من رصيد العميل</Text>
            </Pressable>
            <Pressable
              android_ripple={{ color: "rgba(0,0,0,0.1)" }}
              style={[styles.typeBtn, { backgroundColor: colors.surface, borderColor: colors.border }, refundType === "cash" && { backgroundColor: colors.blue, borderColor: colors.blue }]}
              onPress={() => setRefundType("cash")}
            >
              <Text style={[styles.typeText, { color: refundType === "cash" ? "#FFFFFF" : colors.text }]}>إرجاع نقدي</Text>
            </Pressable>
          </View>

          {refundType === "cash" && (
            <View style={{ marginTop: 8 }}>
              <Text style={[styles.label, { color: colors.textMuted }]}>اختر الصندوق ({invCurrency})</Text>
              <View style={[styles.suggestBox, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                {cashboxes.map((c) => {
                  const selected = cashbox?.id === c.id;
                  const cCur = String(c.currency_code || "YER").toUpperCase();
                  const curMatch = cCur === invCurrency;
                  return (
                    <Pressable
                      android_ripple={{ color: "rgba(0,0,0,0.1)" }}
                      key={c.id}
                      style={[
                        styles.suggestItem,
                        { borderBottomColor: colors.border },
                        selected && { backgroundColor: colors.isDark ? "#1E3A5F" : "#EFF6FF" },
                      ]}
                      onPress={() => setCashbox(c)}
                    >
                      <View style={styles.cbRow}>
                        <Text style={[styles.suggestName, { color: selected ? colors.blue : colors.text }]}>
                          {selected ? "✓ " : ""}{c.name}
                        </Text>
                        <Text style={{ fontSize: 11, fontWeight: "700", color: curMatch ? colors.success : colors.danger }}>
                          {cCur} · {Number(c.balance || 0).toFixed(2)}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          <View style={[styles.totalBox, { backgroundColor: colors.isDark ? "#1E3A8A" : "#EFF6FF" }]}>
            <Text style={[styles.totalLabel, { color: colors.blue }]}>إجمالي المرتجع</Text>
            <Text style={[styles.totalValue, { color: colors.blue }]}>{totalReturnAmount.toFixed(2)} {invCurrency}</Text>
          </View>

          <Pressable
            android_ripple={{ color: "rgba(0,0,0,0.1)" }}
            style={[styles.primary, { backgroundColor: colors.orange }, (!hasItems || saving) && { opacity: 0.5 }]}
            onPress={save}
            disabled={!hasItems || saving}
          >
            <Text style={styles.primaryText}>{saving ? "جارٍ الحفظ..." : "حفظ المرتجع"}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  loadingWrap: { flex: 1, justifyContent: "center", alignItems: "center", padding: 30 },
  scrollContainer: { paddingHorizontal: 10, paddingTop: 12, paddingBottom: 190 },
  back: { paddingVertical: 10, marginBottom: 6, alignSelf: "flex-end" },
  backText: { fontWeight: "700", textAlign: "right", fontSize: 14 },
  card: { borderRadius: 16, padding: 16, borderWidth: 1 },
  screenTitle: { fontSize: 22, marginBottom: 4, textAlign: "right", width: "100%", fontFamily: "IBMPlexSansArabic-Bold" },
  hint: { fontSize: 12, marginBottom: 12, textAlign: "right", width: "100%" },
  infoBanner: { borderWidth: 1, borderRadius: 10, padding: 10, marginBottom: 10 },
  infoBannerText: { fontSize: 12, fontWeight: "600", textAlign: "right", lineHeight: 18 },
  sectionHeader: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", marginTop: 8, marginBottom: 8 },
  sectionTitle: { fontSize: 16, textAlign: "right", fontFamily: "CodecBold" },
  quickBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, borderWidth: 1 },
  quickBtnText: { fontSize: 12, fontWeight: "700" },
  lineBox: { padding: 12, borderRadius: 10, marginBottom: 8, borderWidth: 1 },
  lineTop: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", gap: 8 },
  lineName: { fontSize: 14, fontWeight: "700", textAlign: "right", flex: 1 },
  miniFillBtn: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, borderWidth: 1 },
  lineMeta: { fontSize: 11.5, textAlign: "right", marginTop: 4 },
  qtyRow: { flexDirection: "row-reverse", alignItems: "center", marginTop: 8, gap: 8 },
  qtyLabel: { fontSize: 13, fontWeight: "700" },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15 },
  label: { fontSize: 12, marginTop: 8, marginBottom: 4, textAlign: "right", width: "100%", fontWeight: "700" },
  typeRow: { flexDirection: "row-reverse", gap: 8, marginTop: 8, marginBottom: 8 },
  typeBtn: { flex: 1, paddingVertical: 11, borderRadius: 8, borderWidth: 1, alignItems: "center" },
  typeText: { fontWeight: "700", fontSize: 12.5, textAlign: "center" },
  suggestBox: { borderWidth: 1, borderRadius: 10, overflow: "hidden", marginTop: 4 },
  suggestItem: { padding: 11, borderBottomWidth: 1 },
  cbRow: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", gap: 8 },
  suggestName: { fontWeight: "700", textAlign: "right", fontSize: 13, flex: 1 },
  totalBox: { marginTop: 16, padding: 14, borderRadius: 10, flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center" },
  totalLabel: { fontWeight: "700", fontSize: 14 },
  totalValue: { fontWeight: "800", fontSize: 18 },
  primary: { padding: 14, borderRadius: 10, marginTop: 16 },
  primaryText: { color: "#fff", fontWeight: "700", textAlign: "center", fontSize: 15 },
});
