// Меню на токене (правый клик) — главное место в бою: атаки, заклинания, проверки.
//
// Кто действует и по кому:
//  • токен, по которому кликнули правой кнопкой, — ЦЕЛЬ;
//  • действует «ваш» персонаж: последний, кем вы ходили (игроку по умолчанию — свой токен);
//  • клик правой по самому своему персонажу — действия без цели (лечение себя, проверки);
//  • выделили сначала своего, потом Shift+клик по целям — ходит первый выделенный;
//  • ⇄ меняет местами: цель становится действующим, а действующий — целью.
import OBR from "../vendor/obr-sdk.js";
import * as E from "./engine.js";
import * as S from "./shared.js";

const TAB_KEY = "qf-menu-tab";
const st = {
  me: null,
  sel: [],
  items: [],
  mode: 0,
  riders: new Set(),
  last: null,
  busy: false,
  tab: S.store.get(TAB_KEY, "attacks"),
  forced: null, // после ⇄: { actor, targets, sel }
  amounts: {}, // сколько очков тратить из запаса, по имени действия
  hp: "",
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
      st.last = r.entry;
      await S.commitResult(r, st.me);
    }
    st.mode = 0;
  } catch (e) {
    OBR.notification.show(e.message, "ERROR");
  } finally {
    st.busy = false;
    render();
  }
}

const act = (name, amount) =>
  run(({ actor, targets }) => E.performAction({ actor, targets, actionName: name, mode: st.mode, riders: [...st.riders], amount }));

const check = (kind, key) => run(({ actor }) => E.performCheck({ actor, kind, key, mode: st.mode }));

function hpChange(kind) {
  const amount = parseInt(st.hp, 10);
  if (!(amount > 0)) return;
  st.hp = "";
  run(({ actor, targets }) => {
    const list = targets.filter((t) => t.sheet);
    return (list.length ? list : [actor]).map((t) => E.adjustHp({ by: st.me.name, target: t, amount, kind }));
  });
}

function stateEntry(actor, title, icon, state) {
  return { entry: { id: E.uid(), ts: Date.now(), actor: actor.name, actorId: actor.id, title, icon, lines: [], warns: [] }, states: { [actor.id]: state } };
}

// ───────────────────────── отрисовка ─────────────────────────

const usedOf = (actor, a) => actor.state.uses[a.name] || 0;

function actionButton(actor, a) {
  const left = a.uses ? a.uses - usedOf(actor, a) : null;
  const noSlot = a.level && actor.sheet.slots[a.level] != null && E.slotsLeft(actor.sheet, actor.state, a.level) <= 0;
  return h(
    "button",
    { class: `act ${left === 0 || noSlot ? "spent" : ""}`, title: a.note || "", disabled: st.busy, onclick: () => act(a.name) },
    h("b", {}, a.name, left != null ? h("small", {}, ` ${left}/${a.uses}`) : null),
    h("small", {}, E.describeAction(a, actor.sheet)),
  );
}

/** Запас очков: Наложение рук, ци — сколько потратить за раз. */
function poolRow(actor, a, targets) {
  const left = a.uses - usedOf(actor, a);
  let def = 1;
  if (a.poolHeal) {
    const t = targets.find((x) => x.sheet) || (targets.length ? null : actor);
    if (t?.state) def = Math.max(1, t.state.hp.max - t.state.hp.cur);
  }
  const value = Math.max(1, Math.min(st.amounts[a.name] ?? def, Math.max(left, 1)));
  const set = (v) => ((st.amounts[a.name] = Math.max(1, Math.min(v, Math.max(left, 1)))), render());
  return h(
    "div",
    { class: `pool ${left <= 0 ? "spent" : ""}` },
    h("span", { class: "pool-name" }, h("b", {}, a.name), h("small", {}, ` ${left}/${a.uses}`)),
    h("button", { class: "mini", onclick: () => set(value - 1) }, "−"),
    h("input", { class: "num pool-n", type: "number", min: "1", max: String(left), value: String(value), onchange: (e) => set(parseInt(e.target.value, 10) || 1) }),
    h("button", { class: "mini", onclick: () => set(value + 1) }, "+"),
    h(
      "button",
      { class: "mini primary", disabled: st.busy || left <= 0, onclick: () => ((st.amounts[a.name] = undefined), act(a.name, value)) },
      a.poolHeal ? (targets.length ? "Лечить" : "Лечить себя") : "Потратить",
    ),
  );
}

