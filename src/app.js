// Панель «Автобросков» (кнопка расширения в Owlbear): загрузка листа, проверки, журнал.
// Атаки и заклинания удобнее делать с карты — правым кликом по цели (см. menu.js).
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

// ───────────────────────── состояние панели ─────────────────────────
const ui = {
  me: { id: "", name: "", role: "PLAYER" },
  sceneReady: false,
  itemsById: new Map(),
  combatants: new Map(),
  selection: [],
  actorId: null,
  mode: 0,
  riders: new Set(),
  tab: "act",
  log: [],
  hpAmount: "",
  confirmRest: false,
  editor: { text: "", from: null, msg: "", ok: null, lss: null, warnings: [] },
  spellQuery: "",
  monster: { name: "Гоблин", ac: 15, hp: 7, attack: 4, damage: "1d6+2 рубящий" },
};
const isGM = () => ui.me.role === "GM";
const actorKey = S.actorKey;

function setItems(items) {
  ui.itemsById = new Map(items.map((i) => [i.id, i]));
  ui.combatants = new Map();
  for (const it of items) {
    const c = S.toCombatant(it);
    if (c) ui.combatants.set(it.id, c);
  }
}

function myActors() {
  const all = [...ui.combatants.values()];
  const list = isGM() ? all : all.filter((c) => c.owner === ui.me.id || c.sheet?.type === "pc");
  return list.sort((a, b) => (a.sheet?.type === b.sheet?.type ? a.name.localeCompare(b.name, "ru") : a.sheet?.type === "pc" ? -1 : 1));
}

function currentActor() {
  const list = myActors();
  let a = list.find((c) => c.id === ui.actorId);
  if (!a) {
    a = list.find((c) => c.owner === ui.me.id && c.sheet?.type === "pc") || (isGM() ? null : list[0]) || null;
    ui.actorId = a?.id ?? null;
  }
  return a;
}

function currentTargets() {
  return ui.selection
    .filter((id) => id !== ui.actorId)
    .map((id) => {
      const c = ui.combatants.get(id);
      if (c?.sheet) return c;
      const it = ui.itemsById.get(id);
      return it && S.isToken(it) ? S.bareTarget(it) : null;
    })
    .filter(Boolean);
}

const canSeeNumbers = (c) => isGM() || c.sheet?.type === "pc";
const canControl = (c) => c && (isGM() || c.owner === ui.me.id || c.sheet?.type === "pc");

// ───────────────────────── запись результатов ─────────────────────────
async function commit(result) {
  for (const [id, st] of Object.entries(result.states || {})) {
    const c = ui.combatants.get(id);
    if (c) c.state = st; // сразу, не дожидаясь синхронизации — чтобы быстрые клики не путались
  }
  render();
  try {
    await S.commitResult(result, ui.me);
  } catch (e) {
    OBR.notification.show(`Быстрый бой: ${e.message}`, "ERROR");
  }
}

async function doAction(name) {
  const actor = currentActor();
  if (!actor?.sheet) return;
  try {
    const res = E.performAction({ actor, targets: currentTargets(), actionName: name, mode: ui.mode, riders: [...ui.riders] });
    if (res.ridersUsed) ui.riders.clear();
    ui.mode = 0;
    await commit(res);
  } catch (e) {
    OBR.notification.show(e.message, "ERROR");
  }
}

async function doCheck(kind, key) {
  const actor = currentActor();
  if (!actor?.sheet) return;
  const res = E.performCheck({ actor, kind, key, mode: ui.mode });
  ui.mode = 0;
  await commit(res);
}

async function doHp(kind) {
  const amount = parseInt(ui.hpAmount, 10);
  if (!(amount > 0)) return;
  const targets = currentTargets().filter((t) => t.sheet);
  const actor = currentActor();
  const list = targets.length ? targets : actor?.sheet ? [actor] : [];
  for (const t of list) await commit(E.adjustHp({ by: ui.me.name, target: t, amount, kind }));
  ui.hpAmount = "";
  render();
}

