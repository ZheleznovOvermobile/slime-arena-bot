/**
 * Сохранение имени бота по индексу в файл, чтобы сессия узнавала его и накапливала результат.
 * Один файл на индекс: <dataRoot>/bot-name-0.txt, bot-name-1.txt, ...
 * Имя без суффикса — сервер различает ботов по guestToken.
 */

import fs from "node:fs";
import path from "node:path";
import { getDataRoot } from "./config.js";
import { HUMAN_LIKE_NAMES } from "./botNames.js";

const DATA_DIR = getDataRoot();
const NAME_FILE_PREFIX = "bot-name-";

/**
 * Возвращает постоянное имя для бота с данным индексом.
 * Если файл уже есть — читаем и возвращаем. Иначе берём имя из списка по индексу, сохраняем, возвращаем.
 */
export function getOrCreatePersistedName(index: number): string {
  const i = Math.max(0, Math.floor(index));
  const filePath = path.join(DATA_DIR, `${NAME_FILE_PREFIX}${i}.txt`);
  try {
    if (fs.existsSync(filePath)) {
      const name = fs.readFileSync(filePath, "utf8").trim();
      if (name.length > 0) return name;
    }
  } catch {
    // ignore read error
  }
  const name = HUMAN_LIKE_NAMES[i % HUMAN_LIKE_NAMES.length];
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(filePath, name, "utf8");
  } catch (err) {
    console.error("[botNamesPersist] write failed:", filePath, err);
  }
  return name;
}
