import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { useTheme } from "../ThemeContext";

export default function BrandBanner() {
  const { colors } = useTheme();
  return (
    <View style={styles.container}>
      <View
        style={[
          styles.badgePill,
          { backgroundColor: colors.isDark ? "#1E3A8A" : "#1E40AF" },
        ]}
      >
        <View style={styles.orangeDot} />
        <Text style={styles.brandTitle}>حلول النظافة العصرية</Text>
      </View>
      <View style={styles.orangeLine} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "flex-start",
    marginVertical: 14,
    paddingHorizontal: 4,
    paddingBottom: 10,
  },
  badgePill: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    shadowColor: "#1E40AF",
    shadowOpacity: 0.18,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  orangeDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: "#F97316",
  },
  brandTitle: {
    color: "#FFFFFF",
    fontFamily: "IBMPlexSansArabic-Bold",
    fontSize: 13.5,
  },
  orangeLine: {
    position: "absolute",
    bottom: 0,
    right: 0,
    left: 0,
    height: 2,
    borderRadius: 2,
    backgroundColor: "#F97316",
    opacity: 0.85,
  },
});
