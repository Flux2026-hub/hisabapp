import { Alert, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../../components/AutoGradient";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import * as Print from "expo-print";
import { MaterialCommunityIcons } from "@expo/vector-icons";

export async function exportCsv(csvContent: string, fileName: string) {
  try {
    const contentWithBom = csvContent.startsWith("\uFEFF") ? csvContent : `\uFEFF${csvContent}`;
    const safeName = fileName.replace(/[\\/:*?"<>|]/g, "-");
    const path = (FileSystem.cacheDirectory || "") + safeName;
    await FileSystem.writeAsStringAsync(path, contentWithBom, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    const can = await Sharing.isAvailableAsync();
    if (!can) return Alert.alert("المشاركة غير متوفرة");
    await Sharing.shareAsync(path, {
      mimeType: "text/csv",
      dialogTitle: safeName,
    });
  } catch (e) {
    Alert.alert("تعذر تصدير CSV", String(e));
  }
}

export async function exportPdf(html: string, fileName: string) {
  try {
    const safeName = fileName.replace(/[\\/:*?"<>|]/g, "-");
    const result = await Print.printToFileAsync({ html });
    const can = await Sharing.isAvailableAsync();
    if (!can) return Alert.alert("المشاركة غير متوفرة");
    await Sharing.shareAsync(result.uri, {
      mimeType: "application/pdf",
      dialogTitle: safeName,
      UTI: "com.adobe.pdf",
    });
  } catch (e) {
    Alert.alert("تعذر تصدير PDF", String(e));
  }
}

export default function ReportActions({
  onRefresh,
  onExportPdf,
  onExportCsv,
  loading,
}: {
  onRefresh: () => void;
  onExportPdf?: () => void;
  onExportCsv?: () => void;
  loading?: boolean;
}) {
  return (
    <View style={styles.row}>
      <Pressable onPress={onRefresh} disabled={loading} style={[styles.btn, styles.refresh, loading && styles.disabled]}>
        <MaterialCommunityIcons name="refresh" size={17} color="#FFFFFF" />
        <Text style={styles.btnText}>{loading ? "جارٍ..." : "تحديث"}</Text>
      </Pressable>
      {onExportPdf ? (
        <Pressable onPress={onExportPdf} style={[styles.btn, styles.pdf]}>
          <MaterialCommunityIcons name="file-pdf-box" size={17} color="#FFFFFF" />
          <Text style={styles.btnText}>PDF</Text>
        </Pressable>
      ) : null}
      {onExportCsv ? (
        <Pressable onPress={onExportCsv} style={[styles.btn, styles.csv]}>
          <MaterialCommunityIcons name="file-delimited-outline" size={17} color="#FFFFFF" />
          <Text style={styles.btnText}>Excel</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row-reverse", gap: 8, marginVertical: 10 },
  btn: {
    flex: 1,
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 11,
    borderRadius: 10,
  },
  refresh: { backgroundColor: "#1E40AF" },
  pdf: { backgroundColor: "#F97316" },
  csv: { backgroundColor: "#059669" },
  disabled: { opacity: 0.6 },
  btnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
});
