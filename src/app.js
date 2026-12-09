// Панель «Автобросков» (кнопка расширения в левом верхнем углу Owlbear): персонажи, монстры, журнал.
// В бою панель не нужна: атаки, заклинания и проверки — в меню по правому клику на токене (menu.js).
import OBR from "../vendor/obr-sdk.js";
import * as E from "./engine.js?v=1.9.0";
import { isLssExport, lssCharacters, lssToSheet } from "./lss.js?v=1.9.0";
import { searchSpells, spellById, spellOf, spellToAction } from "./spells.js?v=1.9.0";
import { spellCard } from "./spellcard.js?v=1.9.0";
import { liveEffects } from "./effects.js?v=1.9.0";
import { effectChips } from "./fxview.js?v=1.9.0";
import { renderEntry } from "./results.js?v=1.9.0";
import * as S from "./shared.js?v=1.9.0";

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
const libKey = () => (ui.me.role === "GM" ? "qf-library" : S.MY_CHAR_KEY);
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
  party: [], // игроки в комнате (мастеру — чтобы ставить их персонажей на карту)
  save: { ability: "dex", dc: 13 }, // групповой спасбросок монстров
  quick: { name: "Фамильяр", ac: 13, hp: 1, attack: 3, damage: "1d4 колющий" }, // быстрый лист игрока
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

/** Токены на карте с листом этого имени (которыми вы управляете; owner — чьи именно). */
// ───────── эффекты на токенах: мастер снимает любой (ошибочный или против), игрок — свои ─────────
const casterState = (id) => ui.combatants.get(id)?.state ?? undefined;
async function fxApply(make) {
  try {
    const r = make();
    if (r) await S.commitResult(r, ui.me);
  } catch (e) {
    flash(e.message, false);
  }
  render();
}
function fxRows(onMap) {
  return onMap
    .filter((c) => c.state)
    .map((c) =>
      effectChips(h, liveEffects(c.state, casterState), {
        label: onMap.length > 1 ? c.name : "эффекты",
        canRemove: (e) => isGM() || ui.combatants.get(e.byId)?.owner === ui.me.id,
        canRoll: () => isGM() || c.owner === ui.me.id,
        onRemove: (e) => fxApply(() => E.removeEffectBy({ by: ui.me.name, target: c, effectId: e.id })),
        onRoll: (e) => fxApply(() => E.performRepeatSave({ target: c, effectId: e.id })),
      }),
    )
    .filter(Boolean);
}

function tokensOf(name, owner = null) {
  return [...ui.combatants.values()].filter((c) => c.item.metadata[S.K.sheet]?.name === name && mine(c) && (!owner || c.owner === owner));
}

