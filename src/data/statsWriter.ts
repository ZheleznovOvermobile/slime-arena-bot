/**
 * Клиент для отправки статистики в внешний writer-сервис.
 */

import type { StatsEntry } from "./statsDb.js";

const WRITER_URL = (process.env.STATS_WRITER_URL || "").trim();
const DEFAULT_TIMEOUT_MS = 2000;

export type StatsWriterPayload =
  | {
      type: "session_start";
      botName: string;
      sessionId: string | null;
      classId?: number;
      presetName?: string | null;
      colyseusSessionId?: string | null;
      /** Вариант A/B (control, treatment). */
      variant?: string | null;
    }
  | {
      type: "session_end";
      botName: string;
      sessionId: string | null;
      reason?: string;
      leaveCode?: number;
      finalPhase?: string | null;
      finalMass?: number | null;
      finalPlace?: number | null;
      variant?: string | null;
    }
  | {
      type: "max_mass";
      botName: string;
      sessionId: string | null;
      mass: number;
    }
  | {
      type: "stats";
      botName: string;
      sessionId: string | null;
      entry: StatsEntry;
    };

export function sendStatsToWriter(payload: StatsWriterPayload): void {
  if (!WRITER_URL) return;
  const timeoutMs = Number.parseInt(process.env.STATS_WRITER_TIMEOUT_MS || "", 10) || DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  void fetch(WRITER_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: controller.signal,
  })
    .catch((err) => {
      console.error("[statsWriter] send failed:", err);
    })
    .finally(() => {
      clearTimeout(timeoutId);
    });
}
