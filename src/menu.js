// Окно атаки (правый клик по цели на карте): атаки оружием и заклинания — и больше ничего.
//
// Кто атакует и кого:
//  • токен, по которому кликнули правой кнопкой, — ЦЕЛЬ;
//  • атакует «ваш» персонаж: последний, кем вы ходили (игроку по умолчанию — свой токен);
//  • выделили сначала своего, потом Shift+клик по целям — ходит первый выделенный;
//  • ⇄ меняет местами: цель становится атакующим, а атакующий — целью.
import OBR from "../vendor/obr-sdk.js";
import * as E from "./engine.js?v=1.9.0";
import * as S from "./shared.js?v=1.9.0";
import { spellCardPlace } from "./results.js?v=1.9.0";
import { spellOf, withSpellFx } from "./spells.js?v=1.9.0";
import { liveEffects } from "./effects.js?v=1.9.0";
import { effectChips } from "./fxview.js?v=1.9.0";

const st = {
  me: null,
  sel: [],
  items: [],
  mode: 0,
  riderSel: new Map(), // добавки, выбранные ДО удара: индекс добавки → уровень ячейки (0 — без ячейки)
  riderExtra: new Set(), // добавки с отмеченным «по особой цели» (кара по нежити/исчадию +1d8)
  busy: false,
  forced: null, // после ⇄: { actor, targets, sel }
  areas: [], // шаблоны AoE Shapes на карте
  aoe: false, // цели — все внутри последнего шаблона
  choosing: null, // заклинание с выбором («Защита от энергии»): его варианты раскрыты под строкой
};

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || (v === false && !(k in el))) continue;
    if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}

async function load() {
  st.sel = (await OBR.player.getSelection()) || [];
  st.items = await OBR.scene.items.getItems(S.isToken);
  st.areas = await OBR.scene.items.getItems(S.isAoeArea); // шаблоны AoE Shapes
}

const isGM = () => st.me.role === "GM";

/** Последний шаблон AoE Shapes этого игрока (у мастера — любой последний). */
const aoeArea = () => S.latestAoe(st.areas || [], st.me.id, isGM());

/** Токены внутри шаблона, если включено «по шаблону»; игроку — только видимые. */
function aoeIds() {
  const area = st.aoe && aoeArea();
  if (!area) return null;
  const tokens = st.items.filter((t) => isGM() || t.visible !== false);
  return S.tokensInAoe(area, tokens).map((t) => t.id);
}

function resolve() {
  const items = new Map(st.items.map((i) => [i.id, i]));
  const cs = new Map();
  for (const it of st.items) {
    const c = S.toCombatant(it);
    if (c?.sheet) cs.set(it.id, withSpellFx(c.sheet) && c);
  }
  return S.resolveAttack({ sel: st.sel, cs, items, me: { id: st.me.id, gm: isGM() }, active: S.store.get(S.actorKey(), null), forced: st.forced, aoe: aoeIds() });
}

function setActive(id) {
  S.store.set(S.actorKey(), id || null);
  st.forced = null;
  st.riderSel.clear();
  st.riderExtra.clear();
}

async function run(make, { needActor = true } = {}) {
  if (st.busy) return;
  st.busy = true;
  try {
    await load(); // свежие ХП и ячейки прямо перед броском
    const ctx = resolve();
    if (needActor && !ctx.actor) return;
    const res = make(ctx);
    if (!res) return;
    for (const r of [res].flat()) await S.commitResult(r, st.me);
    st.mode = 0;
  } catch (e) {
    OBR.notification.show(e.message, "ERROR");
  } finally {
    st.busy = false;
    // перечитать токены: пока шёл бросок, события об изменениях пропускались — иначе покажем старые ячейки
    await load().catch(() => {});
    render();
  }
}

const act = (name, choice = 0) =>
  run(({ actor, targets }) => {
    const riders = [...st.riderSel].map(([rider, level]) => ({ rider, level, extra: st.riderExtra.has(rider) }));
    const res = E.performAction({ actor, targets, actionName: name, mode: st.mode, riders, choice });
    // попал — добавка потрачена, выбор сбрасываем; промах — ячейка цела, выбор остаётся на следующий удар
    if (res.ridersUsed) (st.riderSel.clear(), st.riderExtra.clear());
    return res;
  });