// ───────────────────────── инициатива ─────────────────────────
// Просто бросок: мастер бросает за выделенные токены (или за всех с листами), порядок уходит в журнал.
async function rollInitiativeForSelection() {
  const sel = ui.selection.map((id) => ui.combatants.get(id)).filter((c) => c?.sheet);
  const list = sel.length ? sel : [...ui.combatants.values()].filter((c) => c.sheet && (c.sheet.type === "pc" || c.state.hp.cur > 0));
  if (!list.length) return OBR.notification.show("На сцене нет токенов с листами", "WARNING");
  await S.publish(E.initiativeEntry(ui.me.name, E.rollInitiative(list)), ui.me);
}

// ───────────────────────── листы ─────────────────────────
function editorStatus() {
  const ed = ui.editor;
  if (!ed.text.trim()) {
    ed.ok = null;
    ed.msg = "";
    return null;
  }
  try {
    const s = E.parseSheet(ed.text);
    ed.ok = true;
    ed.msg = `✓ ${s.name}: КД ${s.ac}, ХП ${s.hp}, действий: ${s.actions.length}${s.spellDC ? `, СЛ закл. ${s.spellDC}` : ""}`;
    return s;
  } catch (e) {
    ed.ok = false;
    ed.msg = e.message;
    return null;
  }
}

function setEditor(obj, from = null) {
  ui.editor.text = typeof obj === "string" ? obj : JSON.stringify(obj, null, 2);
  ui.editor.from = from;
  editorStatus();
}

async function loadFile(file) {
  const text = await file.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    ui.editor.msg = `Файл не похож на JSON: ${e.message}`;
    ui.editor.ok = false;
    return renderContent(true);
  }
  if (isLssExport(json)) {
    ui.editor.lss = lssCharacters(json);
    ui.editor.warnings = [];
    if (ui.editor.lss.length === 1) pickLss(0);
  } else {
    ui.editor.lss = null;
    ui.editor.warnings = [];
    setEditor(json);
  }
  renderContent(true);
}

function pickLss(index) {
  const c = ui.editor.lss[index];
  const { sheet, warnings } = lssToSheet(c.data);
  ui.editor.warnings = [...warnings];
  if (c.spells) ui.editor.warnings.unshift(
    `В LSS у персонажа заклинаний: ${c.spells}, но в экспорт попадают только их ID — добавьте нужные ниже, в «Заклинания из справочника».`,
  );
  setEditor(sheet);
  renderContent(true);
}

function addSpell(sp) {
  let raw;
  try {
    raw = JSON.parse(ui.editor.text);
  } catch {
    ui.editor.msg = "Сначала загрузите или вставьте лист персонажа";
    ui.editor.ok = false;
    return renderContent(true);
  }
  let parsed = null;
  try {
    parsed = E.parseSheet(raw);
  } catch {
    /* лист ещё с ошибками — возьмём уровень/мод как есть */
  }
  raw.actions = Array.isArray(raw.actions) ? raw.actions : [];
  raw.actions.push(spellToAction(sp, parsed));
  setEditor(raw, ui.editor.from);
  renderContent(true);
}

function library() {
  return S.store.get("qf-library", {});
}

function saveToLibrary(raw) {
  const lib = library();
  lib[raw.name] = raw;
  S.store.set("qf-library", lib);
}

