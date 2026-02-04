/**
 * Сохранение результата через UI: открыть игру → главная → лидерборд → кнопка «Сохранить прогресс».
 * Вызывается после фазы Results (из headless или вручную), т.к. API claim может быть недоступен.
 * Playwright подгружается только при вызове (требует Node 18+), чтобы headless работал на Node 16.
 */

const TIMEOUT_MS = 25_000;
const STEP_DELAY_MS = 800;

/** Кнопка «На главную» / «В меню» (после результатов матча) */
const MAIN_BUTTON_SELECTORS = [
  'button:has-text("На главную")',
  'button:has-text("В меню")',
  'button:has-text("Главная")',
  'a:has-text("На главную")',
  '[data-action="main"], .btn-main',
].join(", ");

/** Открыть раздел лидерборда */
const LEADERBOARD_SELECTORS = [
  'button:has-text("Лидерборд")',
  'button:has-text("Таблица лидеров")',
  'a:has-text("Лидерборд")',
  'a:has-text("Таблица лидеров")',
  '[data-action="leaderboard"], .btn-leaderboard',
].join(", ");

/** Кнопка «Сохранить прогресс» */
const SAVE_PROGRESS_SELECTORS = [
  'button:has-text("Сохранить прогресс")',
  'button:has-text("Сохранить")',
  'a:has-text("Сохранить прогресс")',
  '[data-action="claim"], [data-action="saveProgress"], .btn-claim',
].join(", ");

/**
 * Открывает gameUrl в браузере, при необходимости переходит на главную,
 * открывает лидерборд и нажимает кнопку сохранения результата.
 * @returns true если кнопка «Сохранить прогресс» была нажата, иначе false
 */
export async function claimResultViaBrowser(gameUrl: string): Promise<boolean> {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox"],
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      ignoreHTTPSErrors: true,
    });
    const page = await context.newPage();

    await page.goto(gameUrl, { waitUntil: "domcontentloaded", timeout: TIMEOUT_MS });
    await page.waitForTimeout(STEP_DELAY_MS);

    // Если есть кнопка «На главную» — возможно мы на экране результатов, жмём
    const mainBtn = page.locator(MAIN_BUTTON_SELECTORS).first();
    if (await mainBtn.isVisible().catch(() => false)) {
      await mainBtn.click();
      await page.waitForTimeout(STEP_DELAY_MS);
    }

    // Открыть лидерборд
    const leaderboardBtn = page.locator(LEADERBOARD_SELECTORS).first();
    const lbVisible = await leaderboardBtn.isVisible().catch(() => false);
    if (lbVisible) {
      await leaderboardBtn.click();
      await page.waitForTimeout(STEP_DELAY_MS);
    }

    // Нажать «Сохранить прогресс»
    const saveBtn = page.locator(SAVE_PROGRESS_SELECTORS).first();
    const saveVisible = await saveBtn.isVisible().catch(() => false);
    if (saveVisible) {
      await saveBtn.click();
      await page.waitForTimeout(STEP_DELAY_MS);
      console.error("[claimViaBrowser] Нажата кнопка «Сохранить прогресс»");
      return true;
    }

    console.error("[claimViaBrowser] Кнопка «Сохранить прогресс» не найдена на странице");
    return false;
  } finally {
    await browser.close();
  }
}
