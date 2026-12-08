// Панель «Автобросков» (кнопка расширения в левом верхнем углу Owlbear): персонажи, монстры, журнал.
// В бою панель не нужна: атаки, заклинания и проверки — в меню по правому клику на токене (menu.js).
import OBR from "../vendor/obr-sdk.js";
import * as E from "./engine.js";
import { isLssExport, lssCharacters, lssToSheet } from "./lss.js";
import { searchSpells, spellToAction } from "./spells.js";
import * as S from "./shared.js";

// ───────────────────────── DOM-помощник ─────────────────────────
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || (v === false && !(k in el))) continue;
    if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}

// ───────────────────────── состояние ─────────────────────────
const TAB_KEY = "qf-panel-tab";
// Мастер хранит много листов (персонажи, монстры), игрок — только своего персонажа.
// Ключи разные: один и тот же браузер может вести одну игру и играть в другой.
const libKey = () => (ui.me.role === "GM" ? "qf-library" : "qf-my-character");
const ui = {
  me: { id: "", name: "", role: "PLAYER" },
  sceneReady: false,
  itemsById: new Map(),
  combatants: new Map(),
  selection: [],
  tab: S.store.get(TAB_KEY, "pcs"),
  log: [],
  view: null, // { kind: "edit", name, text } | { kind: "spells", name, q }
  lss: null, // персонажи из загруженного файла LSS
  msg: null, // { text, ok }
  confirmDel: null,
  monster: { name: "Гоблин", ac: 15, hp: 7, attack: 4, damage: "1d6+2 рубящий" },
};
const isGM = () => ui.me.role === "GM";

function setItems(items) {
  ui.itemsById = new Map(items.map((i) => [i.id, i]));
  ui.combatants = new Map();
  for (const it of items) {
    const c = S.toCombatant(it);
    if (c) ui.combatants.set(it.id, c);
  }
}

const selectedTokens = () => ui.selection.filter((id) => S.isToken(ui.itemsById.get(id)));
const mine = (c) => isGM() || c.owner === ui.me.id;
const flash = (text, ok = true) => (ui.msg = { text, ok });

// ───────────────────────── библиотека листов ─────────────────────────
// Хранится в браузере: персонажи игрока и монстры мастера. На карте лист живёт в самом токене.
const library = () => S.store.get(libKey(), {});
const saveLibrary = (lib) => S.store.set(libKey(), lib);
const parsed = (raw) => S.sheetOf(raw);
const typeOf = (raw) => parsed(raw).sheet?.type || (String(raw?.type || "").toLowerCase() === "npc" ? "npc" : "pc");

/** Токены на карте с листом этого имени (которыми вы управляете). */
function tokensOf(name) {
  return [...ui.combatants.values()].filter((c) => c.item.metadata[S.K.sheet]?.name === name && mine(c));
}

/** Сохранить лист в библиотеку и обновить его на всех ваших токенах (ХП и ячейки сохраняются). */
async function putSheet(raw, oldName = raw.name) {
  const lib = library();
  if (oldName !== raw.name) delete lib[oldName];
  lib[raw.name] = raw;
  saveLibrary(lib);
  const { sheet } = parsed(raw);
  const tokens = tokensOf(oldName);
  if (sheet && tokens.length) {
    const patches = {};
    // Максимум хитов и КД из листа — в Stat Bubbles; текущие хиты не трогаем.
    for (const c of tokens) patches[c.id] = { [S.K.sheet]: raw, [S.K.state]: E.freshState(sheet, c.state), [S.SB]: { "max health": sheet.hp, "armor class": sheet.ac } };
    await S.writeMeta(patches, ui.me);
  }
  return tokens.length;
}

/** Листы с карты, которых нет в библиотеке этого браузера (другой компьютер, чужая привязка). */
function adoptFromMap() {
  const lib = library();
  let added = 0;
  for (const c of ui.combatants.values()) {
    const raw = c.item.metadata[S.K.sheet];
    if (!raw?.name || lib[raw.name] || !mine(c)) continue;
    if (!isGM() && (c.sheet?.type === "npc" || myCharacter())) continue; // у игрока — только свой персонаж
    lib[raw.name] = raw;
    saveLibrary(lib);
    added++;
  }
}