async function bindToSelection() {
  const sheet = editorStatus();
  if (!sheet) return renderContent(true);
  const raw = JSON.parse(ui.editor.text);
  const ids = ui.selection.filter((id) => S.isToken(ui.itemsById.get(id)));
  if (!ids.length) {
    ui.editor.msg = "Выделите на карте токен(ы), к которым привязать лист";
    ui.editor.ok = false;
    return renderContent(true);
  }
  const patches = {};
  ids.forEach((id, i) => {
    const prev = ui.combatants.get(id);
    const keep = prev?.sheet?.name === sheet.name ? prev.state : null;
    patches[id] = {
      [S.K.sheet]: raw,
      [S.K.state]: E.freshState(sheet, keep),
      [S.K.owner]: prev?.owner && keep ? prev.owner : ui.me.id,
      [S.K.name]: ids.length > 1 ? `${sheet.name} ${i + 1}` : sheet.name,
    };
  });
  await S.writeMeta(patches, ui.me);
  saveToLibrary(raw);
  ui.actorId = ids[0];
  S.store.set(actorKey(), ui.actorId);
  ui.editor.msg = `✓ Привязано к ${ids.length} ${ids.length === 1 ? "токену" : "токенам"}`;
  ui.editor.ok = true;
  render();
  renderContent(true);
}

async function saveToActor() {
  const sheet = editorStatus();
  const actor = ui.combatants.get(ui.editor.from);
  if (!sheet || !actor) return renderContent(true);
  const raw = JSON.parse(ui.editor.text);
  await S.writeMeta({ [actor.id]: { [S.K.sheet]: raw, [S.K.state]: E.freshState(sheet, actor.state) } }, ui.me);
  saveToLibrary(raw);
  ui.editor.msg = `✓ Лист «${actor.name}» обновлён`;
  renderContent(true);
}

async function unbind(actor) {
  await S.writeMeta({ [actor.id]: { [S.K.sheet]: null, [S.K.state]: null, [S.K.owner]: null, [S.K.name]: null } }, ui.me);
  ui.actorId = null;
}

const EXAMPLE = {
  name: "Торин",
  type: "pc",
  level: 5,
  ac: 18,
  hp: 44,
  str: 16, dex: 12, con: 14, int: 8, wis: 12, cha: 10,
  saves: ["str", "con"],
  skills: ["Атлетика", "Внимательность", "Запугивание"],
  resist: [],
  actions: [
    { name: "Мультиатака", multi: ["Длинный меч", "Длинный меч"] },
    { name: "Длинный меч", attack: "str", damage: "1d8+3 рубящий" },
    { name: "Длинный лук", attack: "dex", damage: "1d8+1 колющий" },
    { name: "Второе дыхание", heal: "1d10+5", self: true, uses: 1 },
    { name: "Всплеск действий", uses: 1, effect: "дополнительное действие" },
  ],
};

// ───────────────────────── рендер ─────────────────────────
const root = () => document.getElementById("app");

function render() {
  const r = root();
  if (!ui.sceneReady) {
    r.replaceChildren(h("div", { class: "empty" }, "Откройте сцену, чтобы начать."));
    return;
  }
  if (!r.querySelector("#header")) {
    r.replaceChildren(h("div", { id: "header" }), h("nav", { id: "tabs" }), h("main", { id: "content" }));
  }
  renderHeader();
  renderTabs();
  renderContent(false);
}

function renderHeader() {
  const actor = currentActor();
  const actors = myActors();
  const sel = h(
    "select",
    {
      class: "actor-select",
      onchange: (e) => {
        ui.actorId = e.target.value || null;
        S.store.set(actorKey(), ui.actorId);
        ui.riders.clear();
        render();
      },
    },
    h("option", { value: "" }, actors.length ? "— кто действует —" : "— нет персонажей —"),
    actors.map((c) => h("option", { value: c.id, selected: c.id === actor?.id }, `${c.sheet?.type === "npc" ? "👹 " : "🧝 "}${c.name}`)),
  );

  const targets = currentTargets();
  const addable = [...ui.combatants.values()].filter(
    (c) => c.sheet && c.id !== ui.actorId && !ui.selection.includes(c.id) && (isGM() || c.visible),
  );
  const chips = targets.map((t) =>
    h(
      "span",
      { class: `chip ${t.sheet ? "" : "chip-bare"}` },
      t.name,
      t.sheet
        ? h("small", {}, canSeeNumbers(t) ? ` КД ${t.sheet.ac} · ${t.state.hp.cur}/${t.state.hp.max}` : ` ${S.statusWord(t.state)}`)
        : h("small", {}, " без листа"),
      h("button", { class: "x", title: "Убрать", onclick: () => OBR.player.deselect([t.id]) }, "×"),
    ),
  );

  root().querySelector("#header").replaceChildren(
    ...[
    h("div", { class: "row" }, sel, actor ? actorBadges(actor) : null),
    actor?.error ? h("div", { class: "err" }, actor.error) : null,
    actor?.sheet ? hpBlock(actor) : null,
    h(
      "div",
      { class: "targets" },
      h("span", { class: "lbl" }, "Цели:"),
      chips.length ? chips : h("span", { class: "hint" }, "выделите токены на карте"),
      addable.length
        ? h(
            "select",
            { class: "add-target", onchange: (e) => e.target.value && OBR.player.select([e.target.value], false) },
            h("option", { value: "" }, "+ цель"),
            addable.map((c) => h("option", { value: c.id }, c.name)),
          )
        : null,
    ),
    ].filter(Boolean),
  );
}

