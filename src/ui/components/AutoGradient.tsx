import React from "react";
import {
  Pressable as RNPressable,
  TouchableOpacity as RNTouchableOpacity,
  StyleSheet,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type TouchableOpacityProps,
  type View,
  type ViewStyle,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";

type GradientKind = "orange" | "blue" | "navy" | null;

const ORANGE_GRADIENT: readonly [string, string, string] = ["#FB923C", "#F97316", "#EA580C"];
const BLUE_GRADIENT: readonly [string, string, string] = ["#2563EB", "#1D4ED8", "#1E40AF"];
const NAVY_GRADIENT: readonly [string, string, string] = ["#1E3A8A", "#152C6B", "#0B2545"];

function parseHexToRgb(color: string): [number, number, number] | null {
  const c = color.trim();
  if (!c.startsWith("#")) return null;
  const hex = c.slice(1);
  if (hex.length === 3) {
    const r = parseInt(hex[0] + hex[0], 16);
    const g = parseInt(hex[1] + hex[1], 16);
    const b = parseInt(hex[2] + hex[2], 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r, g, b];
  }
  if (hex.length === 6 || hex.length === 8) {
    if (hex.length === 8) {
      const a = parseInt(hex.slice(6, 8), 16);
      if (a < 210) return null; // skip semi-transparent tints
    }
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r, g, b];
  }
  return null;
}

function detectGradient(bg: unknown): GradientKind {
  if (typeof bg !== "string") return null;
  const rgb = parseHexToRgb(bg);
  if (!rgb) return null;
  const [r255, g255, b255] = rgb;
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  if (d === 0) return null;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);

  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;

  // Saturated orange buttons (e.g., #F97316, #EA580C, #FB923C, #FF6B00)
  if (h >= 14 && h <= 42 && s >= 0.55 && l >= 0.34 && l <= 0.66) {
    return "orange";
  }

  // Saturated blue & navy buttons (excludes dark slate surfaces like #0F172A / #1E293B and pale tints)
  if (h >= 195 && h <= 245 && s >= 0.48 && l >= 0.14 && l <= 0.58) {
    return l < 0.23 ? "navy" : "blue";
  }

  return null;
}

function extractRadiusStyle(flat: ViewStyle): ViewStyle {
  const out: ViewStyle = {};
  if (flat.borderRadius !== undefined) out.borderRadius = flat.borderRadius;
  if (flat.borderTopLeftRadius !== undefined) out.borderTopLeftRadius = flat.borderTopLeftRadius;
  if (flat.borderTopRightRadius !== undefined) out.borderTopRightRadius = flat.borderTopRightRadius;
  if (flat.borderBottomLeftRadius !== undefined) out.borderBottomLeftRadius = flat.borderBottomLeftRadius;
  if (flat.borderBottomRightRadius !== undefined) out.borderBottomRightRadius = flat.borderBottomRightRadius;
  return out;
}

function gradientColorsFor(kind: Exclude<GradientKind, null>) {
  if (kind === "orange") return ORANGE_GRADIENT;
  if (kind === "navy") return NAVY_GRADIENT;
  return BLUE_GRADIENT;
}

export const Pressable = React.forwardRef<View, PressableProps>(
  ({ style, children, ...rest }, ref) => {
    const renderBody = (state: PressableStateCallbackType) => {
      const resolvedStyle = typeof style === "function" ? style(state) : style;
      const flat = StyleSheet.flatten(resolvedStyle) || {};
      const grad = detectGradient(flat.backgroundColor);
      const renderedChildren =
        typeof children === "function" ? children(state) : children;

      if (!grad) return renderedChildren;

      return (
        <>
          <LinearGradient
            colors={gradientColorsFor(grad)}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, extractRadiusStyle(flat)]}
          />
          {renderedChildren}
        </>
      );
    };

    const resolveOuterStyle = (
      state: PressableStateCallbackType
    ): StyleProp<ViewStyle> => {
      const resolvedStyle = typeof style === "function" ? style(state) : style;
      const flat = StyleSheet.flatten(resolvedStyle) || {};
      const grad = detectGradient(flat.backgroundColor);
      if (!grad) return resolvedStyle;
      return [
        resolvedStyle,
        {
          backgroundColor: "transparent",
          overflow: "hidden",
          borderWidth: 0,
          borderColor: "transparent",
        },
      ];
    };

    return (
      <RNPressable ref={ref} style={resolveOuterStyle} {...rest}>
        {renderBody}
      </RNPressable>
    );
  }
);
Pressable.displayName = "GradientPressable";

export const TouchableOpacity = React.forwardRef<any, TouchableOpacityProps>(
  ({ style, children, ...rest }, ref) => {
    const flat = StyleSheet.flatten(style) || {};
    const grad = detectGradient(flat.backgroundColor);

    if (!grad) {
      return (
        <RNTouchableOpacity ref={ref} style={style} {...rest}>
          {children}
        </RNTouchableOpacity>
      );
    }

    return (
      <RNTouchableOpacity
        ref={ref}
        style={[
          style,
          {
            backgroundColor: "transparent",
            overflow: "hidden",
            borderWidth: 0,
            borderColor: "transparent",
          },
        ]}
        {...rest}
      >
        <LinearGradient
          colors={gradientColorsFor(grad)}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, extractRadiusStyle(flat)]}
        />
        {children}
      </RNTouchableOpacity>
    );
  }
);
TouchableOpacity.displayName = "GradientTouchableOpacity";
