/**
 * Хранение токена сервера по имени бота, чтобы сервер узнавал «того же игрока»
 * и накапливал зачёт в своей таблице (как залогиненный с одного браузера).
 */

import fs from "node:fs";
import path from "node:path";
import { getDataRoot } from "../config.js";

const DATA_DIR = path.join(getDataRoot(), "tokens");

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_\-\u0400-\u04FF]/g, "_").replace(/_+/g, "_") || "bot";
}

export function loadStoredToken(botName: string): string | null {
  try {
    const file = path.join(DATA_DIR, sanitizeFileName(botName) + ".txt");
    if (!fs.existsSync(file)) return null;
    const token = fs.readFileSync(file, "utf8").trim();
    return token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

export function saveStoredToken(botName: string, token: string): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const file = path.join(DATA_DIR, sanitizeFileName(botName) + ".txt");
    fs.writeFileSync(file, token.trim(), "utf8");
  } catch (err) {
    console.error("[tokenStorage] save failed:", err);
  }
}