function actorBadges(a) {
  if (!a.sheet) return null;
  return h("span", { class: "badges" }, h("span", { class: "badge" }, `КД ${a.sheet.ac}`), h("span", { class: "badge" }, `иниц. ${E.signed(a.sheet.init)}`));
}

function hpBlock(a) {
  const { cur, max, temp } = a.state.hp;
  const pct = Math.max(0, Math.min(100, (cur / max) * 100));
  const color = cur === 0 ? "var(--danger)" : pct <= 50 ? "var(--warn)" : "var(--ok)";
  const slots = Object.entries(a.sheet.slots).filter(([, n]) => n > 0);
  const targetsN = currentTargets().filter((t) => t.sheet).length;
  return h(
    "div",
    { class: "hp" },
    h(
      "div",
      { class: "hpbar" },
      h("div", { class: "hpfill", style: `width:${pct}%;background:${color}` }),
      h("span", {}, `❤ ${cur} / ${max}${temp ? ` (+${temp} врем.)` : ""}`),
    ),
    h(
      "div",
      { class: "row small" },
      h("input", {
        class: "num", type: "number", min: "1", placeholder: "ХП", value: ui.hpAmount,
        oninput: (e) => (ui.hpAmount = e.target.value),
        onkeydown: (e) => e.key === "Enter" && doHp("damage"),
      }),
      h("button", { class: "mini danger", title: "Урон", onclick: () => doHp("damage") }, "− урон"),
      h("button", { class: "mini ok", title: "Лечение", onclick: () => doHp("heal") }, "+ лечение"),
      h("button", { class: "mini", title: "Временные ХП", onclick: () => doHp("temp") }, "врем."),
      h("span", { class: "hint" }, targetsN ? `→ целям (${targetsN})` : "→ себе"),
    ),
    a.state.conc
      ? h(
          "div",
          { class: "row small" },
          h("span", { class: "badge conc" }, `◎ концентрация: ${a.state.conc}`),
          h("button", { class: "mini", onclick: () => dropConc(a) }, "прервать"),
        )
      : null,
    cur === 0 && a.sheet.type === "pc"
      ? h(
          "div",
          { class: "row small" },
          h("span", { class: "badge danger" }, `💀 успехи ${a.state.death.s}/3 · провалы ${a.state.death.f}/3`),
          h("button", { class: "mini", onclick: () => commit(E.performDeathSave({ actor: a })) }, "спасбросок от смерти"),
        )
      : null,
    slots.length
      ? h(
          "div",
          { class: "slots" },
          "Ячейки: ",
          slots.map(([lvl, n]) => {
            const left = E.slotsLeft(a.sheet, a.state, +lvl);
            return h("span", { class: "slot", title: `${lvl} уровень: ${left} из ${n}` }, `${lvl}: `, "●".repeat(Math.max(0, left)) + "○".repeat(Math.max(0, n - left)));
          }),
        )
      : null,
  );
}

