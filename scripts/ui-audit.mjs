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
  // окно результатов перекрывает токены под собой — перед правым кликом закрываем его
  await page.evaluate(() => window.__OBR_MOCK__.popover.close("dnd-autoroll/toast"));
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("qf-toast-alive")).forEach((k) => localStorage.setItem(k, "0")));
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

async function popover(page, name) {
  await wait(500);
  const el = await page.$('#map .popover[data-id="dnd-autoroll/toast"]');
  if (!el) return issues.push(`${name}: окно результатов не открылось`);
  const r = await el.evaluate((e) => e.getBoundingClientRect().toJSON());
  await page.screenshot({ path: join(OUT, `${name}.png`), clip: { x: r.x - 12, y: r.y - 12, width: r.width + 24, height: r.height + 24 } });
  // и вся «карта» — видно, где окно результатов относительно окна по ПКМ
  const mapBox = await page.$eval("#map", (e) => e.getBoundingClientRect().toJSON());
  await page.screenshot({ path: join(OUT, `${name}-map.png`), clip: { x: mapBox.x, y: mapBox.y, width: mapBox.width, height: Math.min(mapBox.height + 300, 1000 - mapBox.y) } });
  const frame = page.frames().find((f) => f.url().includes("toast-preview"));
  for (const p of await frame.evaluate(layoutCheck, "#toasts")) issues.push(`${name}: ${p}`);
  // окно по ПКМ в Owlbear рисуется поверх — окно результатов не должно с ним пересекаться
  const ctx = await page.$eval("#ctx", (e) => (e.style.display === "none" ? null : e.getBoundingClientRect().toJSON()));
  if (ctx && r.x < ctx.x + ctx.width && ctx.x < r.x + r.width && r.y < ctx.y + ctx.height && ctx.y < r.y + r.height)
    issues.push(`${name}: окно результатов под окном по ПКМ`);
  const gap = await frame.evaluate(() => innerHeight - document.getElementById("toasts").getBoundingClientRect().height);
  if (Math.abs(gap) > 6) issues.push(`${name}: высота окна не по карточкам (${Math.round(gap)}px)`);
  shots.push(name);
}

const SAMPLE = [
  { id: "s1", actor: "Лютнист", who: ["Лютнист", "Гоблин 1"], title: "Огненный снаряд", icon: "✨", lines: [{ pub: "Гоблин 1: КРИТ! (20+5) — попал · 14 урона (огонь) — повержен ☠", detail: "d20[20]+5 · 2d10[7,7]", open: true }], warns: [] },
  {
    id: "s2", actor: "Молодой красный дракон", who: ["Молодой красный дракон", "Лютнист", "Тень"], title: "Огненное дыхание", icon: "✨",
    lines: [
      { pub: "спасбросок ЛОВ, СЛ 17 · урон 52 огонь (½ при успехе)", detail: "16d6[3,4,2,6,5,1,3,4,2,6,3,2,4,1,5,1]", open: true },
      { pub: "Лютнист: 19 (15+4) — успех · 26 урона (огонь)", open: true },
      { pub: "Тень: 9 (5+4) — ПРОВАЛ · 52 урона (огонь) — без сознания!", open: true },
    ],
    warns: ["осталось использований: 0/1"],
  },
  { id: "s3", actor: "Лютнист", who: ["Лютнист", "Тень"], title: "Лечение ран", icon: "💚", lines: [{ pub: "Тень: +8 ХП — приходит в себя", detail: "1d8[5]+3", open: true }], warns: ["ячейка 1 ур.: осталось 2"] },
];