/** Персонаж игрока — один на браузер. */
function myCharacter() {
  const lib = library();
  const name = Object.keys(lib).find((n) => typeOf(lib[n]) === "pc");
  return name ? { name, raw: lib[name] } : null;
}

/** Игрок выбрал персонажа: он заменяет прежнего (заклинания, добавленные вручную, переносим). */
function setMine(raw) {
  const prev = library()[raw.name];
  saveLibrary({});
  putSheet(withOldSpells(raw, prev));
}

/** Заклинания, добавленные из справочника, не теряются при повторной загрузке из LSS. */
function withOldSpells(raw, prev) {
  if (!prev?.actions) return raw;
  const names = new Set((raw.actions || []).map((a) => a.name.toLowerCase()));
  const extra = prev.actions.filter((a) => (a.spell || a.level >= 1) && !names.has(a.name.toLowerCase()));
  return extra.length ? { ...raw, actions: [...(raw.actions || []), ...extra] } : raw;
}

async function bind(raw) {
  const { sheet, error } = parsed(raw);
  if (!sheet) return flash(error, false);
  const ids = selectedTokens();
  if (!ids.length) return flash("Выделите на карте токен, к которому привязать лист.", false);
  const patches = {};
  if (!isGM()) {
    // Игрок ставит только своего персонажа и только на один свободный (или свой) токен.
    if (sheet.type === "npc") return flash("Монстров на карту ставит мастер.", false);
    if (ids.length > 1) return flash("Выделите один токен — своего персонажа.", false);
    const prev = ui.combatants.get(ids[0]);
    if (prev?.sheet && prev.owner !== ui.me.id) return flash(`Этот токен уже занят: «${prev.name}». Выделите свой токен.`, false);
    // С прежнего токена персонаж снимается — у игрока он на карте один.
    for (const c of ui.combatants.values())
      if (c.owner === ui.me.id && c.id !== ids[0]) patches[c.id] = S.unbindPatch();
  }
  ids.forEach((id, i) => {
    const prev = ui.combatants.get(id);
    const keep = prev?.sheet?.name === sheet.name ? prev.state : null;
    patches[id] = S.bindPatch({
      raw,
      sheet,
      state: E.freshState(sheet, keep),
      item: ui.itemsById.get(id),
      owner: prev?.owner && keep ? prev.owner : ui.me.id,
      name: ids.length > 1 ? `${sheet.name} ${i + 1}` : sheet.name,
    });
  });
  await S.writeMeta(patches, ui.me);
  if (sheet.type === "pc" || !isGM()) S.store.set(S.actorKey(), ids[0]);
  const n = ids.length;
  const word = n % 10 === 1 && n % 100 !== 11 ? "токен" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? "токена" : "токенов";
  flash(`«${sheet.name}» на карте: ${n} ${word}. Правый клик по цели — атаки и заклинания.`);
}

async function unbind(name) {
  const patches = {};
  for (const c of tokensOf(name)) patches[c.id] = S.unbindPatch();
  await S.writeMeta(patches, ui.me);
  flash(`«${name}» убран с токенов`);
}

/** Отдых для токенов этого персонажа: короткий — умения «до короткого отдыха», долгий — всё. */
async function rest(name, kind) {
  const tokens = tokensOf(name).filter((c) => c.sheet);
  for (const c of tokens) {
    const state = kind === "short" ? E.shortRestState(c.sheet, c.state) : E.restState(c.sheet);
    const title = kind === "short" ? "короткий отдых: умения «до короткого отдыха» восстановлены" : "долгий отдых: хиты, ячейки и умения восстановлены";
    await S.commitResult({ entry: { id: E.uid(), ts: Date.now(), actor: c.name, actorId: c.id, title, icon: kind === "short" ? "☕" : "🌙", lines: [], warns: [] }, states: { [c.id]: state } }, ui.me);
  }
  flash(kind === "short" ? `«${name}»: короткий отдых` : `«${name}»: долгий отдых — хиты и ячейки восстановлены`);
}

function removeFromLibrary(name) {
  const lib = library();
  delete lib[name];
  saveLibrary(lib);
  ui.confirmDel = null;
}

