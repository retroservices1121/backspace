import { router, Tabs } from 'expo-router';
import { Platform, Pressable, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import { Avatar } from '@/components/avatar';
import { BagIcon, CommunitiesIcon, HomeIcon, MarketsIcon, MessagesIcon, PlusIcon } from '@/components/icons';
import { colors } from '@/constants/theme';
import { useTabBarHeight } from '@/hooks/use-tab-bar-height';
import { useViewer } from '@/hooks/use-viewer';
import { FEATURE_MARKETS } from '@/lib/flags';

function iconColor(focused: boolean) { return focused ? colors.brand2 : colors.ink3; }

const COMPOSE = 'New post';

/**
 * Titles of the tabs that actually render a button, in bar order. Mirrors the web mobile tab bar
 * (`Shell/MobileTabBar.tsx`): Home · Markets · + · Portfolio · Profile with markets on, and
 * Home · Communities · + · Messages · Profile with markets off, so no slot is empty.
 */
const VISIBLE_TABS = FEATURE_MARKETS ? ['Home', 'Markets', COMPOSE, 'Portfolio', 'Profile'] : ['Home', 'Communities', COMPOSE, 'Messages', 'Profile'];

/**
 * The default iOS label is "<title>, tab, N of M", where M counts every route, including hidden ones.
 * Number only the visible tabs. Android keeps the plain title and TalkBack announces the tab role.
 */
function a11yLabel(title: string) {
  if (Platform.OS !== 'ios') return title;
  return `${title}, tab, ${VISIBLE_TABS.indexOf(title) + 1} of ${VISIBLE_TABS.length}`;
}

/** Centre "+" (web compose FAB): opens the composer modal instead of switching tabs. */
function ComposeButton({ style }: { style?: StyleProp<ViewStyle> }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={a11yLabel(COMPOSE)} onPress={() => router.push('/compose')} style={[style, styles.composeSlot]}>
    <View style={styles.compose}><PlusIcon color={colors.ink} width={24} height={24} strokeWidth={2.4} /></View>
  </Pressable>;
}

function ProfileTabIcon({ focused }: { focused: boolean }) {
  const viewer = useViewer();
  return <View style={[styles.profileIcon, focused && styles.profileIconFocused]}><Avatar media={viewer?.avatar} size={24} ring={false} /></View>;
}

export default function TabLayout() {
  const { height, bottom } = useTabBarHeight();
  // Hidden tabs keep their routes (reachable from the account sheet, or redirecting to "/" when the
  // markets flag is off) but render no button.
  const hidden = { href: null } as const;
  return <Tabs screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.canvas }, tabBarActiveTintColor: colors.ink, tabBarInactiveTintColor: colors.ink3, tabBarLabelStyle: styles.label, tabBarStyle: [styles.bar, { height, paddingBottom: bottom }] }}>
    <Tabs.Screen name="home" options={{ title: 'Home', tabBarAccessibilityLabel: a11yLabel('Home'), tabBarIcon: ({ focused }) => <HomeIcon color={iconColor(focused)} /> }} />
    <Tabs.Screen name="markets" options={FEATURE_MARKETS ? { title: 'Markets', tabBarAccessibilityLabel: a11yLabel('Markets'), tabBarIcon: ({ focused }) => <MarketsIcon color={iconColor(focused)} /> } : hidden} />
    <Tabs.Screen name="communities" options={FEATURE_MARKETS ? hidden : { title: 'Communities', tabBarAccessibilityLabel: a11yLabel('Communities'), tabBarIcon: ({ focused }) => <CommunitiesIcon color={iconColor(focused)} /> }} />
    <Tabs.Screen name="new-post" options={{ title: COMPOSE, tabBarButton: ({ style }) => <ComposeButton style={style} /> }} />
    <Tabs.Screen name="portfolio" options={FEATURE_MARKETS ? { title: 'Portfolio', tabBarAccessibilityLabel: a11yLabel('Portfolio'), tabBarIcon: ({ focused }) => <BagIcon color={iconColor(focused)} /> } : hidden} />
    <Tabs.Screen name="messages" options={FEATURE_MARKETS ? hidden : { title: 'Messages', tabBarAccessibilityLabel: a11yLabel('Messages'), tabBarIcon: ({ focused }) => <MessagesIcon color={iconColor(focused)} /> }} />
    <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarAccessibilityLabel: a11yLabel('Profile'), tabBarIcon: ({ focused }) => <ProfileTabIcon focused={focused} /> }} />
  </Tabs>;
}
const styles = StyleSheet.create({
  bar: { position: 'absolute', backgroundColor: 'rgba(8,7,13,0.98)', borderTopColor: colors.line, paddingTop: 7 },
  label: { fontSize: 10, fontWeight: '600', marginTop: 2 },
  composeSlot: { alignItems: 'center', justifyContent: 'center' },
  compose: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', shadowColor: colors.brand, shadowOpacity: 0.55, shadowRadius: 11, shadowOffset: { width: 0, height: 6 }, elevation: 6 },
  profileIcon: { borderRadius: 14, borderWidth: 2, borderColor: 'transparent' },
  profileIconFocused: { borderColor: colors.brand2 },
});