/**
 * Добавки к удару — выбираются ДО атаки: «Божественная кара: 1 ур. +2d8 · 2 ур. +3d8» (уровни с ячейками),
 * «Скрытая атака +3d6». Срабатывают, только если удар попал.
 */
function ridersView(actor) {
  const riders = actor.sheet.riders;
  if (!riders.length) return null;
  const opts = E.riderOptions(actor);
  const toggle = (i, level) => {
    if (st.riderSel.get(i) === level) (st.riderSel.delete(i), st.riderExtra.delete(i));
    else st.riderSel.set(i, level);
    render();
  };
  // «по нежити/исчадию +1d8» — отмечается до броска, только вместе с самой добавкой
  const extraChip = (r, i) =>
    r.extra
      ? h(
          "button",
          {
            class: `chip-btn extra ${st.riderExtra.has(i) ? "on" : ""}`,
            disabled: !st.riderSel.has(i),
            title: st.riderSel.has(i) ? `цель — ${r.extra.vs}` : "сначала выберите уровень",
            onclick: () => (st.riderExtra.has(i) ? st.riderExtra.delete(i) : st.riderExtra.add(i), render()),
          },
          `☠ ${r.extra.vs}`,
          h("b", {}, ` +${r.extra.damage}`),
        )
      : null;
  return h(
    "div",
    { class: "riders" },
    riders.map((r, i) => {
      const mine = opts.filter((o) => o.rider === i);
      // ячейки выбранного уровня кончились — сбросить выбор
      if (st.riderSel.has(i) && !mine.some((o) => o.level === st.riderSel.get(i) && o.left > 0)) (st.riderSel.delete(i), st.riderExtra.delete(i));
      const chip = (o, label) =>
        h(
          "button",
          {
            class: `chip-btn ${st.riderSel.get(i) === o.level ? "on" : ""}`,
            disabled: o.left <= 0,
            title: o.left <= 0 ? `ячейки ${o.level} ур. потрачены — долгий отдых в панели` : "сработает, если удар попадёт",
            onclick: () => toggle(i, o.level),
          },
          label,
          h("b", {}, ` +${o.dice}`),
          o.level ? h("small", { class: "left" }, ` · ${o.left}`) : null,
        );
      if (!r.level) return h("div", { class: "rider-row" }, mine.map((o) => chip(o, r.name)), extraChip(r, i));
      return h(
        "div",
        { class: "rider-row" },
        h("span", { class: "rider-name" }, r.name),
        mine.length ? mine.map((o) => chip(o, `${o.level} ур.`)) : h("span", { class: "hint" }, "нет ячеек"),
        mine.length ? extraChip(r, i) : null,
      );
    }),
  );
}

function stateEntry(actor, title, icon, state) {
  return { entry: { id: E.uid(), ts: Date.now(), actor: actor.name, actorId: actor.id, title, icon, lines: [], warns: [] }, states: { [actor.id]: state } };
}

// ───────────────────────── отрисовка ─────────────────────────

// Атаки — с броском попадания: оружие, мультиатака, когти и укусы. Способности — по цели без броска
// попадания: спасбросок или урон (Богохульство паладина, дыхание дракона). Умения без действия по цели
// (вроде «Божественного чувства») в окно атаки не входят.
const attacksOf = (sheet) => sheet.actions.filter((a) => !a.spell && (a.kind === "attack" || a.kind === "multi"));
const abilitiesOf = (sheet) => sheet.actions.filter((a) => !a.spell && (a.kind === "save" || a.kind === "damage"));
const spellsOf = (sheet) => sheet.actions.filter((a) => a.spell);

