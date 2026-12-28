import * as FileSystem from "expo-file-system/legacy";
import { sqlite } from "../db/local";
import {
  parseArabicCommand,
  parseArabicVoiceCommand,
  type ParsedCommand,
} from "./gemini";

export type VoiceQueueStatus = "pending" | "ready" | "executed" | "failed";
export type VoiceQueueSource = "lockscreen" | "app";

export type VoiceQueueItem = {
  id: string;
  source: VoiceQueueSource;
  audio_uri: string | null;
  raw_text: string | null;
  transcript: string | null;
  parsed_json: string | null;
  status: VoiceQueueStatus;
  error_message: string | null;
  result_summary: string | null;
  created_at: number;
  updated_at: number;
};

export type VoiceQueueCounts = {
  pending: number;
  ready: number;
  failed: number;
  total: number;
};

type Listener = () => void;
const listeners = new Set<Listener>();

export function subscribeVoiceQueue(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyVoiceQueueChanged() {
  for (const fn of Array.from(listeners)) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

const newQueueId = () =>
  `vq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

const getVoiceQueueDir = (): string => {
  const base = FileSystem.documentDirectory || FileSystem.cacheDirectory || "";
  return `${base}voice_queue/`;
};

let tableReadyPromise: Promise<void> | null = null;

export async function ensureVoiceQueueTable(): Promise<void> {
  if (!tableReadyPromise) {
    tableReadyPromise = sqlite
      .execAsync(
        `CREATE TABLE IF NOT EXISTS voice_commands_queue (
          id TEXT PRIMARY KEY NOT NULL,
          source TEXT NOT NULL DEFAULT 'app',
          audio_uri TEXT,
          raw_text TEXT,
          transcript TEXT,
          parsed_json TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          error_message TEXT,
          result_summary TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_voice_queue_status ON voice_commands_queue(status, created_at);`
      )
      .catch((err) => {
        tableReadyPromise = null;
        throw err;
      });
  }
  await tableReadyPromise;
}

export function isNetworkLikeError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || "").toLowerCase();
  return [
    "network",
    "failed to fetch",
    "network request failed",
    "offline",
    "internet",
    "timeout",
    "timed out",
    "etimedout",
    "econn",
    "enotfound",
    "unable to resolve host",
    "socket",
    "fetch failed",
    "abort",
    "connection",
    "unavailable",
    "502",
    "503",
    "504",
    "429",
  ].some((k) => msg.includes(k));
}

export function parseQueueItemCommand(item: VoiceQueueItem): ParsedCommand | null {
  if (!item.parsed_json) return null;
  try {
    return JSON.parse(item.parsed_json) as ParsedCommand;
  } catch {
    return null;
  }
}

/** حفظ تسجيل صوتي بشكل دائم على الجهاز وفي قاعدة البيانات للتحليل عند توفر الإنترنت */
export async function enqueueVoiceAudio(
  tempUri: string,
  source: VoiceQueueSource = "app"
): Promise<string> {
  await ensureVoiceQueueTable();
  const dir = getVoiceQueueDir();
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});

  const id = newQueueId();
  const extMatch = tempUri.match(/\.(m4a|mp4|ogg|wav|3gp|aac|webm)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : "m4a";
  const permanentUri = `${dir}${id}.${ext}`;

  await FileSystem.copyAsync({ from: tempUri, to: permanentUri });
  if (tempUri !== permanentUri) {
    await FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => {});
  }

  const now = Date.now();
  await sqlite.runAsync(
    `INSERT INTO voice_commands_queue
      (id, source, audio_uri, raw_text, transcript, parsed_json, status, error_message, result_summary, created_at, updated_at)
     VALUES (?, ?, ?, NULL, NULL, NULL, 'pending', NULL, NULL, ?, ?)`,
    [id, source, permanentUri, now, now]
  );

  notifyVoiceQueueChanged();
  return id;
}

/** حفظ أمر نصي في طابور الانتظار عند عدم توفر الإنترنت */
export async function enqueueVoiceText(
  rawText: string,
  source: VoiceQueueSource = "app"
): Promise<string> {
  await ensureVoiceQueueTable();
  const clean = rawText.trim();
  const id = newQueueId();
  const now = Date.now();
  await sqlite.runAsync(
    `INSERT INTO voice_commands_queue
      (id, source, audio_uri, raw_text, transcript, parsed_json, status, error_message, result_summary, created_at, updated_at)
     VALUES (?, ?, NULL, ?, NULL, NULL, 'pending', NULL, NULL, ?, ?)`,
    [id, source, clean, now, now]
  );
  notifyVoiceQueueChanged();
  return id;
}

export async function getActiveVoiceQueueItems(): Promise<VoiceQueueItem[]> {
  await ensureVoiceQueueTable();
  const rows: any[] =
    (await sqlite.getAllAsync(
      `SELECT * FROM voice_commands_queue
       WHERE status IN ('ready', 'pending', 'failed')
       ORDER BY CASE status WHEN 'ready' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, created_at DESC
       LIMIT 50`
    )) || [];
  return rows as VoiceQueueItem[];
}

export async function getPendingVoiceCounts(): Promise<VoiceQueueCounts> {
  try {
    await ensureVoiceQueueTable();
    const rows: any[] =
      (await sqlite.getAllAsync(
        `SELECT status, COUNT(*) as cnt FROM voice_commands_queue
         WHERE status IN ('pending', 'ready', 'failed')
         GROUP BY status`
      )) || [];
    let pending = 0;
    let ready = 0;
    let failed = 0;
    for (const r of rows) {
      const c = Number(r.cnt) || 0;
      if (r.status === "pending") pending = c;
      else if (r.status === "ready") ready = c;
      else if (r.status === "failed") failed = c;
    }
    return { pending, ready, failed, total: pending + ready + failed };
  } catch {
    return { pending: 0, ready: 0, failed: 0, total: 0 };
  }
}

export async function deleteVoiceQueueItem(id: string): Promise<void> {
  await ensureVoiceQueueTable();
  const row: any = await sqlite.getFirstAsync(
    "SELECT audio_uri FROM voice_commands_queue WHERE id = ?",
    [id]
  );
  if (row?.audio_uri) {
    await FileSystem.deleteAsync(String(row.audio_uri), { idempotent: true }).catch(() => {});
  }
  await sqlite.runAsync("DELETE FROM voice_commands_queue WHERE id = ?", [id]);
  notifyVoiceQueueChanged();
}

export async function markVoiceQueueExecuted(
  id: string,
  summary: string
): Promise<void> {
  await ensureVoiceQueueTable();
  const row: any = await sqlite.getFirstAsync(
    "SELECT audio_uri FROM voice_commands_queue WHERE id = ?",
    [id]
  );
  if (row?.audio_uri) {
    await FileSystem.deleteAsync(String(row.audio_uri), { idempotent: true }).catch(() => {});
  }
  await sqlite.runAsync(
    `UPDATE voice_commands_queue
     SET status = 'executed', audio_uri = NULL, result_summary = ?, error_message = NULL, updated_at = ?
     WHERE id = ?`,
    [summary, Date.now(), id]
  );
  notifyVoiceQueueChanged();
}

export async function retryVoiceQueueItem(id: string): Promise<void> {
  await ensureVoiceQueueTable();
  await sqlite.runAsync(
    "UPDATE voice_commands_queue SET status = 'pending', error_message = NULL, updated_at = ? WHERE id = ?",
    [Date.now(), id]
  );
  notifyVoiceQueueChanged();
}

let isQueueProcessing = false;

/**
 * يعالج الأوامر الصوتية/النصية المعلّقة عند توفر الإنترنت ويحوّلها إلى حالة (ready) بانتظار اعتماد المستخدم.
 * لا يقوم بأي ترحيل مالي تلقائي دون موافقة المستخدم (الخيار الثاني).
 */
export async function processPendingVoiceQueue(options?: {
  includeFailed?: boolean;
}): Promise<{ analyzedCount: number; offline: boolean; counts: VoiceQueueCounts }> {
  if (isQueueProcessing) {
    return { analyzedCount: 0, offline: false, counts: await getPendingVoiceCounts() };
  }
  isQueueProcessing = true;
  let analyzedCount = 0;
  let offline = false;
  let anyChanged = false;

  try {
    await ensureVoiceQueueTable();
    const statusSql = options?.includeFailed
      ? "status IN ('pending', 'failed')"
      : "status = 'pending'";
    const items: VoiceQueueItem[] =
      ((await sqlite.getAllAsync(
        `SELECT * FROM voice_commands_queue WHERE ${statusSql} ORDER BY created_at ASC LIMIT 20`
      )) as VoiceQueueItem[]) || [];

    for (const item of items) {
      const now = Date.now();
      try {
        if (item.audio_uri) {
          const info = await FileSystem.getInfoAsync(item.audio_uri);
          if (!info.exists) {
            await sqlite.runAsync(
              "UPDATE voice_commands_queue SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?",
              ["ملف التسجيل الصوتي غير موجود على الجهاز", now, item.id]
            );
            anyChanged = true;
            continue;
          }

          const base64Audio = await FileSystem.readAsStringAsync(item.audio_uri, {
            encoding: FileSystem.EncodingType.Base64,
          });
          if (!base64Audio) {
            await sqlite.runAsync(
              "UPDATE voice_commands_queue SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?",
              ["التسجيل الصوتي فارغ", now, item.id]
            );
            anyChanged = true;
            continue;
          }

          const { transcript, parsed } = await parseArabicVoiceCommand(
            base64Audio,
            "audio/mp4"
          );

          if (parsed.error) {
            if (isNetworkLikeError(parsed.error)) {
              offline = true;
              break;
            }
            await sqlite.runAsync(
              "UPDATE voice_commands_queue SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?",
              [parsed.error, now, item.id]
            );
            anyChanged = true;
            continue;
          }

          const finalTranscript = (transcript || parsed.description || "").trim();
          await sqlite.runAsync(
            `UPDATE voice_commands_queue
             SET status = 'ready', transcript = ?, parsed_json = ?, audio_uri = NULL, error_message = NULL, updated_at = ?
             WHERE id = ?`,
            [finalTranscript, JSON.stringify(parsed), now, item.id]
          );
          await FileSystem.deleteAsync(item.audio_uri, { idempotent: true }).catch(() => {});
          analyzedCount += 1;
          anyChanged = true;
        } else if (item.raw_text) {
          const parsed = await parseArabicCommand(item.raw_text);
          if (parsed.error) {
            if (isNetworkLikeError(parsed.error)) {
              offline = true;
              break;
            }
            await sqlite.runAsync(
              "UPDATE voice_commands_queue SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?",
              [parsed.error, now, item.id]
            );
            anyChanged = true;
            continue;
          }
          await sqlite.runAsync(
            `UPDATE voice_commands_queue
             SET status = 'ready', transcript = ?, parsed_json = ?, error_message = NULL, updated_at = ?
             WHERE id = ?`,
            [item.raw_text, JSON.stringify(parsed), now, item.id]
          );
          analyzedCount += 1;
          anyChanged = true;
        }
      } catch (err: any) {
        if (isNetworkLikeError(err)) {
          // نبقي الحالة pending والملف الصوتي محفوظاً لإعادة المحاولة تلقائياً فور عودة الإنترنت
          offline = true;
          break;
        }
        const msg = String(err?.message || err || "تعذر تحليل الأمر الصوتي");
        const cleanMsg =
          msg.includes("مفتاح") || msg.includes("API_KEY_INVALID")
            ? "مفتاح Gemini API غير مضبوط أو غير صالح — تحقق منه في الإعدادات."
            : msg;
        await sqlite.runAsync(
          "UPDATE voice_commands_queue SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?",
          [cleanMsg, now, item.id]
        );
        anyChanged = true;
      }
    }
  } finally {
    isQueueProcessing = false;
    if (anyChanged) notifyVoiceQueueChanged();
  }

  return { analyzedCount, offline, counts: await getPendingVoiceCounts() };
}
