import { TextStyle } from "react-native";

export const APP_FONTS = {
  regular: "IBM Plex Sans Arabic",
  bold: "Cairo-Bold",
  cairoRegular: "Cairo",
  cairoBold: "Cairo-Bold",
  plexRegular: "IBM Plex Sans Arabic",
  plexBold: "IBM Plex Sans Arabic-Bold",
} as const;

export const numberTextStyle: TextStyle = {
  fontVariant: ["tabular-nums"],
  writingDirection: "ltr",
};
