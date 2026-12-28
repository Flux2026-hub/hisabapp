import React, { useEffect, useRef } from "react";
import { Animated, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { Pressable } from "./AutoGradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useTheme } from "../ThemeContext";

export type QuickNavItem = {
  id: string;
  label: string;
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
};

export const QUICK_NAV_ITEMS: QuickNavItem[] = [
  { id: "accounting:salesInvoice", label: "فاتورة مبيعات", icon: "receipt" },
  { id: "accounting:voucher", label: "السندات", icon: "swap-horizontal-bold" },
  { id: "accounting:journal", label: "قيود يومية", icon: "book-open-page-variant" },
  { id: "accounting:purchaseInvoice", label: "فاتورة مشتريات", icon: "file-document-multiple" },
  { id: "accounting:reports", label: "التقارير", icon: "chart-box" },
  { id: "report:customers", label: "كشوف العملاء", icon: "account-group-outline" },
  { id: "report:suppliers", label: "كشوف الموردين", icon: "truck-delivery-outline" },
  { id: "report:cashboxes", label: "حركة الصناديق", icon: "wallet-outline" },
  { id: "report:stockCard", label: "بطاقة الصنف", icon: "clipboard-text-clock-outline" },
  { id: "report:aging", label: "أعمار الديون", icon: "clock-alert-outline" },
  { id: "report:balanceSheet", label: "الميزانية العمومية", icon: "bank-outline" },
  { id: "accounting:customers", label: "العملاء", icon: "account-multiple" },
  { id: "accounting:suppliers", label: "الموردون", icon: "truck" },
  { id: "accounting:cashboxes", label: "الصناديق", icon: "wallet" },
  { id: "accounting:items", label: "الأصناف", icon: "package-variant" },
  { id: "accounting:transfer", label: "التحويلات", icon: "bank-transfer" },
  { id: "accounting:accounts", label: "الحسابات", icon: "file-tree" },
  { id: "accounting:production", label: "أمر الإنتاج", icon: "factory" },
  { id: "accounting:recipe", label: "التركيبة", icon: "clipboard-list" },
  { id: "accounting:salesReps", label: "المناديب", icon: "account-tie" },
  { id: "accounting:currencies", label: "العملات", icon: "cash" },
  { id: "accounting:stockAdjustment", label: "تسوية وتالف", icon: "clipboard-check-outline" },
  { id: "accounting:openingBalances", label: "الأرصدة الافتتاحية", icon: "scale-unbalanced" },
  { id: "accounting:fiscalClosing", label: "إقفال السنة", icon: "lock-check-outline" },
  { id: "accounting:defaultAccounts", label: "الافتراضية", icon: "link-variant" },
];

type Props = {
  open: boolean;
  onClose: () => void;
  activeId: string;
  currentTitle: string;
  canGoBack: boolean;
  onBack: () => void;
  onSelect: (id: string) => void;
  onOpenCalculator: () => void;
  onOpenVoice?: () => void;
  voiceBadgeCount?: number;
  navHeight: number;
};

export default function QuickNavBar({
  open,
  onClose,
  activeId,
  currentTitle,
  canGoBack,
  onBack,
  onSelect,
  onOpenCalculator,
  onOpenVoice,
  voiceBadgeCount = 0,
  navHeight,
}: Props) {
  const { colors } = useTheme();
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: open ? 1 : 0,
      duration: 180,
      useNativeDriver: true,
    }).start();
  }, [open, anim]);

  if (!open) return null;

  const isDark = !!colors.isDark;
  const barBottom = Math.max(66, navHeight + 10);
  const translateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [18, 0],
  });

  const sheetBg = isDark ? "#0F172A" : "#F8FAFC";
  const pillBg = isDark ? "#1E293B" : "#FFFFFF";
  const titlePillBg = isDark ? "#172033" : "#F1F5F9";
  const handleBg = isDark ? "#334155" : "#CBD5E1";
  const dividerBg = isDark ? "rgba(148,163,184,0.14)" : "#EEF2F7";
  const softIconColor = isDark ? "#94A3B8" : "#7C8FB8";
  const topIconColor = isDark ? "#E2E8F0" : "#1E293B";
  const activeChipBg = isDark ? "#1E3A5F" : "#0B2545";

  return (
    <>
      {/* خلفية خفيفة لإغلاق الشريط عند الضغط خارج اللوحة */}
      <Pressable
        onPress={onClose}
        style={[styles.backdrop, { bottom: navHeight }]}
        accessibilityLabel="إغلاق شريط التنقل السريع"
      />

      {/* اللوحة العائمة الحديثة بدون حدود زرقاء */}
      <Animated.View
        style={[
          styles.barWrapper,
          {
            bottom: barBottom,
            opacity: anim,
            transform: [{ translateY }],
          },
        ]}
        pointerEvents="box-none"
      >
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: sheetBg,
              borderWidth: isDark ? 1 : 0,
              borderColor: isDark ? "rgba(148,163,184,0.14)" : "transparent",
            },
          ]}
        >
          {/* مقبض علوي رفيع */}
          <View style={styles.handleWrap}>
            <View style={[styles.handle, { backgroundColor: handleBg }]} />
          </View>

          {/* الصف العلوي: عنوان الشاشة الحالية + الأزرار العائمة (الحاسبة · الكل · رجوع) */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.topRow}
            keyboardShouldPersistTaps="handled"
          >
            <View style={[styles.titlePill, { backgroundColor: titlePillBg }]}>
              <Text
                style={[styles.currentLabel, { color: isDark ? "#CBD5E1" : "#334155" }]}
                numberOfLines={1}
              >
                {currentTitle}
              </Text>
            </View>

            {onOpenVoice && (
              <Pressable
                android_ripple={{ color: "rgba(148,163,184,0.16)", borderless: false }}
                onPress={() => {
                  onClose();
                  onOpenVoice();
                }}
                style={({ pressed }) => [
                  styles.floatingPill,
                  { backgroundColor: pillBg },
                  pressed && styles.pressed,
                ]}
              >
                <MaterialCommunityIcons
                  name="microphone-outline"
                  size={16}
                  color="#1E40AF"
                />
                <Text style={[styles.pillText, { color: colors.text }]}>الصوت</Text>
                {voiceBadgeCount > 0 && (
                  <View style={styles.voiceBadge}>
                    <Text style={styles.voiceBadgeText}>{voiceBadgeCount > 9 ? "9+" : voiceBadgeCount}</Text>
                  </View>
                )}
              </Pressable>
            )}

            <Pressable
              android_ripple={{ color: "rgba(148,163,184,0.16)", borderless: false }}
              onPress={() => {
                onClose();
                onOpenCalculator();
              }}
              style={({ pressed }) => [
                styles.floatingPill,
                { backgroundColor: pillBg },
                pressed && styles.pressed,
              ]}
            >
              <MaterialCommunityIcons
                name="calculator-variant-outline"
                size={16}
                color="#F97316"
              />
              <Text style={[styles.pillText, { color: colors.text }]}>الحاسبة</Text>
            </Pressable>

            <Pressable
              android_ripple={{ color: "rgba(148,163,184,0.16)", borderless: false }}
              onPress={() => {
                onClose();
                onSelect("accounting:menu");
              }}
              style={({ pressed }) => [
                styles.floatingPill,
                { backgroundColor: pillBg },
                pressed && styles.pressed,
              ]}
            >
              <MaterialCommunityIcons
                name="view-grid-outline"
                size={15}
                color={topIconColor}
              />
              <Text style={[styles.pillText, { color: colors.text }]}>الكل</Text>
            </Pressable>

            {canGoBack && (
              <Pressable
                android_ripple={{ color: "rgba(148,163,184,0.16)", borderless: false }}
                onPress={() => {
                  onClose();
                  onBack();
                }}
                style={({ pressed }) => [
                  styles.floatingPill,
                  { backgroundColor: pillBg },
                  pressed && styles.pressed,
                ]}
              >
                <MaterialCommunityIcons
                  name="arrow-right"
                  size={15}
                  color={topIconColor}
                />
                <Text style={[styles.pillText, { color: colors.text }]}>رجوع</Text>
              </Pressable>
            )}
          </ScrollView>

          {/* فاصل خفيف جداً */}
          <View style={[styles.divider, { backgroundColor: dividerBg }]} />

          {/* شريط الشاشات الأفقي — بطاقات بيضاء ناعمة بدون ستروك أزرق */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipsRow}
            keyboardShouldPersistTaps="handled"
          >
            {QUICK_NAV_ITEMS.map((item) => {
              const isActive = activeId === item.id;
              return (
                <Pressable
                  key={item.id}
                  android_ripple={{ color: "rgba(148,163,184,0.16)", borderless: false }}
                  onPress={() => {
                    onClose();
                    onSelect(item.id);
                  }}
                  style={({ pressed }) => [
                    styles.chip,
                    {
                      backgroundColor: isActive ? activeChipBg : pillBg,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <MaterialCommunityIcons
                    name={item.icon}
                    size={17}
                    color={isActive ? "#F97316" : softIconColor}
                  />
                  <Text
                    style={[
                      styles.chipText,
                      { color: isActive ? "#FFFFFF" : colors.text },
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </Animated.View>
    </>
  );
}

const SOFT_SHADOW = Platform.select({
  ios: {
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
  },
  android: {
    elevation: 2,
  },
  default: {},
});

const SHEET_SHADOW = Platform.select({
  ios: {
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.1,
    shadowRadius: 20,
  },
  android: {
    elevation: 8,
  },
  default: {},
});

const styles = StyleSheet.create({
  backdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(15, 23, 42, 0.16)",
    zIndex: 30,
  },
  barWrapper: {
    position: "absolute",
    left: 10,
    right: 10,
    zIndex: 35,
  },
  sheet: {
    borderRadius: 24,
    paddingBottom: 6,
    ...SHEET_SHADOW,
  },
  handleWrap: {
    alignItems: "center",
    paddingTop: 9,
    paddingBottom: 4,
  },
  handle: {
    width: 34,
    height: 4,
    borderRadius: 2,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  titlePill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  currentLabel: {
    fontSize: 12,
    fontWeight: "800",
    textAlign: "right",
  },
  floatingPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    ...SOFT_SHADOW,
  },
  pillText: {
    fontSize: 12,
    fontWeight: "800",
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 14,
    marginVertical: 2,
  },
  chipsRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 15,
    paddingVertical: 11,
    borderRadius: 16,
    ...SOFT_SHADOW,
  },
  chipText: {
    fontSize: 13,
    fontWeight: "800",
  },
  voiceBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "#F25C05",
    paddingHorizontal: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  voiceBadgeText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "800",
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.97 }],
  },
});
