// Карточка заклинания: свойства, механика и полное описание.
// Одна и та же — во всплывающем окне при наведении в окне атаки (spell.html) и в панели («Заклинания» → развернуть).
// Описания — перевод SRD 5.1 (cyborgsandmages; Long Story Short), CC BY-NC-SA 4.0 — см. src/spells-text.js.
import { SPELL_TEXT } from "./spells-text.js?v=1.9.0";
import { spellOf } from "./spells.js?v=1.9.0";
import { spellEffect } from "./spell-effects.js?v=1.9.0";
import { effectText } from "./effects.js?v=1.9.0";

export { spellOf };

const ABIL = { str: "Силы", dex: "Ловкости", con: "Телосложения", int: "Интеллекта", wis: "Мудрости", cha: "Харизмы" };
export const ATTRIBUTION = "SRD 5.1 · перевод cyborgsandmages и Long Story Short · CC BY-NC-SA 4.0";

/** Механика одной-двумя строками: «Спасбросок Ловкости · 8d6 огонь · при успехе половина». */
export function mechanics(sp) {
  const out = [];
  const main = [];
  if (sp.attack) main.push(sp.attack === "melee" ? "Атака заклинанием в ближнем бою" : "Дальнобойная атака заклинанием");
  if (sp.save) main.push(`Спасбросок ${ABIL[sp.save]}`);
  if (sp.damage) main.push(`${sp.count > 1 ? sp.count + " × " : ""}${sp.damage.replace(/\[MOD\]/g, "мод.")}`);
  if (sp.half) main.push("при успехе половина");
  if (sp.heal) main.push(`лечит ${sp.heal.replace(/\[MOD\]/g, "мод.")}`);
  if (sp.temp) main.push(`временные хиты ${sp.temp.replace(/\[MOD\]/g, "мод.")}`);
  if (sp.roll) main.push(`бросок ${sp.roll}`);
  if (main.length) out.push(main.join(" · "));
  if (sp.effect && !spellEffect(sp.en)) out.push(sp.effect); // есть эффект на токене — он ниже, полнее
  if (sp.scale) out.push("заговор: урон растёт на 5, 11 и 17 уровне");
  if (sp.beams) out.push("заговор: больше разрядов на 5, 11 и 17 уровне");
  if (sp.upcast) out.push(`выше ${sp.level} круга: +${sp.upcast} за каждый круг`);
  // что останется на цели и будет учтено в бросках (src/spell-effects.js)
  const eff = spellEffect(sp.en);
  if (eff) {
    const when = { cast: "", hit: "при попадании: ", fail: "при провале: " };
    const one = (v) => (v?.fx || v?.choose ? `${when[v.on || "cast"] || ""}${v.choose ? `на выбор — ${v.choose.map((o) => o.label).join(", ")}` : v.text || effectText({ fx: v.fx })}` : "");
    const txt = eff.ally || eff.enemy ? [eff.ally && `союзнику: ${one(eff.ally)}`, eff.enemy && `противнику: ${one(eff.enemy)}`].filter(Boolean).join("; ") : one(eff);
    if (txt) out.push(`на токене: ${txt}`);
  }
  return out;
}

/** Карточка. h — функция создания элементов страницы, которая её показывает. */
export function spellCard(h, sp, { onClose } = {}) {
  const text = SPELL_TEXT[sp.id] || "";
  const sub = [sp.level ? `${sp.level} круг` : "Заговор", sp.school, sp.ritual ? "ритуал" : null, sp.concentration ? "концентрация" : null].filter(Boolean).join(" · ");
  const prop = (k, v) => (v ? [h("dt", {}, k), h("dd", {}, v)] : null);
  const paras = text
    .split("\n")
    .filter(Boolean)
    .map((p) => {
      const up = /^(На (?:более )?высоких (?:кругах|уровнях)\.)\s*(.*)$/.exec(p);
      return up ? h("p", { class: "up" }, h("b", {}, up[1]), " ", up[2]) : h("p", {}, p);
    });
  return h(
    "article",
    { class: "spell-card" },
    h(
      "header",
      {},
      h("div", { class: "sc-title" }, h("b", {}, sp.name), sp.en ? h("span", { class: "en" }, sp.en) : null),
      onClose ? h("button", { class: "x", title: "закрыть", onclick: onClose }, "×") : null,
    ),
    h("div", { class: "sc-sub" }, sub),
    h("dl", { class: "sc-props" }, prop("Время", sp.time), prop("Условие", sp.trigger), prop("Дистанция", sp.range), prop("Длительность", sp.duration), prop("Компоненты", sp.components)),
    mechanics(sp).length ? h("div", { class: "sc-mech" }, mechanics(sp).map((m) => h("div", {}, m))) : null,
    paras.length ? h("div", { class: "sc-text" }, paras) : null,
    sp.classes?.length ? h("div", { class: "sc-classes" }, sp.classes.map((c) => h("span", {}, c))) : null,
    h("div", { class: "sc-src" }, ATTRIBUTION),
  );
}