function viewAttacks(actor, targets) {
  const list = actor.sheet.actions.filter((a) => !a.spell);
  const pools = list.filter((a) => a.pool);
  const rest = list.filter((a) => !a.pool);
  return [
    actor.sheet.riders.length
      ? h(
          "div",
          { class: "riders" },
          actor.sheet.riders.map((r, i) =>
            h(
              "label",
              { class: "rider", title: "добавится к следующему попаданию" },
              h("input", { type: "checkbox", checked: st.riders.has(i), onchange: (e) => (e.target.checked ? st.riders.add(i) : st.riders.delete(i)) }),
              ` ${r.name} (+${r.damage})`,
            ),
          ),
        )
      : null,
    rest.length ? h("div", { class: "grid" }, rest.map((a) => actionButton(actor, a))) : null,
    pools.map((a) => poolRow(actor, a, targets)),
    list.length ? null : h("p", { class: "hint" }, "В листе нет атак."),
  ];
}

function slotDots(actor, lvl) {
  const n = actor.sheet.slots[lvl];
  if (n == null) return null;
  const left = Math.max(0, E.slotsLeft(actor.sheet, actor.state, lvl));
  return h("span", { class: "dots", title: `осталось ячеек: ${left} из ${n}` }, "●".repeat(left) + "○".repeat(Math.max(0, n - left)));
}

function viewSpells(actor) {
  const spells = actor.sheet.actions.filter((a) => a.spell);
  const out = [];
  if (actor.state.conc)
    out.push(
      h(
        "div",
        { class: "row conc" },
        h("span", {}, `◎ концентрация: ${actor.state.conc}`),
        h("button", { class: "mini", onclick: () => run(({ actor: a }) => stateEntry(a, `прекращает концентрацию на «${a.state.conc}»`, "◎", { ...a.state, conc: null })) }, "прервать"),
      ),
    );
  if (!spells.length) {
    const n = actor.sheet.lssSpells?.length || 0;
    out.push(
      h(
        "p",
        { class: "hint" },
        n
          ? `В LSS у персонажа заклинаний: ${n}, но LSS отдаёт только их номера. Добавьте заклинания в панели «Автоброски» → «Персонажи» → «Заклинания».`
          : "Заклинаний нет. Добавить: панель «Автоброски» → «Персонажи» → «Заклинания».",
      ),
    );
    return out;
  }
  const levels = [...new Set(spells.map((a) => a.level || 0))].sort((a, b) => a - b);
  for (const lvl of levels) {
    out.push(h("div", { class: "lvl" }, h("span", {}, lvl ? `${lvl} круг` : "Заговоры"), lvl ? slotDots(actor, lvl) : null));
    out.push(h("div", { class: "grid" }, spells.filter((a) => (a.level || 0) === lvl).map((a) => actionButton(actor, a))));
  }
  return out;
}

function viewMore(actor, targets) {
  const s = actor.sheet;
  const ab = (kind, bonusOf) =>
    E.ABILITIES.map((k) => h("button", { class: "mini ab", title: E.ABILITY_RU_FULL[k], onclick: () => check(kind, k) }, E.ABILITY_RU[k], h("small", {}, ` ${E.signed(bonusOf(k))}`)));
  let skill = 0;
  const hpTargets = targets.filter((t) => t.sheet);
  const dead = actor.state.hp.cur === 0 && s.type === "pc";
  return [
    h("div", { class: "lbl" }, "Спасбросок"),
    h("div", { class: "abs" }, ab("save", (k) => s.saves[k])),
    h("div", { class: "lbl" }, "Проверка"),
    h("div", { class: "abs" }, ab("check", (k) => s.mods[k])),
    h(
      "div",
      { class: "row" },
      h("select", { class: "grow", onchange: (e) => (skill = +e.target.value) }, s.skills.map((sk, i) => h("option", { value: String(i) }, `${sk.name} ${E.signed(sk.bonus)}`))),
      h("button", { class: "mini", onclick: () => check("skill", skill) }, "Навык"),
      h("button", { class: "mini", onclick: () => check("init") }, `Инициатива ${E.signed(s.init)}`),
    ),
    dead
      ? h(
          "div",
          { class: "row" },
          h("span", { class: "grow" }, `💀 успехи ${actor.state.death.s}/3 · провалы ${actor.state.death.f}/3`),
          h("button", { class: "mini", onclick: () => run(({ actor: a }) => E.performDeathSave({ actor: a })) }, "спасбросок от смерти"),
        )
      : null,
    h("div", { class: "lbl" }, `Хиты ${hpTargets.length ? "→ " + hpTargets.map((t) => t.name).join(", ") : "→ себе"}`),
    h(
      "div",
      { class: "row" },
      h("input", { class: "num", type: "number", min: "1", placeholder: "ХП", value: st.hp, oninput: (e) => (st.hp = e.target.value), onkeydown: (e) => e.key === "Enter" && hpChange("damage") }),
      h("button", { class: "mini danger", onclick: () => hpChange("damage") }, "− урон"),
      h("button", { class: "mini ok", onclick: () => hpChange("heal") }, "+ лечение"),
      h("button", { class: "mini", onclick: () => hpChange("temp") }, "врем."),
    ),
    h("div", { class: "lbl" }, "Отдых"),
    h(
      "div",
      { class: "row" },
      h("button", { class: "mini", onclick: () => run(({ actor: a }) => stateEntry(a, "короткий отдых: умения «до короткого отдыха» восстановлены", "☕", E.shortRestState(a.sheet, a.state))) }, "☕ короткий"),
      h("button", { class: "mini", onclick: () => run(({ actor: a }) => stateEntry(a, "долгий отдых: ХП, ячейки и умения восстановлены", "🌙", E.restState(a.sheet))) }, "🌙 долгий"),
    ),
  ];
}

