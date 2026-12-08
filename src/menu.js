// Окно атаки (правый клик по цели на карте): атаки оружием и заклинания — и больше ничего.
//
// Кто атакует и кого:
//  • токен, по которому кликнули правой кнопкой, — ЦЕЛЬ;
//  • атакует «ваш» персонаж: последний, кем вы ходили (игроку по умолчанию — свой токен);
//  • выделили сначала своего, потом Shift+клик по целям — ходит первый выделенный;
//  • ⇄ меняет местами: цель становится атакующим, а атакующий — целью.
import OBR from "../vendor/obr-sdk.js";
import * as E from "./engine.js";
import * as S from "./shared.js";

const st = {
  me: null,
  sel: [],
  items: [],
  mode: 0,
  riders: new Set(),
  busy: false,
  forced: null, // после ⇄: { actor, targets, sel }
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
}

const isGM = () => st.me.role === "GM";

function resolve() {
  const gm = isGM();
  const byId = new Map(st.items.map((i) => [i.id, i]));
  const cs = new Map();
  for (const it of st.items) {
    const c = S.toCombatant(it);
    if (c?.sheet) cs.set(it.id, c);
  }
  const mine = (c) => !!c?.sheet && (gm || c.owner === st.me.id);
  const actors = [...cs.values()]
    .filter(mine)
    .sort((a, b) => (a.sheet.type === b.sheet.type ? a.name.localeCompare(b.name, "ru") : a.sheet.type === "pc" ? -1 : 1));

  let active = cs.get(S.store.get(S.actorKey(), null));
  if (!mine(active)) active = gm ? null : actors[0] || null;

  const sel = st.sel.filter((id) => byId.has(id));
  let actor = active;
  let targetIds = sel;
  const first = cs.get(sel[0]);
  if (st.forced && st.forced.sel.join() === sel.join() && cs.get(st.forced.actor)) {
    actor = cs.get(st.forced.actor);
    targetIds = st.forced.targets;
  } else if (active && sel.includes(active.id)) {
    targetIds = sel.filter((id) => id !== active.id);
  } else if (sel.length >= 2 && mine(first) && (!gm || first.sheet.type === "npc")) {
    // Выделили своего, потом Shift+клик по целям — ходит первый выделенный.
    actor = first;
    targetIds = sel.slice(1);
  }
  const targets = targetIds
    .filter((id) => id !== actor?.id)
    .map((id) => cs.get(id) || (byId.get(id) ? S.bareTarget(byId.get(id)) : null))
    .filter(Boolean);
  return { actor, targets, actors, mine };
}

function setActive(id) {
  S.store.set(S.actorKey(), id || null);
  st.forced = null;
  st.riders.clear();
}

