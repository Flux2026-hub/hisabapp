import { StyleSheet, Text, View } from "react-native";
import { useTheme } from "../../ThemeContext";

type Item = { label: string; value: string; color?: string };

export default function ReportSummary({ items }: { items: Item[] }) {
  const { colors } = useTheme() as any;
  if (!items || items.length === 0) return null;

  return (
    <View style={styles.grid}>
      {items.map((it, i) => (
        <View
          key={`${it.label}-${i}`}
          style={[
            styles.card,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderRightColor: it.color || colors.blue,
              minWidth: items.length === 1 ? "100%" : "47%",
            },
          ]}
        >
          <Text style={[styles.label, { color: colors.textMuted }]} numberOfLines={2}>
            {it.label}
          </Text>
          <Text style={[styles.value, { color: it.color || colors.text }]} numberOfLines={1} adjustsFontSizeToFit>
            {it.value}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8, marginVertical: 10 },
  card: {
    flex: 1,
    borderWidth: 1,
    borderRightWidth: 3,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: "flex-end",
  },
  label: { fontSize: 11, fontWeight: "600", textAlign: "right", width: "100%" },
  value: { fontSize: 15, fontWeight: "800", textAlign: "right", marginTop: 4, width: "100%" },
});
