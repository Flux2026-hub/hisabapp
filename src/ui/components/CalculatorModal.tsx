import React, { useMemo, useState } from "react";
import { Modal, ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "./AutoGradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useTheme } from "../ThemeContext";
import { useResponsive } from "../useResponsive";

type Props = {
  visible: boolean;
  onClose: () => void;
};

type CalcHistoryItem = {
  expr: string;
  result: string;
};

function formatCalcNumber(n: number): string {
  if (!Number.isFinite(n)) return "خطأ";
  const rounded = Math.round(n * 1e8) / 1e8;
  const parts = String(rounded).split(".");
  const intPart = Number(parts[0]).toLocaleString("en-US");
  return parts.length > 1 ? `${intPart}.${parts[1]}` : intPart;
}

function evalExpression(raw: string): number | null {
  const cleaned = raw
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/,/g, "")
    .replace(/\s+/g, "");
  if (!cleaned) return null;

  // Tokenize numbers & operators
  const tokens: string[] = [];
  let i = 0;
  while (i < cleaned.length) {
    const ch = cleaned[i];
    if ((ch >= "0" && ch <= "9") || ch === ".") {
      let numStr = "";
      let dotCount = 0;
      while (i < cleaned.length && ((cleaned[i] >= "0" && cleaned[i] <= "9") || cleaned[i] === ".")) {
        if (cleaned[i] === ".") dotCount++;
        if (dotCount > 1) return null;
        numStr += cleaned[i++];
      }
      tokens.push(numStr);
    } else if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "%") {
      // Unary minus at start or right after another operator
      if (
        ch === "-" &&
        (tokens.length === 0 || ["+", "-", "*", "/"].includes(tokens[tokens.length - 1]))
      ) {
        i++;
        let numStr = "-";
        let dotCount = 0;
        while (i < cleaned.length && ((cleaned[i] >= "0" && cleaned[i] <= "9") || cleaned[i] === ".")) {
          if (cleaned[i] === ".") dotCount++;
          if (dotCount > 1) return null;
          numStr += cleaned[i++];
        }
        if (numStr === "-") return null;
        tokens.push(numStr);
      } else {
        tokens.push(ch);
        i++;
      }
    } else {
      return null;
    }
  }

  // Strip trailing binary operators for live preview
  while (tokens.length > 0 && ["+", "-", "*", "/"].includes(tokens[tokens.length - 1])) {
    tokens.pop();
  }
  if (tokens.length === 0) return null;

  // Resolve postfix % (e.g., 200 + 10% -> 200 + 20, or 50% -> 0.5)
  const resolved: string[] = [];
  for (let t = 0; t < tokens.length; t++) {
    const tok = tokens[t];
    if (tok === "%") {
      if (resolved.length === 0) return null;
      const lastNum = Number(resolved.pop());
      if (!Number.isFinite(lastNum)) return null;
      if (
        resolved.length >= 2 &&
        (resolved[resolved.length - 1] === "+" || resolved[resolved.length - 1] === "-")
      ) {
        const base = Number(resolved[resolved.length - 2]);
        if (Number.isFinite(base)) {
          resolved.push(String((base * lastNum) / 100));
          continue;
        }
      }
      resolved.push(String(lastNum / 100));
    } else {
      resolved.push(tok);
    }
  }

  // Pass 1: * and /
  const pass1: string[] = [];
  let idx = 0;
  while (idx < resolved.length) {
    const tok = resolved[idx];
    if ((tok === "*" || tok === "/") && pass1.length > 0 && idx + 1 < resolved.length) {
      const left = Number(pass1.pop());
      const right = Number(resolved[idx + 1]);
      if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
      if (tok === "/" && right === 0) return NaN;
      pass1.push(String(tok === "*" ? left * right : left / right));
      idx += 2;
    } else {
      pass1.push(tok);
      idx++;
    }
  }

  // Pass 2: + and -
  let acc = Number(pass1[0]);
  if (!Number.isFinite(acc)) return null;
  for (let k = 1; k < pass1.length; k += 2) {
    const op = pass1[k];
    const right = Number(pass1[k + 1]);
    if (!Number.isFinite(right)) return null;
    if (op === "+") acc += right;
    else if (op === "-") acc -= right;
    else return null;
  }

  return acc;
}