async function run(make) {
  if (st.busy) return;
  st.busy = true;
  try {
    await load(); // свежие ХП и ячейки прямо перед броском
    const ctx = resolve();
    if (!ctx.actor) return;
    const res = make(ctx);
    if (!res) return;
    for (const r of [res].flat()) {
      if (r.ridersUsed) st.riders.clear();
      await S.commitResult(r, st.me);
    }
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

const act = (name) =>
  run(({ actor, targets }) => E.performAction({ actor, targets, actionName: name, mode: st.mode, riders: [...st.riders] }));

function stateEntry(actor, title, icon, state) {
  return { entry: { id: E.uid(), ts: Date.now(), actor: actor.name, actorId: actor.id, title, icon, lines: [], warns: [] }, states: { [actor.id]: state } };
}

// ───────────────────────── отрисовка ─────────────────────────

// Атаки — то, что бьёт цель: оружие, мультиатака, дыхание и т.п. Умения вроде «Божественного чувства» сюда не входят.
const WEAPON_KINDS = new Set(["attack", "multi", "save", "damage"]);
const weaponsOf = (sheet) => sheet.actions.filter((a) => !a.spell && WEAPON_KINDS.has(a.kind));
const spellsOf = (sheet) => sheet.actions.filter((a) => a.spell);

function actionButton(actor, a) {
  const left = a.uses ? a.uses - (actor.state.uses[a.name] || 0) : null;
  const noSlot = a.level && actor.sheet.slots[a.level] != null && E.slotsLeft(actor.sheet, actor.state, a.level) <= 0;
  return h(
    "button",
    { class: `act ${left === 0 || noSlot ? "spent" : ""}`, title: a.note || "", disabled: st.busy, onclick: () => act(a.name) },
    h("b", {}, a.name, left != null ? h("small", {}, ` ${left}/${a.uses}`) : null),
    // круг заклинания уже в заголовке группы — в кнопке не повторяем
    h("small", {}, E.describeAction(a, actor.sheet).replace(/ · \d ур\./, "")),
  );
}

function slotDots(actor, lvl) {
  const n = actor.sheet.slots[lvl];
  if (n == null) return null;
  const left = Math.max(0, E.slotsLeft(actor.sheet, actor.state, lvl));
  return h("span", { class: "dots", title: `осталось ячеек: ${left} из ${n}` }, "●".repeat(left) + "○".repeat(Math.max(0, n - left)));
}

function weaponsView(actor) {
  const list = weaponsOf(actor.sheet);
  return list.length ? h("div", { class: "grid" }, list.map((a) => actionButton(actor, a))) : h("p", { class: "empty" }, "Атак нет.");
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
  if (!spells.length) return [...out, h("p", { class: "empty" }, "Заклинаний нет.")];
  const levels = [...new Set(spells.map((a) => a.level || 0))].sort((a, b) => a - b);
  for (const lvl of levels) {
    out.push(h("div", { class: "lvl" }, h("span", {}, lvl ? `${lvl} круг` : "Заговоры"), lvl ? slotDots(actor, lvl) : null));
    out.push(h("div", { class: "grid" }, spells.filter((a) => (a.level || 0) === lvl).map((a) => actionButton(actor, a))));
  }
  return out;
}

const TAB_KEY = "qf-menu-tab";

function render() {
  const app = document.getElementById("menu");
  const { actor, targets, actors, mine } = resolve();
  const gm = isGM();

  const who = h(
    "select",
    { class: "who", onchange: (e) => (setActive(e.target.value), render()) },
    h("option", { value: "" }, gm ? "— кто атакует —" : "— персонаж —"),
    actors.map((c) => h("option", { value: c.id, selected: c.id === actor?.id }, `${c.sheet.type === "npc" ? "👹" : "🧝"} ${c.name}`)),
  );
  // ⇄: цель становится атакующим (если вы ею управляете), атакующий — целью.
  const swapTo = targets.length === 1 && mine(targets[0]) ? targets[0] : null;
  const swap = h(
    "button",
    {
      class: "mini swap",
      title: swapTo ? `Атакует «${swapTo.name}»${actor ? `, цель — «${actor.name}»` : ""}` : "Поменять местами можно, когда выбрана одна цель, которой вы управляете",
      disabled: !swapTo,
      onclick: () => {
        S.store.set(S.actorKey(), swapTo.id);
        st.forced = { actor: swapTo.id, targets: actor ? [actor.id] : [], sel: [...st.sel] };
        st.riders.clear();
        render();
      },
    },
    "⇄",
  );
  const tgtText = targets.map((t) => t.name).join(", ");
  const head = h("div", { class: "row head" }, who, swap);
  const tgt = h("div", { class: "tgt", title: tgtText }, targets.length ? `→ ${tgtText}` : actor ? "без цели" : "");

  if (!actor) {
    app.replaceChildren(
      head,
      tgt,
      h("p", { class: "hint" }, gm ? "Выберите, кто атакует, или нажмите ⇄." : "Ваш персонаж ещё не на карте — его ставит мастер."),
    );
    return fitHeight();
  }

  const seg = (m, label) => h("button", { class: `seg ${st.mode === m ? "on" : ""}`, onclick: () => ((st.mode = st.mode === m ? 0 : m), render()) }, label);
  const riders = actor.sheet.riders.map((r, i) =>
    h(
      "label",
      { class: "rider", title: "добавится к следующему попаданию" },
      h("input", { type: "checkbox", checked: st.riders.has(i), onchange: (e) => (e.target.checked ? st.riders.add(i) : st.riders.delete(i)) }),
      ` ${r.name} +${r.damage}`,
    ),
  );
  const nSpells = spellsOf(actor.sheet).length;
  const tab = S.store.get(TAB_KEY, "weapons");
  const tabBtn = (id, label) => h("button", { class: `tab ${tab === id ? "active" : ""}`, onclick: () => (S.store.set(TAB_KEY, id), render()) }, label);

  app.replaceChildren(
    ...[
      head,
      tgt,
      h("div", { class: "segs" }, seg(-1, "Помеха"), seg(0, "Обычно"), seg(1, "Преим.")),
      riders.length ? h("div", { class: "riders" }, riders) : null,
      h("nav", { class: "tabs" }, tabBtn("weapons", "Оружие"), tabBtn("spells", nSpells ? `Заклинания · ${nSpells}` : "Заклинания")),
      h("div", { class: "body" }, tab === "spells" ? spellsView(actor) : weaponsView(actor)),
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
  st.me = { id: OBR.player.id, name: await OBR.player.getName(), role: await OBR.player.getRole() };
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
