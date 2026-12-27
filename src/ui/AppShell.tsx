import React from 'react';
import { View, StyleSheet, useColorScheme } from 'react-native';
import { useResponsive } from './useResponsive';

export default function AppShell({ children }: { children: React.ReactNode }) {
  const { isTabletOrDex, contentMaxWidth, tvSafePadding } = useResponsive();
  const isDark = useColorScheme() === 'dark';

  if (!isTabletOrDex) {
    return <View style={styles.flex}>{children}</View>;
  }

  return (
    <View
      style={[
        styles.dexBackdrop,
        {
          padding: tvSafePadding,
          backgroundColor: isDark ? '#071324' : '#E2E8F0',
        },
      ]}
    >
      <View
        style={[
          styles.dexFrame,
          {
            maxWidth: contentMaxWidth,
            backgroundColor: isDark ? '#0B2545' : '#FFFFFF',
            borderColor: isDark ? '#1E293B' : '#CBD5E1',
          },
        ]}
      >
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  dexBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dexFrame: {
    flex: 1,
    width: '100%',
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    elevation: 6,
  },
});
