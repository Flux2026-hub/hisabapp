import { useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../../components/AutoGradient";
import DateTimePicker from "@react-native-community/datetimepicker";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useTheme } from "../../ThemeContext";
import {
  firstOfLastMonthStr,
  firstOfMonthStr,
  firstOfYearStr,
  lastOfLastMonthStr,
  localDateStr,
  parseLocalDate,
} from "../reportUtils";

export default function DateRangePicker({
  from,
  to,
  onFromChange,
  onToChange,
}: {
  from: string;
  to: string;
  onFromChange: (v: string) => void;
  onToChange: (v: string) => void;
}) {
  const { colors } = useTheme() as any;
  const [showFrom, setShowFrom] = useState(false);
  const [showTo, setShowTo] = useState(false);

  const today = localDateStr();
  const quickSets = [
    { label: "اليوم", from: today, to: today },
    { label: "هذا الشهر", from: firstOfMonthStr(), to: today },
    { label: "الشهر الماضي", from: firstOfLastMonthStr(), to: lastOfLastMonthStr() },
    { label: "هذا العام", from: firstOfYearStr(), to: today },
  ];

  const handleDateChange = (event: any, selectedDate: Date | undefined, isFrom: boolean) => {
    if (Platform.OS === "android") {
      if (isFrom) setShowFrom(false);
      else setShowTo(false);
    }
    if (event?.type === "set" && selectedDate) {
      const picked = localDateStr(selectedDate);
      if (isFrom) {
        onFromChange(picked);
        if (picked > to) onToChange(picked);
      } else {
        onToChange(picked);
        if (picked < from) onFromChange(picked);
      }
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.quickRow}>
        {quickSets.map((q) => {
          const isActive = from === q.from && to === q.to;
          return (
            <Pressable
              key={q.label}
              onPress={() => {
                onFromChange(q.from);
                onToChange(q.to);
              }}
              style={[
                styles.quickBtn,
                {
                  backgroundColor: isActive ? colors.blue : colors.surface,
                  borderColor: isActive ? colors.blue : colors.border,
                },
              ]}
            >
              <Text style={[styles.quickText, { color: isActive ? "#FFFFFF" : colors.text }]}>
                {q.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.row}>
        <View style={styles.col}>
          <Text style={[styles.label, { color: colors.textMuted }]}>من تاريخ</Text>
          <Pressable
            onPress={() => setShowFrom(true)}
            style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border }]}
          >
            <MaterialCommunityIcons name="calendar-outline" size={16} color={colors.blue} />
            <Text style={[styles.dateText, { color: colors.text }]}>{from}</Text>
          </Pressable>
        </View>

        <View style={styles.col}>
          <Text style={[styles.label, { color: colors.textMuted }]}>إلى تاريخ</Text>
          <Pressable
            onPress={() => setShowTo(true)}
            style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border }]}
          >
            <MaterialCommunityIcons name="calendar-outline" size={16} color={colors.blue} />
            <Text style={[styles.dateText, { color: colors.text }]}>{to}</Text>
          </Pressable>
        </View>
      </View>

      {showFrom && (
        <DateTimePicker
          value={parseLocalDate(from)}
          mode="date"
          display="default"
          onChange={(e, d) => handleDateChange(e, d, true)}
        />
      )}
      {showTo && (
        <DateTimePicker
          value={parseLocalDate(to)}
          mode="date"
          display="default"
          onChange={(e, d) => handleDateChange(e, d, false)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginBottom: 6 },
  quickRow: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 6, marginTop: 4 },
  quickBtn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  quickText: { fontSize: 11, fontWeight: "700" },
  row: { flexDirection: "row-reverse", gap: 8, marginTop: 10 },
  col: { flex: 1 },
  label: { fontSize: 11, fontWeight: "600", marginBottom: 4, textAlign: "right", width: "100%" },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 42,
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
  },
  dateText: { fontSize: 13, fontWeight: "700" },
});