async function dropConc(a) {
  const st = { ...a.state, conc: null };
  await commit({
    entry: { id: E.uid(), ts: Date.now(), actor: a.name, actorId: a.id, title: `прекращает концентрацию на «${a.state.conc}»`, icon: "◎", lines: [], warns: [] },
    states: { [a.id]: st },
  });
}

const TABS = [
  ["act", "Действия"],
  ["checks", "Проверки"],
  ["log", "Журнал"],
  ["sheet", "Лист"],
];

function renderTabs() {
  root().querySelector("#tabs").replaceChildren(
    ...TABS.map(([id, label]) =>
      h(
        "button",
        {
          class: `tab ${ui.tab === id ? "active" : ""}`,
          onclick: () => {
            ui.tab = id;
            renderTabs();
            renderContent(true);
          },
        },
        label,
      ),
    ),
  );
}

function renderContent(force) {
  const el = root().querySelector("#content");
  if (!el) return;
  if (ui.tab === "sheet" && !force) return refreshSheetTab();
  const view = { act: viewActions, checks: viewChecks, log: viewLog, sheet: viewSheet }[ui.tab];
  el.replaceChildren(view());
}

function modeToggle() {
  const b = (m, label) => h("button", { class: `seg ${ui.mode === m ? "on" : ""}`, onclick: () => ((ui.mode = ui.mode === m ? 0 : m), renderContent()) }, label);
  return h("div", { class: "segs" }, b(-1, "Помеха"), b(0, "Обычно"), b(1, "Преимущество"));
}

function viewActions() {
  const a = currentActor();
  if (!a?.sheet) return noActor();
  const groups = [
    ["Атаки и действия", a.sheet.actions.filter((x) => !x.spell)],
    ["Заклинания", a.sheet.actions.filter((x) => x.spell)],
  ];
  const ridersBox = a.sheet.riders.length
    ? h(
        "div",
        { class: "riders" },
        a.sheet.riders.map((r, i) =>
          h(
            "label",
            { class: "rider" },
            h("input", { type: "checkbox", checked: ui.riders.has(i), onchange: (e) => (e.target.checked ? ui.riders.add(i) : ui.riders.delete(i)) }),
            ` ${r.name} (+${r.damage})`,
          ),
        ),
        h("span", { class: "hint" }, "добавится к следующему попаданию"),
      )
    : null;
  const last = ui.log.find((e) => e.actorId === a.id) || ui.log[0];
  return h(
    "div",
    {},
    modeToggle(),
    ridersBox,
    groups
      .filter(([, list]) => list.length)
      .map(([title, list]) => h("section", {}, h("h3", {}, title), h("div", { class: "actions" }, list.map((act) => actionButton(a, act))))),
    a.sheet.actions.length ? null : h("p", { class: "hint" }, "В листе нет действий — добавьте их во вкладке «Лист»."),
    h("div", { class: "row" }, restButton(a)),
    last ? h("section", {}, h("h3", {}, "Последний результат"), entryCard(last)) : null,
  );
}

function actionButton(a, act) {
  let uses = "";
  if (act.uses) uses = ` ${act.uses - (a.state.uses[act.name] || 0)}/${act.uses}`;
  let blocked = false;
  if (act.level && a.sheet.slots[act.level] != null && E.slotsLeft(a.sheet, a.state, act.level) <= 0) blocked = true;
  if (act.uses && (a.state.uses[act.name] || 0) >= act.uses) blocked = true;
  return h(
    "button",
    { class: `act ${blocked ? "spent" : ""}`, title: act.note || "", onclick: () => doAction(act.name) },
    h("b", {}, act.name, uses ? h("small", {}, uses) : null),
    h("small", {}, E.describeAction(act, a.sheet)),
  );
}