function render() {
  const app = document.getElementById("menu");
  const { actor, targets, actors, mine } = resolve();
  const gm = isGM();

  const who = h(
    "select",
    { class: "who", onchange: (e) => (setActive(e.target.value), render()) },
    h("option", { value: "" }, gm ? "— кем ходим —" : "— персонаж —"),
    actors.map((c) => h("option", { value: c.id, selected: c.id === actor?.id }, `${c.sheet.type === "npc" ? "👹" : "🧝"} ${c.name}`)),
  );
  // ⇄: цель становится действующим (если вы ею управляете), действующий — целью.
  const swapTo = targets.length === 1 && mine(targets[0]) ? targets[0] : null;
  const swap = h(
    "button",
    {
      class: "mini swap",
      title: swapTo ? `Ходит «${swapTo.name}»${actor ? `, цель — «${actor.name}»` : ""}` : "Поменять местами можно, когда выбрана одна цель, которой вы управляете",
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
  const tgtText = targets.length
    ? targets.map((t) => t.name).join(", ")
    : actor
      ? "без цели"
      : "";
  const head = h("div", { class: "row head" }, who, swap, h("span", { class: "tgt", title: tgtText }, targets.length ? `→ ${tgtText}` : tgtText));

  if (!actor) {
    app.replaceChildren(
      head,
      h(
        "p",
        { class: "hint" },
        gm
          ? "Выберите, кем ходить, в списке выше или нажмите ⇄ — тогда ходит этот токен."
          : "У вас нет персонажа на карте. Панель «Автоброски» → «Персонажи»: выделите свой токен и нажмите «На выделенный».",
      ),
    );
    return;
  }

  const hp = actor.state.hp;
  const seg = (m, label) => h("button", { class: `seg ${st.mode === m ? "on" : ""}`, onclick: () => ((st.mode = st.mode === m ? 0 : m), render()) }, label);
  const nSpells = actor.sheet.actions.filter((a) => a.spell).length;
  const tab = (id, label) =>
    h("button", { class: `tab ${st.tab === id ? "active" : ""}`, onclick: () => ((st.tab = id), S.store.set(TAB_KEY, id), render()) }, label);
  const body = { attacks: viewAttacks, spells: viewSpells, more: viewMore }[st.tab] || viewAttacks;

  app.replaceChildren(
    ...[
      head,
      h(
        "div",
        { class: "row sub" },
        h("span", { class: "hpline" }, `❤ ${hp.cur}/${hp.max}${hp.temp ? ` +${hp.temp}` : ""} · КД ${actor.sheet.ac}`),
        h("div", { class: "segs" }, seg(-1, "Помеха"), seg(0, "Обычно"), seg(1, "Преим.")),
      ),
      h("nav", { class: "tabs" }, tab("attacks", "Атаки"), tab("spells", nSpells ? `Заклинания ${nSpells}` : "Заклинания"), tab("more", "Проверки и др.")),
      h("div", { class: "body" }, body(actor, targets)),
      st.last ? h("div", { class: "result" }, h("b", {}, `${st.last.icon} ${st.last.title}`), E.entryText(st.last, gm).map((t) => h("div", {}, t))) : null,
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
    st.me.name = p.name;
    await load();
    render();
  });
  OBR.scene.items.onChange(async () => {
    if (st.busy) return;
    await load();
    render();
  });
});
