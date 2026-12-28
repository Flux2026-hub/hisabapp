import TelegramSettings from '../src/ui/components/TelegramSettings';
import { useEffect, useRef, useState } from "react";
import { AppState, BackHandler, Image, SafeAreaView, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Pressable } from "../src/ui/components/AutoGradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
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
import { FONTS } from "../src/ui/theme";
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

export default function HomeScreen() {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const isDesktop = width >= 768;

  const [route, setRoute] = useState<AppRoute>(HOME_ROUTE);
  const [navStack, setNavStack] = useState<AppRoute[]>([]);
  const [accountingVisited, setAccountingVisited] = useState(false);
  const [settingsVisited, setSettingsVisited] = useState(false);
  const lastAccountingRef = useRef<{ mode: AccountingMode; reportKey: ReportKey }>({ mode: "menu", reportKey: "menu" });
  const [searchOpen, setSearchOpen] = useState(false);
  const [quickNavOpen, setQuickNavOpen] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voiceCounts, setVoiceCounts] = useState<VoiceQueueCounts>({ pending: 0, ready: 0, failed: 0, total: 0 });
  const pendingVoiceRef = useRef(0);
  const [navHeight, setNavHeight] = useState(84);
  const [sarRate, setSarRate] = useState(140);
  const scrollRef = useRef<ScrollView>(null);

  const [kpis, setKpis] = useState({
    customers: 0, suppliers: 0, cashboxes: 0, inventory: 0,
  });

  const tab = route.tab;

  const pushRoute = (next: AppRoute) => {
    setQuickNavOpen(false);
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
      // إذا ضغط المستخدم على تبويب المحاسبة وهو فيها بالفعل، يعود لقائمة المحاسبة؛ وإلا يستعيد آخر شاشة كان يعمل عليها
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
    // رجوع هرمي طبيعي إذا كان السجل فارغاً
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

  useEffect(() => {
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
        const inv: any = await sqlite.getFirstAsync("SELECT SUM(IFNULL(stock_quantity,0) * IFNULL(average_cost, 0)) as total FROM items");
        const sar: any = await sqlite.getFirstAsync("SELECT exchange_rate FROM currencies WHERE code = 'SAR'");

        setKpis({
          customers: Number(c?.total) || 0,
          suppliers: Number(s?.total) || 0,
          cashboxes: Number(cb?.total) || 0,
          inventory: Number(inv?.total) || 0,
        });
        if (sar?.exchange_rate) setSarRate(Number(sar.exchange_rate) || 140);
      } catch (e) { console.log("KPI error", e); }
    };

    if (route.tab === "home") fetchKPIs();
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
      void processPendingVoiceQueue().then((res) => {
        if (!mounted) return;
        pendingVoiceRef.current = res.counts.pending;
        setVoiceCounts(res.counts);
      }).catch(() => {});
    });

    const unsubQueue = subscribeVoiceQueue(() => {
      void syncCounts();
    });

    const appSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void processPendingVoiceQueue().then((res) => {
          if (!mounted) return;
          pendingVoiceRef.current = res.counts.pending;
          setVoiceCounts(res.counts);
        }).catch(() => {});
      }
    });

    const retryInterval = setInterval(() => {
      if (pendingVoiceRef.current > 0) {
        void processPendingVoiceQueue().then((res) => {
          if (!mounted) return;
          pendingVoiceRef.current = res.counts.pending;
          setVoiceCounts(res.counts);
        }).catch(() => {});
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

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.bg }]}>
      
      {/* 1. الهيدر الأزرق (الشعار + النص فقط) */}
      <LinearGradient
        colors={['#051A34', '#0B2545', '#133A68', '#0B2545']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.header}
      >
        <View style={styles.brandRow}>
          <Image source={require("../assets/images/flux-logo.png")} style={styles.logo} resizeMode="contain" />
          <View style={styles.brandTextWrap}>
            <Text style={styles.brandName}>فلوكس</Text>
            <Text style={styles.brandSub}>لأنابيب أكثر نظافة</Text>
          </View>
        </View>
      </LinearGradient>

      {/* 2. المحتوى (ScrollView) */}
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.scrollBackground, isDesktop && styles.desktopContent, { paddingBottom: 170 }]}
        keyboardShouldPersistTaps="handled"
      >
        {tab === "home" && (
          <View style={{ marginHorizontal: -16, marginTop: 10 }}> 
            <View style={{ paddingHorizontal: 16, marginBottom: 10 }}>
              <Text style={[styles.title, { color: colors.text }]}>لوحة التحكم</Text>
              <Text style={[styles.hint, { color: colors.textMuted }]}>نظرة سريعة على أرصدة المصنع</Text>
            </View>

            {voiceCounts.total > 0 && (
              <View style={{ paddingHorizontal: 16, marginBottom: 10 }}>
                <Pressable
                  onPress={() => setVoiceOpen(true)}
                  style={[
                    styles.voiceBanner,
                    {
                      backgroundColor: voiceCounts.ready > 0
                        ? (colors.isDark ? "#1E3A5F" : "#EFF6FF")
                        : (colors.isDark ? "#1E293B" : "#FFF7ED"),
                      borderColor: voiceCounts.ready > 0 ? "#3B82F6" : "#F97316",
                    },
                  ]}
                >
                  <View style={[styles.voiceBannerIcon, { backgroundColor: voiceCounts.ready > 0 ? "#1E40AF" : "#F25C05" }]}>
                    <MaterialCommunityIcons name="microphone" size={18} color="#FFFFFF" />
                  </View>
                  <View style={{ flex: 1, alignItems: "flex-end" }}>
                    <Text style={{ fontSize: 13, fontWeight: "800", color: colors.text, textAlign: "right" }}>
                      {voiceCounts.ready > 0
                        ? `لديك ${voiceCounts.ready} أمر صوتي جاهز للاعتماد`
                        : voiceCounts.pending > 0
                          ? `لديك ${voiceCounts.pending} أمر صوتي محفوظ بانتظار الإنترنت`
                          : `لديك ${voiceCounts.failed} أمر صوتي يحتاج مراجعة`}
                    </Text>
                    <Text style={{ fontSize: 11, color: colors.textMuted, textAlign: "right", marginTop: 1 }}>
                      اضغط هنا للمراجعة والاعتماد قبل الترحيل
                    </Text>
                  </View>
                  <MaterialCommunityIcons name="chevron-left" size={20} color={colors.textMuted} />
                </Pressable>
              </View>
            )}

            <PromoCarousel />

            <View style={{ paddingHorizontal: 16, marginTop: 10 }}>
              <View style={styles.kpiGrid}>
                <View style={[styles.kpiCard, { backgroundColor: colors.isDark ? "#064E3B" : "#F0FDF4" }, isDesktop && { width: "23.5%" }]}>
                  <View style={styles.kpiHeader}>
                    <View style={[styles.iconCircle, { backgroundColor: colors.isDark ? "#065F46" : "#DCFCE7", width: 36, height: 36, borderRadius: 18 }]}><MaterialCommunityIcons name="account-group" size={22} color="#059669" /></View>
                    <Text style={[styles.kpiTitle, { color: colors.textMuted }]}>العملاء (مدينون)</Text>
                  </View>
                  <Text style={[styles.kpiValue, { color: colors.text }]}>{kpis.customers.toFixed(2)} <Text style={styles.kpiCur}>YER</Text></Text>
                  <Text style={styles.kpiSub}>≈ {(kpis.customers / sarRate).toFixed(2)} SAR</Text>
                </View>

                <View style={[styles.kpiCard, { backgroundColor: colors.isDark ? "#7F1D1D" : "#FEF2F2" }, isDesktop && { width: "23.5%" }]}>
                  <View style={styles.kpiHeader}>
                    <View style={[styles.iconCircle, { backgroundColor: colors.isDark ? "#991B1B" : "#FEE2E2", width: 36, height: 36, borderRadius: 18 }]}><MaterialCommunityIcons name="truck-delivery" size={22} color="#DC2626" /></View>
                    <Text style={[styles.kpiTitle, { color: colors.textMuted }]}>الموردون (دائنون)</Text>
                  </View>
                  <Text style={[styles.kpiValue, { color: colors.text }]}>{kpis.suppliers.toFixed(2)} <Text style={styles.kpiCur}>YER</Text></Text>
                  <Text style={styles.kpiSub}>≈ {(kpis.suppliers / sarRate).toFixed(2)} SAR</Text>
                </View>

                <View style={[styles.kpiCard, { backgroundColor: colors.isDark ? "#1E3A8A" : "#EFF6FF" }, isDesktop && { width: "23.5%" }]}>
                  <View style={styles.kpiHeader}>
                    <View style={[styles.iconCircle, { backgroundColor: colors.isDark ? "#1E40AF" : "#DBEAFE", width: 36, height: 36, borderRadius: 18 }]}><MaterialCommunityIcons name="wallet" size={22} color="#2563EB" /></View>
                    <Text style={[styles.kpiTitle, { color: colors.textMuted }]}>إجمالي الصناديق</Text>
                  </View>
                  <Text style={[styles.kpiValue, { color: colors.text }]}>{kpis.cashboxes.toFixed(2)} <Text style={styles.kpiCur}>YER</Text></Text>
                  <Text style={styles.kpiSub}>≈ {(kpis.cashboxes / sarRate).toFixed(2)} SAR</Text>
                </View>

                <View style={[styles.kpiCard, { backgroundColor: colors.isDark ? "#78350F" : "#FEF3C7" }, isDesktop && { width: "23.5%" }]}>
                  <View style={styles.kpiHeader}>
                    <View style={[styles.iconCircle, { backgroundColor: colors.isDark ? "#92400E" : "#FDE68A", width: 36, height: 36, borderRadius: 18 }]}><MaterialCommunityIcons name="package-variant" size={22} color="#D97706" /></View>
                    <Text style={[styles.kpiTitle, { color: colors.textMuted }]}>قيمة المخزون</Text>
                  </View>
                  <Text style={[styles.kpiValue, { color: colors.text }]}>{kpis.inventory.toFixed(2)} <Text style={styles.kpiCur}>YER</Text></Text>
                  <Text style={styles.kpiSub}>≈ {(kpis.inventory / sarRate).toFixed(2)} SAR</Text>
                </View>
              </View>

              <View style={styles.quickActionsGrid}>
                <Pressable style={[styles.quickActionCard, { backgroundColor: colors.isDark ? "#1E293B" : "#EFF6FF" }, isDesktop && { width: "23.5%", aspectRatio: 1.5 }]} onPress={() => go("accounting")}>
                  <View style={[styles.iconCircle, { backgroundColor: colors.isDark ? "#334155" : "#DBEAFE", width: 56, height: 56, borderRadius: 28, marginBottom: 12 }]}>
                    <MaterialCommunityIcons name="pencil" size={32} color="#2563EB" />
                  </View>
                  <Text style={[styles.quickActionText, { color: colors.text }]}>المحاسبة</Text>
                </Pressable>

                <Pressable style={[styles.quickActionCard, { backgroundColor: colors.isDark ? "#1E293B" : "#F8FAFC" }, isDesktop && { width: "23.5%", aspectRatio: 1.5 }]} onPress={() => go("settings")}>
                  <View style={[styles.iconCircle, { backgroundColor: colors.isDark ? "#334155" : "#E2E8F0", width: 56, height: 56, borderRadius: 28, marginBottom: 12 }]}>
                    <MaterialCommunityIcons name="cog" size={32} color="#475569" />
                  </View>
                  <Text style={[styles.quickActionText, { color: colors.text }]}>الإعدادات</Text>
                </Pressable>
              </View>
            </View>
          </View>
        )}

        {(tab === "accounting" || accountingVisited) && (
          <View style={[styles.transparentScreen, { display: tab === "accounting" ? "flex" : "none" }]}>
            {route.mode === "menu" && (
              <Text style={[styles.title, { color: colors.text, paddingHorizontal: 8, marginBottom: 16 }]}>المحاسبة والإدارة</Text>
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
            <Text style={[styles.title, { color: colors.text, paddingHorizontal: 8, marginBottom: 16 }]}>الإعدادات</Text>
            <SettingsModule onBack={() => goBackStep()} />
            <TelegramSettings />
          </View>
        )}
      </ScrollView>

      {/* 3. شريط التنقل السفلي (4 أزرار + مسافة وسطية للزر العائم) */}
      <View
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          if (h > 40) setNavHeight(h);
        }}
        style={[styles.bottomNav, { backgroundColor: colors.surface, borderTopColor: colors.border }]}
      >
        <Pressable onPress={() => go("home")} style={styles.navItem}>
          <View style={[styles.navIconWrapper, tab === "home" && { backgroundColor: colors.isDark ? 'rgba(249, 115, 22, 0.2)' : 'rgba(249, 115, 22, 0.1)' }]}>
            <MaterialCommunityIcons name="home-outline" size={24} color={tab === "home" ? colors.orange : colors.textMuted} />
          </View>
          <Text style={[styles.navText, { color: tab === "home" ? colors.orange : colors.textMuted, fontFamily: tab === "home" ? "CodecBold" : "Alexandria-Regular" }]}>الرئيسية</Text>
        </Pressable>

        <Pressable onPress={() => go("accounting")} style={styles.navItem}>
          <View style={[styles.navIconWrapper, tab === "accounting" && { backgroundColor: colors.isDark ? 'rgba(249, 115, 22, 0.2)' : 'rgba(249, 115, 22, 0.1)' }]}>
            <MaterialCommunityIcons name="calculator-variant-outline" size={24} color={tab === "accounting" ? colors.orange : colors.textMuted} />
          </View>
          <Text style={[styles.navText, { color: tab === "accounting" ? colors.orange : colors.textMuted, fontFamily: tab === "accounting" ? "CodecBold" : "Alexandria-Regular" }]}>المحاسبة</Text>
        </Pressable>

        <Pressable
          onPress={() => {
            setSearchOpen(false);
            setQuickNavOpen((v) => !v);
          }}
          accessibilityLabel={quickNavOpen ? "إغلاق الوصول السريع" : "الوصول السريع"}
          style={styles.navItem}
        >
          <View
            style={[
              styles.centerNavIcon,
              {
                backgroundColor: quickNavOpen
                  ? "#F97316"
                  : colors.isDark
                  ? "#1E3A5F"
                  : "#0B2545",
              },
            ]}
          >
            <MaterialCommunityIcons
              name={quickNavOpen ? "close" : "apps"}
              size={22}
              color="#FFFFFF"
            />
            {voiceCounts.total > 0 && (
              <View style={styles.navVoiceBadge}>
                <Text style={styles.navVoiceBadgeText}>
                  {voiceCounts.total > 9 ? "9+" : voiceCounts.total}
                </Text>
              </View>
            )}
          </View>
          <Text
            style={[
              styles.navText,
              {
                color: quickNavOpen ? colors.orange : colors.textMuted,
                fontFamily: quickNavOpen ? "CodecBold" : "Alexandria-Regular",
              },
            ]}
          >
            السريع
          </Text>
        </Pressable>

        <Pressable onPress={() => { setQuickNavOpen(false); setSearchOpen(true); }} style={styles.navItem}>
          <View style={styles.navIconWrapper}>
            <MaterialCommunityIcons name="magnify" size={24} color={colors.textMuted} />
          </View>
          <Text style={[styles.navText, { color: colors.textMuted, fontFamily: "Alexandria-Regular" }]}>البحث</Text>
        </Pressable>

        <Pressable onPress={() => go("settings")} style={styles.navItem}>
          <View style={[styles.navIconWrapper, tab === "settings" && { backgroundColor: colors.isDark ? 'rgba(249, 115, 22, 0.2)' : 'rgba(249, 115, 22, 0.1)' }]}>
            <MaterialCommunityIcons name="cog-outline" size={24} color={tab === "settings" ? colors.orange : colors.textMuted} />
          </View>
          <Text style={[styles.navText, { color: tab === "settings" ? colors.orange : colors.textMuted, fontFamily: tab === "settings" ? "CodecBold" : "Alexandria-Regular" }]}>الإعدادات</Text>
        </Pressable>
      </View>

      {/* 4. الشريط المستطيل للتنقل السريع بين الشاشات */}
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

      {/* 5. الآلة الحاسبة السريعة */}
      <CalculatorModal visible={calcOpen} onClose={() => setCalcOpen(false)} />
      <VoiceAssistantModal visible={voiceOpen} onClose={() => setVoiceOpen(false)} />

      {/* 5. البحث الشامل مع التنقل المباشر والاستعراض */}
      <GlobalSearchModal
        visible={searchOpen}
        onClose={() => setSearchOpen(false)}
        onNavigate={handleSearchNavigate}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { paddingHorizontal: 20, paddingVertical: 15, paddingTop: 40, borderBottomLeftRadius: 20, borderBottomRightRadius: 20, elevation: 10, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 5, zIndex: 10, marginBottom: 10 },
  brandRow: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", width: "100%", paddingHorizontal: 5 },
  brandTextWrap: { alignItems: "flex-start", flex: 1 },
  brandName: { fontFamily: FONTS.heading, color: "#FFF", fontSize: 21, textAlign: "left" },
  brandSub: { fontFamily: "Alexandria-Regular", color: "#94A3B8", fontSize: 10, textAlign: "left", marginTop: 2 },
  logo: { width: 90, height: 65 },
  scrollBackground: { paddingVertical: 16, paddingHorizontal: 16 },
  desktopContent: { maxWidth: 1200, alignSelf: "center", width: "100%" }, 
  transparentScreen: { backgroundColor: "transparent", paddingHorizontal: 4 },
  title: { fontSize: 24, textAlign: "left", marginTop: 7, fontFamily: "IBMPlexSansArabic-Bold", width: "100%" },
  hint: { fontSize: 12, textAlign: "left", marginVertical: 8, width: "100%" },
  kpiGrid: { flexDirection: "row-reverse", flexWrap: "wrap", justifyContent: "space-between", marginTop: 10, marginBottom: 0 },
  kpiCard: { width: "48%", borderRadius: 16, padding: 14, marginBottom: 12, shadowColor: "#000", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 3 },
  kpiHeader: { flexDirection: "row-reverse", alignItems: "center", gap: 8, marginBottom: 10 },
  iconCircle: { justifyContent: "center", alignItems: "center" },
  kpiTitle: { fontSize: 12, fontWeight: "700", textAlign: "right", flex: 1 },
  kpiValue: { fontSize: 18, fontWeight: "800", textAlign: "right", writingDirection: "rtl" },
  kpiCur: { fontSize: 10, color: "#94A3B8", fontWeight: "normal" },
  kpiSub: { fontSize: 11, color: "#64748B", fontWeight: "600", textAlign: "right", marginTop: 4 },
  quickActionsGrid: { flexDirection: "row-reverse", justifyContent: "space-between", marginTop: 12 },
  quickActionCard: { width: "48%", borderRadius: 16, padding: 20, alignItems: "center", justifyContent: "center", shadowColor: "#000", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 3, aspectRatio: 1 },
  quickActionText: { fontSize: 16, fontFamily: "CodecBold" },
  bottomNav: { 
    position: "absolute", 
    bottom: 0, 
    left: 0, 
    right: 0, 
    flexDirection: "row-reverse", 
    justifyContent: "space-around", 
    alignItems: "center",
    paddingVertical: 10, 
    paddingBottom: 25, 
    borderTopWidth: 1,
    zIndex: 25,
  },
  navItem: { alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
  navIconWrapper: { padding: 8, borderRadius: 20, marginBottom: 4 },
  centerNavIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  navText: { fontSize: 12, marginTop: 2 },
  navVoiceBadge: {
    position: "absolute",
    top: -5,
    right: -5,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "#F25C05",
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: "#FFFFFF",
  },
  navVoiceBadgeText: { color: "#FFFFFF", fontSize: 10, fontWeight: "800" },
  voiceBanner: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 10,
    borderWidth: 1.2,
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  voiceBannerIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
});