// ───────────────────────── загрузка файлов ─────────────────────────
async function loadFile(file, expect) {
  let json;
  try {
    json = JSON.parse(await file.text());
  } catch (e) {
    flash(`Файл не похож на JSON: ${e.message}`, false);
    return render();
  }
  if (isLssExport(json)) {
    ui.lss = lssCharacters(json);
    ui.tab = "pcs";
    if (ui.lss.length === 1) addLss(ui.lss[0]);
  } else if (!isGM()) {
    const raw = Array.isArray(json) ? json[0] : json;
    const { sheet, error } = parsed(raw);
    if (!sheet) flash(error, false);
    else if (sheet.type === "npc") flash("Это лист монстра — монстров добавляет мастер.", false);
    else {
      setMine(raw);
      flash(`Ваш персонаж: «${sheet.name}». Выделите свой токен и нажмите «На мой токен».`);
    }
  } else {
    const list = Array.isArray(json) ? json : [json];
    let n = 0;
    for (const raw of list) {
      const { sheet, error } = parsed(raw);
      if (!sheet) {
        flash(`${raw?.name || "Лист"}: ${error}`, false);
        continue;
      }
      await putSheet(raw);
      n++;
    }
    if (n) flash(`Добавлено листов: ${n}`);
    if (n && expect) ui.tab = expect;
  }
  render();
}

function addLss(c) {
  const { sheet, warnings } = lssToSheet(c.data, c.spellIds);
  if (isGM()) {
    putSheet(withOldSpells(sheet, library()[sheet.name]));
    flash([`«${sheet.name}» добавлен.`, ...warnings].join(" "), !warnings.length);
  } else {
    setMine(sheet);
    ui.lss = null;
    flash([`Ваш персонаж: «${sheet.name}». Выделите свой токен и нажмите «На мой токен».`, ...warnings].join(" "), !warnings.length);
  }
}

async function addExample(file) {
  try {
    const raw = await (await fetch(new URL(`../examples/${file}`, import.meta.url))).json();
    await putSheet(raw);
    flash(`«${raw.name}» добавлен в список`);
  } catch (e) {
    flash(`Не удалось загрузить пример: ${e.message}`, false);
  }
  render();
}

// ───────────────────────── мастеру ─────────────────────────
/** Бросок инициативы — прямо в Initiative Tracker (и в журнал). */
async function rollInitiative() {
  const sel = selectedTokens().map((id) => ui.combatants.get(id)).filter((c) => c?.sheet);
  const list = sel.length ? sel : [...ui.combatants.values()].filter((c) => c.sheet && (c.sheet.type === "pc" || c.state.hp.cur > 0));
  if (!list.length) return OBR.notification.show("На сцене нет токенов с листами", "WARNING");
  const order = E.rollInitiative(list);
  const patches = {};
  for (const o of order) {
    const prev = ui.itemsById.get(o.id)?.metadata?.[S.INIT];
    patches[o.id] = { [S.INIT]: { count: String(o.init), active: prev?.active === true } };
  }
  await S.writeMeta(patches, ui.me);
  await S.publish(E.initiativeEntry(ui.me.name, order), ui.me);
  flash(`Инициатива брошена для ${order.length} — смотрите Initiative Tracker`);
}

async function groupSave(ability, dc) {
  const targets = selectedTokens().map((id) => ui.combatants.get(id) || S.bareTarget(ui.itemsById.get(id)));
  if (!targets.length) return OBR.notification.show("Выделите токены на карте", "WARNING");
  await S.commitResult(E.performGroupSave({ by: ui.me.name, targets, ability, dc }), ui.me);
}

// ───────────────────────── отрисовка ─────────────────────────
const root = () => document.getElementById("app");

