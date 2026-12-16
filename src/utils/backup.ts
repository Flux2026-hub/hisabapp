import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import * as DocumentPicker from "expo-document-picker";
import * as SecureStore from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { sqlite } from "../db/local";

const TABLES = [
  "items", "warehouses", "product_boms", "product_bom_lines",
  "stock_receipts", "stock_receipt_lines", "stock_movements", "stock_adjustments",
  "customers", "suppliers", "cashboxes",
  "invoices", "invoice_lines", "vouchers",
  "journal_entries", "journal_lines", "account_transfers",
  "accounts", "currencies", "sales_reps", "sales_returns", "sales_return_lines",
  "purchase_returns", "purchase_return_lines", "default_accounts",
  "account_opening_balances",
  "item_opening_balances",
  "report_settings",
  "reminders",
  "sync_queue",
] as const;

type TableName = typeof TABLES[number];

type BackupRow = Record<string, unknown>;

export type BackupFile = {
  version: string;
  createdAt: number;
  appName: string;
  data: Record<string, BackupRow[]>;
  tableCounts?: Record<string, number>;
  warnings?: string[];
  settings?: any;
  secureSettings?: {
    tg_token?: string | null;
    tg_chat_id?: string | null;
  };
};

const quoteIdentifier = (value: string) => `"${value.replace(/"/g, '""')}"`;

async function tableColumns(table: TableName): Promise<Set<string>> {
  const rows: any[] = await sqlite.getAllAsync(`PRAGMA table_info(${quoteIdentifier(table)})`);
  return new Set((rows || []).map((row) => String(row.name)));
}

function isValidRows(value: unknown): value is BackupRow[] {
  return Array.isArray(value) && value.every((row) => row && typeof row === "object" && !Array.isArray(row));
}

function backupWarnings(data: Record<string, BackupRow[]>) {
  const warnings: string[] = [];
  const invoices = data.invoices || [];
  const customers = data.customers || [];
  const vouchers = data.vouchers || [];

  if (invoices.some((row) => row.party_id) && customers.length === 0) {
    warnings.push("الفواتير تحتوي على عملاء لكن جدول customers فارغ");
  }
  if (vouchers.length === 0 && (data.cashboxes || []).some((row) => Number(row.balance || 0) !== 0)) {
    warnings.push("توجد أرصدة صناديق دون سندات في النسخة");
  }
  if ((data.invoices || []).length > 0 && (data.journal_entries || []).length === 0) {
    warnings.push("توجد فواتير دون قيود يومية");
  }
  return warnings;
}