function restButton(a) {
  return h(
    "button",
    {
      class: `mini ${ui.confirmRest ? "danger" : ""}`,
      onclick: async () => {
        if (!ui.confirmRest) {
          ui.confirmRest = true;
          renderContent();
          setTimeout(() => ((ui.confirmRest = false), renderContent()), 3000);
          return;
        }
        ui.confirmRest = false;
        await commit({
          entry: { id: E.uid(), ts: Date.now(), actor: a.name, actorId: a.id, title: "долгий отдых: ХП, ячейки и умения восстановлены", icon: "🌙", lines: [], warns: [] },
          states: { [a.id]: E.restState(a.sheet) },
        });
      },
    },
    ui.confirmRest ? "Точно отдохнуть?" : "🌙 Долгий отдых",
  );
}

function noActor() {
  return h(
    "div",
    { class: "empty" },
    h("p", {}, isGM() ? "Выберите, кто действует, в списке сверху." : "Ваш персонаж ещё не привязан к токену."),
    h("p", { class: "hint" }, "Вкладка «Лист»: загрузите JSON из Long Story Short, выделите свой токен и нажмите «Привязать»."),
    h("button", { onclick: () => ((ui.tab = "sheet"), render(), renderContent(true)) }, "Открыть «Лист»"),
  );
}

function viewChecks() {
  const a = currentActor();
  const gmBlock = isGM() ? groupSaveBlock() : null;
  if (!a?.sheet) return h("div", {}, noActor(), gmBlock);
  const s = a.sheet;
  return h(
    "div",
    {},
    modeToggle(),
    h(
      "table",
      { class: "abil" },
      E.ABILITIES.map((ab) =>
        h(
          "tr",
          {},
          h("td", {}, h("b", {}, E.ABILITY_RU[ab]), h("small", {}, ` ${s.scores[ab]}`)),
          h("td", {}, h("button", { class: "mini", onclick: () => doCheck("check", ab) }, `проверка ${E.signed(s.mods[ab])}`)),
          h("td", {}, h("button", { class: "mini", onclick: () => doCheck("save", ab) }, `спасбросок ${E.signed(s.saves[ab])}`)),
        ),
      ),
    ),
    h("div", { class: "row" }, h("button", { class: "mini", onclick: () => doCheck("init") }, `Инициатива ${E.signed(s.init)}`)),
    h("h3", {}, "Навыки"),
    h(
      "div",
      { class: "skills" },
      s.skills.map((sk, i) =>
        h("button", { class: `skill ${sk.prof ? "prof" : ""}`, onclick: () => doCheck("skill", i) }, h("span", {}, sk.name), h("b", {}, E.signed(sk.bonus))),
      ),
    ),
    gmBlock,
  );
}

function groupSaveBlock() {
  let ability = "dex";
  let dc = 13;
  return h(
    "section",
    { class: "gm" },
    h("h3", {}, "Мастеру"),
    h(
      "div",
      { class: "row" },
      h("select", { onchange: (e) => (ability = e.target.value) }, E.ABILITIES.map((ab) => h("option", { value: ab, selected: ab === ability }, E.ABILITY_RU_FULL[ab]))),
      h("input", { class: "num", type: "number", value: String(dc), oninput: (e) => (dc = parseInt(e.target.value, 10) || 10) }),
      h(
        "button",
        {
          class: "mini",
          onclick: () => {
            const targets = ui.selection.map((id) => ui.combatants.get(id) || (ui.itemsById.get(id) && S.bareTarget(ui.itemsById.get(id)))).filter(Boolean);
            if (!targets.length) return OBR.notification.show("Выделите токены на карте", "WARNING");
            commit(E.performGroupSave({ by: ui.me.name, targets, ability, dc }));
          },
        },
        "Бросить",
      ),
    ),
    h("div", { class: "row" }, h("button", { class: "mini", onclick: rollInitiativeForSelection }, "Инициатива для выделенных (или всех с листами)")),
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
      h("label", { class: "rider" }, h("input", { type: "checkbox", checked: notify, onchange: (e) => S.store.set(S.NOTIFY_KEY, e.target.checked) }), " всплывающие уведомления"),
      h("button", { class: "mini", onclick: () => ((ui.log = []), S.store.set(S.logKey(), []), renderContent()) }, "очистить"),
    ),
    ui.log.length ? ui.log.map(entryCard) : h("p", { class: "hint" }, "Пока пусто. Здесь появятся все броски всех игроков."),
  );
}

