// Справочник заклинаний — из Long Story Short (редакция 2014, заклинания SRD).
// Данные (src/spells-data.js) собирает scripts/lss-spells.mjs из карточек «Гримуара» LSS:
// номер LSS, названия, круг, школа, время, дистанция, длительность, компоненты, классы и механика
// (атака или спасбросок, урон, половина при успехе, лечение, рост заговоров и урона на высоких кругах).
// По номеру LSS заклинания из экспорта персонажа сразу попадают в лист.
import { SPELLS } from "./spells-data.js?v=1.8.0";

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
  if (sp.half) a.half = true;
  if (sp.damage) a.damage = sp.scale && !sp.beams ? scale(fix(sp.damage)) : fix(sp.damage);
  if (sp.heal) a.heal = fix(sp.heal);
  if (sp.temp) a.temp = fix(sp.temp);
  if (sp.self) a.self = true;
  if (sp.count > 1) a.count = sp.count;
  if (sp.beams && tier > 1) a.count = tier;
  if (sp.concentration) a.concentration = true;
  if (sp.effect) a.effect = sp.effect;
  const note = spellNote(sp);
  if (note) a.note = note;
  return a;
}

export function searchSpells(q) {
  const s = String(q || "").trim().toLowerCase();
  if (!s) return SPELLS;
  return SPELLS.filter((sp) => sp.name.toLowerCase().includes(s) || String(sp.en || "").toLowerCase().includes(s));
}
