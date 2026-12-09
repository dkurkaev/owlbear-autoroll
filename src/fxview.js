// Значки эффектов на токене — в окне атаки и в панели мастера. Подсказка: откуда эффект, что он делает,
// сколько длится. × — снять (мастер или заклинатель), 🎲 — повторный бросок (мастер или хозяин токена).
import { conditionText, effectText } from "./effects.js?v=1.9.0";

const ABIL = { str: "СИЛ", dex: "ЛОВ", con: "ТЕЛ", int: "ИНТ", wis: "МДР", cha: "ХАР" };

/** Вредный эффект (красный значок) или полезный (зелёный). */
export function isDebuff(e) {
  const fx = e.fx || {};
  const neg = (v) => String(v ?? "").trim().startsWith("-");
  return !!(fx.cond?.length || fx.dis || fx.advVs || fx.mark || fx.disVsCaster || fx.curse || fx.halfWpn || fx.noHeal || neg(fx.atk) || neg(fx.sv) || fx.ac < 0 || Object.values(fx.svMod || {}).some((v) => v < 0) || fx.svDis?.length);
}

export function effectTitle(e) {
  const lines = [`${e.name}${e.by ? ` — от ${e.by}` : ""}${e.conc ? " (концентрация)" : ""}`];
  const t = effectText(e);
  if (t) lines.push(t);
  for (const c of e.fx?.cond || []) if (conditionText(c)) lines.push(`${c}: ${conditionText(c)}`);
  if (e.dur) lines.push(`длительность: ${e.dur}`);
  if (e.repeat) lines.push(`снимается ${e.repeat.save ? "спасброском" : "проверкой"} ${ABIL[e.repeat.save || e.repeat.check]} (СЛ ${e.dc ?? "?"})${e.repeat.fail ? `, провал — ${e.repeat.fail}` : ""}`);
  return lines.join("\n");
}

/**
 * Ряд значков эффектов носителя. opts: { label, canRemove(e), canRoll(e), onRemove(e), onRoll(e), busy }.
 * h — функция создания элементов той страницы, что рисует.
 */
export function effectChips(h, effects, opts = {}) {
  if (!effects?.length) return null;
  return h(
    "div",
    { class: "fx-row" },
    opts.label ? h("span", { class: "fx-who", title: opts.label }, opts.label) : null,
    effects.map((e) =>
      h(
        "span",
        { class: `fx-chip ${isDebuff(e) ? "bad" : "good"}`, title: effectTitle(e) },
        h("span", { class: "fx-nm" }, e.name),
        e.repeat && opts.canRoll?.(e)
          ? h("button", { class: "fx-btn", title: `повторный ${e.repeat.save ? "спасбросок" : "бросок"}: при успехе эффект снимается`, disabled: !!opts.busy, onclick: (ev) => (ev.stopPropagation(), opts.onRoll(e)) }, "🎲")
          : null,
        opts.canRemove?.(e) ? h("button", { class: "fx-btn", title: "снять эффект", disabled: !!opts.busy, onclick: (ev) => (ev.stopPropagation(), opts.onRemove(e)) }, "×") : null,
      ),
    ),
  );
}
