import React from "react";
import { Pressable, Text, StyleSheet, View } from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useTheme } from "../ThemeContext";

type BackButtonProps = {
  onPress?: () => void;
  label?: string;
};

export default function BackButton({ onPress, label = "العودة" }: BackButtonProps) {
  const { colors } = useTheme();
  const cleanLabel = label.replace(/^[‹<«\s]+/, "").trim() || "العودة";

  return (
    <View style={styles.wrap}>
      <Pressable
        onPress={onPress}
        android_ripple={{ color: "rgba(30,64,175,0.12)" }}
        style={({ pressed }) => [
          styles.pill,
          {
            backgroundColor: colors.isDark ? "#1E293B" : "#FFFFFF",
            borderColor: colors.isDark ? "#334155" : "#E2E8F0",
            opacity: pressed ? 0.82 : 1,
            transform: [{ scale: pressed ? 0.98 : 1 }],
          },
        ]}
      >
        <View
          style={[
            styles.iconCircle,
            { backgroundColor: colors.isDark ? "rgba(59,130,246,0.18)" : "#EFF6FF" },
          ]}
        >
          <MaterialCommunityIcons
            name="arrow-right"
            size={16}
            color={colors.isDark ? "#60A5FA" : "#1E40AF"}
          />
        </View>
        <Text
          numberOfLines={1}
          style={[
            styles.label,
            { color: colors.isDark ? "#E2E8F0" : "#0F172A" },
          ]}
        >
          {cleanLabel}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: "row-reverse",
    alignItems: "center",
    marginBottom: 8,
  },
  pill: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 8,
    paddingVertical: 7,
    paddingRight: 8,
    paddingLeft: 14,
    borderRadius: 999,
    borderWidth: 1,
    shadowColor: "#0F172A",
    shadowOpacity: 0.06,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  iconCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    fontSize: 13,
    fontFamily: "IBMPlexSansArabic-Bold",
  },
});
