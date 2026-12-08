// Импорт персонажей из экспорта Long Story Short (longstoryshort.app).
// Экспорт — массив (или один объект) вида { jsonType: "character", data: "<JSON-строка листа>", ... }.
//
// Что переносится: характеристики, бонус мастерства, КД, ХП, инициатива, спасброски,
// навыки (владение/экспертиза/«Мастер на все руки»/бонусы), ячейки заклинаний,
// СЛ и бонус атаки заклинаний, список атак (weaponsList), ресурсы (как счётчики использований).
// Чего нет в экспорте: тексты заклинаний — LSS хранит только их ID, их нужно добавить вручную.

import { ABILITIES, SKILLS, knownDamageType, parseDice } from "./engine.js?v=1.8.0";
import { spellById, spellToAction } from "./spells.js?v=1.8.0";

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
      return { id: r.id, name: String(r.name).trim(), max: max > 0 ? max : 0, short: !!r.isShortRest };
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
  // Способности, описанные текстом с формулами (Богохульство: спасбросок Мудрости, СЛ, урон), и «Дополнительная атака».
  const ab = lssAbilities(d, vars, resources);
  for (const a of ab.actions) if (!actions.some((x) => x.name.toLowerCase() === a.name.toLowerCase())) actions.push(a);
  if (ab.extraAttack > 1) sheet.extraAttack = ab.extraAttack;
  if (ab.actions.length || ab.extraAttack > 1)
    warnings.push(
      `Из текста LSS взято: ${[...ab.actions.map((a) => a.name), ab.extraAttack > 1 ? `атак за действие — ${ab.extraAttack}` : null].filter(Boolean).join(", ")}. Проверьте в «Способностях» — там же добавляются остальные.`,
    );
  // Заклинания: в экспорте только их номера в LSS — по ним берём из справочника (src/spells-data.js,
  // «Гримуар» LSS, редакция 2014, SRD). Чего там нет (редакция 2024, свои заклинания) — предупреждаем.
  if (spellIds.length) {
    const ids = [...new Set(spellIds)];
    sheet.lssSpells = ids;
    const spellMod = spellAb && ABILITIES.includes(spellAb) ? mods[spellAb] : 0;
    const found = ids.map(spellById).filter(Boolean);
    for (const sp of found) if (!actions.some((a) => a.name.toLowerCase() === sp.name.toLowerCase())) actions.push(spellToAction(sp, { level, spellMod }));
    const missing = ids.length - found.length;
    if (missing)
      warnings.push(`Заклинаний из LSS не нашлось в справочнике: ${missing} (в нём заклинания SRD редакции 2014; свои и из 2024 — нет). Их можно добавить вручную в «Заклинаниях».`);
  }
  sheet.actions = actions;

  // Классовые добавки к удару — выбираются в окне атаки до броска. Считаем по уровню КЛАССА, а не персонажа.
  const cls = String(d?.info?.charClass?.value || "");
  const riders = [];
  const multiWarn = (what, add) =>
    warnings.push(`${what} в мультиклассе, но уровни классов не указаны — напишите в LSS «Паладин 3 / Колдун 2» или добавьте ${add} в «Способностях».`);
  const rogue = classLevel(cls, level, "плут|rogue");
  if (rogue === null) multiWarn("Плут", "Скрытую атаку");
  else if (rogue >= 1) riders.push({ name: "Скрытая атака", damage: `${Math.ceil(rogue / 2)}d6` });
  const paladin = classLevel(cls, level, "паладин|paladin");
  if (paladin === null) multiWarn("Паладин", "Божественную кару");
  else if (paladin >= 2) riders.push(SMITE);
  if (riders.length) sheet.riders = riders;

  return { sheet, warnings };
}

/**
 * Божественная кара (2014): 2d8 излучением за ячейку 1-го уровня, +1d8 за каждый уровень выше (до 5d8),
 * ещё +1d8 по нежити и исчадиям — это отмечают до броска в окне атаки.
 */
export const SMITE = { name: "Божественная кара", damage: "2d8 излучение", level: 1, perLevel: "1d8", maxLevel: 4, extra: { vs: "нежить/исчадие", damage: "1d8" } };

