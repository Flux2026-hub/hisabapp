import React, { useEffect, useRef } from "react";
import {
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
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
  navHeight,
}: Props) {
  const { colors } = useTheme();
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: open ? 1 : 0,
      duration: 160,
      useNativeDriver: true,
    }).start();
  }, [open, anim]);

  if (!open) return null;

  const barBottom = Math.max(66, navHeight + 8);
  const translateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [14, 0],
  });

  const pillBg = colors.isDark ? "#1E293B" : "#F2F5F8";

  return (
    <>
      {/* خلفية خفيفة فوق الشريط السفلي فقط لإغلاق القائمة عند الضغط خارجها */}
      <Pressable
        onPress={onClose}
        style={[styles.backdrop, { bottom: navHeight }]}
        accessibilityLabel="إغلاق شريط التنقل السريع"
      />

      {/* الشريط المستطيل العائم بدون ظلال مزعجة */}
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
            styles.rectBar,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
            },
          ]}
        >
          {/* سطر علوي: رجوع · الكل · الحاسبة + اسم الشاشة الحالية */}
          <View style={[styles.barHeader, { borderBottomColor: colors.border }]}>
            <Text
              style={[styles.currentLabel, { color: colors.textMuted }]}
              numberOfLines={1}
            >
              {currentTitle}
            </Text>

            <View style={styles.barHeaderBtns}>
              <Pressable
                android_ripple={{ color: "rgba(0,0,0,0.08)" }}
                onPress={() => {
                  onClose();
                  onOpenCalculator();
                }}
                style={[styles.miniBtn, { backgroundColor: pillBg }]}
              >
                <MaterialCommunityIcons
                  name="calculator-variant-outline"
                  size={15}
                  color="#F97316"
                />
                <Text style={[styles.miniBtnText, { color: colors.text }]}>
                  الحاسبة
                </Text>
              </Pressable>

              <Pressable
                android_ripple={{ color: "rgba(0,0,0,0.08)" }}
                onPress={() => {
                  onClose();
                  onSelect("accounting:menu");
                }}
                style={[styles.miniBtn, { backgroundColor: pillBg }]}
              >
                <MaterialCommunityIcons
                  name="view-grid-outline"
                  size={14}
                  color={colors.text}
                />
                <Text style={[styles.miniBtnText, { color: colors.text }]}>
                  الكل
                </Text>
              </Pressable>

              {canGoBack && (
                <Pressable
                  android_ripple={{ color: "rgba(0,0,0,0.08)" }}
                  onPress={() => {
                    onClose();
                    onBack();
                  }}
                  style={[styles.miniBtn, { backgroundColor: pillBg }]}
                >
                  <MaterialCommunityIcons
                    name="arrow-right"
                    size={14}
                    color={colors.blue}
                  />
                  <Text style={[styles.miniBtnText, { color: colors.blue }]}>
                    رجوع
                  </Text>
                </Pressable>
              )}
            </View>
          </View>

          {/* شريط عناوين الشاشات — يبدأ من اليمين بأهم الشاشات */}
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
                  android_ripple={{ color: "rgba(0,0,0,0.08)" }}
                  onPress={() => {
                    onClose();
                    onSelect(item.id);
                  }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: isActive ? "#0B2545" : pillBg,
                      borderColor: isActive ? "#F97316" : colors.border,
                    },
                  ]}
                >
                  <MaterialCommunityIcons
                    name={item.icon}
                    size={16}
                    color={isActive ? "#F97316" : colors.blue}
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

const styles = StyleSheet.create({
  backdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(11, 37, 69, 0.14)",
    zIndex: 30,
  },
  barWrapper: {
    position: "absolute",
    left: 10,
    right: 10,
    zIndex: 35,
  },
  rectBar: {
    borderRadius: 14,
    borderWidth: 1.2,
    overflow: "hidden",
  },
  barHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    gap: 8,
  },
  barHeaderBtns: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  miniBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  miniBtnText: {
    fontSize: 11.5,
    fontWeight: "800",
  },
  currentLabel: {
    fontSize: 11.5,
    fontWeight: "700",
    flex: 1,
    textAlign: "right",
  },
  chipsRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 10,
    gap: 8,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 12.5,
    fontWeight: "800",
  },
});
