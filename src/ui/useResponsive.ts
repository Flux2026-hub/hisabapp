import { useWindowDimensions } from 'react-native';

export function useResponsive() {
  const { width, height } = useWindowDimensions();

  const isTabletOrDex = width >= 768;
  const isLargeTV = width >= 1280;
  const isLandscape = width > height;

  const fontScale = isLargeTV ? 1.1 : isTabletOrDex ? 1.04 : 1;

  return {
    width,
    height,
    isPhone: !isTabletOrDex,
    isTabletOrDex,
    isLargeTV,
    isLandscape,
    contentMaxWidth: isLargeTV ? 1240 : isTabletOrDex ? 1040 : width,
    tvSafePadding: isLargeTV ? 20 : isTabletOrDex ? 10 : 0,
    modalMaxWidth: isLargeTV ? 720 : isTabletOrDex ? 640 : width,
    columns: isLargeTV ? 4 : isTabletOrDex ? 3 : 2,
    fontScale,
    scaleFont: (size: number) => Math.round(size * fontScale),
  };
}