const bindCard = async (page, name) => {
  await page.$$eval("#app .card:not(.add)", (cards, n) => cards.find((c) => c.querySelector(".nm")?.textContent.includes(n)).querySelector("button.primary").click(), name);
  await wait(400);
};
const cardButton = async (page, name, label) => {
  await page.$$eval(
    "#app .card:not(.add)",
    (cards, [n, l]) => [...cards.find((c) => c.querySelector(".nm")?.textContent.includes(n)).querySelectorAll("button")].find((b) => b.textContent.includes(l)).click(),
    [name, label],
  );
  await wait(400);
};
const whoText = (frame) => frame.$eval(".who", (e) => (e.tagName === "SELECT" ? e.options[e.selectedIndex]?.textContent || "" : e.textContent));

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
  // у игрока два листа (например, персонаж и фамильяр)
  await click(pl, ".picks button", "Лютнист");
  await click(pl, ".picks button", "Тень");
  await panel(pl, "p02b-player-picker-picked");
  await click(pl, ".picker button", "готово");
  await panel(pl, "p03-player-cards-offmap");
  let f = await menuOn(pl, "gob1");
  await menu(pl, f, "m01-player-menu-not-on-map");

  // Мастер: персонажи игроков, монстры, мастерские броски
  await gm.bringToFront();
  await gm.reload();
  await wait(600);
  await panel(gm, "g01-gm-pcs-nothing-selected");
  await select(gm, ["hero"]);
  await panel(gm, "g02-gm-pcs-token-selected");
  await bindCard(gm, "Лютнист");
  await select(gm, ["ally"]);
  await bindCard(gm, "Тень");
  await panel(gm, "g03-gm-pcs-bound");
  // после перезагрузки персонаж игрока не должен появиться второй раз в «Своих листах»
  await gm.reload();
  await wait(700);
  const copies = await gm.$$eval("#app .card .nm", (els) => els.filter((e) => e.textContent.includes("Лютнист")).length);
  if (copies !== 1) issues.push(`g03: персонаж игрока показан ${copies} раз(а) вместо одного`);
  await click(gm, ".tab", "Монстры");
  await gm.$eval("details.quick", (d) => (d.open = true));
  await panel(gm, "g04-gm-monsters-empty");
  await click(gm, "#app button", "Гоблин");
  await click(gm, "#app button", "Дракон");
  await select(gm, ["gob1", "gob2"]);
  await panel(gm, "g05-gm-monsters-list");
  await bindCard(gm, "Гоблин");
  await select(gm, ["boss"]);
  await bindCard(gm, "дракон");
  await wait(700); // «последний выбранный монстр» засчитывается через 0,9 с
  await select(gm, []);
  await click(gm, "#app button", "🎲 Бросить за монстров");
  await panel(gm, "g06-gm-monsters-bound");
  await click(gm, ".tab", "Журнал");
  await panel(gm, "g07-gm-log");
  // мастер последним выделял дракона — он и атакует, без выбора в списке
  f = await menuOn(gm, "hero");
  const gmWho = await whoText(f);
  if (!gmWho.includes("дракон")) issues.push(`m03: мастер выделял дракона, а атакует «${gmWho.trim()}»`);
  await menu(gm, f, "m03-gm-menu-dragon");
  // вкладка способностей (дыхание дракона) и выбранное преимущество — зелёный d20
  await click(f, ".tab[data-tab=abilities]", "");
  await click(f, ".seg.die.adv", "");
  const abil = await f.$$eval("button.act-row .nm", (els) => els.map((e) => e.textContent));
  if (!abil.includes("Огненное дыхание") || abil.includes("Укус")) issues.push(`m03c: на вкладке способностей ${JSON.stringify(abil)}`);
  if (!(await f.$(".seg.die.adv.on"))) issues.push("m03c: преимущество не выбралось");
  await menu(gm, f, "m03c-gm-menu-abilities-adv");
  await click(f, ".seg.die.adv", "");
  await click(f, ".tab[data-tab=weapons]", "");

  // Паладин мастера: ячейки 1-го уровня потрачены — уровень кары виден неактивным с остатком 0
  await gm.evaluate(() => {
    const st = JSON.parse(localStorage.getItem("mock-obr-state"));
    const pal = { name: "Сэр Тест", type: "pc", level: 5, ac: 18, hp: 44, str: 16, slots: { 1: 4, 2: 2 },
      riders: [{ name: "Божественная кара", damage: "2d8 излучение", level: 1, perLevel: "1d8", maxLevel: 4 }],
      actions: [{ name: "Длинный меч", attack: 6, damage: "1d8+3 рубящий" }] };
    st.items.push({ ...structuredClone(st.items.find((i) => i.id === "gob3")), id: "pal", name: "Paladin", position: { x: 820, y: 440 },
      metadata: { "dnd-autoroll/sheet": pal, "dnd-autoroll/owner": "gm-1", "dnd-autoroll/name": "Сэр Тест",
        "dnd-autoroll/state": { hp: { cur: 44, max: 44, temp: 0 }, slots: { 1: 4 }, uses: {}, conc: null, death: { s: 0, f: 0 } } } });
    localStorage.setItem("mock-obr-state", JSON.stringify(st));
    localStorage.setItem("qf-actor-mock-room-gm-1", JSON.stringify("pal"));
    window.dispatchEvent(new StorageEvent("storage", { key: "mock-obr-state" }));
  });
  await wait(400);
  f = await menuOn(gm, "gob1");
  const chips = await f.$$eval("#menu .chip-btn", (bs) => bs.map((b) => [b.textContent.trim(), b.disabled]));
  if (!chips.some(([t, d]) => t.startsWith("1 ур.") && d) || !chips.some(([t, d]) => t.startsWith("2 ур.") && !d))
    issues.push(`m03b: кара — ожидались «1 ур.» неактивной и «2 ур.» доступной, а есть ${JSON.stringify(chips)}`);
  // «☠ нежить/исчадие +1d8» — неактивна, пока не выбран уровень кары; после выбора — включается
  if (!(await f.$eval("#menu .chip-btn.extra", (b) => b.disabled))) issues.push("m03b: «по нежити» доступна без выбранного уровня кары");
  await click(f, "#menu .chip-btn", "2 ур.");
  await click(f, "#menu .chip-btn", "☠");
  if (!(await f.$("#menu .chip-btn.extra.on"))) issues.push("m03b: «по нежити» не включилась после выбора уровня");
  await menu(gm, f, "m03b-gm-menu-smite-levels");

  // окно по ПКМ мастера закрыто — дальше он просто смотрит (см. проверку после t01)
  await gm.evaluate(() => document.getElementById("map").dispatchEvent(new MouseEvent("click", { bubbles: true })));
  // Игрок: персонаж на карте, заклинания, JSON, окно атаки, журнал
  await pl.bringToFront();
  await wait(600);
  await panel(pl, "p04-player-card-onmap");
  await click(pl, "#app .card button", "Заклинания");
  await panel(pl, "p05-player-spells-empty");
  for (const q of ["Лечение ран", "Благословение", "Псевдожизнь", "Огненный снаряд", "Палящий луч", "Защита от энергии"]) {
    await pl.$eval("#app input.search", (el, v) => ((el.value = v), el.dispatchEvent(new Event("input"))), q);
    await wait(120);
    await pl.$$eval("#app .spell", (rows, v) => rows.find((r) => r.textContent.replace("▸", "").startsWith(v))?.querySelector("button.add")?.click(), q);
    await wait(300);
  }
  await pl.$eval("#app input.search", (el) => ((el.value = ""), el.dispatchEvent(new Event("input"))));
  await panel(pl, "p06-player-spells");
  // развернуть заклинание в списке персонажа — полная карточка с описанием
  await click(pl, "#app .spells.mine .sname", "▸Огненный снаряд");
  if (!(await pl.$("#app .spell-open .spell-card .sc-text"))) issues.push("p06b: развёрнутое заклинание без описания");
  await panel(pl, "p06b-player-spell-open");
  await click(pl, "#app .spells.mine .sname", "▸Огненный снаряд");
  await click(pl, "#app button", "← назад");
  // способности: список и форма новой способности (спасбросок с уроном и расходом ресурса)
  await click(pl, "#app .card button", "Способности");
  await panel(pl, "p09-player-abilities");
  await click(pl, "#app button", "+ Способность");
  await pl.$$eval("#app .ab-form select", (ss) => {
    const t = ss.find((s) => [...s.options].some((o) => o.value === "save"));
    t.value = "save";
    t.dispatchEvent(new Event("change"));
  });
  await wait(300);
  await panel(pl, "p10-player-ability-form");
  await click(pl, "#app .ab-form button", "Отмена");
  await click(pl, "#app button", "← назад");
  await click(pl, "#app .card button", "JSON");
  await panel(pl, "p07-player-json");
  await click(pl, "#app button", "← назад");
  f = await menuOn(pl, "gob1");
  await menu(pl, f, "m04-player-menu-weapons");
  // окно результатов над картой: настоящая атака, потом стопка из трёх разных результатов
  await click(f, "button.act-row", "Рапира");
  await popover(pl, "t01-result-attack");
  // у остальных (здесь — мастер без открытого окна по ПКМ) результат той же атаки — в правом углу
  await gm.bringToFront();
  await wait(600);
  const gmToast = await gm.evaluate(() => {
    const p = document.querySelector('#map .popover[data-id="dnd-autoroll/toast"]');
    const m = document.getElementById("map").getBoundingClientRect();
    return p ? { right: m.right - p.getBoundingClientRect().right, left: p.getBoundingClientRect().left - m.left } : null;
  });
  if (!gmToast || gmToast.right > 40) issues.push(`t01: у мастера результат атаки игрока не справа (${JSON.stringify(gmToast)})`);
  await gm.screenshot({ path: join(OUT, "t01-gm-observer-map.png"), clip: await gm.$eval("#map", (e) => e.getBoundingClientRect().toJSON()) });
  await pl.bringToFront();
  await wait(300);
  await pl.evaluate((list) => {
    for (const e of list) window.__OBR_MOCK__.broadcast.sendMessage("dnd-autoroll/log", { ...e, ts: Date.now() }, { destination: "LOCAL" });
  }, SAMPLE);
  await popover(pl, "t02-result-stack");
  await click(f, ".tab[data-tab=spells]", "");
  await menu(pl, f, "m05-player-menu-spells");
  await click(f, "button.act-row", "Благословение");
  await menu(pl, f, "m06-player-menu-concentration");
  // эффект на цели: значок в окне атаки (у игрока-заклинателя — с ×) и в карточке у мастера
  await wait(500);
  const fxChips = await f.$$eval("#menu .fx-chip", (cs) => cs.map((c) => ({ t: c.textContent, x: !!c.querySelector(".fx-btn") })));
  if (!fxChips.some((c) => c.t.includes("Благословение"))) issues.push(`m06c: на цели нет значка «Благословение» (${JSON.stringify(fxChips)})`);
  else if (!fxChips.find((c) => c.t.includes("Благословение")).x) issues.push("m06c: заклинатель не может снять свой эффект (нет ×)");
  await menu(pl, f, "m06c-player-menu-effect");
  // заклинание с выбором: нажатие раскрывает варианты, вариант — сотворяет
  await click(f, "button.act-row", "Защита от энергии");
  const opts = await f.$$eval("#menu .choose-row .chip-btn", (bs) => bs.map((b) => b.textContent));
  if (!opts.includes("огонь")) issues.push(`m06d: у «Защиты от энергии» нет вариантов (${JSON.stringify(opts)})`);
  await menu(pl, f, "m06d-player-menu-choose");
  await click(f, "#menu .choose-row .chip-btn", "огонь");
  await wait(700);
  const afterChoose = await f.$$eval("#menu .fx-chip", (cs) => cs.map((c) => c.textContent));
  if (!afterChoose.some((t) => t.includes("Защита от энергии: огонь"))) issues.push(`m06d: выбранный вариант не наложен (${JSON.stringify(afterChoose)})`);
  await gm.bringToFront();
  await wait(500);
  await click(gm, ".tab", "Монстры");
  await wait(300);
  // новая концентрация барда («Защита от энергии») сняла «Благословение» — у мастера только новый эффект
  const gmFx = await gm.$$eval("#app .fx-chip", (cs) => cs.map((c) => c.textContent));
  if (!gmFx.some((t) => t.includes("Защита от энергии"))) issues.push(`g08: у мастера в карточке нет эффекта «Защита от энергии» (${JSON.stringify(gmFx)})`);
  if (gmFx.some((t) => t.includes("Благословение"))) issues.push("g08: «Благословение» осталось после смены концентрации");
  await panel(gm, "g08-gm-effects");
  // мастер против — снимает
  await gm.$$eval("#app .fx-chip", (cs) => cs.find((c) => c.textContent.includes("Защита от энергии"))?.querySelector(".fx-btn")?.click());
  await wait(900);
  if ((await gm.$$eval("#app .fx-chip", (cs) => cs.map((c) => c.textContent))).some((t) => t.includes("Защита от энергии"))) issues.push("g08: эффект не снялся у мастера");
  await click(gm, ".tab", "Персонажи");
  await pl.bringToFront();
  await wait(400);
  // наведение на заклинание — карточка с описанием в нижнем углу, не под окном по ПКМ
  await pl.evaluate(() => window.__OBR_MOCK__.popover.close("dnd-autoroll/toast"));
  await f.$$eval("button.act-row", (bs) => bs.find((b) => b.textContent.startsWith("Огненный снаряд")).dispatchEvent(new MouseEvent("mouseenter")));
  await wait(1200);
  const sc = await pl.evaluate(() => {
    const p = document.querySelector('#map .popover[data-id="dnd-autoroll/spell"]');
    if (!p) return null;
    const r = p.getBoundingClientRect(), c = document.getElementById("ctx").getBoundingClientRect(), m = document.getElementById("map").getBoundingClientRect();
    const overlap = r.x < c.x + c.width && c.x < r.x + r.width && r.y < c.y + c.height && c.y < r.y + r.height;
    const gapX = r.x >= c.x + c.width ? r.x - (c.x + c.width) : c.x - (r.x + r.width); // расстояние по горизонтали
    const sideBySide = r.y < c.y + c.height && c.y < r.y + r.height; // стоят рядом, а не выше/ниже
    return { overlap, gapX, sideBySide, inMap: r.top >= m.top - 1 && r.bottom <= m.bottom + 1, rect: r.toJSON() };
  });
  if (!sc) issues.push("s01: карточка заклинания не открылась при наведении");
  else {
    if (sc.overlap) issues.push("s01: карточка заклинания под окном по ПКМ");
    if (!sc.sideBySide || sc.gapX > 80) issues.push(`s01: карточка не рядом с окном по ПКМ (зазор ${Math.round(sc.gapX)}px)`);
    if (!sc.inMap) issues.push("s01: карточка вылезает за экран");
    const sf = pl.frames().find((x) => x.url().includes("spell-preview"));
    const txt = await sf.$eval(".spell-card", (e) => e.innerText);
    if (!/Огненный снаряд/.test(txt) || !/огнём|урона/.test(txt)) issues.push("s01: в карточке нет описания «Огненного снаряда»");
    for (const p of await sf.evaluate(layoutCheck, "#spell")) issues.push(`s01: ${p}`);
    const mapBox = await pl.$eval("#map", (e) => e.getBoundingClientRect().toJSON());
    await pl.screenshot({ path: join(OUT, "s01-spell-card-hover-map.png"), clip: mapBox });
    await pl.screenshot({ path: join(OUT, "s01-spell-card.png"), clip: { x: sc.rect.x - 8, y: sc.rect.y - 8, width: sc.rect.width + 16, height: sc.rect.height + 16 } });
    shots.push("s01-spell-card-hover-map", "s01-spell-card");
    // длинное описание прокручивается колёсиком и не обрезается окном
    const scr = await sf.$eval(".spell-card", (e) => ({ sh: e.scrollHeight, ch: e.clientHeight, bottom: e.getBoundingClientRect().bottom, vh: innerHeight }));
    if (scr.bottom > scr.vh + 1) issues.push(`s01: карточка выше своего окна (${Math.round(scr.bottom)} > ${scr.vh}) — низ обрезан`);
    if (scr.sh > scr.ch + 2) {
      await pl.mouse.move(sc.rect.x + sc.rect.width / 2, sc.rect.y + sc.rect.height / 2);
      await pl.mouse.wheel({ deltaY: 300 });
      await wait(300);
      if (!((await sf.$eval(".spell-card", (e) => e.scrollTop)) > 0)) issues.push("s01: длинное описание не прокручивается колёсиком");
      await sf.$eval(".spell-card", (e) => (e.scrollTop = 0));
    }
    // другое заклинание — карточка переключается; вкладка атак — закрывается
    await f.$$eval("button.act-row", (bs) => bs.find((b) => b.textContent.startsWith("Лечение ран")).dispatchEvent(new MouseEvent("mouseenter")));
    await wait(900);
    const txt2 = await sf.$eval(".spell-card", (e) => e.innerText).catch(() => "");
    if (!/Лечение ран/.test(txt2)) issues.push("s01: карточка не переключилась на «Лечение ран»");
  }
  // ячейки вручную: − тратит ячейку 1 круга, + возвращает
  const dots = () => f.$$eval("#menu .lvl .dots", (ds) => ds.map((d) => d.textContent));
  const before = await dots();
  await click(f, "#menu .slot-btn[aria-label='потратить ячейку 1 круга']", "");
  await wait(500);
  const mid = await dots();
  await menu(pl, f, "m06b-player-menu-slot-spent");
  await click(f, "#menu .slot-btn[aria-label='вернуть ячейку 1 круга']", "");
  await wait(500);
  const after = await dots();
  if ((mid[0].match(/●/g) || []).length !== (before[0].match(/●/g) || []).length - 1) issues.push(`m06b: «−» не потратил ячейку (${before[0]} → ${mid[0]})`);
  if (after[0] !== before[0]) issues.push(`m06b: «+» не вернул ячейку (${mid[0]} → ${after[0]})`);
  await click(f, ".tab[data-tab=weapons]", "");
  await wait(400);
  if (await pl.$('#map .popover[data-id="dnd-autoroll/spell"]')) issues.push("s01: карточка заклинания не закрылась на вкладке атак");

  // Несколько листов: атакует последний выделенный на карте свой токен
  await pl.evaluate(() => window.__OBR_MOCK__.popover.close("dnd-autoroll/toast"));
  await pl.click(".tok[data-id=ally]");
  await wait(1300);
  f = await menuOn(pl, "gob1");
  const w1 = await whoText(f);
  if (!w1.includes("Тень")) issues.push(`m07: игрок выделил Тень, а атакует «${w1.trim()}»`);
  await menu(pl, f, "m07-player-menu-last-selected");
  // добавка выбирается ДО удара: промах (кубик 1) — выбор остаётся; попадание (20) — срабатывает и сбрасывается
  await click(f, "#menu .chip-btn", "Скрытая атака");
  await menu(pl, f, "m07b-player-menu-rider-armed");
  await f.evaluate(() => (Math.random = () => 0));
  await click(f, "button.act-row", "Рапира");
  if (!(await f.$("#menu .chip-btn.on"))) issues.push("m07b: после промаха выбор «Скрытой атаки» сбросился");
  await f.evaluate(() => (Math.random = () => 0.999));
  await click(f, "button.act-row", "Рапира");
  if (await f.$("#menu .chip-btn.on")) issues.push("m07b: добавка сработала, а выбор не сбросился");
  await popover(pl, "t03-result-rider");
  // Шаблон AoE Shapes (игрок положил его на гоблинов 1 и 2): «◬ по шаблону» — цели все внутри
  await pl.evaluate(() => {
    const st = JSON.parse(localStorage.getItem("mock-obr-state"));
    st.items.push({
      id: "aoe1", type: "PATH", name: "AoE Area", layer: "DRAWING", visible: true, locked: false, createdUserId: "pl-1",
      lastModified: new Date().toISOString(), zIndex: 5, position: { x: 480, y: 40 }, rotation: 0, scale: { x: 1, y: 1 },
      metadata: { createdBy: "uk.co.davidsev.owlbear-aoe2" }, commands: [[0, 0, 0], [1, 200, 0], [1, 200, 320], [1, 0, 320], [5]],
    });
    localStorage.setItem("mock-obr-state", JSON.stringify(st));
    window.dispatchEvent(new StorageEvent("storage", { key: "mock-obr-state" }));
  });
  await wait(400);
  f = await menuOn(pl, "gob3");
  await click(f, "#menu .chip-btn", "◬ по шаблону");
  const aoeTgt = await f.$eval(".tgt", (e) => e.textContent);
  if (!aoeTgt.includes("Гоблин 1") || !aoeTgt.includes("Гоблин 2") || aoeTgt.includes("Goblin")) issues.push(`m07c: по шаблону цели «${aoeTgt}» (ожидались гоблины 1 и 2)`);
  await menu(pl, f, "m07c-player-menu-aoe");
  await click(f, "button.act-row", "Рапира");
  await popover(pl, "t04-result-aoe");
  await click(f, "#menu .chip-btn", "◬ по шаблону");

  // правый клик по своему другому листу — это цель, атакующий не меняется
  f = await menuOn(pl, "hero");
  const w2 = await whoText(f);
  const t2 = await f.$eval(".tgt", (e) => e.textContent);
  if (!w2.includes("Тень") || !t2.includes("Лютнист")) issues.push(`m08: атакует «${w2.trim()}», цель «${t2.trim()}» (ожидалось Тень → Лютнист)`);
  await menu(pl, f, "m08-player-menu-own-target");
  await wait(1200);
  f = await menuOn(pl, "gob1");
  if (!(await whoText(f)).includes("Тень")) issues.push("m08: правый клик по своему токену сменил атакующего");

  // Один лист на карте — списка «кто атакует» нет
  await gm.bringToFront();
  await click(gm, ".tab", "Персонажи");
  await cardButton(gm, "Тень", "снять с карты");
  await pl.bringToFront();
  await wait(600);
  f = await menuOn(pl, "gob1");
  if (!(await f.$("#menu .who-one"))) issues.push("m09: при одном листе на карте показан список «кто атакует»");
  await menu(pl, f, "m09-player-menu-one-sheet");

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
