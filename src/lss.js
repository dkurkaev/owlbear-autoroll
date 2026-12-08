// Импорт персонажей из экспорта Long Story Short (longstoryshort.app).
// Экспорт — массив (или один объект) вида { jsonType: "character", data: "<JSON-строка листа>", ... }.
//
// Что переносится: характеристики, бонус мастерства, КД, ХП, инициатива, спасброски,
// навыки (владение/экспертиза/«Мастер на все руки»/бонусы), ячейки заклинаний,
// СЛ и бонус атаки заклинаний, список атак (weaponsList), ресурсы (как счётчики использований).
// Чего нет в экспорте: тексты заклинаний — LSS хранит только их ID, их нужно добавить вручную.

import { ABILITIES, SKILLS, knownDamageType, parseDice } from "./engine.js?v=1.5.1";

const num = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
  const m = String(v ?? "").trim().replace(/\s/g, "").match(/^[+-]?\d+$/);
  return m ? parseInt(m[0], 10) : NaN;
};
const modOf = (score) => Math.floor((score - 10) / 2);
const TOKEN_RE = /\[(STR|DEX|CON|INT|WIS|CHA|PROF|LVL)\]/gi;

/** Считает формулы LSS вида "10+[DEX]", "[CHA]", "+2". NaN, если не формула. */
export function calc(expr, vars) {
  if (expr == null || expr === "") return NaN;
  if (typeof expr === "number") return expr;
  const s = String(expr)
    .replace(TOKEN_RE, (_, k) => `(${vars[k.toUpperCase()] ?? 0})`)
    .replace(/\s/g, "")
    .replace(/−/g, "-");
  if (!s || !/^[-+*/()\d]+$/.test(s)) return NaN;
  let i = 0;
  const peek = () => s[i];
  const expr_ = () => {
    let v = term();
    while (peek() === "+" || peek() === "-") {
      const op = s[i++];
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  };
  const term = () => {
    let v = factor();
    while (peek() === "*" || peek() === "/") {
      const op = s[i++];
      const r = factor();
      v = op === "*" ? v * r : Math.floor(v / r);
    }
    return v;
  };
  const factor = () => {
    if (peek() === "+") { i++; return factor(); }
    if (peek() === "-") { i++; return -factor(); }
    if (peek() === "(") {
      i++;
      const v = expr_();
      if (s[i++] !== ")") throw new Error("скобка");
      return v;
    }
    const m = /^\d+/.exec(s.slice(i));
    if (!m) throw new Error("число");
    i += m[0].length;
    return +m[0];
  };
  try {
    const v = expr_();
    return i === s.length && Number.isFinite(v) ? v : NaN;
  } catch {
    return NaN;
  }
}

/** Подставляет [DEX] и т.п. в строку урона: "1d8+[DEX]" → "1d8+3". */
function substitute(str, vars) {
  return String(str ?? "")
    .replace(TOKEN_RE, (_, k) => String(vars[k.toUpperCase()] ?? 0))
    .replace(/\+\s*-/g, "-")
    .replace(/-\s*-/g, "+");
}

function rows(json) {
  const arr = Array.isArray(json) ? json : [json];
  return arr.filter((c) => c && typeof c === "object" && typeof c.data === "string");
}

export function isLssExport(json) {
  const r = rows(json);
  return r.length > 0 && r.every((c) => c.jsonType === "character" || c.data.includes('"jsonType":"character"'));
}

/** Список персонажей в файле: [{ index, name, cls, level, data }]. */
export function lssCharacters(json) {
  return rows(json).map((c, index) => {
    let data = {};
    try {
      data = JSON.parse(c.data);
    } catch {
      /* битая запись — покажем без деталей */
    }
    return {
      index,
      name: data?.name?.value?.trim() || `Персонаж ${index + 1}`,
      cls: data?.info?.charClass?.value || "",
      level: num(data?.info?.level?.value) || null,
      spells: lssSpellCount(c),
      spellIds: lssSpellIds(c),
      data,
    };
  });
}

const POOL_HEAL = /наложени\S* рук|lay on hands/i;
const POOL = /(^|\s)(ци|ки)(\s|$)|очк\S* (ци|ки|чародейства|пси)|ki points|sorcery points|psionic/i;

/** LSS-лист → лист «Автобросков». Возвращает { sheet, warnings }. spellIds — ID заклинаний из экспорта. */
export function lssToSheet(d, spellIds = []) {
  const warnings = [];
  const name = d?.name?.value?.trim() || "Без имени";
  const level = num(d?.info?.level?.value) || null;
  let prof = num(d?.proficiency);
  if (!(prof > 0)) prof = level ? 2 + Math.floor((level - 1) / 4) : 2;

  const bonuses = (Array.isArray(d?.bonuses) ? d.bonuses : []).filter(
    (b) => b && !b.disabled && b.expr != null && b.expr !== "",
  );

  const scores = {};
  for (const a of ABILITIES) scores[a] = num(d?.stats?.[a]?.score) || 10;
  const varsFor = () => ({
    STR: modOf(scores.str), DEX: modOf(scores.dex), CON: modOf(scores.con),
    INT: modOf(scores.int), WIS: modOf(scores.wis), CHA: modOf(scores.cha),
    PROF: prof, LVL: level || 1,
  });
  let vars = varsFor();
  for (const b of bonuses) {
    const m = /^stat\.(\w+)\.score$/.exec(b.target || "");
    const v = calc(b.expr, vars);
    if (m && ABILITIES.includes(m[1]) && Number.isFinite(v)) scores[m[1]] += v;
  }
  vars = varsFor();
  const mods = Object.fromEntries(ABILITIES.map((a) => [a, modOf(scores[a])]));
  const bonus = (target) =>
    bonuses
      .filter((b) => b.target === target)
      .reduce((s, b) => s + (Number.isFinite(calc(b.expr, vars)) ? calc(b.expr, vars) : 0), 0);

  const vit = d?.vitality || {};
  let ac = calc(vit.ac?.value, vars);
  if (!Number.isFinite(ac)) {
    ac = 10 + mods.dex;
    warnings.push(`КД не указан — поставил ${ac} (10 + ЛОВ)`);
  }
  ac += bonus("ac");
  // Щит в LSS: vitality.shield = { mod: 2, value: true } — бонус и «надет».
  const sh = vit.shield;
  const shield = sh && (sh.value != null || sh.mod != null) ? { bonus: Number.isFinite(num(sh.mod)) && num(sh.mod) ? num(sh.mod) : 2, on: sh.value === true } : null;
  if (shield?.on) ac += shield.bonus;

  let hp = calc(vit["hp-max"]?.value, vars);
  if (!(hp > 0)) {
    hp = 1;
    warnings.push("Максимум ХП не указан — поставил 1, поправьте");
  }

  // Текущие и временные хиты — стартовые значения, когда персонажа ставят на карту.
  const hpNow = num(vit["hp-current"]?.value);
  const tempNow = num(vit["hp-temp"]?.value);
  const start = {};
  if (Number.isFinite(hpNow) && hpNow >= 0 && hpNow < hp) start.hp = hpNow;
  if (tempNow > 0) start.temp = tempNow;

  const iv = calc(vit.initiative?.value, vars);
  const init = (Number.isFinite(iv) ? iv : mods.dex) + bonus("initiative");

  const saves = {};
  for (const a of ABILITIES) saves[a] = mods[a] + (d?.saves?.[a]?.isProf ? prof : 0) + bonus(`save.${a}`);

  const joat = !!d?.bonusesSkills?.["bard-joat"];
  const skills = {};
  const expertise = [];
  for (const [ru, ab, en] of SKILLS) {
    const key = en[0];
    const sk = d?.skills?.[key] || {};
    const p = sk.isProf === true ? 1 : num(sk.isProf) || 0;
    const total =
      mods[ab] + p * prof + (num(sk.bonus) || 0) + (!p && joat ? Math.floor(prof / 2) : 0) + bonus(`skill.${key}`);
    if (p || total !== mods[ab]) skills[ru] = total;
    if (p === 2) expertise.push(ru);
  }

  // Заклинания
  const sheet = {
    name, type: "pc", class: String(d?.info?.charClass?.value || "").trim() || undefined, level, prof, ac, hp, init,
    str: scores.str, dex: scores.dex, con: scores.con, int: scores.int, wis: scores.wis, cha: scores.cha,
    saves, skills,
  };
  if (shield) sheet.shield = shield;
  if (Object.keys(start).length) sheet.start = start;
  const spellAb = d?.spellsInfo?.base?.code;
  if (spellAb && ABILITIES.includes(spellAb)) {
    sheet.spellAbility = spellAb;
    const dc = num(d?.spellsInfo?.save?.value);
    const atk = num(d?.spellsInfo?.mod?.value);
    sheet.spellDC = Number.isFinite(dc) ? dc : 8 + prof + mods[spellAb];
    sheet.spellAttack = Number.isFinite(atk) ? atk : prof + mods[spellAb];
  }
  const slots = {};
  for (const src of [d?.spells, d?.spellsPact]) {
    for (const [k, v] of Object.entries(src || {})) {
      const m = /^slots-(\d)$/.exec(k);
      const n = num(v?.value);
      if (m && +m[1] >= 1 && n > 0) slots[m[1]] = Math.max(slots[m[1]] || 0, n);
    }
  }
  if (Object.keys(slots).length) sheet.slots = slots;

  // Ресурсы (Второе дыхание, Ярость…) → счётчики использований.
  // Предметы из снаряжения (зелья, свитки — location: "equipment") не берём: это не боевые умения.
  const resources = Object.values(d?.resources || {})
    .filter((r) => r && !r.isDeleted && r.location !== "equipment" && String(r.name || "").trim())
    .map((r) => {
      let max = num(r.max);
      if (!(max > 0)) max = calc(r.maxExpr, vars);
      if (!(max > 0)) max = num(r.resolvedMax);
      return { name: String(r.name).trim(), max: max > 0 ? max : 0, short: !!r.isShortRest };
    })
    .filter((r) => r.max > 0);
  const resourceFor = (n) => resources.find((r) => r.name.toLowerCase() === n.toLowerCase());

  const actions = [];
  for (const w of Array.isArray(d?.weaponsList) ? d.weaponsList : []) {
    const wname = String(w?.name?.value ?? "").trim();
    if (!wname) continue;
    const dmg = substitute(w?.dmg?.value, vars).trim();
    const note = String(w?.notes?.value ?? "").trim();
    const act = { name: wname };
    if (note) act.note = note;
    const res = resourceFor(wname);
    if (res) act.uses = res.max;
    if (/хит|лечен|исцел|\bhp\b/i.test(dmg) && parseDice(dmg).length) {
      act.heal = dmg; // «1к10+8 Хитов» — Второе дыхание и т.п.
      act.self = true;
    } else if (/кд|\bac\b/i.test(dmg) && parseDice(dmg).length) {
      act.roll = dmg; // «1к8 к КД» — просто бросок
    } else {
      const abRaw = w?.ability;
      const ab = abRaw == null || abRaw === "" ? "str" : ABILITIES.includes(abRaw) ? abRaw : null;
      const isAttack = ab !== null || !!w?.isProf;
      if (isAttack) {
        const atk = (ab ? mods[ab] : 0) + (w?.isProf ? prof : 0) + (num(w?.modBonus?.value) || 0);
        act.attack = atk;
        const legacy = num(w?.mod?.value);
        if (Number.isFinite(legacy) && legacy !== 0 && legacy !== atk)
          warnings.push(`«${wname}»: в старом поле LSS бонус атаки ${legacy >= 0 ? "+" : ""}${legacy}, по формуле ${atk >= 0 ? "+" : ""}${atk} — взял ${atk >= 0 ? "+" : ""}${atk}`);
      }
      if (dmg && parseDice(dmg).length) {
        const hasType = parseDice(dmg).some((t) => t.type);
        const t = knownDamageType(w?.dmgType?.value) || (!hasType ? knownDamageType(note) : "");
        act.damage = hasType ? dmg : `${dmg}${t ? " " + t : ""}`;
      } else if (dmg) {
        act.effect = dmg;
      }
    }
    actions.push(act);
  }
  for (const r of resources) {
    if (actions.some((a) => a.name.toLowerCase() === r.name.toLowerCase())) continue;
    const act = { name: r.name, uses: r.max };
    if (r.short) act.rest = "short";
    // Запас очков тратится не по одному: Наложение рук — сколько хитов лечим, ци — сколько очков.
    if (POOL_HEAL.test(r.name)) act.poolHeal = true;
    else if (POOL.test(r.name) || r.max >= 10) act.pool = true;
    actions.push(act);
  }
  sheet.actions = actions;
  // Сами заклинания в экспорт не попадают — только их ID в базе LSS. Сохраняем, чтобы сопоставить со справочником.
  if (spellIds.length) sheet.lssSpells = [...new Set(spellIds)];

  // Классовые бонусы к урону — галочкой перед атакой.
  const cls = String(d?.info?.charClass?.value || "").toLowerCase();
  const riders = [];
  if (/плут|rogue/.test(cls) && level) riders.push({ name: "Скрытая атака", damage: `${Math.ceil(level / 2)}d6` });
  if (/паладин|paladin/.test(cls) && level >= 2) riders.push({ name: "Божественная кара", damage: "2d8 излучение", level: 1 });
  if (riders.length) sheet.riders = riders;

  return { sheet, warnings };
}

/** ID подготовленных/известных заклинаний (их тексты в экспорт не попадают). */
export function lssSpellIds(row) {
  const s = row?.spells || {};
  return [...new Set([...(s.prepared || []), ...(s.book || []), ...(s.granted || []), ...(s.slotless || [])].map(String))];
}

export function lssSpellCount(row) {
  return lssSpellIds(row).length;
}
