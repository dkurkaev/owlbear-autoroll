// Карточка результата броска — одна и та же во всплывающем окне над картой (toast.js) и в журнале панели.
// Строки результата пишет движок (engine.js) обычным текстом; здесь они раскрашиваются:
// КРИТ, попал/мимо, урон, лечение, успех/провал, имя цели.
import { entryText } from "./engine.js?v=1.6.3";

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
