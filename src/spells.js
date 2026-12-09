// Справочник заклинаний — из Long Story Short (редакция 2014, заклинания SRD).
// Данные (src/spells-data.js) собирает scripts/lss-spells.mjs из карточек «Гримуара» LSS:
// номер LSS, названия, круг, школа, время, дистанция, длительность, компоненты, классы и механика
// (атака или спасбросок, урон, половина при успехе, лечение, рост заговоров и урона на высоких кругах).
// По номеру LSS заклинания из экспорта персонажа сразу попадают в лист.
import { SPELLS } from "./spells-data.js?v=1.9.0";
import { spellEffect } from "./spell-effects.js?v=1.9.0";

export { SPELLS };

const BY_ID = new Map(SPELLS.map((sp) => [sp.id, sp]));
export const spellById = (id) => BY_ID.get(String(id)) || null;
const BY_NAME = new Map(SPELLS.map((sp) => [sp.name.toLowerCase(), sp]));
export const spellByName = (name) => BY_NAME.get(String(name || "").trim().toLowerCase()) || null;
/** Заклинание справочника для действия листа: по номеру LSS, иначе по названию. */
export function spellOf(a) {
  if (!a) return null;
  return (a.lss && spellById(a.lss)) || ((a.spell || a.level >= 1) && spellByName(a.name)) || null;
}

// Заговоры: урон растёт на 5, 11 и 17 уровне персонажа.
const tierFor = (level) => (level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1);

/** Свойства одной строкой — для подсказки в окне атаки. */
export function spellNote(sp) {
  const head = [sp.level ? `${sp.level} круг` : "заговор", sp.school, sp.ritual ? "ритуал" : null].filter(Boolean).join(", ");
  const props = [sp.time, sp.range, sp.duration, sp.components].filter(Boolean).join(" · ");
  const up = sp.upcast ? `выше ${sp.level} круга: +${sp.upcast} за круг` : null;
  return [head, props, up].filter(Boolean).join("\n");
}

/** Заклинание из справочника → действие для листа конкретного персонажа. */
export function spellToAction(sp, sheet) {
  const tier = tierFor(sheet?.level || 1);
  const mod = sheet?.spellMod ?? 0;
  // [MOD] — модификатор заклинательной характеристики («1d8+[MOD]»; «Героизм»: врем. хиты = [MOD])
  const fix = (s) => s.replace(/\+\s*\[MOD\]/g, mod >= 0 ? `+${mod}` : `-${Math.abs(mod)}`).replace(/\[MOD\]/g, String(Math.max(0, mod)));
  // у заговора растут кубики каждой части урона: 1d10 → 2d10 на 5 уровне
  const scale = (s) => s.replace(/(\d*)\s*[dк](\d+)/g, (_, n, sides) => `${(parseInt(n, 10) || 1) * tier}d${sides}`);
  const a = { name: sp.name, spell: true };
  if (sp.id) a.lss = sp.id;
  if (sp.level) a.level = sp.level;
  if (sp.attack) a.attack = "spell";
  if (sp.save) a.save = sp.save;
  if (sp.save) a.half = !!sp.half; // как в карточке, а не «по умолчанию половина» для заклинаний круга 1+
  if (sp.damage) a.damage = sp.scale && !sp.beams ? scale(fix(sp.damage)) : fix(sp.damage);
  if (sp.heal) a.heal = fix(sp.heal);
  if (sp.temp) a.temp = fix(sp.temp);
  if (sp.roll) a.roll = sp.roll; // «Усыпление» 5d8, «Сверкающие брызги» 6d10 — запас хитов
  if (sp.self) a.self = true;
  if (sp.count > 1) a.count = sp.count;
  if (sp.beams && tier > 1) a.count = tier;
  if (sp.concentration) a.concentration = true;
  if (sp.effect) a.effect = sp.effect;
  if (sp.attack) a.melee = sp.attack === "melee";
  // что заклинание оставляет на цели (бафф, штраф, состояние) — src/spell-effects.js
  const eff = spellEffect(sp.en);
  if (eff) {
    a.fx = eff;
    // без спасброска при сотворении: «Слово силы», «Неудержимая пляска»; а у баффов («Убежище», «Ускорение»,
    // «Маяк надежды») спасбросок в карточке — часть самого эффекта, не бросок цели при наложении
    if (eff.noSave || (eff.on === "cast" && !eff.ally && a.save && !a.damage)) delete a.save, delete a.half;
    if (eff.noDamage) delete a.damage;
    if (eff.noTemp) delete a.temp;
  }
  const note = spellNote(sp);
  if (note) a.note = note;
  return a;
}

/**
 * Листы, загруженные до таблицы эффектов: подставить эффекты в разобранные действия-заклинания
 * (по номеру LSS или по названию), чтобы не перезагружать персонажей из LSS. Меняет sheet на месте.
 */
export function withSpellFx(sheet) {
  for (const a of sheet?.actions || []) {
    if (!a.spell || a.fx) continue;
    const sp = spellOf(a);
    const eff = sp && spellEffect(sp.en);
    if (!eff) continue;
    a.fx = eff;
    if (sp.attack) a.melee = sp.attack === "melee";
    if (sp.save && a.kind === "save") a.half = !!sp.half;
    if (eff.noDamage) delete a.terms, delete a.damage;
    if (eff.noTemp && a.kind === "temp") delete a.tempTerms, (a.kind = "note");
    if ((eff.noSave || (eff.on === "cast" && !eff.ally && !a.terms)) && a.kind === "save") a.kind = "note";
  }
  return sheet;
}

export function searchSpells(q) {
  const s = String(q || "").trim().toLowerCase();
  if (!s) return SPELLS;
  return SPELLS.filter((sp) => sp.name.toLowerCase().includes(s) || String(sp.en || "").toLowerCase().includes(s));
}
