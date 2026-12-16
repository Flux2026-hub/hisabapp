import React from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useTheme } from "../ThemeContext";

export type GradientTone = "orange" | "blue" | "navy" | "subtle";

type Props = Omit<PressableProps, "style"> & {
  title: string;
  tone?: GradientTone;
  icon?: keyof typeof MaterialCommunityIcons.glyphMap;
  iconSize?: number;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  compact?: boolean;
};

export default function GradientButton({
  title,
  tone = "orange",
  icon,
  iconSize = 18,
  loading = false,
  disabled,
  style,
  textStyle,
  compact = false,
  onPress,
  ...rest
}: Props) {
  const { colors } = useTheme();
  const isDisabled = Boolean(disabled || loading);

  const gradientColors: readonly [string, string, ...string[]] =
    tone === "orange"
      ? ["#FB923C", "#F97316", "#EA580C"]
      : tone === "navy"
      ? ["#1E3A5F", "#0F294A", "#0B2545"]
      : ["#2563EB", "#1D4ED8", "#1E40AF"];

  if (tone === "subtle") {
    return (
      <Pressable
        accessibilityRole="button"
        disabled={isDisabled}
        onPress={onPress}
        style={({ pressed }) => [
          styles.base,
          compact && styles.compact,
          {
            backgroundColor: colors.isDark ? "rgba(148,163,184,0.14)" : "#EEF2F6",
            borderColor: colors.border,
            borderWidth: StyleSheet.hairlineWidth,
            opacity: isDisabled ? 0.5 : pressed ? 0.8 : 1,
          },
          style,
        ]}
        {...rest}
      >
        {loading ? (
          <ActivityIndicator size="small" color={colors.text} />
        ) : (
          <View style={styles.inner}>
            {icon && (
              <MaterialCommunityIcons
                name={icon}
                size={iconSize}
                color={colors.textMuted}
              />
            )}
            <Text
              style={[
                styles.subtleText,
                compact && styles.compactText,
                { color: colors.text },
                textStyle,
              ]}
              numberOfLines={1}
            >
              {title}
            </Text>
          </View>
        )}
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.outer,
        compact && styles.compactOuter,
        {
          opacity: isDisabled ? 0.5 : pressed ? 0.88 : 1,
          transform: [{ scale: pressed && !isDisabled ? 0.985 : 1 }],
        },
        style,
      ]}
      {...rest}
    >
      <LinearGradient
        colors={gradientColors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.gradientFill, compact && styles.compactFill]}
      >
        {loading ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <View style={styles.inner}>
            {icon && (
              <MaterialCommunityIcons
                name={icon}
                size={iconSize}
                color="#FFFFFF"
              />
            )}
            <Text
              style={[
                styles.gradientText,
                compact && styles.compactText,
                textStyle,
              ]}
              numberOfLines={1}
            >
              {title}
            </Text>
          </View>
        )}
      </LinearGradient>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  outer: {
    borderRadius: 10,
    overflow: "hidden",
    elevation: 2,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.14,
    shadowRadius: 4,
  },
  compactOuter: {
    borderRadius: 8,
    elevation: 1,
  },
  gradientFill: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  compactFill: {
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  base: {
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  compact: {
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 11,
  },
  inner: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
  },
  gradientText: {
    color: "#FFFFFF",
    fontFamily: "IBMPlexSansArabic-Bold",
    fontSize: 14.5,
  },
  subtleText: {
    fontFamily: "IBMPlexSansArabic-Bold",
    fontSize: 13.5,
  },
  compactText: {
    fontSize: 12.5,
  },
});
