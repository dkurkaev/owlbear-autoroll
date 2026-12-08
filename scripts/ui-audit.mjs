// UI-аудит: снимает все экраны панели и окна по ПКМ — за мастера и за игрока — в размерах Owlbear
// (панель 420px, окно правого клика 255px) и проверяет вёрстку автоматически.
//
//   npm run ui:audit                → .cache/ui-audit/*.png и список замечаний (код выхода 1, если они есть)
//   CHROME_PATH=… npm run ui:audit  → другой путь к Chrome
//
// Это заглушка Owlbear (tests/mock-obr.js): она ловит вёрстку и логику, но не поведение настоящего Owlbear
// и соседних расширений. Финальная проверка — в живой комнате (см. .claude/skills/obr-ui/SKILL.md).
import { spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT = join(ROOT, ".cache/ui-audit");
const PORT = 5198;
const BASE = `http://localhost:${PORT}/tests/preview.html`;
const PERMS = "perms=CHARACTER_UPDATE,CHARACTER_OWNER_ONLY,CHARACTER_CREATE";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FIXTURE = join(ROOT, "tests/fixtures/lss-sample.json");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const server = spawn(process.execPath, [join(ROOT, "dev-server.mjs")], { env: { ...process.env, PORT: String(PORT) }, stdio: "pipe" });
await new Promise((resolve, reject) => {
  server.stdout.on("data", (d) => String(d).includes("localhost") && resolve());
  server.on("exit", (c) => reject(new Error(`dev-server завершился (${c})`)));
});
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
const issues = [];
const shots = [];

// ───────── проверки вёрстки (выполняются в странице) ─────────
function layoutCheck(rootSel) {
  const root = document.querySelector(rootSel);
  const out = [];
  if (!root) return ["нет корня " + rootSel];
  if (root.scrollWidth > root.clientWidth + 1) out.push(`горизонтальная прокрутка (${root.scrollWidth} > ${root.clientWidth})`);
  const visible = (e) => e.offsetParent !== null && getComputedStyle(e).visibility !== "hidden";
  for (const e of root.querySelectorAll("button, .tab, .seg, select, .nm, .tgt, .onmap, .offmap")) {
    if (!visible(e)) continue;
    const cs = getComputedStyle(e);
    if (cs.textOverflow === "ellipsis") continue; // обрезка задумана
    if (e.scrollWidth > e.clientWidth + 1) out.push(`текст не влезает: «${e.textContent.trim().slice(0, 40)}»`);
  }
  const r = root.getBoundingClientRect();
  for (const e of root.querySelectorAll("button, input, select, label, .card")) {
    if (!visible(e)) continue;
    const b = e.getBoundingClientRect();
    if (b.right > r.right + 1 || b.left < r.left - 1) out.push(`вылезает за край: «${(e.textContent || e.value || e.tagName).trim().slice(0, 40)}»`);
  }
  const serif = [...root.querySelectorAll("*")].filter((e) => visible(e) && /^(Times|serif)/i.test(getComputedStyle(e).fontFamily));
  if (serif.length) out.push(`шрифт с засечками у ${serif.length} элементов (${serif[0].tagName})`);
  return out;
}

function menuFitCheck() {
  const m = document.getElementById("menu");
  const body = m.querySelector(".body");
  const out = [];
  const used = m.getBoundingClientRect().height;
  if (innerHeight - used > 4) out.push(`пустое место внизу окна: ${Math.round(innerHeight - used)}px`);
  if (body && body.scrollHeight > body.clientHeight + 1 && innerHeight < 520) out.push(`содержимое обрезано: ${body.scrollHeight - body.clientHeight}px`);
  return out;
}

// ───────── помощники ─────────
async function open(role) {
  const page = await browser.newPage();
  page.on("pageerror", (e) => issues.push(`${role}: ошибка JS — ${e.message}`));
  page.on("console", (m) => m.type() === "error" && !/favicon|404/.test(m.text()) && issues.push(`${role}: console.error — ${m.text()}`));
  await page.setViewport({ width: 1500, height: 1000, deviceScaleFactor: 2 });
  await page.goto(`${BASE}?role=${role}&${PERMS}`);
  await wait(500);
  return page;
}
async function click(ctx, sel, text) {
  const ok = await ctx.$$eval(sel, (els, t) => {
    const el = els.find((e) => e.textContent.trim().startsWith(t));
    if (el && !el.disabled) el.click();
    return el ? (el.disabled ? "disabled" : "ok") : "none";
  }, text);
  if (ok !== "ok") throw new Error(`кнопка «${text}» (${sel}): ${ok === "none" ? "не найдена" : "неактивна"}`);
  await wait(400);
}
const select = async (page, ids) => (await page.evaluate((ids) => window.__OBR_MOCK__.player.select(ids), ids), wait(300));

async function panel(page, name) {
  await wait(250);
  const r = await page.$eval("#panel", (e) => e.getBoundingClientRect().toJSON());
  const contentH = await page.$eval("#app", (e) => e.scrollHeight);
  const h = Math.min(Math.max(r.height, contentH + 40), 1000);
  await page.screenshot({ path: join(OUT, `${name}.png`), clip: { x: r.x, y: r.y, width: r.width, height: Math.min(h, r.height) } });
  for (const p of await page.evaluate(layoutCheck, "#app")) issues.push(`${name}: ${p}`);
  shots.push(name);
}
async function menuOn(page, tokenId) {
  await page.click("#map", { offset: { x: 990, y: 550 } });
  await page.click(`.tok[data-id=${tokenId}]`, { button: "right" });
  await wait(1100);
  return page.frames().find((f) => f.url().includes("menu-preview"));
}
async function menu(page, frame, name) {
  await wait(450);
  const r = await page.$eval("#ctx", (e) => e.getBoundingClientRect().toJSON());
  await page.screenshot({ path: join(OUT, `${name}.png`), clip: r });
  for (const p of [...(await frame.evaluate(layoutCheck, "#menu")), ...(await frame.evaluate(menuFitCheck))]) issues.push(`${name}: ${p}`);
  shots.push(name);
}

// ───────── сценарий ─────────
try {
  const gm = await open("gm");
  await gm.evaluate(() => localStorage.clear());
  await gm.reload();
  await wait(500);
  const pl = await open("player");

  // Игрок: пусто → выбор из файла LSS → свой персонаж
  await panel(pl, "p01-player-empty");
  await (await pl.$("#app input[type=file]")).uploadFile(FIXTURE);
  await wait(500);
  await panel(pl, "p02-player-picker");
  await click(pl, ".picks button", "Лютнист");
  await panel(pl, "p03-player-card-offmap");
  let f = await menuOn(pl, "gob1");
  await menu(pl, f, "m01-player-menu-not-on-map");

  // Мастер: персонажи игроков, монстры, мастерские броски
  await gm.bringToFront();
  await gm.reload();
  await wait(600);
  await panel(gm, "g01-gm-pcs-nothing-selected");
  await select(gm, ["hero"]);
  await panel(gm, "g02-gm-pcs-token-selected");
  await click(gm, "#app .card button", "На выделенный");
  await panel(gm, "g03-gm-pcs-bound");
  await click(gm, ".tab", "Монстры");
  await gm.$eval("details.quick", (d) => (d.open = true));
  await panel(gm, "g04-gm-monsters-empty");
  await click(gm, "#app button", "Гоблин");
  await click(gm, "#app button", "Дракон");
  await select(gm, ["gob1", "gob2"]);
  await panel(gm, "g05-gm-monsters-list");
  const bindCard = (page, name) =>
    page.$$eval("#app .card:not(.add)", (cards, n) => cards.find((c) => c.querySelector(".nm")?.textContent.includes(n)).querySelector("button.primary").click(), name);
  await bindCard(gm, "Гоблин");
  await wait(400);
  await select(gm, ["boss"]);
  await bindCard(gm, "дракон");
  await wait(400);
  await select(gm, []);
  await click(gm, "#app button", "🎲 Бросить за монстров");
  await panel(gm, "g06-gm-monsters-bound");
  await click(gm, ".tab", "Журнал");
  await panel(gm, "g07-gm-log");
  f = await menuOn(gm, "hero");
  await menu(gm, f, "m02-gm-menu-no-attacker");
  const dragon = await f.$$eval(".who option", (os) => os.find((o) => o.textContent.includes("дракон"))?.value);
  if (dragon) {
    await f.select(".who", dragon);
    await menu(gm, f, "m03-gm-menu-dragon");
  } else issues.push("m03: дракона нет в списке «кто атакует»");

  // Игрок: персонаж на карте, заклинания, JSON, окно атаки, журнал
  await pl.bringToFront();
  await wait(600);
  await panel(pl, "p04-player-card-onmap");
  await click(pl, "#app .card button", "Заклинания");
  await panel(pl, "p05-player-spells-empty");
  for (const q of ["Лечение ран", "Благословение", "Ложная жизнь", "Огненный снаряд", "Палящий луч"]) {
    await pl.$eval("#app input.search", (el, v) => ((el.value = v), el.dispatchEvent(new Event("input"))), q);
    await wait(120);
    await pl.$$eval("#app .spell", (rows, v) => rows.find((r) => r.textContent.startsWith(v))?.querySelector("button")?.click(), q);
    await wait(300);
  }
  await pl.$eval("#app input.search", (el) => ((el.value = ""), el.dispatchEvent(new Event("input"))));
  await panel(pl, "p06-player-spells");
  await click(pl, "#app button", "← назад");
  await click(pl, "#app .card button", "JSON");
  await panel(pl, "p07-player-json");
  await click(pl, "#app button", "← назад");
  f = await menuOn(pl, "gob1");
  await menu(pl, f, "m04-player-menu-weapons");
  await click(f, ".tab", "Заклинания");
  await menu(pl, f, "m05-player-menu-spells");
  await click(f, "button.act", "Благословение");
  await menu(pl, f, "m06-player-menu-concentration");
  await click(f, ".tab", "Оружие");
  await click(pl, ".tab", "Журнал");
  await panel(pl, "p08-player-log");
} catch (e) {
  issues.push(`сценарий прервался: ${e.message}`);
} finally {
  await browser.close();
  server.kill();
}

console.log(`Снимки (${shots.length}): ${OUT}`);
for (const s of shots) console.log(`  ${s}.png`);
if (issues.length) {
  console.log(`\nЗамечания (${issues.length}):`);
  for (const i of issues) console.log(`  • ${i}`);
  process.exitCode = 1;
} else console.log("\nЗамечаний нет.");
