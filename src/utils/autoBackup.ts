import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import * as DocumentPicker from "expo-document-picker";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Alert } from "react-native";

const BACKUP_DIR = FileSystem.documentDirectory + "backups/";
const LAST_LOCAL_BACKUP_KEY = "@flux_last_local_auto_backup_v1";
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LOCAL_BACKUPS = 7;

const localStamp = (d: Date = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}_${String(d.getHours()).padStart(2, "0")}-${String(d.getMinutes()).padStart(2, "0")}`;

const ensureDirExists = async () => {
  const dirInfo = await FileSystem.getInfoAsync(BACKUP_DIR);
  if (!dirInfo.exists) {
    await FileSystem.makeDirectoryAsync(BACKUP_DIR, { intermediates: true });
  }
};

const pruneOldBackups = async () => {
  try {
    const entries = await FileSystem.readDirectoryAsync(BACKUP_DIR);
    const autoFiles = entries
      .filter((name) => name.startsWith("auto_backup_") && name.endsWith(".db"))
      .sort()
      .reverse();
    for (const old of autoFiles.slice(MAX_LOCAL_BACKUPS)) {
      await FileSystem.deleteAsync(BACKUP_DIR + old, { idempotent: true });
    }
  } catch {}
};

export const createBackup = async () => {
  try {
    await ensureDirExists();
    const dbName = "hisabapp.db";
    const dbPath = `${FileSystem.documentDirectory}SQLite/${dbName}`;

    const dbInfo = await FileSystem.getInfoAsync(dbPath);
    if (!dbInfo.exists) {
      Alert.alert("خطأ", "لم يتم العثور على قاعدة البيانات.");
      return;
    }

    const backupPath = `${BACKUP_DIR}backup_${localStamp()}.db`;
    await FileSystem.copyAsync({ from: dbPath, to: backupPath });

    Alert.alert("نجاح", "تم إنشاء النسخة الاحتياطية بنجاح!");

    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(backupPath, {
        mimeType: "application/x-sqlite3",
        dialogTitle: "مشاركة النسخة الاحتياطية",
      });
    }
  } catch (error: any) {
    Alert.alert("خطأ", "حدث خطأ أثناء إنشاء النسخة: " + error.message);
  }
};

export const restoreBackup = async () => {
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: "*/*",
      copyToCacheDirectory: true,
    });

    if (result.canceled) return;

    const selectedFileUri = result.assets[0].uri;
    const dbName = "hisabapp.db";
    const dbPath = `${FileSystem.documentDirectory}SQLite/${dbName}`;

    await FileSystem.copyAsync({
      from: selectedFileUri,
      to: dbPath,
    });

    Alert.alert(
      "نجاح",
      "تمت استعادة النسخة بنجاح! يرجى إغلاق التطبيق وإعادة فتحه لكي تظهر البيانات."
    );
  } catch (error: any) {
    console.error(error);
    Alert.alert("خطأ", "فشل استعادة النسخة: " + error.message);
  }
};

export const runAutoBackup = async () => {
  try {
    const lastStr = await AsyncStorage.getItem(LAST_LOCAL_BACKUP_KEY);
    const lastMs = lastStr ? Number(lastStr) : 0;
    if (lastMs && Date.now() - lastMs < ONE_DAY_MS) return;

    const dbPath = `${FileSystem.documentDirectory}SQLite/hisabapp.db`;
    const dbInfo = await FileSystem.getInfoAsync(dbPath);
    if (!dbInfo.exists) return;

    await ensureDirExists();
    const backupPath = `${BACKUP_DIR}auto_backup_${localStamp()}.db`;
    await FileSystem.copyAsync({ from: dbPath, to: backupPath });
    await AsyncStorage.setItem(LAST_LOCAL_BACKUP_KEY, String(Date.now()));
    await pruneOldBackups();
  } catch (error) {
    console.log("Local auto backup skipped:", error);
  }
};