function render() {
  const r = root();
  if (!ui.sceneReady) return r.replaceChildren(h("div", { class: "empty" }, "Откройте сцену, чтобы начать."));
  if (ui.view?.kind === "edit") return r.replaceChildren(viewEditor());
  if (ui.view?.kind === "spells") return r.replaceChildren(viewSpells());
  const tabs = isGM()
    ? [
        ["pcs", "Персонажи"],
        ["monsters", "Монстры"],
        ["log", "Журнал"],
      ]
    : [
        ["pcs", "Мой персонаж"],
        ["log", "Журнал"],
      ];
  if (!tabs.some(([id]) => id === ui.tab)) ui.tab = "pcs";
  r.replaceChildren(
    ...[
    h(
      "nav",
      { id: "tabs" },
      tabs.map(([id, label]) =>
        h("button", { class: `tab ${ui.tab === id ? "active" : ""}`, onclick: () => ((ui.tab = id), (ui.msg = null), S.store.set(TAB_KEY, id), render()) }, label),
      ),
    ),
    ui.msg ? h("div", { class: `flash ${ui.msg.ok ? "ok" : "bad"}` }, ui.msg.text, h("button", { class: "x", onclick: () => ((ui.msg = null), render()) }, "×")) : null,
    { pcs: isGM() ? viewPcs : viewMine, monsters: viewMonsters, log: viewLog }[ui.tab]?.() || viewPcs(),
    ].filter(Boolean),
  );
}

function selHint() {
  const n = selectedTokens().length;
  if (!isGM()) return h("p", { class: "hint" }, n === 1 ? "Токен выделен." : "Выделите на карте свой токен и нажмите «На мой токен».");
  return h("p", { class: "hint" }, n ? `Выделено на карте: ${n}` : "Выделите токен на карте, чтобы привязать к нему лист.");
}

function card(name, raw) {
  const { sheet, error } = parsed(raw);
  const onMap = tokensOf(name);
  const n = selectedTokens().length;
  const spells = sheet ? sheet.actions.filter((a) => a.spell).length : 0;
  const lssN = sheet?.lssSpells?.length || 0;
  const meta = sheet
    ? [
        sheet.type === "pc" && (sheet.cls || sheet.level) ? [sheet.cls, sheet.level ? (sheet.cls ? sheet.level : `${sheet.level} ур.`) : ""].filter(Boolean).join(" ") : null,
        `КД ${sheet.ac}`,
        `ХП ${sheet.hp}`,
        sheet.type === "pc" ? `заклинаний ${spells}${lssN && !spells ? ` (в LSS ${lssN})` : ""}` : `действий ${sheet.actions.length}`,
      ].filter(Boolean).join(" · ")
    : null;
  const del = ui.confirmDel === name;
  return h(
    "div",
    { class: "card" },
    h("div", { class: "top" }, h("span", { class: "nm" }, sheet?.type === "npc" ? "👹 " : "🧝 ", name), onMap.length ? h("span", { class: "onmap" }, `на карте: ${onMap.length}`) : null),
    meta ? h("div", { class: "meta" }, meta) : h("div", { class: "err" }, error),
    h(
      "div",
      { class: "btns" },
      isGM()
        ? h("button", { class: "mini primary", disabled: !n || !sheet, title: n ? "" : "сначала выделите токен на карте", onclick: async () => (await bind(raw), render()) }, n > 1 ? `На выделенные (${n})` : "На выделенный")
        : h("button", { class: "mini primary", disabled: n !== 1 || !sheet, title: n === 1 ? "" : "выделите на карте один токен — своего персонажа", onclick: async () => (await bind(raw), render()) }, "На мой токен"),
      sheet?.type === "pc" ? h("button", { class: "mini", onclick: () => ((ui.view = { kind: "spells", name, q: "" }), render()) }, "Заклинания") : null,
      h("button", { class: "mini", onclick: () => ((ui.view = { kind: "edit", name, text: JSON.stringify(raw, null, 2) }), render()) }, "JSON"),
      onMap.length ? h("button", { class: "mini", onclick: async () => (await unbind(name), render()) }, "снять с карты") : null,
      isGM()
        ? h(
            "button",
            { class: `mini ${del ? "danger" : ""}`, title: "удалить из списка", onclick: () => (del ? removeFromLibrary(name) : (ui.confirmDel = name), render()) },
            del ? "точно удалить?" : "🗑",
          )
        : null,
    ),
    onMap.length && sheet?.type === "pc"
      ? h(
          "div",
          { class: "btns rest" },
          h("span", { class: "hint" }, "Отдых:"),
          h("button", { class: "mini", onclick: async () => (await rest(name, "short"), render()) }, "☕ короткий"),
          h("button", { class: "mini", onclick: async () => (await rest(name, "long"), render()) }, "🌙 долгий"),
        )
      : null,
  );
}

