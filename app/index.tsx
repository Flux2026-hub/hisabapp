import TelegramSettings from '../src/ui/components/TelegramSettings';
import { useEffect, useRef, useState } from "react";
import {
  Animated,
  AppState,
  BackHandler,
  I18nManager,
  Image,
  PanResponder,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useFonts,
  Cairo_400Regular,
  Cairo_600SemiBold,
  Cairo_700Bold,
  Cairo_800ExtraBold,
} from "@expo-google-fonts/cairo";
import { Pressable } from "../src/ui/components/AutoGradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Defs, LinearGradient as SvgLinearGradient, Stop, Path } from "react-native-svg";
import AccountingModule, { AccountingMode } from "../src/ui/AccountingModule";
import { ReportKey } from "../src/ui/reports";
import SettingsModule from "../src/ui/SettingsModule";
import GlobalSearchModal, { SearchNavigateAction } from "../src/ui/components/GlobalSearchModal";
import QuickNavBar, { QUICK_NAV_ITEMS } from "../src/ui/components/QuickNavBar";
import CalculatorModal from "../src/ui/components/CalculatorModal";
import VoiceAssistantModal from "../src/ui/components/VoiceAssistantModal";
import {
  getPendingVoiceCounts,
  processPendingVoiceQueue,
  subscribeVoiceQueue,
  type VoiceQueueCounts,
} from "../src/utils/voiceQueue";
import PromoCarousel from "../src/ui/components/PromoCarousel";
import { sqlite } from "../src/db/local";
import { useTheme } from "../src/ui/ThemeContext";

type Tab = "home" | "accounting" | "settings";

type AppRoute = {
  tab: Tab;
  mode: AccountingMode;
  reportKey: ReportKey;
  targetId?: string | null;
  targetNonce?: number;
};

const HOME_ROUTE: AppRoute = { tab: "home", mode: "menu", reportKey: "menu" };

// ضبط الاتجاه ديناميكياً ليتطابق على الأجهزة العربية (RTL) والإنجليزية (LTR) دون انعكاس
const IS_RTL = I18nManager.isRTL;
const ROW_RTL: "row" | "row-reverse" = IS_RTL ? "row" : "row-reverse";
const ALIGN_RIGHT: "flex-start" | "flex-end" = IS_RTL ? "flex-start" : "flex-end";
const TEXT_RIGHT: "left" | "right" = IS_RTL ? "left" : "right";

function sameRoute(a: AppRoute, b: AppRoute) {
  return (
    a.tab === b.tab &&
    a.mode === b.mode &&
    a.reportKey === b.reportKey &&
    (a.targetId || "") === (b.targetId || "")
  );
}

function getRouteActiveId(r: AppRoute): string {
  if (r.tab === "home") return "home";
  if (r.tab === "settings") return "settings";
  if (r.mode === "reports" && r.reportKey !== "menu") return `report:${r.reportKey}`;
  return `accounting:${r.mode}`;
}

function getRouteTitle(r: AppRoute): string {
  if (r.tab === "home") return "الرئيسية";
  if (r.tab === "settings") return "الإعدادات";
  if (r.mode === "menu") return "قائمة المحاسبة";
  const id = getRouteActiveId(r);
  const found = QUICK_NAV_ITEMS.find((i) => i.id === id);
  if (found) return found.label;
  if (r.mode === "reports") return "التقارير";
  return "المحاسبة";
}

function fmtAmount(val: number): string {
  const safe = Number.isFinite(val) ? val : 0;
  const fixed = safe.toFixed(2);
  const [intPart, decPart] = fixed.split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return decPart === "00" ? grouped : `${grouped}.${decPart}`;
}

type SlideToRevealProps = {
  isDark: boolean;
  onReveal: () => void;
};

const KNOB_SIZE = 44;
const TRACK_PAD = 5;

function SlideToRevealTrack({ isDark, onReveal }: SlideToRevealProps) {
  const [trackWidth, setTrackWidth] = useState(280);
  const maxSlideRef = useRef(220);
  const onRevealRef = useRef(onReveal);
  onRevealRef.current = onReveal;

  const translateX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const computed = Math.max(80, trackWidth - KNOB_SIZE - TRACK_PAD * 2);
    maxSlideRef.current = computed;
  }, [trackWidth]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 4 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, g) => {
        const limit = maxSlideRef.current;
        const clamped = Math.max(-limit, Math.min(0, g.dx));
        translateX.setValue(clamped);
      },
      onPanResponderRelease: (_, g) => {
        const limit = maxSlideRef.current;
        const pulled = -g.dx;
        if (pulled >= limit * 0.5 || (g.vx < -0.55 && pulled > 36)) {
          Animated.timing(translateX, {
            toValue: -limit,
            duration: 140,
            useNativeDriver: true,
          }).start(() => {
            onRevealRef.current();
            translateX.setValue(0);
          });
        } else {
          Animated.spring(translateX, {
            toValue: 0,
            tension: 120,
            friction: 14,
            useNativeDriver: true,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(translateX, {
          toValue: 0,
          tension: 120,
          friction: 14,
          useNativeDriver: true,
        }).start();
      },
    })
  ).current;

  const maxSlide = Math.max(80, trackWidth - KNOB_SIZE - TRACK_PAD * 2);
  const labelOpacity = translateX.interpolate({
    inputRange: [-maxSlide * 0.65, 0],
    outputRange: [0.15, 1],
    extrapolate: "clamp",
  });

  return (
    <View
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (w > 100) setTrackWidth(w);
      }}
      style={[
        styles.sliderTrack,
        {
          backgroundColor: isDark ? "#1E293B" : "#F1F3F7",
          borderColor: isDark ? "#334155" : "#DCE2EC",
        },
      ]}
      {...panResponder.panHandlers}
    >
      <Animated.Text
        pointerEvents="none"
        style={[
          styles.sliderTrackText,
          {
            color: isDark ? "#E2E8F0" : "#1F2937",
            opacity: labelOpacity,
          },
        ]}
      >
        اسحب لعرض الأرصدة
      </Animated.Text>

      <Animated.View
        style={[
          styles.sliderKnob,
          {
            transform: [{ translateX }],
          },
        ]}
      >
        <LinearGradient
          colors={["#FF7A1A", "#F25C05"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.sliderKnobGrad}
        >
          <MaterialCommunityIcons name="chevron-double-left" size={24} color="#FFFFFF" />
        </LinearGradient>
      </Animated.View>
    </View>
  );
}

