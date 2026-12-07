// Скриншоты для README: проходит сценарии игрока и мастера в предпросмотре (tests/preview.html)
// настоящими кликами и сохраняет JPEG в docs/screenshots/.
//
//   npm run docs:screenshots            (нужен Google Chrome; путь можно задать в CHROME_PATH)
//
// Интерфейс расширения на скриншотах настоящий; «карта» вокруг — упрощённая заглушка Owlbear.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT = join(ROOT, "docs/screenshots");
const PORT = 5199;
const BASE = `http://localhost:${PORT}`;
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

// ───────── сервер ─────────
const server = spawn(process.execPath, [join(ROOT, "dev-server.mjs")], { env: { ...process.env, PORT: String(PORT) }, stdio: "pipe" });
await new Promise((resolve, reject) => {
  server.stdout.on("data", (d) => String(d).includes("localhost") && resolve());
  server.on("exit", (c) => reject(new Error(`dev-server завершился (${c})`)));
});

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  defaultViewport: { width: 1472, height: 830, deviceScaleFactor: 2 },
  args: ["--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"],
});

// Предсказуемые кубики: свой генератор + очередь «подставленных» значений (__rig).
const SEED = () => {
  let a = 20261208;
  const prng = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const q = [];
  window.__rig = (pairs) => {
    for (let i = 0; i < pairs.length; i += 2) q.push((pairs[i + 1] - 0.5) / pairs[i]);
  };
  Math.random = () => (q.length ? q.shift() : prng());
};

async function open(role) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(SEED);
  page.on("pageerror", (e) => console.error(`[${role}] ошибка страницы:`, e.message));
  await page.goto(`${BASE}/tests/preview.html?role=${role}`, { waitUntil: "networkidle0" });
  await sleep(400);
  return page;
}

// ───────── помощники ─────────
const shots = [];
// what: "panel" | "map" | "both" | CSS-селектор; crop: [x0, x1] — вырезать полосу карты по горизонтали
async function shot(page, name, what = "panel", crop = null) {
  await page.bringToFront();
  await sleep(450);
  const file = join(OUT, `${name}.jpg`);
  const opts = { path: file, type: "jpeg", quality: 86 };
  if (what === "panel") await (await page.$("#panel")).screenshot(opts);
  else if (what === "map" && crop) {
    const r = await (await page.$("#map")).boundingBox();
    await page.screenshot({ ...opts, clip: { x: r.x + crop[0], y: r.y, width: crop[1] - crop[0], height: r.height } });
  } else if (what === "map") await (await page.$("#map")).screenshot(opts);
  else if (what === "both") {
    const h = await page.evaluate(() => Math.max(document.getElementById("panel").getBoundingClientRect().bottom, document.getElementById("map").getBoundingClientRect().bottom) + 16);
    await page.screenshot({ ...opts, clip: { x: 0, y: 0, width: 1472, height: h } });
  }
  else await (await page.$(what)).screenshot(opts);
  shots.push(name);
  console.log("📸", name);
}

const clickText = (ctx, sel, text) =>
  ctx.evaluate(
    (sel, text) => {
      const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.trim().startsWith(text));
      if (!el) throw new Error(`не найдено: ${sel} «${text}»`);
      el.scrollIntoView({ block: "center" });
      el.click();
    },
    sel,
    text,
  );
const tab = async (page, name) => (await clickText(page, ".tab", name), sleep(150));
const scrollPanel = (page, sel) =>
  page.evaluate((sel) => {
    const app = document.getElementById("app");
    const el = sel ? document.querySelector(sel) : null;
    app.scrollTop = el ? el.offsetTop - 8 : 0;
  }, sel);

async function select(page, ids) {
  await page.bringToFront();
  await page.click(`.tok[data-id="${ids[0]}"]`);
  for (const id of ids.slice(1)) {
    await page.keyboard.down("Shift");
    await page.click(`.tok[data-id="${id}"]`);
    await page.keyboard.up("Shift");
  }
  await sleep(250);
}

async function rightClick(page, id) {
  await page.click(`.tok[data-id="${id}"]`, { button: "right" });
  await page.waitForFunction(() => document.querySelector("#ctx iframe")?.contentDocument?.querySelector("#menu .row"), { timeout: 5000 });
  await sleep(300);
  return (await page.$("#ctx iframe")).contentFrame();
}