function listOf(type) {
  const lib = library();
  return Object.keys(lib)
    .filter((n) => typeOf(lib[n]) === type)
    .sort((a, b) => a.localeCompare(b, "ru"))
    .map((n) => card(n, lib[n]));
}

function fileButton(label, expect) {
  return h("label", { class: "filebtn" }, label, h("input", { type: "file", accept: ".json,application/json", onchange: (e) => e.target.files[0] && loadFile(e.target.files[0], expect) }));
}

function viewPcs() {
  const cards = listOf("pc");
  const lss = ui.lss
    ? h(
        "div",
        { class: "picker" },
        h("div", { class: "row" }, h("b", { class: "grow" }, `В файле персонажей: ${ui.lss.length}`), h("button", { class: "mini", onclick: () => ((ui.lss = null), render()) }, "скрыть")),
        h(
          "div",
          { class: "picks" },
          ui.lss.map((c) =>
            h("button", { class: "mini", onclick: () => (addLss(c), render()) }, c.name, h("small", {}, ` ${c.cls} ${c.level ?? ""}`)),
          ),
        ),
        h("small", { class: "hint" }, "Нажмите на персонажа — он появится в списке ниже."),
      )
    : null;
  return h(
    "div",
    {},
    h("div", { class: "toolbar" }, fileButton("📂 Загрузить из Long Story Short", "pcs")),
    lss,
    selHint(),
    cards.length ? cards : h("div", { class: "empty" }, "Персонажей пока нет. Экспортируйте персонажа из LSS в JSON и загрузите файл."),
  );
}

/** Игрок: один свой персонаж. */
function viewMine() {
  const mineNow = myCharacter();
  const picker = ui.lss
    ? h(
        "div",
        { class: "picker" },
        h("div", { class: "row" }, h("b", { class: "grow" }, "Кто ваш персонаж?"), mineNow ? h("button", { class: "mini", onclick: () => ((ui.lss = null), render()) }, "отмена") : null),
        h("div", { class: "picks" }, ui.lss.map((c) => h("button", { class: "mini", onclick: () => (addLss(c), render()) }, c.name, h("small", {}, ` ${c.cls} ${c.level ?? ""}`)))),
      )
    : null;
  if (!mineNow)
    return h(
      "div",
      {},
      picker ||
        h(
          "div",
          { class: "empty" },
          h("p", {}, "Загрузите своего персонажа: в Long Story Short экспортируйте его в JSON."),
          fileButton("📂 Загрузить из Long Story Short", "pcs"),
        ),
    );
  return h(
    "div",
    {},
    picker,
    selHint(),
    card(mineNow.name, mineNow.raw),
    picker ? null : h("div", { class: "toolbar" }, fileButton("📂 Другой персонаж / обновить из LSS", "pcs")),
  );
}

function viewMonsters() {
  const m = ui.monster;
  const inp = (key, w, type = "text") =>
    h("input", { style: `width:${w}`, type, value: String(m[key]), title: key, oninput: (e) => (m[key] = type === "number" ? parseInt(e.target.value, 10) || 0 : e.target.value) });
  const cards = listOf("npc");
  let ability = "dex";
  let dc = 13;
  return h(
    "div",
    {},
    h(
      "details",
      { class: "quick", open: !cards.length },
      h("summary", {}, "Быстрый монстр"),
      h("div", { class: "row wrap" }, inp("name", "120px"), "КД", inp("ac", "48px", "number"), "ХП", inp("hp", "54px", "number")),
      h("div", { class: "row wrap" }, "атака +", inp("attack", "44px", "number"), "урон", inp("damage", "130px")),
      h(
        "button",
        {
          class: "mini primary",
          onclick: async () => {
            await putSheet({ name: m.name, type: "npc", ac: m.ac, hp: m.hp, actions: [{ name: "Атака", attack: m.attack, damage: m.damage }] });
            flash(`«${m.name}» добавлен в список`);
            render();
          },
        },
        "Добавить в список",
      ),
    ),
    h(
      "div",
      { class: "toolbar" },
      fileButton("📂 Загрузить JSON", "monsters"),
      h("span", { class: "hint" }, "примеры:"),
      [
        ["goblin.json", "Гоблин"],
        ["brown-bear.json", "Медведь"],
        ["young-red-dragon.json", "Дракон"],
      ].map(([f, label]) => h("button", { class: "mini", onclick: () => addExample(f) }, label)),
    ),
    selHint(),
    cards.length ? cards : h("div", { class: "empty" }, "Монстров пока нет."),
    isGM()
      ? h(
          "section",
          { class: "gm" },
          h("h3", {}, "Мастеру"),
          h("div", { class: "row" }, h("button", { class: "mini", onclick: async () => (await rollInitiative(), render()) }, "🎲 Инициатива"), h("small", { class: "hint" }, "для выделенных или всех с листами — значения попадут в Initiative Tracker")),
          h(
            "div",
            { class: "row" },
            "Спасбросок",
            h("select", { onchange: (e) => (ability = e.target.value) }, E.ABILITIES.map((ab) => h("option", { value: ab, selected: ab === ability }, E.ABILITY_RU_FULL[ab]))),
            "СЛ",
            h("input", { class: "num", type: "number", value: String(dc), oninput: (e) => (dc = parseInt(e.target.value, 10) || 10) }),
            h("button", { class: "mini", onclick: () => groupSave(ability, dc) }, "выделенным"),
          ),
        )
      : null,
  );
}