export default function HomeScreen() {
  useFonts({
    Cairo_400Regular,
    Cairo_600SemiBold,
    Cairo_700Bold,
    Cairo_800ExtraBold,
  });

  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isDesktop = width >= 768;

  const [route, setRoute] = useState<AppRoute>(HOME_ROUTE);
  const [navStack, setNavStack] = useState<AppRoute[]>([]);
  const [accountingVisited, setAccountingVisited] = useState(false);
  const [settingsVisited, setSettingsVisited] = useState(false);
  const lastAccountingRef = useRef<{ mode: AccountingMode; reportKey: ReportKey }>({
    mode: "menu",
    reportKey: "menu",
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const [quickNavOpen, setQuickNavOpen] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [balancesRevealed, setBalancesRevealed] = useState(false);
  const [voiceCounts, setVoiceCounts] = useState<VoiceQueueCounts>({
    pending: 0,
    ready: 0,
    failed: 0,
    total: 0,
  });
  const pendingVoiceRef = useRef(0);
  const [navHeight, setNavHeight] = useState(92);
  const [sarRate, setSarRate] = useState(140);
  const [refreshing, setRefreshing] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  const [kpis, setKpis] = useState({
    customers: 0,
    suppliers: 0,
    cashboxes: 0,
    inventory: 0,
  });

  const tab = route.tab;

  const pushRoute = (next: AppRoute) => {
    setQuickNavOpen(false);
    if (next.tab !== "home") {
      setBalancesRevealed(false);
    }
    if (next.tab === "accounting") {
      setAccountingVisited(true);
      lastAccountingRef.current = { mode: next.mode, reportKey: next.reportKey };
    } else if (next.tab === "settings") {
      setSettingsVisited(true);
    }
    setRoute((curr) => {
      if (!sameRoute(curr, next)) {
        setNavStack((stk) => [...stk.slice(-24), curr]);
      }
      return next;
    });
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const go = (nextTab: Tab) => {
    if (nextTab === "accounting") {
      if (route.tab === "accounting") {
        pushRoute({ tab: "accounting", mode: "menu", reportKey: "menu" });
      } else {
        pushRoute({
          tab: "accounting",
          mode: lastAccountingRef.current.mode,
          reportKey: lastAccountingRef.current.reportKey,
        });
      }
      return;
    }
    pushRoute({ tab: nextTab, mode: "menu", reportKey: "menu" });
  };

  const goBackStep = (): boolean => {
    if (voiceOpen) {
      setVoiceOpen(false);
      return true;
    }
    if (calcOpen) {
      setCalcOpen(false);
      return true;
    }
    if (searchOpen) {
      setSearchOpen(false);
      return true;
    }
    if (quickNavOpen) {
      setQuickNavOpen(false);
      return true;
    }
    if (navStack.length > 0) {
      const prev = navStack[navStack.length - 1];
      setNavStack((stk) => stk.slice(0, -1));
      if (prev.tab !== "home") {
        setBalancesRevealed(false);
      }
      if (prev.tab === "accounting") {
        setAccountingVisited(true);
        lastAccountingRef.current = { mode: prev.mode, reportKey: prev.reportKey };
      } else if (prev.tab === "settings") {
        setSettingsVisited(true);
      }
      setRoute(prev);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      return true;
    }
    if (route.tab === "accounting") {
      if (route.mode === "reports" && route.reportKey !== "menu") {
        setRoute({ ...route, reportKey: "menu", targetId: null });
        return true;
      }
      if (route.mode !== "menu") {
        setRoute({ tab: "accounting", mode: "menu", reportKey: "menu", targetId: null });
        return true;
      }
      setRoute(HOME_ROUTE);
      return true;
    }
    if (route.tab !== "home") {
      setRoute(HOME_ROUTE);
      return true;
    }
    return false;
  };

  const handleQuickNavSelect = (id: string) => {
    if (id === "home") {
      pushRoute(HOME_ROUTE);
    } else if (id === "settings") {
      pushRoute({ tab: "settings", mode: "menu", reportKey: "menu" });
    } else if (id.startsWith("report:")) {
      const rk = id.replace("report:", "") as ReportKey;
      pushRoute({ tab: "accounting", mode: "reports", reportKey: rk, targetId: null });
    } else if (id.startsWith("accounting:")) {
      const m = id.replace("accounting:", "") as AccountingMode;
      pushRoute({ tab: "accounting", mode: m, reportKey: "menu", targetId: null });
    }
  };

  const handleSearchNavigate = (action: SearchNavigateAction) => {
    const nonce = Date.now();
    if (action.type === "customer_statement") {
      pushRoute({ tab: "accounting", mode: "reports", reportKey: "customers", targetId: action.id, targetNonce: nonce });
    } else if (action.type === "customer_edit") {
      pushRoute({ tab: "accounting", mode: "customers", reportKey: "menu", targetId: action.id, targetNonce: nonce });
    } else if (action.type === "supplier_statement") {
      pushRoute({ tab: "accounting", mode: "reports", reportKey: "suppliers", targetId: action.id, targetNonce: nonce });
    } else if (action.type === "supplier_edit") {
      pushRoute({ tab: "accounting", mode: "suppliers", reportKey: "menu", targetId: action.id, targetNonce: nonce });
    } else if (action.type === "item") {
      pushRoute({ tab: "accounting", mode: "items", reportKey: "menu", targetId: action.id, targetNonce: nonce });
    }
  };

  const fetchKPIs = async () => {
    try {
      const c: any = await sqlite.getFirstAsync("SELECT SUM(balance) as total FROM customers");
      const s: any = await sqlite.getFirstAsync("SELECT SUM(balance) as total FROM suppliers");
      const cb: any = await sqlite.getFirstAsync(`
        SELECT COALESCE(SUM(
          c.balance * CASE WHEN COALESCE(cur.is_base, 0) = 1 THEN 1 ELSE COALESCE(cur.exchange_rate, 1) END
        ), 0) as total
        FROM cashboxes c
        LEFT JOIN currencies cur ON cur.code = COALESCE(c.currency_code, 'YER')
        WHERE NOT EXISTS (SELECT 1 FROM cashboxes ch WHERE ch.parent_id = c.id)
      `);
      const inv: any = await sqlite.getFirstAsync(
        "SELECT SUM(IFNULL(stock_quantity,0) * IFNULL(average_cost, 0)) as total FROM items"
      );
      const sar: any = await sqlite.getFirstAsync("SELECT exchange_rate FROM currencies WHERE code = 'SAR'");

      setKpis({
        customers: Number(c?.total) || 0,
        suppliers: Number(s?.total) || 0,
        cashboxes: Number(cb?.total) || 0,
        inventory: Number(inv?.total) || 0,
      });
      if (sar?.exchange_rate) setSarRate(Number(sar.exchange_rate) || 140);
    } catch (e) {
      console.log("KPI error", e);
    }
  };

  const handleManualRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await fetchKPIs();
      const res = await processPendingVoiceQueue().catch(() => null);
      if (res) {
        pendingVoiceRef.current = res.counts.pending;
        setVoiceCounts(res.counts);
      }
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (route.tab === "home") void fetchKPIs();
  }, [route.tab]);

  useEffect(() => {
    let mounted = true;
    const syncCounts = async () => {
      const c = await getPendingVoiceCounts();
      if (!mounted) return;
      pendingVoiceRef.current = c.pending;
      setVoiceCounts(c);
    };

    void syncCounts().then(() => {
      void processPendingVoiceQueue()
        .then((res) => {
          if (!mounted) return;
          pendingVoiceRef.current = res.counts.pending;
          setVoiceCounts(res.counts);
        })
        .catch(() => {});
    });

    const unsubQueue = subscribeVoiceQueue(() => {
      void syncCounts();
    });

    const appSub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") {
        setBalancesRevealed(false);
      } else {
        void processPendingVoiceQueue()
          .then((res) => {
            if (!mounted) return;
            pendingVoiceRef.current = res.counts.pending;
            setVoiceCounts(res.counts);
          })
          .catch(() => {});
      }
    });

    const retryInterval = setInterval(() => {
      if (pendingVoiceRef.current > 0) {
        void processPendingVoiceQueue()
          .then((res) => {
            if (!mounted) return;
            pendingVoiceRef.current = res.counts.pending;
            setVoiceCounts(res.counts);
          })
          .catch(() => {});
      }
    }, 20000);

    return () => {
      mounted = false;
      unsubQueue();
      appSub.remove();
      clearInterval(retryInterval);
    };
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", goBackStep);
    return () => sub.remove();
  }, [route, navStack, searchOpen, quickNavOpen, calcOpen, voiceOpen]);

  const canGoBack = navStack.length > 0 || route.tab !== "home";
  const pageBg = colors.isDark ? colors.bg : "#F8F9FB";
  const cardBg = colors.isDark ? colors.surface : "#FFFFFF";
  const cardBorder = colors.isDark ? colors.border : "#E6ECF5";
  const valueColor = colors.isDark ? "#FFFFFF" : "#0A2A66";
  const labelColor = colors.isDark ? "#CBD5E1" : "#334155";
  const navBottomPad = Math.max(insets.bottom + 8, Platform.OS === "ios" ? 24 : 22);

  const revealItems = [
    {
      key: "cashboxes",
      title: "إجمالي الصناديق",
      amount: kpis.cashboxes,
      icon: "wallet-outline" as const,
      iconColor: "#0057D9",
      iconBg: colors.isDark ? "#1E3A8A" : "#EFF6FF",
    },
    {
      key: "inventory",
      title: "قيمة المخزون",
      amount: kpis.inventory,
      icon: "cube-outline" as const,
      iconColor: "#F25C05",
      iconBg: colors.isDark ? "#7C2D12" : "#FFF7ED",
    },
    {
      key: "suppliers",
      title: "الموردون (دائنون)",
      amount: kpis.suppliers,
      icon: "truck-delivery-outline" as const,
      iconColor: "#D91E2A",
      iconBg: colors.isDark ? "#7F1D1D" : "#FEF2F2",
    },
    {
      key: "customers",
      title: "العملاء (مدينون)",
      amount: kpis.customers,
      icon: "account-group-outline" as const,
      iconColor: "#0A2A66",
      iconBg: colors.isDark ? "#1E293B" : "#EEF2F7",
    },
  ];

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: pageBg }]}>
      <StatusBar barStyle="light-content" backgroundColor="#0A2A66" />

      {/* الهيدر المدمج للشاشات الداخلية (المحاسبة والإعدادات) بالشعار المعدني الموحد */}
      {tab !== "home" && (
        <View style={styles.compactHeaderOuter}>
          <Svg
            width="100%"
            height="100%"
            viewBox="0 0 360 128"
            preserveAspectRatio="none"
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          >
            <Defs>
              <SvgLinearGradient id="fluxSubHeaderGrad" x1="0%" y1="0%" x2="90%" y2="100%">
                <Stop offset="0%" stopColor="#073F9C" />
                <Stop offset="55%" stopColor="#0B2D6C" />
                <Stop offset="100%" stopColor="#0A2A66" />
              </SvgLinearGradient>
            </Defs>
            {/* الشريط الفاتح الشفاف أسفل يمين الموجة (مطابق للمعاينة المعتمدة) */}
            <Path
              d="M 170 0 L 360 0 L 360 124 C 295 102, 235 95, 170 104 Z"
              fill={colors.isDark ? "rgba(59, 130, 246, 0.24)" : "#D8E4F3"}
            />
            {/* الموجة الكحلية الانسيابية المتدرجة */}
            <Path
              d="M 0 0 L 360 0 L 360 104 Q 270 80, 180 104 T 0 104 Z"
              fill="url(#fluxSubHeaderGrad)"
            />
          </Svg>
          <View
            style={[
              styles.compactHeader,
              {
                backgroundColor: "transparent",
                elevation: 0,
                shadowOpacity: 0,
                shadowRadius: 0,
                borderBottomWidth: 0,
                borderBottomLeftRadius: 0,
                borderBottomRightRadius: 0,
                paddingTop: Math.max(insets.top + 8, Platform.OS === "android" ? 36 : 14),
                paddingBottom: 48,
              },
            ]}
          >
            <View style={[styles.compactHeaderInner, isDesktop && styles.desktopInner]}>
              <View style={styles.headerActions}>
                <Pressable
                  onPress={() => go("settings")}
                  accessibilityLabel="الإعدادات"
                  style={styles.headerCircleBtn}
                >
                  <MaterialCommunityIcons name="account-outline" size={20} color="#FFFFFF" />
                </Pressable>
                <Pressable
                  onPress={handleManualRefresh}
                  accessibilityLabel="تحديث الأرصدة والأوامر"
                  style={[styles.headerCircleBtn, refreshing && { opacity: 0.6 }]}
                >
                  <MaterialCommunityIcons name="sync" size={20} color="#FFFFFF" />
                </Pressable>
              </View>

              <View style={styles.compactBrandGroup}>
                <Image
                  source={require("../assets/images/flux-header-logo.png")}
                  style={[styles.compactLogo, { width: 100, height: 46 }]}
                  resizeMode="contain"
                />
              </View>
            </View>
          </View>
        </View>
      )}

      {/* المحتوى الرئيسي */}
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[
          tab === "home" ? styles.homeScrollContent : styles.scrollBackground,
          tab !== "home" && isDesktop && styles.desktopContent,
          { paddingBottom: navHeight + 68 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {tab === "home" && (
          <View style={styles.homeWrapper}>
            {/* 1. الهيدر الكحلي المنحني المعتمد: الشعار المعدني الشفاف + عنوان أصغر نظيف بدون نص فرعي */}
            <LinearGradient
              colors={["#073F9C", "#0B2D6C", "#0A2A66"]}
              start={{ x: 0, y: 0 }}
              end={{ x: 0.9, y: 1 }}
              style={[
                styles.heroHeader,
                { paddingTop: Math.max(insets.top + 10, Platform.OS === "android" ? 38 : 18) },
                isDesktop && styles.heroHeaderDesktop,
              ]}
            >
              <View style={[styles.heroHeaderInner, isDesktop && styles.desktopInner]}>
                <View style={styles.heroTopRow}>
                  <Image
                    source={require("../assets/images/flux-header-logo.png")}
                    style={styles.heroLogo}
                    resizeMode="contain"
                  />

                  <View style={styles.headerActions}>
                    <Pressable
                      onPress={() => go("settings")}
                      accessibilityLabel="الإعدادات والحساب"
                      style={styles.headerCircleBtn}
                    >
                      <MaterialCommunityIcons name="account-outline" size={20} color="#FFFFFF" />
                    </Pressable>
                    <Pressable
                      onPress={handleManualRefresh}
                      accessibilityLabel="تحديث الأرصدة"
                      style={[styles.headerCircleBtn, refreshing && { opacity: 0.6 }]}
                    >
                      <MaterialCommunityIcons name="sync" size={20} color="#FFFFFF" />
                    </Pressable>
                  </View>
                </View>

                <View style={styles.heroTitleBlock}>
                  <Text style={styles.heroTitle}>نظام فلوكس المحاسبي</Text>
                </View>
              </View>
            </LinearGradient>

            {/* 2. جسم الصفحة الرئيسية */}
            <View style={[styles.dashboardBody, isDesktop && styles.desktopInner]}>
              {/* البطاقة العائمة للخصوصية: تخفي الأرصدة افتراضياً وتكشفها بالسحب + زر أمر صوتي سريع */}
              <View
                style={[
                  styles.heroPrivacyCard,
                  { backgroundColor: cardBg, borderColor: cardBorder },
                ]}
              >
                <View style={styles.privacyTopRow}>
                  {/* الجهة اليمنى: أيقونة الإخفاء + نظرة سريعة على أرصدة المصنع */}
                  <View style={styles.privacyHeaderGroup}>
                    <Pressable
                      onPress={() => {
                        if (balancesRevealed) setBalancesRevealed(false);
                      }}
                      accessibilityLabel={balancesRevealed ? "إخفاء الأرصدة" : "الأرصدة مخفية للخصوصية"}
                      style={[
                        styles.privacyIconBox,
                        { backgroundColor: colors.isDark ? "#1E293B" : "#EEF1F5" },
                      ]}
                    >
                      <MaterialCommunityIcons
                        name={balancesRevealed ? "eye-outline" : "eye-off-outline"}
                        size={22}
                        color={balancesRevealed ? "#F25C05" : colors.isDark ? "#E2E8F0" : "#1F2937"}
                      />
                    </Pressable>

                    <View style={styles.privacyTextsCol}>
                      <Text
                        style={[styles.privacyHeading, { color: valueColor }]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                      >
                        نظرة سريعة على أرصدة المصنع
                      </Text>
                      <Text
                        style={[styles.privacySubtext, { color: colors.textMuted }]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                      >
                        الصناديق • المخزون • الموردون • العملاء
                      </Text>
                    </View>
                  </View>

                  {/* الجهة اليسرى: زر الأمر الصوتي السريع البرتقالي بشكله الأصلي */}
                  <View style={styles.voicePillWrap}>
                    <Pressable
                      onPress={() => setVoiceOpen(true)}
                      accessibilityLabel="أمر صوتي سريع"
                      style={styles.voicePillBtn}
                    >
                      <MaterialCommunityIcons name="microphone-outline" size={16} color="#FFFFFF" />
                      <Text style={styles.voicePillText}>أمر صوتي سريع</Text>
                    </Pressable>
                    {voiceCounts.total > 0 && (
                      <View style={styles.voicePillBadge} pointerEvents="none">
                        <Text style={styles.voicePillBadgeText}>
                          {voiceCounts.total > 9 ? "9+" : voiceCounts.total}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>

                {/* شريط السحب التفاعلي أو عرض الأرصدة الأربعة عند الكشف */}
                <View style={styles.privacyActionArea}>
                  {!balancesRevealed ? (
                    <SlideToRevealTrack
                      isDark={colors.isDark}
                      onReveal={() => {
                        void fetchKPIs();
                        setBalancesRevealed(true);
                      }}
                    />
                  ) : (
                    <View style={styles.revealedWrap}>
                      <View
                        style={[
                          styles.revealedGrid,
                          isDesktop && styles.revealedGridDesktop,
                        ]}
                      >
                        {revealItems.map((item) => (
                          <View
                            key={item.key}
                            style={[
                              styles.revealedItem,
                              isDesktop ? styles.revealedItemQuarter : styles.revealedItemHalf,
                              {
                                backgroundColor: colors.isDark ? "#0F172A" : "#F8FAFC",
                                borderColor: colors.isDark ? "#334155" : "#E6ECF5",
                              },
                            ]}
                          >
                            <View style={styles.revealedItemHead}>
                              <View
                                style={[
                                  styles.revealedMiniIcon,
                                  { backgroundColor: item.iconBg },
                                ]}
                              >
                                <MaterialCommunityIcons
                                  name={item.icon}
                                  size={16}
                                  color={item.iconColor}
                                />
                              </View>
                              <Text
                                style={[styles.revealedItemLabel, { color: labelColor }]}
                                numberOfLines={1}
                              >
                                {item.title}
                              </Text>
                            </View>
                            <Text
                              style={[styles.revealedItemVal, { color: valueColor }]}
                              numberOfLines={1}
                              adjustsFontSizeToFit
                            >
                              {fmtAmount(item.amount)}{" "}
                              <Text style={styles.revealedItemCur}>YER</Text>
                            </Text>
                            <Text style={[styles.revealedItemSar, { color: colors.textMuted }]}>
                              ≈ {fmtAmount(item.amount / sarRate)} SAR
                            </Text>
                          </View>
                        ))}
                      </View>

                      <Pressable
                        onPress={() => setBalancesRevealed(false)}
                        accessibilityLabel="إخفاء الأرصدة"
                        style={[
                          styles.hideBalancesBtn,
                          { backgroundColor: colors.isDark ? "#1E293B" : "#EEF1F5" },
                        ]}
                      >
                        <MaterialCommunityIcons
                          name="eye-off-outline"
                          size={16}
                          color={colors.isDark ? "#E2E8F0" : "#334155"}
                        />
                        <Text
                          style={[
                            styles.hideBalancesText,
                            { color: colors.isDark ? "#E2E8F0" : "#334155" },
                          ]}
                        >
                          إخفاء الأرصدة
                        </Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              </View>

              {/* تنبيه مختصر عند وجود أوامر صوتية محفوظة أو جاهزة للاعتماد */}
              {voiceCounts.total > 0 && (
                <Pressable
                  onPress={() => setVoiceOpen(true)}
                  style={[
                    styles.voiceStatusStrip,
                    {
                      backgroundColor:
                        voiceCounts.ready > 0
                          ? colors.isDark
                            ? "#1E3A5F"
                            : "#EFF6FF"
                          : colors.isDark
                          ? "#2A1F14"
                          : "#FFF7ED",
                      borderColor: voiceCounts.ready > 0 ? "#BFDBFE" : "#FED7AA",
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.voiceStatusDot,
                      { backgroundColor: voiceCounts.ready > 0 ? "#0057D9" : "#F25C05" },
                    ]}
                  />
                  <Text style={[styles.voiceStatusText, { color: valueColor }]} numberOfLines={1}>
                    {voiceCounts.ready > 0
                      ? `لديك ${voiceCounts.ready} أمر صوتي جاهز للاعتماد قبل الترحيل`
                      : voiceCounts.pending > 0
                      ? `لديك ${voiceCounts.pending} أمر صوتي محفوظ بانتظار الإنترنت`
                      : `لديك ${voiceCounts.failed} أمر صوتي يحتاج مراجعة`}
                  </Text>
                  <MaterialCommunityIcons name="chevron-left" size={18} color={colors.textMuted} />
                </Pressable>
              )}

              {/* 3. شاشة العرض المركزية المطوّرة (بدلاً من البطاقات الثلاث المحذوفة) */}
              <View style={styles.showcaseWrap}>
                <PromoCarousel />
              </View>

              {/* 4. اختصارات العمليات والتقارير اليومية السريعة (شبكة 2×2) */}
              <View style={{ gap: 10 }}>
                <View style={styles.quickAccessRow}>
                  <Pressable
                    style={[
                      styles.quickTile,
                      {
                        backgroundColor: colors.isDark ? "#1E293B" : "#E5E8EE",
                        paddingHorizontal: 10,
                        paddingVertical: 14,
                        gap: 8,
                      },
                    ]}
                    onPress={() =>
                      pushRoute({ tab: "accounting", mode: "salesInvoice", reportKey: "menu" })
                    }
                  >
                    <MaterialCommunityIcons name="file-document-outline" size={22} color="#F25C05" />
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.82}
                      style={[styles.quickTileText, { color: valueColor, fontSize: 14, flexShrink: 1 }]}
                    >
                      فواتير المبيعات
                    </Text>
                  </Pressable>

                  <Pressable
                    style={[
                      styles.quickTile,
                      {
                        backgroundColor: colors.isDark ? "#1E293B" : "#E5E8EE",
                        paddingHorizontal: 10,
                        paddingVertical: 14,
                        gap: 8,
                      },
                    ]}
                    onPress={() =>
                      pushRoute({ tab: "accounting", mode: "voucher", reportKey: "menu" })
                    }
                  >
                    <MaterialCommunityIcons name="cash-multiple" size={22} color="#0057D9" />
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.82}
                      style={[styles.quickTileText, { color: valueColor, fontSize: 14, flexShrink: 1 }]}
                    >
                      السندات
                    </Text>
                  </Pressable>
                </View>

                <View style={styles.quickAccessRow}>
                  <Pressable
                    style={[
                      styles.quickTile,
                      {
                        backgroundColor: colors.isDark ? "#1E293B" : "#E5E8EE",
                        paddingHorizontal: 10,
                        paddingVertical: 14,
                        gap: 8,
                      },
                    ]}
                    onPress={() =>
                      pushRoute({ tab: "accounting", mode: "reports", reportKey: "customers" })
                    }
                  >
                    <MaterialCommunityIcons name="account-multiple-outline" size={22} color="#0057D9" />
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.82}
                      style={[styles.quickTileText, { color: valueColor, fontSize: 14, flexShrink: 1 }]}
                    >
                      كشوفات العملاء
                    </Text>
                  </Pressable>

                  <Pressable
                    style={[
                      styles.quickTile,
                      {
                        backgroundColor: colors.isDark ? "#1E293B" : "#E5E8EE",
                        paddingHorizontal: 10,
                        paddingVertical: 14,
                        gap: 8,
                      },
                    ]}
                    onPress={() =>
                      pushRoute({ tab: "accounting", mode: "reports", reportKey: "cashboxes" })
                    }
                  >
                    <MaterialCommunityIcons name="wallet-outline" size={22} color="#F25C05" />
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.82}
                      style={[styles.quickTileText, { color: valueColor, fontSize: 14, flexShrink: 1 }]}
                    >
                      حركة الصناديق
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </View>
        )}

        {(tab === "accounting" || accountingVisited) && (
          <View style={[styles.transparentScreen, { display: tab === "accounting" ? "flex" : "none" }]}>
            {route.mode === "menu" && (
              <Text style={[styles.title, { color: colors.text, paddingHorizontal: 8, marginBottom: 16 }]}>
                المحاسبة والإدارة
              </Text>
            )}
            <AccountingModule
              isVisible={tab === "accounting"}
              activeMode={route.mode}
              onModeChange={(nextMode) => {
                if (nextMode === "menu") {
                  lastAccountingRef.current = { mode: "menu", reportKey: "menu" };
                  setRoute({ tab: "accounting", mode: "menu", reportKey: "menu", targetId: null });
                  scrollRef.current?.scrollTo({ y: 0, animated: false });
                } else {
                  pushRoute({ tab: "accounting", mode: nextMode, reportKey: "menu", targetId: null });
                }
              }}
              activeReportKey={route.reportKey}
              onReportKeyChange={(nextKey) => {
                if (nextKey === "menu") {
                  setRoute((curr) => ({ ...curr, tab: "accounting", mode: "reports", reportKey: "menu", targetId: null }));
                  scrollRef.current?.scrollTo({ y: 0, animated: false });
                } else {
                  pushRoute({ tab: "accounting", mode: "reports", reportKey: nextKey, targetId: null });
                }
              }}
              targetId={route.targetId}
              targetNonce={route.targetNonce}
              onBackStep={() => {
                goBackStep();
              }}
            />
          </View>
        )}

        {(tab === "settings" || settingsVisited) && (
          <View style={[styles.transparentScreen, { display: tab === "settings" ? "flex" : "none" }]}>
            <Text style={[styles.title, { color: colors.text, paddingHorizontal: 8, marginBottom: 16 }]}>
              الإعدادات
            </Text>
            <SettingsModule onBack={() => goBackStep()} />
            <TelegramSettings />
          </View>
        )}
      </ScrollView>

      {/* شريط التنقل السفلي المحدث بترتيب عربي صحيح (الرئيسية يميناً ← الإعدادات يساراً) */}
      <View
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          if (h > 40) setNavHeight(h);
        }}
        style={[
          styles.bottomNav,
          {
            paddingBottom: navBottomPad,
            backgroundColor: colors.isDark ? colors.surface : "#FFFFFF",
            borderTopColor: colors.isDark ? colors.border : "#E6ECF5",
          },
        ]}
      >
        <View style={[styles.bottomNavInner, isDesktop && styles.bottomNavDesktop]}>
          <Pressable onPress={() => go("home")} style={styles.navItem}>
            <MaterialCommunityIcons
              name={tab === "home" ? "home" : "home-outline"}
              size={24}
              color={tab === "home" ? "#F25C05" : colors.textMuted}
            />
            <Text
              style={[
                styles.navText,
                {
                  color: tab === "home" ? "#F25C05" : colors.textMuted,
                  fontFamily: tab === "home" ? "Cairo_700Bold" : "Cairo_600SemiBold",
                },
              ]}
            >
              الرئيسية
            </Text>
            {tab === "home" ? <View style={styles.activeDot} /> : <View style={styles.activeDotSpacer} />}
          </Pressable>

          <Pressable onPress={() => go("accounting")} style={styles.navItem}>
            <MaterialCommunityIcons
              name="calculator-variant-outline"
              size={24}
              color={tab === "accounting" ? "#F25C05" : colors.textMuted}
            />
            <Text
              style={[
                styles.navText,
                {
                  color: tab === "accounting" ? "#F25C05" : colors.textMuted,
                  fontFamily: tab === "accounting" ? "Cairo_700Bold" : "Cairo_600SemiBold",
                },
              ]}
            >
              المحاسبة
            </Text>
            {tab === "accounting" ? <View style={styles.activeDot} /> : <View style={styles.activeDotSpacer} />}
          </Pressable>

          <Pressable
            onPress={() => {
              setSearchOpen(false);
              setQuickNavOpen((v) => !v);
            }}
            accessibilityLabel={quickNavOpen ? "إغلاق الوصول السريع" : "الوصول السريع"}
            style={[
              styles.centerQuickPill,
              {
                backgroundColor: quickNavOpen ? "#F25C05" : "#0A2A66",
              },
            ]}
          >
            {quickNavOpen && <MaterialCommunityIcons name="close" size={16} color="#FFFFFF" />}
            <Text style={styles.centerQuickPillText}>السريع</Text>
            {voiceCounts.total > 0 && !quickNavOpen && (
              <View style={styles.centerPillBadge}>
                <Text style={styles.centerPillBadgeText}>
                  {voiceCounts.total > 9 ? "9+" : voiceCounts.total}
                </Text>
              </View>
            )}
          </Pressable>

          <Pressable
            onPress={() => {
              setQuickNavOpen(false);
              setSearchOpen(true);
            }}
            style={styles.navItem}
          >
            <MaterialCommunityIcons name="magnify" size={24} color={colors.textMuted} />
            <Text style={[styles.navText, { color: colors.textMuted, fontFamily: "Cairo_600SemiBold" }]}>
              البحث
            </Text>
            <View style={styles.activeDotSpacer} />
          </Pressable>

          <Pressable onPress={() => go("settings")} style={styles.navItem}>
            <MaterialCommunityIcons
              name="cog-outline"
              size={24}
              color={tab === "settings" ? "#F25C05" : colors.textMuted}
            />
            <Text
              style={[
                styles.navText,
                {
                  color: tab === "settings" ? "#F25C05" : colors.textMuted,
                  fontFamily: tab === "settings" ? "Cairo_700Bold" : "Cairo_600SemiBold",
                },
              ]}
            >
              الإعدادات
            </Text>
            {tab === "settings" ? <View style={styles.activeDot} /> : <View style={styles.activeDotSpacer} />}
          </Pressable>
        </View>
      </View>

      {/* الشريط المستطيل للتنقل السريع بين الشاشات */}
      <QuickNavBar
        open={quickNavOpen}
        onClose={() => setQuickNavOpen(false)}
        activeId={getRouteActiveId(route)}
        currentTitle={getRouteTitle(route)}
        canGoBack={canGoBack}
        onBack={() => {
          goBackStep();
        }}
        onSelect={handleQuickNavSelect}
        onOpenCalculator={() => {
          setQuickNavOpen(false);
          setCalcOpen(true);
        }}
        onOpenVoice={() => {
          setQuickNavOpen(false);
          setVoiceOpen(true);
        }}
        voiceBadgeCount={voiceCounts.total}
        navHeight={navHeight}
      />

      {/* النوافذ العائمة: الآلة الحاسبة، المساعد الصوتي، والبحث الشامل */}
      <CalculatorModal visible={calcOpen} onClose={() => setCalcOpen(false)} />
      <VoiceAssistantModal visible={voiceOpen} onClose={() => setVoiceOpen(false)} />
      <GlobalSearchModal
        visible={searchOpen}
        onClose={() => setSearchOpen(false)}
        onNavigate={handleSearchNavigate}
      />
    </SafeAreaView>
  );
}

const TILE_SHADOW = Platform.select({
  ios: {
    shadowColor: "#0A2A66",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
  },
  android: {
    elevation: 2,
    shadowColor: "rgba(10, 42, 102, 0.35)",
  },
  default: {},
});

const HERO_SHADOW = Platform.select({
  ios: {
    shadowColor: "#0A2A66",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.14,
    shadowRadius: 18,
  },
  android: {
    elevation: 8,
  },
  default: {},
});

const styles = StyleSheet.create({
  root: { flex: 1 },
  desktopInner: {
    width: "100%",
    maxWidth: 1120,
    alignSelf: "center",
  },
  homeScrollContent: {
    flexGrow: 1,
  },
  homeWrapper: {
    width: "100%",
  },
  heroHeader: {
    paddingBottom: 68,
    paddingHorizontal: 20,
    borderBottomLeftRadius: 34,
    borderBottomRightRadius: 34,
  },
  heroHeaderDesktop: {
    paddingTop: 26,
    paddingBottom: 72,
  },
  heroHeaderInner: {
    width: "100%",
  },
  heroTopRow: {
    flexDirection: ROW_RTL,
    alignItems: "center",
    justifyContent: "space-between",
  },
  heroLogo: {
    width: 94,
    height: 54,
  },
  headerActions: {
    flexDirection: ROW_RTL,
    alignItems: "center",
    gap: 10,
  },
  headerCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255, 255, 255, 0.14)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.22)",
    alignItems: "center",
    justifyContent: "center",
  },
  heroTitleBlock: {
    marginTop: 8,
    alignItems: ALIGN_RIGHT,
  },
  heroTitle: {
    fontFamily: "Cairo_700Bold",
    color: "#FFFFFF",
    fontSize: 18,
    textAlign: TEXT_RIGHT,
    lineHeight: 36,
    paddingBottom: 4,
  },
  compactHeaderOuter: {
    width: "100%",
    backgroundColor: "transparent",
    overflow: "hidden",
  },
  compactHeader: {
    paddingHorizontal: 18,
    paddingBottom: 14,
    borderBottomLeftRadius: 22,
    borderBottomRightRadius: 22,
    elevation: 6,
    shadowColor: "#0A2A66",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    zIndex: 10,
  },
  compactHeaderInner: {
    flexDirection: ROW_RTL,
    alignItems: "center",
    justifyContent: "space-between",
    width: "100%",
  },
  compactBrandGroup: {
    flexDirection: ROW_RTL,
    alignItems: "center",
    gap: 10,
  },
  compactLogo: {
    width: 78,
    height: 46,
  },
  compactBrandTexts: {
    alignItems: ALIGN_RIGHT,
  },
  compactTitle: {
    fontFamily: "Cairo_700Bold",
    color: "#FFFFFF",
    fontSize: 15,
    textAlign: TEXT_RIGHT,
  },
  compactSub: {
    fontFamily: "Cairo_400Regular",
    color: "#CBD5E1",
    fontSize: 11,
    textAlign: TEXT_RIGHT,
    marginTop: 1,
  },
  dashboardBody: {
    paddingHorizontal: 18,
  },
  heroPrivacyCard: {
    marginTop: -48,
    borderRadius: 24,
    borderWidth: 1,
    padding: 16,
    ...HERO_SHADOW,
  },
  privacyTopRow: {
    flexDirection: ROW_RTL,
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  privacyHeaderGroup: {
    flex: 1,
    flexDirection: ROW_RTL,
    alignItems: "center",
    gap: 10,
  },
  privacyIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  privacyTextsCol: {
    flex: 1,
    alignItems: ALIGN_RIGHT,
  },
  privacyHeading: {
    fontSize: 13.5,
    fontFamily: "Cairo_700Bold",
    textAlign: TEXT_RIGHT,
  },
  privacySubtext: {
    fontSize: 10.5,
    fontFamily: "Cairo_600SemiBold",
    textAlign: TEXT_RIGHT,
    marginTop: 2,
  },
  voicePillWrap: {
    position: "relative",
    flexShrink: 0,
  },
  voicePillBtn: {
    flexDirection: ROW_RTL,
    alignItems: "center",
    gap: 5,
    backgroundColor: "#F25C05",
    paddingVertical: 8,
    paddingHorizontal: 11,
    borderRadius: 999,
    shadowColor: "#F25C05",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.32,
    shadowRadius: 6,
    elevation: 4,
  },
  voicePillText: {
    color: "#FFFFFF",
    fontSize: 11.5,
    fontFamily: "Cairo_700Bold",
  },
  voicePillBadge: {
    position: "absolute",
    top: -7,
    right: -4,
    minWidth: 19,
    height: 19,
    borderRadius: 9.5,
    backgroundColor: "#F25C05",
    borderWidth: 1.8,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  voicePillBadgeText: {
    color: "#FFFFFF",
    fontSize: 9.5,
    fontFamily: "Cairo_800ExtraBold",
  },
  privacyActionArea: {
    marginTop: 15,
  },
  sliderTrack: {
    direction: "ltr",
    position: "relative",
    height: 54,
    borderRadius: 27,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  sliderTrackText: {
    fontSize: 14,
    fontFamily: "Cairo_700Bold",
    textAlign: "center",
    paddingRight: 26,
  },
  sliderKnob: {
    position: "absolute",
    right: TRACK_PAD,
    top: (52 - KNOB_SIZE) / 2,
    width: KNOB_SIZE,
    height: KNOB_SIZE,
    borderRadius: KNOB_SIZE / 2,
    shadowColor: "#F25C05",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 4,
  },
  sliderKnobGrad: {
    width: "100%",
    height: "100%",
    borderRadius: KNOB_SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  revealedWrap: {
    width: "100%",
    gap: 10,
  },
  revealedGrid: {
    flexDirection: ROW_RTL,
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 10,
  },
  revealedGridDesktop: {
    flexWrap: "nowrap",
    gap: 10,
  },
  revealedItem: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
  },
  revealedItemHalf: {
    width: "48.4%",
  },
  revealedItemQuarter: {
    flex: 1,
  },
  revealedItemHead: {
    flexDirection: ROW_RTL,
    alignItems: "center",
    gap: 7,
  },
  revealedMiniIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  revealedItemLabel: {
    flex: 1,
    fontSize: 11.5,
    fontFamily: "Cairo_700Bold",
    textAlign: TEXT_RIGHT,
  },
  revealedItemVal: {
    fontSize: 16,
    fontFamily: "Cairo_800ExtraBold",
    textAlign: TEXT_RIGHT,
    marginTop: 6,
  },
  revealedItemCur: {
    fontSize: 10.5,
    fontFamily: "Cairo_600SemiBold",
    color: "#64748B",
  },
  revealedItemSar: {
    fontSize: 10,
    fontFamily: "Cairo_600SemiBold",
    textAlign: TEXT_RIGHT,
    marginTop: 1,
  },
  hideBalancesBtn: {
    flexDirection: ROW_RTL,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 9,
    borderRadius: 999,
  },
  hideBalancesText: {
    fontSize: 12.5,
    fontFamily: "Cairo_700Bold",
  },
  voiceStatusStrip: {
    flexDirection: ROW_RTL,
    alignItems: "center",
    gap: 8,
    marginTop: 12,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  voiceStatusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  voiceStatusText: {
    flex: 1,
    fontSize: 12,
    fontFamily: "Cairo_600SemiBold",
    textAlign: TEXT_RIGHT,
  },
  showcaseWrap: {
    marginTop: 16,
    marginHorizontal: -18,
  },
  quickAccessRow: {
    flexDirection: ROW_RTL,
    justifyContent: "space-between",
    gap: 12,
    marginTop: 14,
  },
  quickTile: {
    flex: 1,
    flexDirection: ROW_RTL,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    borderRadius: 16,
    paddingVertical: 15,
    paddingHorizontal: 14,
    ...TILE_SHADOW,
  },
  quickTileText: {
    fontSize: 15,
    fontFamily: "Cairo_700Bold",
  },
  scrollBackground: {
    paddingVertical: 16,
    paddingHorizontal: 16,
  },
  desktopContent: {
    maxWidth: 1200,
    alignSelf: "center",
    width: "100%",
  },
  transparentScreen: {
    backgroundColor: "transparent",
    paddingHorizontal: 4,
  },
  title: {
    fontSize: 22,
    textAlign: TEXT_RIGHT,
    marginTop: 7,
    fontFamily: "Cairo_800ExtraBold",
    width: "100%",
  },
  bottomNav: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    borderTopWidth: 1,
    paddingTop: 10,
    paddingHorizontal: 8,
    zIndex: 25,
    shadowColor: "#0A2A66",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 10,
  },
  bottomNavInner: {
    flexDirection: ROW_RTL,
    justifyContent: "space-around",
    alignItems: "center",
    width: "100%",
  },
  bottomNavDesktop: {
    maxWidth: 740,
    alignSelf: "center",
  },
  navItem: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
    minWidth: 56,
  },
  navText: {
    fontSize: 11.5,
    marginTop: 2,
  },
  activeDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: "#F25C05",
    marginTop: 2,
  },
  activeDotSpacer: {
    height: 7,
  },
  centerQuickPill: {
    flexDirection: ROW_RTL,
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    shadowColor: "#0A2A66",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 8,
    elevation: 5,
  },
  centerQuickPillText: {
    color: "#FFFFFF",
    fontSize: 13.5,
    fontFamily: "Cairo_700Bold",
  },
  centerPillBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#F25C05",
    paddingHorizontal: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  centerPillBadgeText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontFamily: "Cairo_800ExtraBold",
  },
});