async function menuAction(frame, name, rig) {
  if (rig) await frame.evaluate((r) => window.__rig(r), rig);
  await clickText(frame, "#menu button.act", name);
  await frame.waitForSelector("#menu .result", { timeout: 5000 });
  await sleep(500);
}

const closeMenu = (page) => page.evaluate(() => (document.getElementById("ctx").style.display = "none"));

async function pasteSheet(page, json) {
  await page.evaluate((text) => {
    const ta = document.querySelector("#content textarea");
    ta.value = text;
    ta.dispatchEvent(new Event("input"));
  }, json);
  await sleep(100);
}

async function addSpell(page, query, name) {
  await page.evaluate((q) => {
    const s = document.querySelector("input.search");
    s.value = q;
    s.dispatchEvent(new Event("input"));
  }, query);
  await sleep(80);
  await page.evaluate((name) => {
    const row = [...document.querySelectorAll(".spell")].find((r) => r.firstChild.firstChild.textContent === name);
    row.querySelector("button").click();
  }, name);
  await sleep(120);
}

// ───────── сценарий ─────────
try {
  // Чистая «комната»
  const gm = await open("gm");
  await gm.evaluate(() => localStorage.clear());
  await gm.reload({ waitUntil: "networkidle0" });
  await sleep(400);
  const pl = await open("player");

  // ── Игрок: подготовка персонажа ──
  await shot(pl, "01-player-start");
  await tab(pl, "Лист");
  await shot(pl, "02-sheet-tab");

  const input = await pl.$(".filebtn input");
  await input.uploadFile(join(ROOT, "tests/fixtures/lss-sample.json"));
  await pl.waitForSelector(".lss button");
  await sleep(200);
  await shot(pl, "03-lss-choose");

  await clickText(pl, ".lss button", "Лютнист");
  await sleep(200);
  await shot(pl, "04-lss-loaded");

  await addSpell(pl, "насмеш", "Злая насмешка");
  await addSpell(pl, "грома", "Волна грома");
  await addSpell(pl, "лечащ", "Лечащее слово");
  await pl.evaluate(() => {
    const s = document.querySelector("input.search");
    s.value = "грома";
    s.dispatchEvent(new Event("input"));
  });
  await scrollPanel(pl, "#spell-list");
  await shot(pl, "05-spells");

  await select(pl, ["hero"]);
  await scrollPanel(pl, "#bind-btn");
  await shot(pl, "06-bind-select", "both");
  await pl.click("#bind-btn");
  await sleep(700);
  await scrollPanel(pl, "#bind-btn");
  await shot(pl, "07-bound", "both");

  // второй персонаж игрока — плут (для «Скрытой атаки»)
  await pl.evaluate(() => (document.querySelector(".filebtn input").value = ""));
  await input.uploadFile(join(ROOT, "tests/fixtures/lss-sample.json"));
  await pl.waitForSelector(".lss button");
  await clickText(pl, ".lss button", "Тень");
  await select(pl, ["ally"]);
  await pl.click("#bind-btn");
  await sleep(600);

  await select(pl, ["hero"]);
  await pl.evaluate(() => {
    const s = document.querySelector(".actor-select");
    s.value = "hero";
    s.dispatchEvent(new Event("change"));
  });
  await tab(pl, "Действия");
  await pl.evaluate(async () => (await import("/tests/mock-obr.js")).default.player.deselect());
  await sleep(200);
  await shot(pl, "08-actions-tab");

  // ── Мастер: монстры ──
  await gm.bringToFront();
  await tab(gm, "Лист");
  await gm.evaluate(() => document.querySelector("details.monster").setAttribute("open", ""));
  await sleep(100);
  await shot(gm, "10-gm-quick-monster", "details.monster");
  await clickText(gm, "details.monster button", "→ в редактор");
  await select(gm, ["gob1", "gob2", "gob3"]);
  await gm.click("#bind-btn");
  await sleep(800);
  await scrollPanel(gm, "#bind-btn");
  await shot(gm, "11-gm-goblins-bound", "both");

  await pasteSheet(gm, readFileSync(join(ROOT, "examples/young-red-dragon.json"), "utf8"));
  await select(gm, ["boss"]);
  await gm.click("#bind-btn");
  await sleep(600);
  await gm.evaluate(async () => (await import("/tests/mock-obr.js")).default.player.deselect());

  // ── Игрок: бой ──
  await select(pl, ["gob1"]);
  let frame = await rightClick(pl, "gob1");
  await shot(pl, "20-menu-target", "map");
  await menuAction(frame, "Рапира", [20, 16, 8, 3]); // 16+4 — попал, 1d8=3 → 5 урона
  await shot(pl, "21-menu-attack-result", "map");
  await closeMenu(pl);

  await select(pl, ["gob2", "gob3"]);
  frame = await rightClick(pl, "gob3");
  await shot(pl, "22-menu-aoe-targets", "map", [380, 1000]);
  await menuAction(frame, "Волна грома", [8, 6, 8, 4, 20, 4, 20, 15]); // урон 10; Гоблин 2 провал, Гоблин 3 успех
  await shot(pl, "23-menu-aoe-result", "map", [380, 1000]);
  await closeMenu(pl);
  await shot(gm, "24-gm-sees-numbers", "map", [380, 1000]);

  await select(pl, ["gob3"]);
  frame = await rightClick(pl, "gob3");
  await frame.select("select.who", "ally");
  await sleep(250);
  await frame.evaluate(() => document.querySelector("#menu .rider input").click());
  await sleep(150);
  await shot(pl, "25-menu-sneak-attack", "map", [380, 1000]);
  await menuAction(frame, "Рапира", [20, 14, 8, 2, 6, 1, 6, 2, 6, 3]);
  await shot(pl, "26-menu-sneak-result", "map", [380, 1000]);
  await closeMenu(pl);

  // ── Мастер: ход монстра ──
  await select(gm, ["gob1", "hero"]);
  frame = await rightClick(gm, "hero");
  await frame.evaluate(() => [...document.querySelectorAll("#menu .seg")].find((b) => b.textContent === "Преим.").click());
  await sleep(150);
  await shot(gm, "30-gm-monster-turn", "map", [0, 620]);
  await menuAction(frame, "Атака", [20, 9, 20, 17, 6, 4]);
  await shot(gm, "31-gm-monster-attack", "map", [0, 620]);
  await closeMenu(gm);

  await select(gm, ["boss", "hero", "ally"]);
  frame = await rightClick(gm, "ally");
  const breath = Array.from({ length: 16 }, (_, i) => [6, [4, 2, 5, 3, 6, 1, 4, 3, 5, 2, 6, 4, 3, 5, 2, 4][i]]).flat();
  await menuAction(frame, "Огненное дыхание", [...breath, 20, 3, 20, 17]);
  await shot(gm, "32-gm-dragon-breath", "map");
  await closeMenu(gm);
  await shot(pl, "33-notifications", "#toasts");
  await shot(pl, "34-player-sees-statuses", "map", [380, 1000]);

  // ── Игрок: 0 ХП, журнал, проверки, редактирование ──
  await select(pl, ["hero"]);
  await pl.evaluate(async () => (await import("/tests/mock-obr.js")).default.player.deselect());
  await tab(pl, "Действия");
  await scrollPanel(pl, null);
  await shot(pl, "40-zero-hp", "#header");
  await tab(pl, "Журнал");
  await shot(pl, "41-journal");
  await tab(pl, "Проверки");
  await clickText(pl, ".skill", "Выступление");
  await sleep(300);
  await shot(pl, "42-checks");
  await tab(pl, "Лист");
  await shot(pl, "43-edit-current", "#content section:last-of-type");

  // ── Мастер: проверки и инициатива ──
  await gm.bringToFront();
  await gm.evaluate(async () => (await import("/tests/mock-obr.js")).default.player.deselect());
  await tab(gm, "Проверки");
  await gm.evaluate(() => {
    const s = document.querySelector(".gm select");
    s.value = "dex";
    s.dispatchEvent(new Event("change"));
  });
  await clickText(gm, ".gm button", "Инициатива для выделенных");
  await sleep(400);
  await scrollPanel(gm, ".gm");
  await shot(gm, "50-gm-checks");
  await tab(gm, "Журнал");
  await shot(gm, "51-gm-journal");

  console.log(`\nГотово: ${shots.length} скриншотов в docs/screenshots/`);
} finally {
  await browser.close();
  server.kill();
}