// Значки (SVG, цвет — от текста, чтобы работали в светлой и тёмной теме Owlbear).
const SVG = {
  // d20: шестиугольник с гранью посередине
  d20: '<path d="M12 2.5 20.5 7.3v9.4L12 21.5l-8.5-4.8V7.3Z"/><path class="face" d="M12 7.2l4.6 8H7.4Z"/><path d="M12 2.5v4.7M3.5 16.7l3.9-1.5M20.5 16.7l-3.9-1.5M3.5 7.3 12 7.2l8.5.1M7.4 15.2 12 21.5l4.6-6.3"/>',
  // скрещённые мечи
  attacks: '<path d="M3.5 3.5 15 15M12.6 17.4l4.8-4.8M15 15l3.6 3.6M20.5 3.5 9 15M6.6 12.6l4.8 4.8M9 15l-3.6 3.6"/><circle cx="19.6" cy="19.6" r="1.3"/><circle cx="4.4" cy="19.6" r="1.3"/>',
  // молния — особые способности
  abilities: '<path d="M13.5 2.5 5 13.5h6l-1.5 8 8.5-11h-6Z"/>',
  // искры — заклинания
  spells: '<path d="M10 3.5c.6 3.6 2.4 5.4 6 6-3.6.6-5.4 2.4-6 6-.6-3.6-2.4-5.4-6-6 3.6-.6 5.4-2.4 6-6Z"/><path d="M18 13.5c.3 1.8 1.2 2.7 3 3-1.8.3-2.7 1.2-3 3-.3-1.8-1.2-2.7-3-3 1.8-.3 2.7-1.2 3-3Z"/>',
};
function svgIcon(name) {
  const span = document.createElement("span");
  span.className = `ico ico-${name}`;
  span.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${SVG[name]}</svg>`;
  return span;
}

// ───────── карточка заклинания при наведении (spell.html) ─────────
// Наведение на заклинание открывает карточку вплотную к окну по ПКМ (справа, а если не влезает — слева;
// поверх него нельзя: Owlbear рисует окно по ПКМ над всплывающими окнами); дальше она показывает последнее
// заклинание под мышью, пока открыто окно атаки. Наведение на атаку или способность, смена вкладки — закрывается.
const card = { timer: null, open: false };
function hoverSpell(sp) {
  clearTimeout(card.timer);
  card.timer = setTimeout(() => showCard(sp).catch((e) => console.warn("[Автоброски] карточка заклинания:", e)), 250);
}
async function showCard(sp) {
  S.store.set(S.spellShowKey(), { id: sp.id, at: Date.now() });
  if (card.open) return; // открытая карточка сама переключится по записи выше
  const [vw, vh, tok] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight(), S.selectionOnScreen()]);
  // рядом с окном по ПКМ: его высота — наша (Owlbear подгоняет окно под fitHeight), клик — на токене
  const place = spellCardPlace({ ...tok, half: Math.min(tok.half, 40) }, window.innerHeight, vw, vh, S.SPELL_WIDTH);
  card.open = true;
  await OBR.popover.open(S.spellConfig(place, sp.id));
}
function hideCard() {
  clearTimeout(card.timer);
  if (!card.open) return;
  card.open = false;
  OBR.popover.close(S.SPELL_ID).catch(() => {});
}

/** Строка действия: название слева, коротко бонус и урон справа; у заклинаний полное описание — в карточке. */
function actionButton(actor, a) {
  const left = a.uses ? a.uses - (actor.state.uses[a.name] || 0) : null;
  const noSlot = a.level && actor.sheet.slots[a.level] != null && E.slotsLeft(actor.sheet, actor.state, a.level) <= 0;
  const full = E.describeAction(a, actor.sheet);
  const sp = a.spell ? spellOf(a) : null;
  // заклинание с выбором варианта: первое нажатие раскрывает варианты, сотворение — по варианту
  const choose = a.fx?.choose?.length ? a.fx.choose : null;
  const open = choose && st.choosing === a.name;
  const row = h(
    "button",
    {
      class: `act-row ${left === 0 || noSlot ? "spent" : ""} ${open ? "open" : ""}`,
      title: sp ? null : `${a.name}: ${full}${a.note ? `\n${a.note}` : ""}`,
      disabled: st.busy,
      "aria-expanded": choose ? String(!!open) : null,
      onclick: () => (choose ? ((st.choosing = open ? null : a.name), render()) : act(a.name)),
      onmouseenter: () => (sp ? hoverSpell(sp) : hideCard()),
      onmouseleave: () => clearTimeout(card.timer),
    },
    h("span", { class: "nm" }, a.name),
    left != null ? h("span", { class: "uses" }, `${left}/${a.uses}`) : null,
    h("span", { class: "br" }, choose ? `${E.briefAction(a) ? E.briefAction(a) + " · " : ""}выбор ▾` : E.briefAction(a)),
  );
  if (!open) return row;
  return [
    row,
    h(
      "div",
      { class: "choose-row" },
      choose.map((o, i) => h("button", { class: "chip-btn", title: o.text || o.label, disabled: st.busy, onclick: () => ((st.choosing = null), act(a.name, i)) }, o.label)),
    ),
  ];
}

/** Ячейки круга: точки и −/+ — потратить или вернуть ячейку вручную (особые умения вроде атак лютней). */
function slotDots(actor, lvl) {
  const n = actor.sheet.slots[lvl];
  if (n == null) return null;
  const left = Math.max(0, E.slotsLeft(actor.sheet, actor.state, lvl));
  const change = (d) =>
    run(({ actor: a }) => {
      const used = (a.state.slots || {})[lvl] || 0;
      const next = Math.min(n, Math.max(0, used + d));
      if (next === used) return null;
      const title = d > 0 ? `тратит ячейку ${lvl} круга (вручную)` : `возвращает ячейку ${lvl} круга (вручную)`;
      return stateEntry(a, title, "✨", { ...a.state, slots: { ...(a.state.slots || {}), [lvl]: next } });
    });
  return h(
    "span",
    { class: "slots" },
    h("button", { class: "slot-btn", title: `потратить ячейку ${lvl} круга`, "aria-label": `потратить ячейку ${lvl} круга`, disabled: st.busy || left <= 0, onclick: () => change(1) }, "−"),
    h("span", { class: "dots", title: `осталось ячеек: ${left} из ${n}` }, "●".repeat(left) + "○".repeat(Math.max(0, n - left))),
    h("button", { class: "slot-btn", title: `вернуть ячейку ${lvl} круга`, "aria-label": `вернуть ячейку ${lvl} круга`, disabled: st.busy || left >= n, onclick: () => change(-1) }, "+"),
  );
}

function listView(actor, list, empty) {
  return list.length ? h("div", { class: "list" }, list.map((a) => actionButton(actor, a))) : h("p", { class: "empty" }, empty);
}

function spellsView(actor) {
  const spells = spellsOf(actor.sheet);
  const out = [];
  if (actor.state.conc)
    out.push(
      h(
        "div",
        { class: "row conc" },
        h("span", {}, `◎ ${actor.state.conc}`),
        h("button", { class: "mini", onclick: () => run(({ actor: a }) => stateEntry(a, `прекращает концентрацию на «${a.state.conc}»`, "◎", { ...a.state, conc: null })) }, "прервать"),
      ),
    );
  // круги — с заклинаниями и с ячейками (ячейку можно потратить вручную, даже если заклинаний этого круга нет)
  const slotLevels = Object.keys(actor.sheet.slots || {}).map(Number).filter((l) => actor.sheet.slots[l] > 0);
  const levels = [...new Set([...spells.map((a) => a.level || 0), ...slotLevels])].sort((a, b) => a - b);
  if (!levels.length) return [...out, h("p", { class: "empty" }, "Заклинаний нет.")];
  for (const lvl of levels) {
    const list = spells.filter((a) => (a.level || 0) === lvl);
    out.push(h("div", { class: "lvl" }, h("span", {}, lvl ? `${lvl} круг` : "Заговоры"), lvl ? slotDots(actor, lvl) : null));
    if (list.length) out.push(h("div", { class: "list" }, list.map((a) => actionButton(actor, a))));
  }
  return out;
}

// ───────── эффекты на токенах (Благословение, паралич, Огонь фей…) ─────────
const combatantById = (id) => {
  const it = st.items.find((i) => i.id === id);
  return it ? S.toCombatant(it) : null;
};
/** Состояние заклинателя — проверить, держит ли он ещё концентрацию (нет на сцене — эффект кончился). */
const casterState = (id) => combatantById(id)?.state ?? undefined;
const ownsToken = (id) => combatantById(id)?.owner === st.me.id;

function fxRemove(bearerId, e) {
  run(
    () => {
      const c = combatantById(bearerId);
      return c?.sheet ? E.removeEffectBy({ by: st.me.name, target: c, effectId: e.id }) : null;
    },
    { needActor: false },
  );
}
function fxRoll(bearerId, e) {
  run(
    () => {
      const c = combatantById(bearerId);
      return c?.sheet ? E.performRepeatSave({ target: c, effectId: e.id }) : null;
    },
    { needActor: false },
  );
}
/** Значки эффектов носителя: снять — мастер или заклинатель; повторный бросок — мастер или хозяин носителя. */
function fxRow(c, label) {
  if (!c?.state) return null;
  const live = liveEffects(c.state, casterState);
  return effectChips(h, live, {
    label,
    busy: st.busy,
    canRemove: (e) => isGM() || ownsToken(e.byId),
    canRoll: () => isGM() || c.owner === st.me.id,
    onRemove: (e) => fxRemove(c.id, e),
    onRoll: (e) => fxRoll(c.id, e),
  });
}

const TAB_KEY = "qf-menu-tab";

function render() {
  const app = document.getElementById("menu");
  const { actor, targets, actors, mine } = resolve();
  const gm = isGM();

  const icon = (c) => (c.sheet.type === "npc" ? "👹" : "🧝");
  // Список «кто атакует» — только когда есть из кого выбирать; у игрока с одним листом — просто имя.
  const who =
    !gm && actors.length <= 1
      ? h("span", { class: "who who-one" }, actor ? `${icon(actor)} ${actor.name}` : "— нет персонажа —")
      : h(
          "select",
          { class: "who", onchange: (e) => (setActive(e.target.value), render()) },
          h("option", { value: "" }, gm ? "— кто атакует —" : "— персонаж —"),
          actors.map((c) => h("option", { value: c.id, selected: c.id === actor?.id }, `${icon(c)} ${c.name}`)),
        );
  // ⇄: цель становится атакующим (если вы ею управляете), атакующий — целью.
  const swapTo = !st.aoe && targets.length === 1 && mine(targets[0]) ? targets[0] : null;
  const swap = h(
    "button",
    {
      class: "mini swap",
      title: swapTo ? `Атакует «${swapTo.name}»${actor ? `, цель — «${actor.name}»` : ""}` : "Поменять местами можно, когда выбрана одна цель, которой вы управляете",
      disabled: !swapTo,
      onclick: () => {
        S.store.set(S.actorKey(), swapTo.id);
        st.forced = { actor: swapTo.id, targets: actor ? [actor.id] : [], sel: [...st.sel] };
        st.riderSel.clear();
        render();
      },
    },
    "⇄",
  );
  const tgtText = targets.map((t) => t.name).join(", ");
  const head = h("div", { class: "row head" }, who, swap);
  // Шаблон AoE Shapes на карте — можно бить по всем, кто внутри (огненный шар, дыхание дракона…)
  const area = aoeArea();
  const aoeBtn = area
    ? h(
        "button",
        { class: `chip-btn aoe ${st.aoe ? "on" : ""}`, title: "цели — все токены внутри вашего последнего шаблона AoE Shapes", onclick: () => ((st.aoe = !st.aoe), (st.forced = null), render()) },
        "◬ по шаблону",
      )
    : null;
  if (st.aoe && !area) st.aoe = false;
  const tgt = h(
    "div",
    { class: "row tgt-row" },
    h("span", { class: "tgt", title: tgtText }, targets.length ? `${st.aoe ? "◬" : "→"} ${tgtText}` : st.aoe ? "◬ в шаблоне никого" : actor ? "без цели" : ""),
    aoeBtn,
  );

  if (!actor) {
    app.replaceChildren(
      ...[
        head,
        tgt,
        // эффекты на цели видны и без атакующего: мастер может снять ошибочный
        ...targets.filter((t) => t.sheet).slice(0, 3).map((t) => fxRow(t, targets.length > 1 ? t.name : "цель")),
        h("p", { class: "hint" }, gm ? "Выберите, кто атакует, или нажмите ⇄." : "Ваш персонаж ещё не на карте — его ставит мастер."),
      ].filter(Boolean),
    );
    return fitHeight();
  }

  // Помеха / обычно / преимущество — красный, обычный и зелёный d20; повторное нажатие — обратно «обычно».
  const seg = (m, cls, label) =>
    h("button", { class: `seg die ${cls} ${st.mode === m ? "on" : ""}`, title: label, "aria-label": label, "aria-pressed": String(st.mode === m), onclick: () => ((st.mode = st.mode === m ? 0 : m), render()) }, svgIcon("d20"));
  // Вкладки — значками, с числом действий; пустая вкладка тоже есть (внутри — «… нет»).
  const lists = { weapons: attacksOf(actor.sheet), abilities: abilitiesOf(actor.sheet), spells: spellsOf(actor.sheet) };
  let tab = S.store.get(TAB_KEY, "weapons");
  if (!lists[tab]) tab = "weapons";
  if (tab !== "spells") hideCard();
  const tabBtn = (id, ico, label) =>
    h(
      "button",
      { class: `tab ${tab === id ? "active" : ""} ${lists[id].length ? "" : "none"}`, "data-tab": id, title: `${label}: ${lists[id].length}`, "aria-label": label, onclick: () => (S.store.set(TAB_KEY, id), render()) },
      svgIcon(ico),
      lists[id].length ? h("span", { class: "n" }, lists[id].length) : null,
    );
  const body =
    tab === "spells" ? spellsView(actor) : tab === "abilities" ? listView(actor, lists.abilities, "Способностей нет.") : [ridersView(actor), listView(actor, lists.weapons, "Атак нет.")];

  // эффекты на целях (до трёх) и на атакующем
  const fxTargets = targets.filter((t) => t.sheet).slice(0, 3).map((t) => fxRow(t, targets.length > 1 ? t.name : "цель"));
  const fxActor = targets.some((t) => t.id === actor.id) ? null : fxRow(actor, gm ? actor.name : "вы");

  app.replaceChildren(
    ...[
      head,
      tgt,
      ...fxTargets,
      fxActor,
      h(
        "div",
        { class: "bar" },
        h("div", { class: "segs dice" }, seg(-1, "dis", "Помеха"), seg(0, "norm", "Обычно"), seg(1, "adv", "Преимущество")),
        h("nav", { class: "tabs" }, tabBtn("weapons", "attacks", "Атаки"), tabBtn("abilities", "abilities", "Способности"), tabBtn("spells", "spells", "Заклинания")),
      ),
      h("div", { class: "body" }, body),
    ].filter(Boolean),
  );
  fitHeight();
}

/** Подогнать высоту окна в Owlbear под содержимое (без пустоты внизу и без лишней прокрутки). */
let fitTimer = null;
function fitHeight() {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(() => {
    // Меряем без ограничения высоты и без прокрутки: полоса прокрутки отнимает ширину и меняет переносы.
    const menu = document.getElementById("menu");
    const body = menu.querySelector(".body");
    menu.style.maxHeight = "none";
    if (body) body.style.overflow = "visible";
    const natural = Math.ceil(menu.getBoundingClientRect().height) + 1;
    menu.style.maxHeight = "";
    if (body) body.style.overflow = "";
    const want = Math.max(S.MENU_MIN, Math.min(S.MENU_MAX, natural));
    if (Math.abs(want - window.innerHeight) <= 2) return;
    S.store.set(S.MENU_H_KEY, want);
    OBR.contextMenu.create(S.menuConfig(want));
  }, 30);
}

OBR.onReady(async () => {
  // Окно открылось по правому клику, а правый клик выделяет токен: фоновый скрипт не примет это
  // выделение за выбор «кем ходить» (см. trackSelection в background.js).
  S.store.set(S.menuOpenKey(), { at: Date.now(), sel: (await OBR.player.getSelection()) || [] });
  // пока окно открыто — окно результатов не встанет под него (см. showResult в background.js)
  S.store.set(S.menuAliveKey(), Date.now());
  setInterval(() => S.store.set(S.menuAliveKey(), Date.now()), 500);
  st.me = { id: OBR.player.id, name: await OBR.player.getName(), role: await OBR.player.getRole() };
  // «кем ходить» мог смениться (выделили свой токен) — перерисовать
  window.addEventListener("storage", (e) => {
    if (e.key === S.actorKey()) render();
    if (e.key === S.spellShowKey() && S.store.get(S.spellShowKey(), null)?.closed) card.open = false; // закрыли крестиком
  });
  S.applyTheme(await OBR.theme.getTheme());
  await load();
  render();
  OBR.player.onChange(async (p) => {
    st.me.role = p.role;
    st.me.name = p.name;
    await load();
    render();
  });
  // Сцена меняется часто (туман, Marked!, перетаскивание) — перечитываем не чаще раза в 120 мс.
  let timer = null;
  OBR.scene.items.onChange(() => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (st.busy) return;
      await load();
      render();
    }, 120);
  });
});
