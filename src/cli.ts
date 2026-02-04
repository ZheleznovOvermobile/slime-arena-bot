#!/usr/bin/env node
/**
 * Точка входа: запуск бота в режиме headless (Colyseus) или browser (Playwright).
 * Использование: node dist/cli.js [--mode headless|browser] [--name "Nick"] [--index N]
 * node dist/cli.js --claim-only — сохранение результата через браузер.
 * node dist/cli.js --leaderboard — получить лидерборд с сервера (META_URL), сохранить в <dataRoot>/leaderboard.json.
 */

import fs from "node:fs";
import path from "node:path";
import { loadConfig, getDataArtifactsDir } from "./config.js";
import { runHeadless } from "./runner/headless.js";
import { getOrCreatePersistedName } from "./botNamesPersist.js";
import { claimResultViaBrowser } from "./runner/claimViaBrowser.js";
import { getLeaderboard } from "./meta/client.js";

function parseArgs(): {
  mode?: "headless" | "browser" | "watch";
  botName?: string;
  claimOnly?: boolean;
  leaderboard?: boolean;
  watchPlayerName?: string;
} {
  const args = process.argv.slice(2);
  const out: {
    mode?: "headless" | "browser" | "watch";
    botName?: string;
    claimOnly?: boolean;
    leaderboard?: boolean;
    watchPlayerName?: string;
  } = {};
  if (args.includes("--claim-only")) out.claimOnly = true;
  if (args.includes("--leaderboard")) out.leaderboard = true;
  const watchIdx = args.indexOf("--watch");
  if (watchIdx >= 0) {
    out.mode = "watch";
    out.watchPlayerName = args[watchIdx + 1]?.trim() || process.env.WATCH_PLAYER_NAME || "Player";
  }
  const modeIdx = args.indexOf("--mode");
  if (modeIdx >= 0 && args[modeIdx + 1]) {
    const m = args[modeIdx + 1];
    if (m === "headless" || m === "browser" || m === "watch") out.mode = m;
  }
  const nameIdx = args.indexOf("--name");
  if (nameIdx >= 0 && args[nameIdx + 1]) {
    out.botName = args[nameIdx + 1].trim();
  }
  const indexIdx = args.indexOf("--index");
  if (indexIdx >= 0 && args[indexIdx + 1] != null && out.botName == null) {
    const n = parseInt(args[indexIdx + 1], 10);
    if (Number.isInteger(n)) out.botName = getOrCreatePersistedName(n);
  }
  return out;
}

async function main(): Promise<void> {
  const overrides = parseArgs();
  const config = loadConfig(overrides);

  if (overrides.claimOnly) {
    console.log("Slime Arena Bot — сохранение результата через браузер:", config.gameUrl);
    const ok = await claimResultViaBrowser(config.gameUrl);
    process.exit(ok ? 0 : 1);
  }

  if (overrides.leaderboard) {
    const list = await getLeaderboard(config.metaUrl);
    if (list == null || list.length === 0) {
      console.error("Лидерборд с сервера получить не удалось (META_URL:", config.metaUrl, ")");
      process.exit(1);
    }
    const outPath = path.join(getDataArtifactsDir(), "leaderboard.json");
    try {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, JSON.stringify(list, null, 2), "utf8");
      console.error("Сохранено в", outPath);
    } catch (e) {
      console.error(e);
    }
    console.log(JSON.stringify(list, null, 2));
    process.exit(0);
  }

  console.log("Slime Arena Bot — mode:", config.mode, "name:", config.botName);

  if (config.mode === "browser") {
    const { runBrowser } = await import("./runner/browser.js");
    await runBrowser(config);
  } else if (config.mode === "watch") {
    if (overrides.watchPlayerName) process.env.WATCH_PLAYER_NAME = overrides.watchPlayerName;
    const { runWatchPlayer } = await import("./runner/watchPlayer.js");
    await runWatchPlayer(config);
  } else {
    await runHeadless(config);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
