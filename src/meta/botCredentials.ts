/**
 * Хранение учётных данных бота (botId, secret) для API создания/авторизации ботов.
 * Файлы: <dataRoot>/bots/<имя_бота>.json с полями { botId, secret }.
 */

import fs from "node:fs";
import path from "node:path";
import { getDataRoot } from "../config.js";

const DATA_DIR = path.join(getDataRoot(), "bots");

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_\-\u0400-\u04FF]/g, "_").replace(/_+/g, "_") || "bot";
}

export interface BotCredentials {
  botId: string;
  secret: string;
}

export function loadBotCredentials(botName: string): BotCredentials | null {
  try {
    const file = path.join(DATA_DIR, sanitizeFileName(botName) + ".json");
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file, "utf8").trim();
    if (!raw) return null;
    const data = JSON.parse(raw) as { botId?: string; secret?: string };
    if (typeof data.botId === "string" && typeof data.secret === "string") {
      return { botId: data.botId, secret: data.secret };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveBotCredentials(botName: string, creds: BotCredentials): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const file = path.join(DATA_DIR, sanitizeFileName(botName) + ".json");
    fs.writeFileSync(
      file,
      JSON.stringify({ botId: creds.botId, secret: creds.secret }, null, 0),
      "utf8"
    );
  } catch (err) {
    console.error("[botCredentials] save failed:", err);
  }
}