/** Сохранить лист в библиотеку и обновить его на всех ваших токенах (ХП и ячейки сохраняются). */
async function putSheet(raw, oldName = raw.name) {
  const lib = library();
  if (oldName !== raw.name) delete lib[oldName];
  lib[raw.name] = raw;
  saveLibrary(lib);
  publishMine();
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

/**
 * Свои листы с карты, которых нет в библиотеке этого браузера (например, другой компьютер).
 * Только свои: у мастера — токены, которые ставил он сам (монстры, свои персонажи); персонажи игроков
 * живут у игроков и в библиотеку мастера не копируются. У игрока — только свой персонаж.
 */
function adoptFromMap() {
  const lib = library();
  let added = 0;
  for (const c of ui.combatants.values()) {
    const raw = c.item.metadata[S.K.sheet];
    if (!raw?.name || lib[raw.name] || c.owner !== ui.me.id) continue;
    if (!isGM() && c.sheet?.type === "npc") continue;
    lib[raw.name] = raw;
    saveLibrary(lib);
    added++;
  }
}

/** Игрок: показать свои листы мастеру (метаданные игрока в Owlbear). */
function publishMine() {
  if (isGM()) return;
  OBR.player.setMetadata({ [S.PLAYER_CHARS]: myCharacters().map((c) => c.raw), [S.PLAYER_CHAR]: undefined }).catch(() => {});
}

/** Листы игрока: персонаж, фамильяр, призванные существа, облик зверя… */
function myCharacters() {
  const lib = library();
  return Object.keys(lib)
    .filter((n) => typeOf(lib[n]) === "pc")
    .map((name) => ({ name, raw: lib[name] }));
}

/** Игрок добавил или обновил лист (заклинания, добавленные вручную, переносим). */
function addMine(raw) {
  putSheet(withOldSpells(raw, library()[raw.name]));
}

/**
 * Повторная загрузка из LSS не теряет ручную работу: заклинания из справочника и всё, что настроено
 * в «Способностях» (custom), остаётся; ручная правка способности важнее версии из LSS.
 */
function withOldSpells(raw, prev) {
  if (!prev) return raw;
  const lower = (x) => x.name.toLowerCase();
  // заклинания из LSS (с номером lss) приходят заново; оставляем добавленные вручную, если LSS не дал такое же
  const fromLss = new Set((raw.actions || []).filter((a) => a.lss).map(lower));
  const keep = (prev.actions || []).filter((a) => a.custom || ((a.spell || a.level >= 1) && !a.lss && !fromLss.has(lower(a))));
  const keepNames = new Set(keep.map(lower));
  const actions = [...(raw.actions || []).filter((a) => !keepNames.has(lower(a))), ...keep];
  const keepR = (prev.riders || []).filter((r) => r.custom);
  const riders = [...(raw.riders || []).filter((r) => !keepR.some((k) => lower(k) === lower(r))), ...keepR];
  const out = { ...raw, actions };
  if (riders.length) out.riders = riders;
  if (prev.extraAttackSet) Object.assign(out, { extraAttack: prev.extraAttack, extraAttackSet: true });
  return out;
}

/** Поставить лист на выделенные токены. Только мастер; owner — игрок, чей это персонаж. */
async function bind(raw, owner = ui.me.id) {
  if (!isGM()) return;
  const { sheet, error } = parsed(raw);
  if (!sheet) return flash(error, false);
  const ids = selectedTokens();
  if (!ids.length) return flash("Выделите на карте токен.", false);
  const forPlayer = owner !== ui.me.id;
  const patches = {};
  // Лист игрока на один токен — это перенос: с прежнего токена этот же лист снимаем.
  // На несколько токенов сразу — призванные существа («Скелет 1», «Скелет 2»…), ничего не снимаем.
  if (forPlayer && ids.length === 1)
    for (const c of ui.combatants.values())
      if (c.owner === owner && c.sheet?.name === sheet.name && c.id !== ids[0]) patches[c.id] = S.unbindPatch();
  ids.forEach((id, i) => {
    const prev = ui.combatants.get(id);
    const keep = prev?.sheet?.name === sheet.name ? prev.state : null;
    patches[id] = S.bindPatch({
      raw,
      sheet,
      state: E.freshState(sheet, keep),
      item: ui.itemsById.get(id),
      owner,
      name: ids.length > 1 ? `${sheet.name} ${i + 1}` : sheet.name,
    });
  });
  await S.writeMeta(patches, ui.me);
  if (!forPlayer && sheet.type === "pc") S.store.set(S.actorKey(), ids[0]);
  const n = ids.length;
  const word = n % 10 === 1 && n % 100 !== 11 ? "токен" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? "токена" : "токенов";
  flash(`«${sheet.name}» на карте: ${n} ${word}.`);
}

async function unbind(name, owner = null) {
  const patches = {};
  for (const c of tokensOf(name, owner)) patches[c.id] = S.unbindPatch();
  await S.writeMeta(patches, ui.me);
  flash(`«${name}» снят с карты`);
}

/** Щит: надеть/снять — КД в листе и в Stat Bubbles меняется на бонус щита. */
async function toggleShield(raw) {
  const sh = raw.shield;
  const on = !sh.on;
  const next = { ...raw, shield: { ...sh, on }, ac: raw.ac + (on ? sh.bonus : -sh.bonus) };
  await putSheet(next);
  flash(`Щит ${on ? "надет" : "снят"}: КД ${next.ac}`);
}

/** Отдых для токенов этого персонажа: короткий — умения «до короткого отдыха», долгий — всё. */
async function rest(name, kind, owner = null) {
  const tokens = tokensOf(name, owner).filter((c) => c.sheet);
  for (const c of tokens) {
    const state = kind === "short" ? E.shortRestState(c.sheet, c.state) : E.restState(c.sheet, c.state);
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
  publishMine();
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
    ui.lss = null;
    let n = 0;
    for (const raw of Array.isArray(json) ? json : [json]) {
      const { sheet, error } = parsed(raw);
      if (!sheet) flash(`${raw?.name || "Лист"}: ${error}`, false);
      else if (sheet.type === "npc") flash(`«${sheet.name}» — лист монстра; монстров добавляет мастер.`, false);
      else (addMine(raw), n++);
    }
    if (n) flash(`Добавлено листов: ${n}. На карту их ставит мастер.`);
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
    addMine(sheet);
    flash([`«${sheet.name}» добавлен в ваши листы. На карту его поставит мастер.`, ...warnings].join(" "), !warnings.length);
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

// ───────────────────────── мастеру: только монстры ─────────────────────────
// Игроки бросают инициативу и спасброски сами — их персонажей эти кнопки не трогают.

/** Монстры для мастерских бросков: выделенные, а если выделенных нет — все живые на карте. */
function monstersFor({ allIfNone }) {
  const sel = selectedTokens().map((id) => ui.combatants.get(id));
  const skipped = sel.filter((c) => !c?.sheet || c.sheet.type !== "npc").length;
  let list = sel.filter((c) => c?.sheet?.type === "npc");
  if (!sel.length && allIfNone) list = [...ui.combatants.values()].filter((c) => c.sheet?.type === "npc" && c.state.hp.cur > 0);
  return { list, skipped };
}

/** Инициатива монстров — счёт прямо в Initiative Tracker (и в журнал). */
async function rollInitiative() {
  const { list, skipped } = monstersFor({ allIfNone: true });
  if (!list.length) return flash(skipped ? "Среди выделенных нет монстров." : "На карте нет монстров с листами.", false);
  const order = E.rollInitiative(list);
  const patches = {};
  for (const o of order) patches[o.id] = S.initPatch(ui.itemsById.get(o.id)?.metadata, o.init);
  await S.writeMeta(patches, ui.me);
  // Только мастеру: игроки видят порядок в Initiative Tracker, а скрытые монстры не должны «засветиться».
  await S.publish(E.initiativeEntry(ui.me.name, order), ui.me, { gmOnly: true });
  flash(`Инициатива монстров: ${order.map((o) => `${o.name} ${o.init}`).join(", ")}${skipped ? ` (не монстров пропущено: ${skipped})` : ""}`);
}

async function groupSave(ability, dc) {
  const { list, skipped } = monstersFor({ allIfNone: false });
  if (!list.length) return flash(skipped ? "Среди выделенных нет монстров — игроки бросают сами." : "Выделите монстров на карте.", false);
  await S.commitResult(E.performGroupSave({ by: ui.me.name, targets: list, ability, dc }), ui.me);
  flash(`Спасбросок ${E.ABILITY_RU[ability]} СЛ ${dc}: ${list.length} ${plural(list.length, "монстр", "монстра", "монстров")}${skipped ? ` (не монстров пропущено: ${skipped})` : ""}`);
}

// ───────────────────────── отрисовка ─────────────────────────
const root = () => document.getElementById("app");

function render() {
  const r = root();
  if (!ui.sceneReady) return r.replaceChildren(h("div", { class: "empty" }, "Откройте сцену, чтобы начать."));
  if (ui.view?.kind === "edit") return r.replaceChildren(viewEditor());
  if (ui.view?.kind === "spells") return r.replaceChildren(viewSpells());
  if (ui.view?.kind === "abilities") return r.replaceChildren(viewAbilities());
  const tabs = isGM()
    ? [
        ["pcs", "Персонажи"],
        ["monsters", "Монстры"],
        ["log", "Журнал"],
      ]
    : [
        ["pcs", "Мои листы"],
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
  return h("p", { class: "hint" }, n ? `Выделено на карте: ${n}` : "Выделите токен на карте, чтобы поставить на него лист.");
}

const plural = (n, one, few, many) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;

/**
 * Карточка листа. mode:
 *  • "lib"    — лист мастера (монстр или свой персонаж): ставить, править, удалять;
 *  • "player" — персонаж игрока у мастера: только ставить на карту и снимать;
 *  • "mine"   — свой персонаж у игрока: заклинания, JSON, щит, отдых; на карту ставит мастер.
 */
function card({ name, raw, mode, owner = null, player = "" }) {
  const { sheet, error } = parsed(raw);
  const onMap = tokensOf(name, owner);
  const n = selectedTokens().length;
  const spells = sheet ? sheet.actions.filter((a) => a.spell).length : 0;
  const lssN = sheet?.lssSpells?.length || 0;
  const meta = sheet
    ? [
        sheet.type === "pc" && (sheet.cls || sheet.level) ? [sheet.cls, sheet.level ? (sheet.cls ? sheet.level : `${sheet.level} ур.`) : ""].filter(Boolean).join(" ") : null,
        `КД ${sheet.ac}`,
        `ХП ${sheet.hp}`,
        sheet.type === "pc" ? `заклинаний ${spells}${lssN && !spells ? ` (в LSS ${lssN})` : ""}` : `действий ${sheet.actions.length}`,
        sheet.extraAttack > 1 ? `${sheet.extraAttack} атаки за действие` : null,
      ].filter(Boolean).join(" · ")
    : null;
  const hpOf = (c) => `${c.state.hp.cur}/${c.state.hp.max}${c.state.hp.temp ? ` +${c.state.hp.temp}` : ""}`;
  const tokensHp = onMap.filter((c) => c.state);
  const hp =
    tokensHp.length === 1
      ? `❤ ${hpOf(tokensHp[0])}${tokensHp[0].state.hp.temp ? " врем." : ""} · КД ${tokensHp[0].sheet.ac}`
      : tokensHp.length > 1
        ? `❤ ${tokensHp.map((c) => `${c.name} ${hpOf(c)}`).join(" · ")}`
        : "";
  const status = onMap.length
    ? h("span", { class: "onmap" }, onMap.length > 1 ? `на карте: ${onMap.length}` : "на карте")
    : h("span", { class: "offmap" }, mode === "mine" ? "ещё не на карте" : "не на карте");
  const del = ui.confirmDel === name;
  const btn = (label, onclick, cls = "", extra = {}) => h("button", { class: `mini ${cls}`, onclick, ...extra }, label);
  const buttons = [];
  if (mode !== "mine") {
    buttons.push(
      btn(n <= 1 ? "На выделенный" : `На выделенные (${n})`, async () => (await bind(raw, owner || ui.me.id), render()), "primary", {
        disabled: !sheet || !n,
        title: !n ? "сначала выделите токен на карте" : "",
      }),
    );
  }
  if (mode !== "player") buttons.push(btn("Способности", () => ((ui.view = { kind: "abilities", name, form: null }), render())));
  if (mode !== "player" && sheet?.type === "pc") buttons.push(btn("Заклинания", () => ((ui.view = { kind: "spells", name, q: "" }), render())));
  if (mode !== "player") buttons.push(btn("JSON", () => ((ui.view = { kind: "edit", name, text: JSON.stringify(raw, null, 2) }), render())));
  if (mode !== "mine" && onMap.length) buttons.push(btn("снять с карты", async () => (await unbind(name, owner), render())));
  if (mode !== "player") buttons.push(btn(del ? "точно удалить?" : "🗑", () => (del ? removeFromLibrary(name) : (ui.confirmDel = name), render()), del ? "danger" : "", { title: "удалить из списка" }));

  return h(
    "div",
    { class: "card" },
    h("div", { class: "top" }, h("span", { class: "nm" }, sheet?.type === "npc" ? "👹 " : "🧝 ", name), status),
    player ? h("div", { class: "who-plays" }, `игрок: ${player}`) : null,
    meta ? h("div", { class: "meta" }, meta) : h("div", { class: "err" }, error),
    hp ? h("div", { class: "hpline" }, hp) : null,
    ...fxRows(onMap),
    sheet?.shield && mode !== "player"
      ? h(
          "label",
          { class: "check" },
          h("input", { type: "checkbox", checked: sheet.shield.on, onchange: async () => (await toggleShield(raw), render()) }),
          ` Щит надет (+${sheet.shield.bonus} КД)`,
        )
      : null,
    buttons.length ? h("div", { class: "btns" }, buttons) : null,
    onMap.length && sheet?.type === "pc"
      ? h(
          "div",
          { class: "btns rest" },
          h("span", { class: "lbl" }, "Отдых"),
          btn("☕ короткий", async () => (await rest(name, "short", owner), render())),
          btn("🌙 долгий", async () => (await rest(name, "long", owner), render())),
        )
      : null,
  );
}

/** Листы мастера; hide — имена, которые уже показаны в другом разделе (персонажи игроков). */
function listOf(type, hide = new Set()) {
  const lib = library();
  return Object.keys(lib)
    .filter((n) => typeOf(lib[n]) === type && !hide.has(n))
    .sort((a, b) => a.localeCompare(b, "ru"))
    .map((n) => card({ name: n, raw: lib[n], mode: "lib", owner: ui.me.id }));
}

function fileButton(label, expect) {
  return h("label", { class: "filebtn" }, label, h("input", { type: "file", accept: ".json,application/json", onchange: (e) => e.target.files[0] && loadFile(e.target.files[0], expect) }));
}

/** Выбор персонажей из файла LSS (в экспорте их может быть много). */
function lssPicker(title) {
  if (!ui.lss) return null;
  const have = new Set(Object.keys(library()));
  return h(
    "div",
    { class: "picker" },
    h("div", { class: "row" }, h("b", { class: "grow" }, title), h("button", { class: "mini", onclick: () => ((ui.lss = null), render()) }, "готово")),
    h(
      "div",
      { class: "picks" },
      ui.lss.map((c) =>
        h("button", { class: `mini ${have.has(c.name) ? "picked" : ""}`, onclick: () => (addLss(c), render()) }, have.has(c.name) ? "✓ " : "", c.name, h("small", {}, ` ${c.cls} ${c.level ?? ""}`)),
      ),
    ),
  );
}

/** Мастер: листы игроков (по игрокам — персонаж, фамильяр, призванные существа) и свои листы. */
function viewPcs() {
  const groups = new Map(); // id игрока → { name, sheets: Map имя → лист }
  const group = (id, name) => groups.get(id) || groups.set(id, { name, sheets: new Map() }).get(id);
  for (const p of ui.party.filter((x) => x.role !== "GM")) {
    const g = group(p.id, p.name);
    for (const raw of S.playerSheets(p.metadata)) g.sheets.set(raw.name, raw);
  }
  // Листы на карте, чьих игроков сейчас нет в комнате.
  for (const c of ui.combatants.values()) {
    if (c.sheet?.type !== "pc" || !c.owner || c.owner === ui.me.id) continue;
    const g = group(c.owner, "игрок не в комнате");
    if (!g.sheets.has(c.sheet.name)) g.sheets.set(c.sheet.name, c.item.metadata[S.K.sheet]);
  }
  const playerNames = new Set([...groups.values()].flatMap((g) => [...g.sheets.keys()]));
  const blocks = [...groups].map(([id, g]) =>
    h(
      "div",
      { class: "player-group" },
      h("div", { class: "player-name" }, `🎲 ${g.name}`),
      g.sheets.size
        ? [...g.sheets].map(([name, raw]) => card({ name, raw, mode: "player", owner: id }))
        : h("p", { class: "hint" }, "листы ещё не загружены"),
    ),
  );
  // Копии листов игроков в библиотеке мастера (их подбирали прошлые версии) — не показываем второй раз.
  const own = listOf("pc", playerNames);
  return h(
    "div",
    {},
    selHint(),
    h("h3", {}, "Листы игроков"),
    blocks.length ? blocks : h("p", { class: "hint" }, "Игроков в комнате нет. Листы, которые игрок загрузит у себя в «Мои листы», появятся здесь."),
    h("h3", {}, "Свои листы (союзники, заготовки)"),
    h("div", { class: "toolbar" }, fileButton("📂 Загрузить из Long Story Short", "pcs")),
    lssPicker(`В файле персонажей: ${ui.lss?.length || 0}`),
    own,
  );
}

/** Игрок: его листы — персонаж, фамильяр, призванные существа, облик зверя. На карту их ставит мастер. */
function viewMine() {
  const list = myCharacters();
  const q = ui.quick;
  const field = (label, key, type = "text", cls = "") =>
    h(
      "label",
      { class: `field ${cls}` },
      h("span", {}, label),
      h("input", { type, value: String(q[key]), oninput: (e) => (q[key] = type === "number" ? parseInt(e.target.value, 10) || 0 : e.target.value) }),
    );
  const add = h(
    "div",
    { class: "card add" },
    h("div", { class: "tool-head" }, h("b", {}, list.length ? "Добавить лист" : "Загрузите своего персонажа")),
    h("p", { class: "hint" }, list.length ? "Фамильяр, призванное существо, облик зверя — отдельными листами." : "В Long Story Short экспортируйте персонажа в JSON."),
    h("div", { class: "add-row" }, fileButton("📂 Из Long Story Short", "pcs"), list.length ? fileButton("📂 JSON", "pcs") : null),
    lssPicker("Какие листы взять? Можно несколько."),
    list.length
      ? h(
          "details",
          { class: "quick" },
          h("summary", {}, "Быстрый лист: имя, КД, хиты, одна атака"),
          h("div", { class: "form" }, field("Имя", "name", "text", "wide"), field("КД", "ac", "number"), field("Хиты", "hp", "number"), field("Атака +", "attack", "number"), field("Урон", "damage", "text", "wide")),
          h(
            "button",
            {
              class: "mini primary",
              onclick: () => {
                const name = String(q.name || "").trim();
                if (!name) flash("Укажите имя.", false);
                else if (library()[name]) flash(`«${name}» уже есть — дайте другое имя.`, false);
                else {
                  addMine({ name, type: "pc", ac: q.ac, hp: q.hp, actions: [{ name: "Атака", attack: q.attack, damage: q.damage }] });
                  flash(`«${name}» добавлен. На карту его поставит мастер.`);
                }
                render();
              },
            },
            "Добавить лист",
          ),
        )
      : null,
  );
  return h("div", {}, list.map((c) => card({ name: c.name, raw: c.raw, mode: "mine", owner: ui.me.id })), add);
}

function viewMonsters() {
  const m = ui.monster;
  const field = (label, key, type = "text", cls = "") =>
    h(
      "label",
      { class: `field ${cls}` },
      h("span", {}, label),
      h("input", { type, value: String(m[key]), oninput: (e) => (m[key] = type === "number" ? parseInt(e.target.value, 10) || 0 : e.target.value) }),
    );
  const cards = listOf("npc");
  return h(
    "div",
    {},
    h(
      "div",
      { class: "card add" },
      h("div", { class: "tool-head" }, h("b", {}, "Добавить монстра")),
      h(
        "details",
        { class: "quick", open: !cards.length },
        h("summary", {}, "Быстрый: имя, КД, хиты, одна атака"),
        h(
          "div",
          { class: "form" },
          field("Имя", "name", "text", "wide"),
          field("КД", "ac", "number"),
          field("Хиты", "hp", "number"),
          field("Атака +", "attack", "number"),
          field("Урон", "damage", "text", "wide"),
        ),
        h(
          "button",
          {
            class: "mini primary",
            onclick: async () => {
              const name = String(m.name || "").trim();
              if (!name) flash("Укажите имя монстра.", false);
              else if (library()[name]) flash(`«${name}» уже есть в списке — дайте быстрому монстру другое имя.`, false);
              else {
                await putSheet({ name, type: "npc", ac: m.ac, hp: m.hp, actions: [{ name: "Атака", attack: m.attack, damage: m.damage }] });
                flash(`«${name}» добавлен в список`);
              }
              render();
            },
          },
          "Добавить в список",
        ),
      ),
      h("div", { class: "add-row" }, fileButton("📂 Загрузить JSON", "monsters")),
      h(
        "div",
        { class: "add-row" },
        h("span", { class: "hint" }, "Примеры:"),
        [
          ["goblin.json", "Гоблин"],
          ["brown-bear.json", "Медведь"],
          ["young-red-dragon.json", "Дракон"],
        ].map(([f, label]) => h("button", { class: "mini", onclick: () => addExample(f) }, label)),
      ),
    ),
    selHint(),
    cards.length ? cards : h("div", { class: "empty" }, "Монстров пока нет."),
    isGM()
      ? h(
          "section",
          { class: "gm" },
          h("h3", {}, "Мастеру · только монстры"),
          h(
            "div",
            { class: "card tool" },
            h("div", { class: "tool-head" }, h("b", {}, "Инициатива"), h("small", {}, "в Initiative Tracker")),
            h("p", { class: "hint" }, "Выделенные монстры, а если не выделен ни один — все монстры на карте. Персонажей игроков не трогает."),
            h("button", { class: "mini primary", onclick: async () => (await rollInitiative(), render()) }, "🎲 Бросить за монстров"),
          ),
          h(
            "div",
            { class: "card tool" },
            h("div", { class: "tool-head" }, h("b", {}, "Спасбросок")),
            h("p", { class: "hint" }, "Для выделенных монстров. Игроки бросают сами."),
            h(
              "div",
              { class: "tool-row" },
              h("select", { class: "grow", onchange: (e) => (ui.save.ability = e.target.value) }, E.ABILITIES.map((ab) => h("option", { value: ab, selected: ab === ui.save.ability }, E.ABILITY_RU_FULL[ab]))),
              h("label", { class: "dc" }, "СЛ", h("input", { class: "num", type: "number", min: "1", value: String(ui.save.dc), oninput: (e) => (ui.save.dc = parseInt(e.target.value, 10) || 10) })),
              h("button", { class: "mini primary", onclick: async () => (await groupSave(ui.save.ability, ui.save.dc), render()) }, "Бросить"),
            ),
          ),
        )
      : null,
  );
}

const entryCard = (e) => renderEntry(h, e, { gm: isGM(), time: true });

function viewLog() {
  const notify = S.store.get(S.NOTIFY_KEY, true);
  return h(
    "div",
    {},
    h(
      "div",
      { class: "row" },
      h("label", { class: "rider grow" }, h("input", { type: "checkbox", checked: notify, onchange: (e) => S.store.set(S.NOTIFY_KEY, e.target.checked) }), " показывать результаты над картой"),
      h("button", { class: "mini", onclick: () => ((ui.log = []), S.store.set(S.logKey(), []), render()) }, "очистить"),
    ),
    ui.log.length ? h("div", { id: "log" }, ui.log.map(entryCard)) : h("p", { class: "hint" }, "Пока пусто. Здесь появятся все броски всех игроков."),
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

// ── способности: атаки, умения, добавки к попаданию ──
const KINDS = [
  ["attack", "Атака (бросок попадания)"],
  ["save", "Спасбросок цели"],
  ["damage", "Урон без броска"],
  ["heal", "Лечение"],
  ["temp", "Временные хиты"],
  ["note", "Умение без броска (отметить)"],
];
const splitDice = (str) => {
  const terms = E.parseDice(str || "");
  const type = terms.find((t) => t.type)?.type || "";
  const dice = String(str || "").replace(/[^\dкdд+\-\s]+/gi, " ").replace(/\s+/g, "").replace(/[кд]/gi, "d");
  return { dice, type };
};

function actionToForm(a, p) {
  const src = a.damage || a.heal || a.temp || "";
  const { dice, type } = splitDice(src);
  return {
    what: "action",
    orig: a.name,
    name: a.name,
    type: KINDS.some(([k]) => k === p?.kind) ? p.kind : "note",
    bonus: p?.kind === "attack" ? p.bonus : 0,
    ability: p?.save || "dex",
    dc: p?.dc ?? 13,
    half: !!p?.half,
    dice,
    dtype: type,
    effect: a.effect || "",
    usage: a.cost ? "cost" : a.uses ? "own" : "none",
    uses: a.uses || 1,
    rest: a.rest === "short" ? "short" : "long",
    cost: a.cost || "",
    self: !!a.self,
    conc: !!a.concentration,
  };
}

function formToAction(f, orig = {}) {
  const a = { name: f.name.trim(), custom: true };
  if (orig.note) a.note = orig.note;
  const dmg = f.dice ? `${f.dice}${f.dtype ? " " + f.dtype : ""}` : "";
  if (f.type === "attack") Object.assign(a, { attack: Number(f.bonus) || 0 }, dmg ? { damage: dmg } : {});
  if (f.type === "save") Object.assign(a, { save: f.ability, dc: Number(f.dc) || 10 }, dmg ? { damage: dmg } : {}, f.half && dmg ? { half: true } : {});
  if (f.type === "damage") a.damage = dmg;
  if (f.type === "heal") Object.assign(a, { heal: f.dice }, f.self ? { self: true } : {});
  if (f.type === "temp") Object.assign(a, { temp: f.dice }, f.self ? { self: true } : {});
  if (f.effect.trim()) a.effect = f.effect.trim();
  if (f.usage === "own") Object.assign(a, { uses: Math.max(1, Number(f.uses) || 1) }, f.rest === "short" ? { rest: "short" } : {});
  if (f.usage === "cost" && f.cost) a.cost = f.cost;
  if (f.conc) a.concentration = true;
  return a;
}

const riderToForm = (r) => {
  const { dice, type } = splitDice(r.damage);
  return {
    what: "rider", orig: r.name, name: r.name, dice, dtype: type, slot: !!r.level, level: r.level || 1, perLevel: r.perLevel || "", maxLevel: r.maxLevel || 9,
    extraVs: r.extra?.vs || "", extraDice: r.extra?.damage || "",
  };
};
const formToRider = (f) => {
  const r = { name: f.name.trim(), damage: `${f.dice}${f.dtype ? " " + f.dtype : ""}`, custom: true };
  if (f.slot) Object.assign(r, { level: Math.max(1, Number(f.level) || 1) }, f.perLevel ? { perLevel: f.perLevel } : {}, Number(f.maxLevel) < 9 ? { maxLevel: Number(f.maxLevel) } : {});
  if (f.extraDice) r.extra = { vs: f.extraVs.trim() || "особая цель", damage: f.extraDice };
  return r;
};

function viewAbilities() {
  const v = ui.view;
  const raw = library()[v.name];
  if (!raw) {
    ui.view = null;
    return h("div");
  }
  const { sheet } = parsed(raw);
  const acts = (raw.actions || []).filter((a) => !(a.spell || a.level >= 1));
  const resources = acts.filter((a) => a.uses > 0 && a.name !== v.form?.orig).map((a) => a.name);
  const save = async (next, msg) => {
    try {
      E.parseSheet(next);
    } catch (e) {
      v.err = e.message;
      return render();
    }
    await putSheet(next);
    v.form = null;
    v.err = "";
    flash(msg);
    render();
  };
  const rowBtns = (onEdit, onDel) => h("span", { class: "row-btns" }, h("button", { class: "mini", title: "изменить", onclick: onEdit }, "✎"), h("button", { class: "mini", title: "удалить", onclick: onDel }, "×"));
  const list = acts.map((a) => {
    const p = sheet?.actions.find((x) => x.name === a.name);
    const editable = !p || KINDS.some(([k]) => k === p.kind);
    return h(
      "div",
      { class: "ab-row" },
      h("div", { class: "ab-text" }, h("b", {}, a.name), h("small", {}, p ? E.describeAction(p, sheet) : "")),
      rowBtns(
        () => (editable ? ((v.form = actionToForm(a, p)), (v.err = ""), render()) : ((ui.view = { kind: "edit", name: v.name, text: JSON.stringify(raw, null, 2) }), render())),
        () => save({ ...raw, actions: (raw.actions || []).filter((x) => x !== a) }, `«${a.name}» удалено`),
      ),
    );
  });
  const riders = (raw.riders || []).map((r) =>
    h(
      "div",
      { class: "ab-row" },
      h("div", { class: "ab-text" }, h("b", {}, r.name), h("small", {}, `+${r.damage} к попаданию${r.level ? ` · ячейка от ${r.level} ур.${r.perLevel ? `, +${r.perLevel} за уровень` : ""}` : ""}`)),
      rowBtns(
        () => ((v.form = riderToForm(r)), (v.err = ""), render()),
        () => save({ ...raw, riders: (raw.riders || []).filter((x) => x !== r) }, `«${r.name}» удалена`),
      ),
    ),
  );
  return h(
    "div",
    { class: "view ab-view" },
    h("div", { class: "row" }, h("button", { class: "mini", onclick: () => ((ui.view = null), render()) }, "← назад"), h("b", { class: "grow" }, `Способности: ${v.name}`)),
    h(
      "label",
      { class: "check" },
      "Атак за действие «Атака»: ",
      h(
        "select",
        { onchange: (e) => save({ ...raw, extraAttack: Number(e.target.value), extraAttackSet: true }, "Сохранено") },
        [1, 2, 3, 4].map((n) => h("option", { value: String(n), selected: (sheet?.extraAttack || 1) === n }, String(n))),
      ),
    ),
    h("h3", {}, "Атаки и умения"),
    list.length ? h("div", { class: "ab-list" }, list) : h("p", { class: "hint" }, "Пока ни одной."),
    h("h3", {}, "Добавки к попаданию"),
    h("p", { class: "hint" }, "Кара, скрытая атака, метка охотника: после попадания в окне атаки появится кнопка — добавить к этому удару."),
    riders.length ? h("div", { class: "ab-list" }, riders) : null,
    v.form
      ? abilityForm(v, raw, resources, save)
      : h(
          "div",
          { class: "add-row" },
          h("button", { class: "mini primary", onclick: () => ((v.form = actionToForm({ name: "" }, { kind: "attack", bonus: 0 })), (v.form.orig = null), (v.err = ""), render()) }, "+ Способность"),
          h("button", { class: "mini", onclick: () => ((v.form = riderToForm({ name: "", damage: "1d6" })), (v.form.orig = null), (v.err = ""), render()) }, "+ Добавка к попаданию"),
        ),
  );
}

function abilityForm(v, raw, resources, save) {
  const f = v.form;
  const input = (key, type = "text", attrs = {}) =>
    h("input", { type, value: String(f[key] ?? ""), oninput: (e) => (f[key] = type === "number" ? e.target.value : e.target.value), ...attrs });
  const field = (label, control, cls = "") => h("label", { class: `field ${cls}` }, h("span", {}, label), control);
  const select = (key, options, rerender = false) =>
    h(
      "select",
      { onchange: (e) => ((f[key] = e.target.value), rerender && render()) },
      options.map(([val, label]) => h("option", { value: val, selected: String(f[key]) === String(val) }, label)),
    );
  const check = (key, label, rerender = false) =>
    h("label", { class: "check" }, h("input", { type: "checkbox", checked: !!f[key], onchange: (e) => ((f[key] = e.target.checked), rerender && render()) }), ` ${label}`);
  const types = [["", "— без типа —"], ...E.DAMAGE_NAMES.map((n) => [n, n])];
  const abil = E.ABILITIES.map((a) => [a, E.ABILITY_RU_FULL[a]]);
  const fields = [field("Название", input("name"), "wide")];
  if (f.what === "rider") {
    fields.push(field("Кубики", input("dice", "text", { placeholder: "2d8" })), field("Тип урона", select("dtype", types)));
    fields.push(h("div", { class: "wide" }, check("slot", "тратит ячейку заклинаний", true)));
    if (f.slot)
      fields.push(field("С уровня", input("level", "number", { min: "1", max: "9" })), field("+ за уровень выше", input("perLevel", "text", { placeholder: "1d8" })), field("До уровня", input("maxLevel", "number", { min: "1", max: "9" })));
    // кара: «ещё +1d8 по нежити и исчадиям» — отмечается в окне атаки до броска
    fields.push(field("Ещё против (кого)", input("extraVs", "text", { placeholder: "нежить/исчадие" })), field("кубики", input("extraDice", "text", { placeholder: "1d8" })));
  } else {
    fields.push(field("Что делает", select("type", KINDS, true), "wide"));
    if (f.type === "attack") fields.push(field("Бонус к попаданию", input("bonus", "number")));
    if (f.type === "save") fields.push(field("Спасбросок цели", select("ability", abil)), field("СЛ", input("dc", "number")));
    if (["attack", "save", "damage", "heal", "temp"].includes(f.type))
      fields.push(field(f.type === "heal" ? "Лечение" : f.type === "temp" ? "Врем. хиты" : "Урон", input("dice", "text", { placeholder: "2d6+3" })));
    if (["attack", "save", "damage"].includes(f.type)) fields.push(field("Тип урона", select("dtype", types)));
    if (f.type === "save") fields.push(h("div", { class: "wide" }, check("half", "половина урона при успехе")));
    if (f.type === "heal" || f.type === "temp") fields.push(h("div", { class: "wide" }, check("self", "только на себя")));
    fields.push(field(f.type === "save" ? "Эффект при провале" : "Эффект", input("effect", "text", { placeholder: "например: сбит с ног" }), "wide"));
    fields.push(
      field(
        "Использования",
        select("usage", [["none", "без ограничений"], ["own", "свои: N раз"], ...(resources.length ? [["cost", "тратит другое умение"]] : [])], true),
        "wide",
      ),
    );
    if (f.usage === "own") fields.push(field("Сколько раз", input("uses", "number", { min: "1" })), field("Восстанавливается", select("rest", [["long", "долгий отдых"], ["short", "короткий отдых"]])));
    if (f.usage === "cost") fields.push(field("Тратит", select("cost", [["", "— выберите —"], ...resources.map((n) => [n, n])]), "wide"));
    fields.push(h("div", { class: "wide" }, check("conc", "концентрация")));
  }
  const submit = () => {
    const name = String(f.name || "").trim();
    if (!name) return ((v.err = "Укажите название."), render());
    if (f.what !== "rider" && f.type !== "note" && f.type !== "save" && !f.dice) return ((v.err = "Укажите кубики."), render());
    if (f.what === "rider") {
      if (!f.dice) return ((v.err = "Укажите кубики."), render());
      const list = (raw.riders || []).filter((r) => r.name !== f.orig);
      if (list.some((r) => r.name.toLowerCase() === name.toLowerCase())) return ((v.err = `Добавка «${name}» уже есть.`), render());
      return save({ ...raw, riders: [...list, formToRider(f)] }, `«${name}» сохранена`);
    }
    const all = raw.actions || [];
    const orig = all.find((a) => a.name === f.orig) || {};
    if (all.some((a) => a.name !== f.orig && a.name.toLowerCase() === name.toLowerCase())) return ((v.err = `«${name}» уже есть.`), render());
    const next = formToAction(f, orig);
    const actions = f.orig ? all.map((a) => (a.name === f.orig ? next : a)) : [...all, next];
    // переименовали ресурс — поправить ссылки «тратит»
    if (f.orig && f.orig !== name) for (const a of actions) if (a.cost === f.orig) a.cost = name;
    return save({ ...raw, actions }, `«${name}» сохранено`);
  };
  return h(
    "div",
    { class: "card ab-form" },
    h("div", { class: "tool-head" }, h("b", {}, f.orig ? `Изменить «${f.orig}»` : f.what === "rider" ? "Новая добавка к попаданию" : "Новая способность")),
    h("div", { class: "form" }, fields),
    v.err ? h("div", { class: "err" }, v.err) : null,
    h("div", { class: "add-row" }, h("button", { class: "mini primary", onclick: submit }, "Сохранить"), h("button", { class: "mini", onclick: () => ((v.form = null), (v.err = ""), render()) }, "Отмена")),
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
  const levelName = (l) => (l ? `${l} круг` : "Заговоры");
  // Название — кнопка: разворачивает под строкой всю карточку (свойства, механика, описание).
  const isOpen = (key) => v.open === key;
  const toggle = (key) => ((v.open = isOpen(key) ? null : key), render());
  const nameBtn = (key, label, small) =>
    h("button", { class: `sname ${isOpen(key) ? "open" : ""}`, "aria-expanded": String(isOpen(key)), title: isOpen(key) ? "свернуть" : "развернуть описание", onclick: () => toggle(key) }, h("span", { class: "chev" }, "▸"), label, small);
  const details = (key, sp, a) =>
    !isOpen(key)
      ? null
      : h("div", { class: "spell-open" }, sp ? spellCard(h, sp) : h("div", { class: "spell-card" }, h("b", {}, a.name), h("p", {}, ((p) => (p ? E.describeAction(p, sheet) : ""))(sheet?.actions.find((x) => x.name === a.name))), a.note ? h("p", {}, a.note) : null));
  const fill = () => {
    const found = searchSpells(v.q);
    const rows = [];
    let lvl = -1;
    for (const sp of found) {
      if (sp.level !== lvl) rows.push(h("div", { class: "spell-lvl" }, levelName((lvl = sp.level))));
      const has = haveNames.has(sp.name.toLowerCase());
      rows.push(
        h(
          "div",
          { class: "spell" },
          nameBtn(`lib:${sp.id}`, sp.name, sp.concentration ? h("small", {}, " · конц.") : null),
          has
            ? h("span", { class: "has", title: "уже у персонажа" }, "✓")
            : h("button", { class: "mini add", title: "добавить", onclick: () => update([...(raw.actions || []), spellToAction(sp, sheet)]) }, "+"),
        ),
        details(`lib:${sp.id}`, sp),
      );
    }
    listBox.replaceChildren(...(rows.length ? rows.filter(Boolean) : [h("div", { class: "spell muted" }, "Ничего не нашлось.")]));
  };
  fill();
  const lssMissing = (sheet?.lssSpells || []).filter((id) => !spellById(id)).length;
  return h(
    "div",
    { class: "view" },
    h("div", { class: "row" }, h("button", { class: "mini", onclick: () => ((ui.view = null), render()) }, "← назад"), h("b", { class: "grow" }, `Заклинания: ${v.name}`)),
    lssMissing
      ? h("p", { class: "hint" }, `Из LSS не нашлось в справочнике: ${lssMissing} (свои или из редакции 2024). Добавьте их вручную ниже.`)
      : null,
    h("h3", {}, `У персонажа (${have.length})`),
    have.length
      ? h(
          "div",
          { class: "spells mine" },
          have
            .slice()
            .sort((a, b) => (a.level || 0) - (b.level || 0) || a.name.localeCompare(b.name, "ru"))
            .map((a) => [
              h(
                "div",
                { class: "spell" },
                nameBtn(`mine:${a.name}`, a.name, h("small", {}, ` · ${a.level ? a.level + " круг" : "заговор"}`)),
                h("button", { class: "mini add", title: "убрать", onclick: () => update((raw.actions || []).filter((x) => x !== a)) }, "×"),
              ),
              details(`mine:${a.name}`, spellOf(a), a),
            ]),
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
    // Игроки в комнате: мастер видит загруженных ими персонажей и ставит их на карту.
    ui.party = (await OBR.party.getPlayers()) || [];
    OBR.party.onChange((players) => {
      ui.party = players || [];
      if (isGM()) softRender();
    });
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
    // Сцена меняется часто (туман, Marked!, перетаскивание) — перерисовываем не чаще раза в 120 мс.
    let renderTimer = null;
    OBR.scene.items.onChange((items) => {
      setItems(items);
      clearTimeout(renderTimer);
      renderTimer = setTimeout(softRender, 120);
    });
    await onScene(await OBR.scene.isReady());
  });
}
