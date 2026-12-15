import React, { useEffect, useRef, useState } from "react";
import {
  Animated,
  Keyboard,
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
  onToggle: () => void;
  onClose: () => void;
  activeId: string;
  currentTitle: string;
  canGoBack: boolean;
  onBack: () => void;
  onSelect: (id: string) => void;
  navHeight: number;
};

export default function QuickNavBar({
  open,
  onToggle,
  onClose,
  activeId,
  currentTitle,
  canGoBack,
  onBack,
  onSelect,
  navHeight,
}: Props) {
  const { colors } = useTheme();
  const [kbVisible, setKbVisible] = useState(false);
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const s1 = Keyboard.addListener("keyboardDidShow", () => setKbVisible(true));
    const s2 = Keyboard.addListener("keyboardDidHide", () => setKbVisible(false));
    return () => {
      s1.remove();
      s2.remove();
    };
  }, []);

  useEffect(() => {
    Animated.spring(anim, {
      toValue: open ? 1 : 0,
      useNativeDriver: true,
      friction: 8,
      tension: 90,
    }).start();
  }, [open, anim]);

  if (kbVisible && !open) return null;

  const fabBottom = Math.max(52, navHeight - 25);
  const barBottom = fabBottom + 58;

  const translateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [20, 0],
  });

  return (
    <>
      {/* خلفية شفافة لإغلاق الشريط عند الضغط خارج المستطيل */}
      {open && (
        <Pressable
          onPress={onClose}
          style={styles.backdrop}
          accessibilityLabel="إغلاق شريط التنقل السريع"
        />
      )}

      {/* الشريط المستطيل العائم لعناوين الشاشات */}
      {open && (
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
            {/* سطر علوي مصغّر: زر الرجوع خطوة + المسار الحالي + قائمة المحاسبة */}
            <View style={[styles.barHeader, { borderBottomColor: colors.border }]}>
              <View style={styles.barHeaderRight}>
                {canGoBack && (
                  <Pressable
                    android_ripple={{ color: "rgba(0,0,0,0.08)" }}
                    onPress={() => {
                      onClose();
                      onBack();
                    }}
                    style={[
                      styles.miniBtn,
                      { backgroundColor: colors.isDark ? "#1E293B" : "#F2F5F8" },
                    ]}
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
                <Pressable
                  android_ripple={{ color: "rgba(0,0,0,0.08)" }}
                  onPress={() => {
                    onClose();
                    onSelect("accounting:menu");
                  }}
                  style={[
                    styles.miniBtn,
                    { backgroundColor: colors.isDark ? "#1E293B" : "#F2F5F8" },
                  ]}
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
              </View>

              <Text
                style={[styles.currentLabel, { color: colors.textMuted }]}
                numberOfLines={1}
              >
                {currentTitle}
              </Text>
            </View>

            {/* الشريط المستطيل الأفقي لعناوين الشاشات */}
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
                        backgroundColor: isActive
                          ? "#0B2545"
                          : colors.isDark
                          ? "#0F172A"
                          : "#F2F5F8",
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
      )}

      {/* الزر العائم الدائري في منتصف الحافة العلوية للشريط السفلي */}
      <View
        style={[styles.fabContainer, { bottom: fabBottom }]}
        pointerEvents="box-none"
      >
        <Pressable
          android_ripple={{ color: "rgba(255,255,255,0.2)", borderless: true }}
          onPress={onToggle}
          accessibilityLabel={open ? "إغلاق شريط التنقل" : "فتح شريط التنقل السريع"}
          style={[
            styles.fab,
            {
              backgroundColor: open ? "#F97316" : "#0B2545",
              borderColor: colors.surface,
            },
          ]}
        >
          <MaterialCommunityIcons
            name={open ? "close" : "apps"}
            size={24}
            color="#FFFFFF"
          />
        </Pressable>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(11, 37, 69, 0.22)",
    zIndex: 30,
  },
  barWrapper: {
    position: "absolute",
    left: 10,
    right: 10,
    zIndex: 35,
  },
  rectBar: {
    borderRadius: 16,
    borderWidth: 1.2,
    overflow: "hidden",
    elevation: 14,
    shadowColor: "#0B2545",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.22,
    shadowRadius: 12,
  },
  barHeader: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: 1,
    gap: 8,
  },
  barHeaderRight: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 6,
  },
  miniBtn: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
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
    textAlign: "left",
  },
  chipsRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 10,
    gap: 8,
  },
  chip: {
    flexDirection: "row-reverse",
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
  fabContainer: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 40,
  },
  fab: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 3,
    alignItems: "center",
    justifyContent: "center",
    elevation: 16,
    shadowColor: "#0B2545",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
});