const OPS = ["+", "-", "×", "÷"];

export default function CalculatorModal({ visible, onClose }: Props) {
  const { colors } = useTheme();
  const { isTabletOrDex, isLargeTV } = useResponsive();
  const [expr, setExpr] = useState("");
  const [justEvaluated, setJustEvaluated] = useState(false);
  const [history, setHistory] = useState<CalcHistoryItem[]>([]);

  const liveResult = useMemo(() => {
    if (!expr) return "";
    const val = evalExpression(expr);
    if (val === null) return "";
    if (Number.isNaN(val)) return "لا يمكن القسمة على صفر";
    return formatCalcNumber(val);
  }, [expr]);

  const appendValue = (val: string) => {
    const isOp = OPS.includes(val);
    if (justEvaluated) {
      if (isOp || val === "%") {
        setJustEvaluated(false);
        setExpr((prev) => (prev ? prev + val : ""));
        return;
      }
      setJustEvaluated(false);
      setExpr(val === "." ? "0." : val === "00" ? "0" : val);
      return;
    }

    if (isOp) {
      if (!expr) {
        if (val === "-") setExpr("-");
        return;
      }
      const last = expr[expr.length - 1];
      if (OPS.includes(last)) {
        setExpr(expr.slice(0, -1) + val);
      } else {
        setExpr(expr + val);
      }
      return;
    }

    if (val === "%") {
      if (!expr) return;
      const last = expr[expr.length - 1];
      if (OPS.includes(last) || last === "%") return;
      setExpr(expr + "%");
      return;
    }

    if (val === ".") {
      const parts = expr.split(/[+\-×÷%]/);
      const currSeg = parts[parts.length - 1] || "";
      if (currSeg.includes(".")) return;
      setExpr(expr + (currSeg === "" ? "0." : "."));
      return;
    }

    if (val === "00") {
      if (!expr || OPS.includes(expr[expr.length - 1])) {
        setExpr(expr + "0");
        return;
      }
    }

    setExpr(expr + val);
  };

  const handleClear = () => {
    setExpr("");
    setJustEvaluated(false);
  };

  const handleBackspace = () => {
    setJustEvaluated(false);
    setExpr((prev) => prev.slice(0, -1));
  };

  const handleEquals = () => {
    if (!expr) return;
    const val = evalExpression(expr);
    if (val === null || !Number.isFinite(val)) return;
    const formatted = formatCalcNumber(val);
    const plain = String(Math.round(val * 1e8) / 1e8);
    setHistory((prev) => [{ expr, result: formatted }, ...prev].slice(0, 8));
    setExpr(plain);
    setJustEvaluated(true);
  };

  const numBg = colors.isDark ? "#1E293B" : "#F2F5F8";
  const opBg = colors.isDark ? "#172554" : "#E0E7FF";
  const clearBg = colors.isDark ? "#7F1D1D" : "#FEE2E2";
  const clearFg = colors.isDark ? "#FCA5A5" : "#DC2626";

  const rows: Array<Array<{ label: string; kind: "num" | "op" | "clear" | "back" | "eq" }>> = [
    [
      { label: "C", kind: "clear" },
      { label: "⌫", kind: "back" },
      { label: "%", kind: "op" },
      { label: "÷", kind: "op" },
    ],
    [
      { label: "7", kind: "num" },
      { label: "8", kind: "num" },
      { label: "9", kind: "num" },
      { label: "×", kind: "op" },
    ],
    [
      { label: "4", kind: "num" },
      { label: "5", kind: "num" },
      { label: "6", kind: "num" },
      { label: "-", kind: "op" },
    ],
    [
      { label: "1", kind: "num" },
      { label: "2", kind: "num" },
      { label: "3", kind: "num" },
      { label: "+", kind: "op" },
    ],
    [
      { label: "00", kind: "num" },
      { label: "0", kind: "num" },
      { label: ".", kind: "num" },
      { label: "=", kind: "eq" },
    ],
  ];

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={styles.overlayTouch} onPress={onClose} />
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }, isTabletOrDex && { maxWidth: isLargeTV ? 440 : 400 }]}>
          {/* رأس الحاسبة */}
          <View style={styles.header}>
            <View style={styles.headerTitleWrap}>
              <MaterialCommunityIcons name="calculator-variant" size={20} color="#F97316" />
              <Text style={styles.headerTitle}>الآلة الحاسبة</Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn} accessibilityLabel="إغلاق الحاسبة">
              <MaterialCommunityIcons name="close" size={20} color="#FFFFFF" />
            </Pressable>
          </View>

          {/* سجل العمليات السابقة */}
          {history.length > 0 && (
            <ScrollView keyboardShouldPersistTaps="handled"
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.histRow}
              style={[styles.histBar, { borderBottomColor: colors.border }]}
            >
              {history.map((h, idx) => (
                <Pressable
                  key={`${h.expr}-${idx}`}
                  onPress={() => {
                    setExpr(h.result.replace(/,/g, ""));
                    setJustEvaluated(false);
                  }}
                  style={[styles.histPill, { backgroundColor: numBg, borderColor: colors.border }]}
                >
                  <Text style={[styles.histExpr, { color: colors.textMuted }]}>{h.expr}</Text>
                  <Text style={[styles.histRes, { color: colors.blue }]}>= {h.result}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}

          {/* شاشة العرض */}
          <View style={[styles.display, { backgroundColor: colors.isDark ? "#0F172A" : "#FAFBFD", borderColor: colors.border }]}>
            <Text style={[styles.exprText, { color: colors.text }]} numberOfLines={2} adjustsFontSizeToFit>
              {expr || "0"}
            </Text>
            <Text style={[styles.resText, { color: colors.blue }]} numberOfLines={1}>
              {liveResult ? `= ${liveResult}` : ""}
            </Text>
          </View>

          {/* أزرار الحاسبة */}
          <View style={styles.keypad}>
            {rows.map((row, rIdx) => (
              <View key={rIdx} style={styles.keyRow}>
                {row.map((btn) => {
                  const bg =
                    btn.kind === "eq"
                      ? "#F97316"
                      : btn.kind === "clear"
                      ? clearBg
                      : btn.kind === "op" || btn.kind === "back"
                      ? opBg
                      : numBg;
                  const fg =
                    btn.kind === "eq"
                      ? "#FFFFFF"
                      : btn.kind === "clear"
                      ? clearFg
                      : btn.kind === "op" || btn.kind === "back"
                      ? colors.blue
                      : colors.text;

                  return (
                    <Pressable
                      key={btn.label}
                      android_ripple={{ color: "rgba(0,0,0,0.08)" }}
                      onPress={() => {
                        if (btn.kind === "clear") handleClear();
                        else if (btn.kind === "back") handleBackspace();
                        else if (btn.kind === "eq") handleEquals();
                        else appendValue(btn.label);
                      }}
                      style={[styles.keyBtn, { backgroundColor: bg }, isLargeTV && { height: 58 }]}
                    >
                      <Text style={[styles.keyText, { color: fg }]}>{btn.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(11, 37, 69, 0.45)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  overlayTouch: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  card: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
  },
  header: {
    backgroundColor: "#0B2545",
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerTitleWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerTitle: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "800",
  },
  closeBtn: {
    padding: 4,
    borderRadius: 8,
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  histBar: {
    borderBottomWidth: 1,
    maxHeight: 54,
  },
  histRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 6,
  },
  histPill: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  histExpr: { fontSize: 11, fontWeight: "600" },
  histRes: { fontSize: 11.5, fontWeight: "800" },
  display: {
    margin: 12,
    marginBottom: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: 82,
    justifyContent: "center",
    alignItems: "flex-end",
  },
  exprText: {
    fontSize: 26,
    fontWeight: "800",
    writingDirection: "ltr",
    textAlign: "right",
  },
  resText: {
    fontSize: 15,
    fontWeight: "700",
    marginTop: 4,
    writingDirection: "ltr",
    textAlign: "right",
  },
  keypad: {
    paddingHorizontal: 12,
    paddingBottom: 14,
    gap: 8,
  },
  keyRow: {
    flexDirection: "row",
    direction: "ltr",
    gap: 8,
  },
  keyBtn: {
    flex: 1,
    height: 52,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  keyText: {
    fontSize: 19,
    fontWeight: "800",
  },
});
