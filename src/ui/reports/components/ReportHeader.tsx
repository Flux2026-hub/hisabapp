import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useTheme } from "../../ThemeContext";
import { getSettings } from "../../../utils/getSettings";

export default function ReportHeader({
  title,
  subtitle,
  from,
  to,
  currencySymbol,
}: {
  title: string;
  subtitle?: string;
  from?: string;
  to?: string;
  currencySymbol?: string;
}) {
  const { colors } = useTheme() as any;
  const [companyName, setCompanyName] = useState("فلوكس");

  useEffect(() => {
    getSettings()
      .then((s: any) => setCompanyName(s?.reportHeaderTitle || s?.companyNameAr || "فلوكس"))
      .catch(() => {});
  }, []);

  return (
    <View style={[styles.wrap, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={styles.topRow}>
        <View style={styles.brandBadge}>
          <Text style={styles.brandText}>{companyName}</Text>
        </View>
        {currencySymbol ? (
          <View style={[styles.metaChip, { backgroundColor: colors.isDark ? "#0F172A" : "#EFF6FF", borderColor: colors.border }]}>
            <Text style={[styles.metaChipText, { color: colors.blue }]}>{currencySymbol}</Text>
          </View>
        ) : null}
      </View>
      <View style={styles.accentLine} />
      <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
      {subtitle ? <Text style={[styles.subtitle, { color: colors.textMuted }]}>{subtitle}</Text> : null}
      {from && to ? (
        <View style={styles.periodRow}>
          <MaterialCommunityIcons name="calendar-range" size={14} color={colors.textMuted} />
          <Text style={[styles.periodText, { color: colors.textMuted }]}>
            {from === to ? from : `${from}  ←  ${to}`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 12 },
  topRow: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center" },
  brandBadge: { backgroundColor: "#0B2545", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6 },
  brandText: { color: "#FFFFFF", fontSize: 13, fontFamily: "IBMPlexSansArabic-Bold" },
  metaChip: { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  metaChipText: { fontSize: 11, fontWeight: "700" },
  accentLine: { height: 2, backgroundColor: "#F97316", marginVertical: 10, borderRadius: 1 },
  title: { fontSize: 19, fontFamily: "IBMPlexSansArabic-Bold", textAlign: "right", width: "100%" },
  subtitle: { fontSize: 12, marginTop: 3, textAlign: "right", width: "100%" },
  periodRow: { flexDirection: "row-reverse", alignItems: "center", gap: 6, marginTop: 8 },
  periodText: { fontSize: 11, fontWeight: "600" },
});