// Вкладка «Лист» не перерисовывается целиком от событий сцены — чтобы не сбивать курсор в редакторе.
function refreshSheetTab() {
  const n = ui.selection.filter((id) => S.isToken(ui.itemsById.get(id))).length;
  const btn = document.getElementById("bind-btn");
  if (btn) btn.textContent = `Привязать к выделенным токенам (${n})`;
}

function viewSheet() {
  const ed = ui.editor;
  const actor = currentActor();
  const nSel = ui.selection.filter((id) => S.isToken(ui.itemsById.get(id))).length;
  const lib = library();
  const spells = searchSpells(ui.spellQuery).slice(0, 40);
  const status = h("div", { id: "ed-status", class: ed.ok === false ? "err" : "okmsg" }, ed.msg);

  const textarea = h("textarea", {
    spellcheck: false,
    rows: 12,
    placeholder: "Сюда загрузится лист. Можно вставить JSON вручную.",
    value: ed.text,
    oninput: (e) => {
      ed.text = e.target.value;
      editorStatus();
      status.className = ed.ok === false ? "err" : "okmsg";
      status.textContent = ed.msg;
    },
  });

  const m = ui.monster;
  const mInput = (key, w, type = "text") =>
    h("input", { class: "num", style: `width:${w}`, type, value: String(m[key]), title: key, oninput: (e) => (m[key] = type === "number" ? parseInt(e.target.value, 10) || 0 : e.target.value) });

  return h(
    "div",
    {},
    h("section", {}, h("h3", {}, "1. Загрузить"),
      h("div", { class: "row wrap" },
        h("label", { class: "filebtn" }, "📂 Файл .json (LSS или свой)", h("input", { type: "file", accept: ".json,application/json", onchange: (e) => e.target.files[0] && loadFile(e.target.files[0]) })),
        h("button", { class: "mini", onclick: () => (setEditor(EXAMPLE), (ed.lss = null), (ed.warnings = []), renderContent(true)) }, "пример"),
      ),
      ed.lss
        ? h("div", { class: "lss" }, h("small", { class: "hint" }, `Персонажей в файле: ${ed.lss.length}. Выберите:`),
            ed.lss.map((c) => h("button", { class: "mini", onclick: () => pickLss(c.index) }, `${c.name}`, h("small", {}, ` ${c.cls} ${c.level ?? ""}`))))
        : null,
      h("details", { class: "monster" }, h("summary", {}, "Быстрый монстр (для мастера)"),
        h("div", { class: "row wrap" }, mInput("name", "110px"), "КД", mInput("ac", "44px", "number"), "ХП", mInput("hp", "48px", "number"), "атака +", mInput("attack", "40px", "number"), mInput("damage", "120px")),
        h("button", { class: "mini", onclick: () => (setEditor({ name: m.name, type: "npc", ac: m.ac, hp: m.hp, actions: [{ name: "Атака", attack: m.attack, damage: m.damage }] }), renderContent(true)) }, "→ в редактор"),
      ),
      Object.keys(lib).length
        ? h("details", {}, h("summary", {}, `Сохранённые листы (${Object.keys(lib).length})`),
            h("div", { class: "row wrap" }, Object.keys(lib).sort().map((name) =>
              h("span", { class: "chip" }, h("a", { href: "#", onclick: (e) => (e.preventDefault(), setEditor(lib[name]), renderContent(true)) }, name),
                h("button", { class: "x", onclick: () => { const l = library(); delete l[name]; S.store.set("qf-library", l); renderContent(true); } }, "×")))))
        : null,
    ),
    ed.warnings.length ? h("ul", { class: "warnlist" }, ed.warnings.map((w) => h("li", {}, w))) : null,
    h("section", {}, h("h3", {}, "2. Проверить"), textarea, status),
    h("section", {}, h("h3", {}, "3. Привязать"),
      h("div", { class: "row wrap" },
        h("button", { id: "bind-btn", class: "primary", onclick: bindToSelection }, `Привязать к выделенным токенам (${nSel})`),
        ed.from && ui.combatants.get(ed.from) ? h("button", { onclick: saveToActor }, `Сохранить в «${ui.combatants.get(ed.from).name}»`) : null,
      ),
      h("small", { class: "hint" }, "Выделите свой токен на карте. Если выделить несколько (например, 5 гоблинов) — у каждого будут свои ХП."),
    ),
    h("section", {}, h("h3", {}, "Заклинания из справочника"),
      h("input", { class: "search", placeholder: "поиск: огненный, fireball…", value: ui.spellQuery, oninput: (e) => { ui.spellQuery = e.target.value; const box = document.getElementById("spell-list"); box.replaceChildren(...spellRows(searchSpells(ui.spellQuery).slice(0, 40))); } }),
      h("div", { id: "spell-list", class: "spells" }, spellRows(spells)),
    ),
    actor?.sheet && canControl(actor)
      ? h("section", {}, h("h3", {}, `Текущий: ${actor.name}`),
          h("div", { class: "row wrap" },
            h("button", { class: "mini", onclick: () => (setEditor(actor.item.metadata[S.K.sheet], actor.id), (ed.lss = null), (ed.warnings = []), renderContent(true)) }, "открыть в редакторе"),
            h("button", { class: "mini danger", onclick: () => unbind(actor) }, "отвязать от токена"),
          ))
      : null,
  );
}