function entryCard(e) {
  const lines = E.entryText(e, isGM());
  return h(
    "div",
    { class: "entry" },
    h(
      "div",
      { class: "eh" },
      h("span", {}, `${e.icon} `, e.actor ? h("b", {}, e.actor) : null, e.actor ? " — " : "", e.title),
      h("small", {}, new Date(e.ts).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })),
    ),
    e.lines.map((l, i) => h("div", { class: `ln ${l.head ? "head" : ""}` }, lines[i], l.detail ? h("small", { class: "dice" }, ` ${l.detail}`) : null)),
    e.warns?.length ? h("div", { class: "warns" }, e.warns.join(" · ")) : null,
  );
}

function viewLog() {
  const notify = S.store.get(S.NOTIFY_KEY, true);
  return h(
    "div",
    {},
    h(
      "div",
      { class: "row" },
      h("label", { class: "rider grow" }, h("input", { type: "checkbox", checked: notify, onchange: (e) => S.store.set(S.NOTIFY_KEY, e.target.checked) }), " всплывающие уведомления"),
      h("button", { class: "mini", onclick: () => ((ui.log = []), S.store.set(S.logKey(), []), render()) }, "очистить"),
    ),
    ui.log.length ? ui.log.map(entryCard) : h("p", { class: "hint" }, "Пока пусто. Здесь появятся все броски всех игроков."),
  );
}

// ── редактор JSON ──
function viewEditor() {
  const v = ui.view;
  const status = h("div", { class: "okmsg" });
  const check = () => {
    try {
      const s = E.parseSheet(v.text);
      status.className = "okmsg";
      status.textContent = `✓ ${s.name}: КД ${s.ac}, ХП ${s.hp}, действий ${s.actions.length}${s.spellDC ? `, СЛ заклинаний ${s.spellDC}` : ""}`;
      return true;
    } catch (e) {
      status.className = "err";
      status.textContent = e.message;
      return false;
    }
  };
  const ta = h("textarea", { spellcheck: false, value: v.text, oninput: (e) => ((v.text = e.target.value), check()) });
  check();
  return h(
    "div",
    { class: "view" },
    h("div", { class: "row" }, h("button", { class: "mini", onclick: () => ((ui.view = null), render()) }, "← назад"), h("b", { class: "grow" }, `Лист: ${v.name}`)),
    ta,
    status,
    h(
      "div",
      { class: "row" },
      h(
        "button",
        {
          class: "primary",
          onclick: async () => {
            if (!check()) return;
            const raw = JSON.parse(v.text);
            const n = await putSheet(raw, v.name);
            flash(`«${raw.name}» сохранён${n ? `, обновлён на карте (${n})` : ""}`);
            ui.view = null;
            render();
          },
        },
        "Сохранить",
      ),
      h("small", { class: "hint" }, "Формат листа — в README, раздел «Формат листа (JSON)»."),
    ),
  );
}