export async function generateBackupFile(): Promise<{ success: boolean; uri?: string; filename?: string; error?: string }> {
  try {
    const data: Record<string, BackupRow[]> = {};
    const errors: string[] = [];

    for (const table of TABLES) {
      try {
        const rows = await sqlite.getAllAsync<BackupRow>(`SELECT * FROM ${quoteIdentifier(table)}`);
        data[table] = rows || [];
      } catch (error) {
        errors.push(`${table}: ${String(error)}`);
      }
    }

    if (errors.length > 0) {
      return {
        success: false,
        error: `فشل تصدير النسخة؛ لم يتم إنشاء ملف ناقص:\n${errors.join("\n")}`,
      };
    }

    let settings = null;
    try {
      const rawSettings = await AsyncStorage.getItem("flux_settings_v1");
      if (rawSettings) settings = JSON.parse(rawSettings);
    } catch (error) {
      console.log("Failed to fetch settings for backup", error);
    }

    let secureSettings: BackupFile["secureSettings"] = {};
    try {
      secureSettings = {
        tg_token: null, // 🔒 لا يُصدَّر التوكن في ملفات النسخ الاحتياطي لأسباب أمنية
        tg_chat_id: await SecureStore.getItemAsync("tg_chat_id"),
      };
    } catch (error) {
      console.log("Failed to fetch secure settings for backup", error);
    }

    const tableCounts = Object.fromEntries(TABLES.map((table) => [table, data[table].length]));
    const warnings = backupWarnings(data);
    const backup: BackupFile = {
      version: "1.2",
      createdAt: Date.now(),
      appName: "فلوكس - مسلك مجاري",
      data,
      tableCounts,
      warnings,
      settings,
      secureSettings,
    };

    const nowDate = new Date();
    const date = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, "0")}-${String(nowDate.getDate()).padStart(2, "0")}`;
    const filename = `flux-backup-${date}.json`;
    const path = FileSystem.cacheDirectory + filename;
    await FileSystem.writeAsStringAsync(path, JSON.stringify(backup, null, 2), {
      encoding: FileSystem.EncodingType.UTF8,
    });

    return {
      success: true,
      uri: path,
      filename,
      ...(warnings.length ? { error: `تم إنشاء النسخة مع تحذيرات:\n${warnings.join("\n")}` } : {}),
    };
  } catch (error: any) {
    return { success: false, error: String(error) };
  }
}

export async function exportBackup(): Promise<{ success: boolean; uri?: string; error?: string }> {
  const result = await generateBackupFile();
  if (!result.success || !result.uri) return { success: false, error: result.error };

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(result.uri, {
      mimeType: "application/json",
      dialogTitle: "مشاركة النسخة الاحتياطية",
      UTI: "public.json",
    });
  }
  return { success: true, uri: result.uri, ...(result.error ? { error: result.error } : {}) };
}

export async function pickBackupFile(): Promise<{ success: boolean; backup?: BackupFile; error?: string }> {
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: "application/json",
      copyToCacheDirectory: true,
    });
    if (result.canceled) return { success: false, error: "تم الإلغاء" };

    const content = await FileSystem.readAsStringAsync(result.assets[0].uri, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    const backup: BackupFile = JSON.parse(content);

    if (!backup.data || typeof backup.data !== "object") {
      return { success: false, error: "ملف غير صالح (لا يحتوي على بيانات)" };
    }
    for (const table of TABLES) {
      if (backup.data[table] !== undefined && !isValidRows(backup.data[table])) {
        return { success: false, error: `بيانات الجدول ${table} غير صالحة` };
      }
    }

    const warnings = backupWarnings(backup.data);
    if (warnings.length) console.warn("Backup warnings:", warnings.join(" | "));
    return { success: true, backup };
  } catch (error: any) {
    return { success: false, error: String(error) };
  }
}

export async function restoreBackup(backup: BackupFile): Promise<{ success: boolean; restored?: number; error?: string }> {
  try {
    if (!backup?.data || typeof backup.data !== "object") {
      return { success: false, error: "ملف النسخة غير صالح" };
    }

    const presentTables = TABLES.filter((table) => backup.data[table] !== undefined);
    if (!presentTables.length) return { success: false, error: "النسخة لا تحتوي على جداول قابلة للاستعادة" };

    // Validate every row and every column before deleting any local data.
    const filteredRows = new Map<TableName, BackupRow[]>();
    for (const table of presentTables) {
      const rows = backup.data[table];
      if (!isValidRows(rows)) return { success: false, error: `بيانات الجدول ${table} غير صالحة` };
      const columns = await tableColumns(table);
      const normalized = rows.map((row) => {
        const filtered: BackupRow = {};
        for (const [key, value] of Object.entries(row)) {
          if (columns.has(key)) filtered[key] = value;
        }
        return filtered;
      });
      filteredRows.set(table, normalized);
    }

    let restored = 0;
    await sqlite.withTransactionAsync(async () => {
      // Delete children first; empty arrays are intentional and clear the table.
      for (const table of [...presentTables].reverse()) {
        await sqlite.runAsync(`DELETE FROM ${quoteIdentifier(table)}`);
      }

      // Insert parents before children using the current schema columns only.
      for (const table of presentTables) {
        for (const row of filteredRows.get(table) || []) {
          const keys = Object.keys(row);
          if (!keys.length) continue;
          const columns = keys.map(quoteIdentifier).join(", ");
          const placeholders = keys.map(() => "?").join(", ");
          await sqlite.runAsync(
            `INSERT OR REPLACE INTO ${quoteIdentifier(table)} (${columns}) VALUES (${placeholders})`,
            keys.map((key) => row[key]) as any
          );
          restored += 1;
        }
      }
    });

    if (backup.settings) {
      await AsyncStorage.setItem("flux_settings_v1", JSON.stringify(backup.settings));
    }
    if (backup.secureSettings) {
      if (backup.secureSettings.tg_token) await SecureStore.setItemAsync("tg_token", backup.secureSettings.tg_token);
      if (backup.secureSettings.tg_chat_id) await SecureStore.setItemAsync("tg_chat_id", backup.secureSettings.tg_chat_id);
    }

    return { success: true, restored };
  } catch (error: any) {
    return { success: false, error: `تم إلغاء الاستعادة بالكامل ولم تُحفظ تغييرات جزئية: ${String(error)}` };
  }
}
