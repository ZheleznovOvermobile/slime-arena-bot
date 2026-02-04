/**
 * Режим браузера: Playwright открывает клиент игры, нажимает «Играть»,
 * вводит имя, выбирает класс, затем имитирует джойстик (движение мыши)
 * и клавиши 7/8/9 для способностей и талантов.
 * Состояние мира в этом режиме недоступно — используем простой паттерн движения.
 */

import { chromium, type Browser, type Page } from "playwright";
import type { BotConfig } from "../config.js";

const SELECTORS = {
  /** Кнопка старта (варианты для разных экранов) */
  playButton: 'button:has-text("Играть"), button:has-text("Быстрый старт"), a:has-text("Играть")',
  /** Поле имени */
  nameInput: 'input[type="text"], input[placeholder*="имя"], input[name="name"]',
  /** Класс (кнопки или карточки 0/1/2) */
  classOption: (index: number) => `button[data-class-id="${index}"], [data-class="${index}"], .class-${index}`,
} as const;

/** Джойстик: обычно внизу слева; base ~ (radius+24, height-radius-24), radius ~ 90 */
function getJoystickCenter(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(() => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const radius = 90;
    return { x: radius + 24, y: h - radius - 24 };
  });
}

/** Движение: от центра джойстика в направлении (moveX, moveY). */
async function moveJoystick(page: Page, moveX: number, moveY: number): Promise<void> {
  const { x: cx, y: cy } = await getJoystickCenter(page);
  const radius = 70;
  const x = cx + moveX * radius;
  const y = cy - moveY * radius; // экран Y вниз
  await page.mouse.move(x, y);
}

export async function runBrowser(config: BotConfig): Promise<void> {
  const browser: Browser = await chromium.launch({
    headless: false,
    args: ["--no-sandbox"],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    ignoreHTTPSErrors: true,
  });
  const page = await context.newPage();

  await page.goto(config.gameUrl, { waitUntil: "networkidle", timeout: 30_000 });
  console.log("[browser] Page loaded:", config.gameUrl);

  // Кнопка «Играть» / «Быстрый старт»
  const playBtn = page.locator(SELECTORS.playButton).first();
  await playBtn.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
  if (await playBtn.isVisible()) {
    await playBtn.click();
    await page.waitForTimeout(1500);
  }

  // Имя
  const nameInput = page.locator(SELECTORS.nameInput).first();
  if (await nameInput.isVisible()) {
    await nameInput.fill(config.botName);
    await page.waitForTimeout(500);
  }

  // Выбор класса (0=Hunter, 1=Warrior, 2=Collector) — клик по соответствующей кнопке/карточке
  const classSelectors = [SELECTORS.classOption(0), SELECTORS.classOption(1), SELECTORS.classOption(2)];
  const classBtn = page.locator(classSelectors[config.classId] ?? classSelectors[0]).first();
  if (await classBtn.isVisible()) {
    await classBtn.click();
    await page.waitForTimeout(500);
  }
  // Доп. кнопка «В бой» / «Играть» после выбора класса
  const startBtn = page.locator('button:has-text("В бой"), button:has-text("Играть")').first();
  if (await startBtn.isVisible()) {
    await startBtn.click();
    await page.waitForTimeout(2000);
  }

  // Игровой цикл: простой паттерн — движение по кругу + случайные способности
  const inputIntervalMs = config.inputIntervalMs;
  let angle = 0;
  const moveRadius = 0.8;

  const tick = async () => {
    angle += 0.08;
    const moveX = Math.cos(angle) * moveRadius;
    const moveY = Math.sin(angle) * moveRadius;
    await moveJoystick(page, moveX, moveY);

    // Раз в ~3 сек нажимаем 7, 8 или 9 (таланты/способности)
    if (Math.random() < 0.02) {
      const key = ["7", "8", "9"][Math.floor(Math.random() * 3)];
      await page.keyboard.press(key);
    }
  };

  setInterval(tick, inputIntervalMs);
  console.log("[browser] Bot is running. Close the browser window or press Ctrl+C to stop.");
}