/**
 * Уровень класса по тексту класса из LSS (структуры мультикласса в экспорте нет):
 * «Паладин» → общий уровень; «Паладин 3 / Колдун 2», «Колдун 2, Паладин 3», «3 ур. паладина» → 3;
 * класса нет → 0; мультикласс без чисел → null (не угадываем).
 */
export function classLevel(text, total, names) {
  const t = String(text || "").toLowerCase();
  const re = new RegExp(`(${names})`, "i");
  if (!re.test(t)) return 0;
  const after = new RegExp(`(?:${names})[а-яёa-z]*\\s*\\(?\\s*(\\d{1,2})`, "i").exec(t);
  if (after) return +after[1];
  const before = new RegExp(`(\\d{1,2})\\s*(?:ур[а-яё.]*\\s*)?(?:${names})`, "i").exec(t);
  if (before) return +before[1];
  return /[/,+&;|]|\sи\s/.test(t) ? null : total || 0;
}

// ───────────────────────── способности из текста ─────────────────────────
// В LSS умения записаны свободным текстом (разделы «Атаки», «Умения», «Особенности», «Черты») с формулами
// ({formula: "8+[CHA]+[PROF]", label: "Сл"}) и бросками ({roller: "2к8"}). Берём только однозначное:
// «спасбросок <характеристики> (СЛ …) … <кубики> <тип> урона» и «две атаки вместо одной». Остальное игрок
// добавит в редакторе способностей.

const SAVE_OF = { силы: "str", ловкости: "dex", телосложения: "con", интеллекта: "int", мудрости: "wis", харизмы: "cha" };

/** Абзац tiptap → { text, formulas: [{formula, label}], rollers: [текст], marked: весь текст жирный/курсив } */
function paragraphOf(node) {
  const out = { text: "", formulas: [], rollers: [], marked: true, any: false };
  const walk = (n) => {
    if (!n) return;
    if (n.type === "text") {
      out.text += n.text || "";
      out.any = true;
      if (!(n.marks || []).some((m) => m.type === "bold" || m.type === "italic")) out.marked = false;
    } else if (n.type === "formula") {
      out.formulas.push({ formula: n.attrs?.formula || "", label: String(n.attrs?.label || "").trim() });
      out.text += ` ⟨F${out.formulas.length - 1}⟩ `;
    } else if (n.type === "roller") {
      const t = (n.content || []).map((c) => c.text || "").join("");
      out.rollers.push(t);
      out.text += ` ⟨R${out.rollers.length - 1}⟩ `;
    } else (n.content || []).forEach(walk);
  };
  (node.content || []).forEach(walk);
  out.text = out.text.replace(/\s+/g, " ").trim();
  return out;
}

/** «(2*[PROF])d6» или «2к6» → «6d6». */
function diceOf(expr, vars) {
  const m = /^\s*(.+?)\s*[dкд]\s*(\d+)\s*([+-].+)?$/i.exec(String(expr));
  if (!m) return "";
  const n = /^\d+$/.test(m[1]) ? +m[1] : calc(m[1].replace(/^\((.*)\)$/, "$1"), vars);
  if (!(n > 0)) return "";
  const plus = m[3] ? calc(m[3], vars) : 0;
  return `${n}d${m[2]}${plus ? (plus > 0 ? `+${plus}` : plus) : ""}`;
}