// ── заклинания персонажа ──
function viewSpells() {
  const v = ui.view;
  const raw = library()[v.name];
  if (!raw) {
    ui.view = null;
    return h("div");
  }
  const { sheet } = parsed(raw);
  const have = (raw.actions || []).filter((a) => a.spell || a.level >= 1);
  const haveNames = new Set(have.map((a) => a.name.toLowerCase()));
  const update = async (actions) => {
    const next = { ...raw, actions };
    await putSheet(next);
    render();
  };
  const listBox = h("div", { class: "spells" });
  const fill = () =>
    listBox.replaceChildren(
      ...searchSpells(v.q).map((sp) =>
        h(
          "div",
          { class: "spell" },
          h("span", {}, sp.name, h("small", {}, ` ${sp.level ? sp.level + " круг" : "заговор"}${sp.concentration ? " · конц." : ""}`)),
          haveNames.has(sp.name.toLowerCase())
            ? h("small", { class: "hint" }, "есть")
            : h("button", { class: "mini", onclick: () => update([...(raw.actions || []), spellToAction(sp, sheet)]) }, "+"),
        ),
      ),
    );
  fill();
  const lssN = sheet?.lssSpells?.length || 0;
  return h(
    "div",
    { class: "view" },
    h("div", { class: "row" }, h("button", { class: "mini", onclick: () => ((ui.view = null), render()) }, "← назад"), h("b", { class: "grow" }, `Заклинания: ${v.name}`)),
    lssN && !have.length
      ? h("p", { class: "hint" }, `В LSS у персонажа заклинаний: ${lssN}, но LSS отдаёт в экспорт только их номера. Добавьте нужные из справочника ниже.`)
      : null,
    h("h3", {}, `У персонажа (${have.length})`),
    have.length
      ? h(
          "div",
          { class: "spells mine" },
          have
            .slice()
            .sort((a, b) => (a.level || 0) - (b.level || 0) || a.name.localeCompare(b.name, "ru"))
            .map((a) =>
              h(
                "div",
                { class: "spell" },
                h("span", {}, a.name, h("small", {}, ` ${a.level ? a.level + " круг" : "заговор"}`)),
                h("button", { class: "mini", title: "убрать", onclick: () => update((raw.actions || []).filter((x) => x !== a)) }, "×"),
              ),
            ),
        )
      : h("p", { class: "hint" }, "Пока ни одного."),
    h("h3", {}, "Справочник"),
    h("input", { class: "search", placeholder: "поиск: огненный, fireball…", value: v.q, oninput: (e) => ((v.q = e.target.value), fill()) }),
    listBox,
  );
}

// ───────────────────────── запуск ─────────────────────────
function addLog(entry) {
  if (!entry?.id || ui.log.some((e) => e.id === entry.id)) return;
  ui.log.unshift(entry);
  ui.log.length = Math.min(ui.log.length, S.LOG_MAX);
  if (ui.tab === "log" && !ui.view) render();
}

// Перерисовываем от событий карты только когда это не сбивает ввод (редактор, поиск, поля монстра).
function softRender() {
  const a = document.activeElement;
  if (ui.view?.kind === "edit" || (document.hasFocus() && a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
  render();
}

if (!OBR.isAvailable) {
  document.getElementById("app").replaceChildren(
    h("div", { class: "empty" }, h("h2", {}, "Автоброски 5e"), h("p", {}, "Это расширение для Owlbear Rodeo. Как подключить — в README: раздел «Подключение».")),
  );
} else {
  OBR.onReady(async () => {
    ui.me = { id: OBR.player.id, name: await OBR.player.getName(), role: await OBR.player.getRole() };
    ui.log = S.store.get(S.logKey(), []);
    S.applyTheme(await OBR.theme.getTheme());
    OBR.theme.onChange(S.applyTheme);
    OBR.broadcast.onMessage(S.CH_LOG, ({ data }) => addLog(data));
    ui.selection = (await OBR.player.getSelection()) || [];
    OBR.player.onChange((p) => {
      ui.selection = p.selection || [];
      ui.me.role = p.role;
      ui.me.name = p.name;
      softRender();
    });
    const onScene = async (ready) => {
      ui.sceneReady = ready;
      if (ready) {
        setItems(await OBR.scene.items.getItems());
        adoptFromMap();
      }
      render();
    };
    OBR.scene.onReadyChange(onScene);
    OBR.scene.items.onChange((items) => {
      setItems(items);
      softRender();
    });
    await onScene(await OBR.scene.isReady());
  });
}
