// Карточка результата броска — одна и та же во всплывающем окне над картой (toast.js) и в журнале панели.
// Строки результата пишет движок (engine.js) обычным текстом; здесь они раскрашиваются:
// КРИТ, попал/мимо, урон, лечение, успех/провал, имя цели.
import { entryText } from "./engine.js?v=1.9.0";

/**
 * Где показать окно результатов: у всех — в правом верхнем углу.
 * Исключение — у игрока сейчас открыто окно по ПКМ (обычно у того, кто бросал): Owlbear рисует его
 * поверх всех всплывающих окон, у курсора — рядом с кликнутым токеном. Если оно залезет на правый
 * угол (токен у правого края), результат — в левом верхнем углу. tokenScreenX = NaN — окна по ПКМ нет.
 */
export const TOAST_SPAN = 680; // окно результатов (400 + отступ 16) + окно по ПКМ (~260)
export function toastSide(tokenScreenX, viewportWidth) {
  if (!Number.isFinite(tokenScreenX) || !(viewportWidth > 0)) return "right";
  return tokenScreenX > viewportWidth - TOAST_SPAN ? "left" : "right";
}

/**
 * Где поставить карточку заклинания: вплотную к окну по ПКМ — справа от него, а если справа не влезает,
 * слева. Окно по ПКМ Owlbear открывает у курсора (а курсор — на токене) и сдвигает внутрь экрана;
 * точку клика расширению не сообщают, поэтому считаем от центра токена с запасом half (клик мог быть
 * правее или левее центра). Окно в верхней половине экрана — карточка от его верха вниз, в нижней —
 * от его низа вверх. max — сколько места по высоте (длиннее — прокрутка внутри карточки).
 * Совсем не влезает рядом (узкий экран) — нижний угол на свободной стороне, как раньше.
 */
export const MENU_W = 272; // окно по ПКМ: наше встроенное окно 255 + поля Owlbear
export const MENU_HEAD = 44; // заголовок окна по ПКМ («Автоброски») над нашим окном
export function spellCardPlace({ cx, cy, half = 0 }, menuH, vw, vh, cardW = 360) {
  const M = 12;
  const GAP = 10;
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !(vw > 0) || !(vh > 0)) return corner();
  const menuLeft = Math.max(M, Math.min(cx, vw - M - MENU_W));
  const fullH = MENU_HEAD + menuH;
  const menuTop = Math.max(M, Math.min(cy, vh - M - fullH));
  let horizontal, left;
  if (menuLeft + MENU_W + half + GAP + cardW <= vw - M) (horizontal = "LEFT"), (left = menuLeft + MENU_W + half + GAP);
  else if (menuLeft - half - GAP - cardW >= M) (horizontal = "RIGHT"), (left = menuLeft - half - GAP);
  else return corner(toastSide(cx, vw));
  const down = menuTop + fullH / 2 <= vh / 2;
  const top = down ? menuTop : menuTop + fullH;
  return { left, top, horizontal, vertical: down ? "TOP" : "BOTTOM", max: Math.max(160, down ? vh - M - top : top - M) };

  function corner(side = "right") {
    const w = vw > 0 ? vw : 1280;
    const h = vh > 0 ? vh : 800;
    return { left: side === "left" ? 16 : w - 16, top: h - 16, horizontal: side === "left" ? "LEFT" : "RIGHT", vertical: "BOTTOM", max: Math.max(200, Math.round(h * 0.62)) };
  }
}

/** Тип записи по её значку — от него цвет полосы слева. */
const KIND = {
  "⚔️": "attack",
  "🩸": "attack",
  "✨": "spell",
  "◎": "spell",
  "💚": "heal",
  "🛡️": "guard",
  "🎲": "roll",
  "⏳": "init",
  "💀": "death",
  "🌙": "rest",
  "☕": "rest",
  "📜": "note",
};
export const kindOf = (entry) => KIND[entry?.icon] || "note";

// Границы слов для кириллицы (\b в JavaScript понимает только латиницу).
const W = (s) => `(?<![\\p{L}])(?:${s})(?![\\p{L}])`;
const RX = new RegExp(
  [
    "(КРИТ!)",
    `(${W("попал")})`,
    `(${W("мимо|промах|ПРОМАХ")})`,
    "(\\d+) урона",
    "\\+(\\d+) ХП",
    "(\\d+) временных хитов",
    `(${W("успех")})`,
    `(${W("ПРОВАЛ|провал")})`,
    "(повержен ☠|без сознания!?)",
    "(приходит в себя)",
  ].join("|"),
  "gu",
);

/** Текст строки результата → узлы с выделением. who — имена участников (их выделяем в начале строки). */
export function highlight(h, text, who = []) {
  const out = [];
  let last = 0;
  const lead = /^\s*([^:]{1,60}):\s/.exec(text); // «Гоблин 1: …» — имя цели, если это участник
  if (lead && who.includes(lead[1].trim())) {
    out.push(h("b", { class: "who" }, lead[1].trim()), ": ");
    last = lead[0].length;
  }
  RX.lastIndex = last;
  let m;
  while ((m = RX.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(h("span", { class: "tag crit" }, "КРИТ"));
    else if (m[2]) out.push(h("span", { class: "ok" }, "попал"));
    else if (m[3]) out.push(h("span", { class: "bad" }, m[3]));
    else if (m[4]) out.push(h("b", { class: "num dmg" }, m[4]), " урона");
    else if (m[5]) out.push(h("b", { class: "num heal" }, `+${m[5]}`), " ХП");
    else if (m[6]) out.push(h("b", { class: "num temp" }, m[6]), " временных хитов");
    else if (m[7]) out.push(h("span", { class: "ok" }, m[7]));
    else if (m[8]) out.push(h("span", { class: "bad" }, m[8]));
    else if (m[9]) out.push(h("b", { class: "bad" }, m[9]));
    else if (m[10]) out.push(h("b", { class: "ok" }, m[10]));
    last = RX.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/**
 * Карточка записи журнала.
 * opts: gm — мастер видит закрытые числа монстров; time — показать время; onClose — крестик.
 */
export function renderEntry(h, e, { gm = false, time = false, onClose = null } = {}) {
  const lines = entryText(e, gm);
  return h(
    "div",
    { class: `res res-${kindOf(e)}` },
    h(
      "div",
      { class: "res-head" },
      h("span", { class: "res-icon" }, e.icon || "•"),
      h("span", { class: "res-title" }, e.actor ? h("b", {}, e.actor) : null, e.actor ? h("span", { class: "res-sep" }, " — ") : null, e.title),
      time ? h("small", { class: "res-time" }, new Date(e.ts).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })) : null,
      onClose ? h("button", { class: "x res-x", title: "закрыть", onclick: onClose }, "×") : null,
    ),
    e.lines.map((l, i) =>
      h("div", { class: `res-line ${l.head ? "head" : ""}` }, h("div", {}, highlight(h, lines[i].trim(), e.who || [])), l.detail ? h("div", { class: "res-dice" }, l.detail) : null),
    ),
    e.warns?.length ? h("div", { class: "res-warns" }, e.warns.join(" · ")) : null,
  );
}