export function lssAbilities(d, vars, resources = []) {
  const actions = [];
  let extraAttack = 1;
  const byId = new Map(resources.map((r) => [r.id, r.name]));
  for (const key of ["attacks", "traits", "features", "feats"]) {
    const doc = d?.text?.[key]?.value?.data;
    if (!doc?.content) continue;
    let resource = ""; // ресурс, под которым описано умение (Божественный канал → Богохульство)
    let title = "";
    for (const node of doc.content) {
      if (node.type === "resource") {
        resource = byId.get(node.attrs?.id) || "";
        title = "";
        continue;
      }
      if (node.type !== "paragraph") continue;
      const p = paragraphOf(node);
      if (!p.text) continue;
      const many = /(две|три|четыре)\s+атаки\s+вместо\s+одной/i.exec(p.text);
      if (many) extraAttack = Math.max(extraAttack, { две: 2, три: 3, четыре: 4 }[many[1].toLowerCase()]);
      // Заголовок умения — короткий абзац, весь жирный или курсив: «Богохульство (Blaspheme)»
      if (p.any && p.marked && p.text.length <= 70 && !p.formulas.length) {
        title = p.text.replace(/\s*\([A-Za-z][^)]*\)\s*/g, " ").replace(/[.:]+$/, "").trim();
        continue;
      }
      const save = /спасброс\S*\s+(силы|ловкости|телосложения|интеллекта|мудрости|харизмы)/i.exec(p.text);
      if (!save || /если вы проваливаете спасбросок/i.test(p.text)) continue;
      const dcF = p.formulas.find((f) => /^сл$/i.test(f.label));
      const dc = dcF ? calc(dcF.formula, vars) : +(/СЛ\s*(\d+)/i.exec(p.text)?.[1] || NaN);
      if (!(dc > 0)) continue;
      // урон — первые кубики после «Провал» (а не пояснение вроде «2к6 за каждое очко мастерства»)
      const dice = [...p.text.matchAll(/⟨([FR])(\d+)⟩/g)]
        .map((m) => ({ at: m.index, f: m[1] === "F" ? p.formulas[+m[2]] : null, roll: m[1] === "R" ? p.rollers[+m[2]] : null }))
        .filter((x) => x.f !== dcF)
        .map((x) => ({ at: x.at, dice: diceOf(x.f ? x.f.formula : x.roll, vars) }))
        .filter((x) => x.dice);
      const failAt = p.text.search(/провал/i);
      const damage = (dice.find((x) => failAt >= 0 && x.at > failAt) || dice[0])?.dice || "";
      const type = knownDamageType(/([а-яё]+)\s+урона/i.exec(p.text)?.[1] || "");
      const act = { name: title || resource || "Способность", save: SAVE_OF[save[1].toLowerCase()], dc };
      if (damage) {
        act.damage = `${damage}${type ? " " + type : ""}`;
        if (/успех[^.]*половин/i.test(p.text)) act.half = true;
        const eff = /урона[^.]*?\s+и\s+([^.]+?)\./i.exec(p.text)?.[1];
        if (eff && !/⟨[FR]/.test(eff)) act.effect = eff.trim();
      } else {
        const eff = /провал:?\s*([^.—]+)/i.exec(p.text)?.[1];
        if (eff) act.effect = eff.trim().slice(0, 90);
      }
      const res = resources.find((r) => r.name === resource);
      if (res && res.name !== act.name) act.cost = res.name;
      // описание — с посчитанными формулами: «(СЛ 15)», «6d6»
      act.note = p.text
        .replace(/\s*⟨([FR])(\d+)⟩\s*/g, (_, kind, i) => {
          if (kind === "R") return ` ${p.rollers[+i]} `;
          const f = p.formulas[+i];
          const v = /^сл$/i.test(f.label) ? `СЛ ${calc(f.formula, vars)}` : diceOf(f.formula, vars) || String(calc(f.formula, vars));
          return ` ${v} `;
        })
        .replace(/\(\s+/g, "(")
        .replace(/\s+\)/g, ")")
        .replace(/\s{2,}/g, " ")
        .slice(0, 400);
      actions.push(act);
      title = "";
    }
  }
  return { actions, extraAttack };
}

/**
 * Номера заклинаний, которые персонаж может сотворить сейчас: подготовленные (у чародея, барда и т.п.
 * LSS хранит там же известные), полученные от умений и без ячеек. Книга волшебника — только если
 * ничего не подготовлено (иначе в окно атаки попали бы все заклинания из книги).
 */
export function lssSpellIds(row) {
  const s = row?.spells || {};
  const now = [...(s.prepared || []), ...(s.granted || []), ...(s.slotless || [])];
  return [...new Set((now.length ? now : s.book || []).map(String))];
}

export function lssSpellCount(row) {
  return lssSpellIds(row).length;
}