function spellRows(list) {
  return list.map((sp) =>
    h("div", { class: "spell" },
      h("span", {}, sp.name, h("small", {}, ` ${sp.level ? sp.level + " круг" : "заговор"}${sp.concentration ? " · конц." : ""}`)),
      h("button", { class: "mini", onclick: () => addSpell(sp) }, "+"),
    ),
  );
}

// ───────────────────────── запуск ─────────────────────────
function addLog(entry) {
  if (!entry?.id || ui.log.some((e) => e.id === entry.id)) return;
  ui.log.unshift(entry);
  ui.log.length = Math.min(ui.log.length, S.LOG_MAX);
  if (ui.tab === "log" || ui.tab === "act") renderContent();
}

if (!OBR.isAvailable) {
  document.getElementById("app").replaceChildren(
    h("div", { class: "empty" }, h("h2", {}, "Автоброски"), h("p", {}, "Автоброски — расширение для Owlbear Rodeo. Добавьте manifest.json в Owlbear: профиль → Extensions → Add Custom Extension.")),
  );
} else {
  OBR.onReady(async () => {
    ui.me = { id: OBR.player.id, name: await OBR.player.getName(), role: await OBR.player.getRole() };
    ui.actorId = S.store.get(actorKey(), null);
    ui.log = S.store.get(S.logKey(), []);
    S.applyTheme(await OBR.theme.getTheme());
    OBR.theme.onChange(S.applyTheme);

    OBR.broadcast.onMessage(S.CH_LOG, ({ data }) => addLog(data));
    ui.selection = (await OBR.player.getSelection()) || [];
    OBR.player.onChange((p) => {
      const selChanged = JSON.stringify(p.selection || []) !== JSON.stringify(ui.selection);
      ui.selection = p.selection || [];
      ui.me.role = p.role;
      ui.me.name = p.name;
      if (selChanged || ui.tab !== "sheet") render();
    });

    const onScene = async (ready) => {
      ui.sceneReady = ready;
      if (ready) setItems(await OBR.scene.items.getItems());
      render();
    };
    OBR.scene.onReadyChange(onScene);
    OBR.scene.items.onChange((items) => {
      setItems(items);
      render();
    });
    await onScene(await OBR.scene.isReady());
  });
}
