// Меню на токене: правый клик по цели на карте → атаки и заклинания вашего персонажа.
//
// Кто действует:
//  • игрок — его персонаж (токен, к которому он привязал лист);
//  • мастер — первый выделенный монстр. Выделите монстра, Shift+клик по цели, правый клик.
// Цели — все остальные выделенные токены. Если выделен только свой персонаж — лечение на себя.
import OBR from "../vendor/obr-sdk.js";
import * as E from "./engine.js";
import * as S from "./shared.js";

const st = { me: null, sel: [], items: [], override: null, mode: 0, riders: new Set(), last: null, busy: false };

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

function resolve() {
  const gm = st.me.role === "GM";
  const byId = new Map(st.items.map((i) => [i.id, i]));
  const cs = new Map();
  for (const it of st.items) {
    const c = S.toCombatant(it);
    if (c?.sheet) cs.set(it.id, c);
  }
  const stored = S.store.get(S.actorKey(), null);
  const controls = (c) => (gm ? c.sheet.type === "npc" : c.owner === st.me.id || c.id === stored);
  const actors = [...cs.values()].filter((c) => gm || c.owner === st.me.id || c.sheet.type === "pc");
  const fromSel = st.sel.map((id) => cs.get(id)).find((c) => c && controls(c));
  const actor =
    cs.get(st.override) ||
    fromSel ||
    (!gm && cs.get(stored)) ||
    (!gm && actors.find((c) => c.owner === st.me.id)) ||
    null;
  const targets = st.sel
    .filter((id) => id !== actor?.id)
    .map((id) => cs.get(id) || (byId.get(id) ? S.bareTarget(byId.get(id)) : null))
    .filter(Boolean);
  return { actor, targets, actors };
}

async function act(name) {
  if (st.busy) return;
  st.busy = true;
  try {
    await load(); // свежие ХП и ячейки прямо перед броском
    const { actor, targets } = resolve();
    if (!actor) return;
    const res = E.performAction({ actor, targets, actionName: name, mode: st.mode, riders: [...st.riders] });
    if (res.ridersUsed) st.riders.clear();
    st.mode = 0;
    st.last = res.entry;
    await S.commitResult(res, st.me);
  } catch (e) {
    OBR.notification.show(e.message, "ERROR");
  } finally {
    st.busy = false;
    render();
  }
}

function render() {
  const app = document.getElementById("menu");
  const { actor, targets, actors } = resolve();
  const gm = st.me.role === "GM";

  const who = h(
    "select",
    { class: "who", onchange: (e) => ((st.override = e.target.value || null), render()) },
    h("option", { value: "" }, gm ? "— кем ходим —" : "— персонаж —"),
    actors.map((c) => h("option", { value: c.id, selected: c.id === actor?.id }, c.name)),
  );
  const tgt = targets.length
    ? targets.map((t) => t.name).join(", ")
    : actor?.sheet.actions.some((a) => a.kind === "heal")
      ? "без цели (лечение — на себя)"
      : "без цели";

  if (!actor) {
    app.replaceChildren(
      h("div", { class: "row" }, who),
      h("p", { class: "hint" }, gm ? "Выделите монстра и Shift+кликом цель — или выберите, кем ходить." : "Сначала привяжите лист к своему токену: кнопка «Автоброски» на панели → «Лист»."),
    );
    return;
  }

  const seg = (m, label) => h("button", { class: `seg ${st.mode === m ? "on" : ""}`, onclick: () => ((st.mode = st.mode === m ? 0 : m), render()) }, label);
  const riders = actor.sheet.riders.map((r, i) =>
    h("label", { class: "rider" }, h("input", { type: "checkbox", checked: st.riders.has(i), onchange: (e) => (e.target.checked ? st.riders.add(i) : st.riders.delete(i)) }), ` ${r.name}`),
  );
  const buttons = actor.sheet.actions.map((a) => {
    const usedUp = (a.uses && (actor.state.uses[a.name] || 0) >= a.uses) || (a.level && actor.sheet.slots[a.level] != null && E.slotsLeft(actor.sheet, actor.state, a.level) <= 0);
    return h("button", { class: `act ${usedUp ? "spent" : ""}`, title: E.describeAction(a, actor.sheet) + (a.note ? `\n${a.note}` : ""), disabled: st.busy, onclick: () => act(a.name) }, a.name);
  });

  app.replaceChildren(
    ...[
      h("div", { class: "row" }, who, h("span", { class: "arrow" }, "→"), h("span", { class: "tgt" }, tgt)),
      h("div", { class: "segs" }, seg(-1, "Помеха"), seg(0, "Обычно"), seg(1, "Преим.")),
      riders.length ? h("div", { class: "riders" }, riders) : null,
      h("div", { class: "grid" }, buttons),
      st.last ? h("div", { class: "result" }, E.entryText(st.last, gm).map((t) => h("div", {}, t))) : null,
    ].filter(Boolean),
  );
}

OBR.onReady(async () => {
  st.me = { id: OBR.player.id, name: await OBR.player.getName(), role: await OBR.player.getRole() };
  S.applyTheme(await OBR.theme.getTheme());
  await load();
  render();
  OBR.player.onChange(async (p) => {
    st.me.role = p.role;
    await load();
    render();
  });
  OBR.scene.items.onChange(async () => {
    if (st.busy) return;
    await load();
    render();
  });
});
