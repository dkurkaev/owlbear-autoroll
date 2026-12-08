// Правила D&D 5e для «Автобросков».
// Чистые функции без зависимостей от Owlbear: их можно гонять в Node (см. tests/).

// ───────────────────────── справочники ─────────────────────────

export const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
export const ABILITY_RU = { str: "СИЛ", dex: "ЛОВ", con: "ТЕЛ", int: "ИНТ", wis: "МДР", cha: "ХАР" };
export const ABILITY_RU_FULL = {
  str: "Сила", dex: "Ловкость", con: "Телосложение",
  int: "Интеллект", wis: "Мудрость", cha: "Харизма",
};

const ABILITY_ALIASES = {
  str: ["str", "strength", "сил", "сила"],
  dex: ["dex", "dexterity", "лов", "ловк", "ловкость"],
  con: ["con", "constitution", "тел", "телосложение"],
  int: ["int", "intelligence", "инт", "интеллект"],
  wis: ["wis", "wisdom", "мдр", "мудр", "мудрость"],
  cha: ["cha", "charisma", "хар", "харизма"],
};

// [название, характеристика, синонимы]
export const SKILLS = [
  ["Акробатика", "dex", ["acrobatics"]],
  ["Анализ", "int", ["investigation", "расследование"]],
  ["Атлетика", "str", ["athletics"]],
  ["Внимательность", "wis", ["perception", "восприятие"]],
  ["Выживание", "wis", ["survival"]],
  ["Выступление", "cha", ["performance"]],
  ["Запугивание", "cha", ["intimidation"]],
  ["История", "int", ["history"]],
  ["Ловкость рук", "dex", ["sleight of hand"]],
  ["Магия", "int", ["arcana"]],
  ["Медицина", "wis", ["medicine"]],
  ["Обман", "cha", ["deception"]],
  ["Природа", "int", ["nature"]],
  ["Проницательность", "wis", ["insight"]],
  ["Религия", "int", ["religion"]],
  ["Скрытность", "dex", ["stealth"]],
  ["Убеждение", "cha", ["persuasion"]],
  ["Уход за животными", "wis", ["animal handling"]],
];

// Каноническое имя типа урона ← начала слов, по которым его узнаём.
const DAMAGE_TYPES = [
  ["рубящий", ["рубя", "slash"]],
  ["колющий", ["колю", "pierc"]],
  ["дробящий", ["дроб", "bludg"]],
  ["огонь", ["огон", "огн", "fire"]],
  ["холод", ["холод", "cold"]],
  ["молния", ["молни", "электр", "lightning"]],
  ["звук", ["звук", "гром", "thunder"]],
  ["кислота", ["кисл", "acid"]],
  ["яд", ["яд", "poison"]],
  ["некротический", ["некрот", "necrot"]],
  ["излучение", ["излуч", "свет", "radiant"]],
  ["психический", ["псих", "psychic"]],
  ["силовое поле", ["силов", "force"]],
];

/** Канонические типы урона — для выпадающих списков. */
export const DAMAGE_NAMES = DAMAGE_TYPES.map(([canon]) => canon);

// ───────────────────────── мелочи ─────────────────────────

const lower = (s) => String(s ?? "").trim().toLowerCase();
const clone = (o) => JSON.parse(JSON.stringify(o));

function num(v) {
  if (typeof v === "number") return Number.isFinite(v) ? Math.trunc(v) : NaN;
  const m = String(v ?? "").replace(/\s/g, "").replace("−", "-").match(/^[+-]?\d+$/);
  return m ? parseInt(m[0], 10) : NaN;
}

export const signed = (n) => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`);
export const modOf = (score) => Math.floor((score - 10) / 2);
// ID записей не берут числа из генератора кубиков.
export const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${performance.now().toString(36).replace(".", "")}`;

export function abilityKey(s) {
  const k = lower(s);
  if (!k) return null;
  for (const [a, list] of Object.entries(ABILITY_ALIASES)) if (list.includes(k)) return a;
  return null;
}

/** Канонический тип урона или "" если слово не похоже на тип урона. */
export function knownDamageType(word) {
  const w = lower(word);
  if (!w) return "";
  for (const [canon, stems] of DAMAGE_TYPES) if (stems.some((s) => w.startsWith(s))) return canon;
  return "";
}

export function damageType(word) {
  return knownDamageType(word) || lower(word);
}

function skillIndex(name) {
  const k = lower(name);
  return SKILLS.findIndex(([ru, , en]) => ru.toLowerCase() === k || en.includes(k));
}

// ───────────────────────── кубики ─────────────────────────

const die = (sides, rng) => 1 + Math.floor(rng() * sides);

/** d20 с преимуществом (mode=1) или помехой (mode=-1). */
export function rollD20(mode = 0, rng = Math.random) {
  const a = die(20, rng);
  if (!mode) return { nat: a, rolls: [a] };
  const b = die(20, rng);
  return { nat: mode > 0 ? Math.max(a, b) : Math.min(a, b), rolls: [a, b] };
}

/**
 * Разбирает «1d8+3 рубящий + 2d6 огонь», «2к6», «d20+5», «7».
 * Слово после чисел — тип урона для всех чисел перед ним.
 */
export function parseDice(expr) {
  const src = String(expr ?? "");
  const re = /([+\-−])?\s*(?:(\d*)\s*[dDкКдД]\s*(\d+)|(\d+))|([A-Za-zА-Яа-яЁё][A-Za-zА-Яа-яЁё ]*)/g;
  const terms = [];
  let pending = [];
  let lastType = "";
  let m;
  while ((m = re.exec(src))) {
    if (m[5]) {
      const t = knownDamageType(m[5]);
      if (!t) continue; // «метательное», «урона» и прочие слова — не тип урона
      pending.forEach((p) => (p.type = t));
      pending = [];
      lastType = t;
      continue;
    }
    const sign = m[1] === "-" || m[1] === "−" ? -1 : 1;
    const term = m[3]
      ? { sign, count: m[2] ? parseInt(m[2], 10) : 1, sides: parseInt(m[3], 10), type: "" }
      : { sign, flat: parseInt(m[4], 10), type: "" };
    if (term.sides === 0 || term.count === 0) continue;
    terms.push(term);
    pending.push(term);
  }
  pending.forEach((p) => (p.type = lastType));
  return terms;
}

/** Бросает разобранные кубики. При крите удваивается число костей. */
export function rollTerms(terms, { crit = false, rng = Math.random } = {}) {
  const pieces = [];
  for (const t of terms) {
    if (t.sides) {
      const n = t.count * (crit ? 2 : 1);
      const rolls = Array.from({ length: n }, () => die(t.sides, rng));
      const sum = rolls.reduce((a, b) => a + b, 0);
      pieces.push({ type: t.type, value: t.sign * sum, sign: t.sign, text: `${n}d${t.sides}[${rolls.join(",")}]` });
    } else {
      pieces.push({ type: t.type, value: t.sign * t.flat, sign: t.sign, text: `${t.flat}` });
    }
  }
  const byType = new Map();
  for (const p of pieces) byType.set(p.type, (byType.get(p.type) || 0) + p.value);
  const groups = [...byType].map(([type, value]) => ({ type, value: Math.max(0, value) }));
  const text = pieces.map((p, i) => (i === 0 ? (p.sign < 0 ? "−" : "") : p.sign < 0 ? " − " : " + ") + p.text).join("");
  return { total: groups.reduce((a, g) => a + g.value, 0), groups, text };
}

export function fmtGroups(groups) {
  const parts = groups.filter((g) => g.value > 0 || groups.length === 1);
  return parts.map((g) => `${g.value}${g.type ? " " + g.type : ""}`).join(" + ") || "0";
}

const scaleGroups = (groups, f) => groups.map((g) => ({ ...g, value: Math.floor(g.value * f) }));

// ───────────────────────── лист персонажа ─────────────────────────

/** Проверяет и разворачивает лист. Бросает Error с понятным списком ошибок. */
export function parseSheet(input) {
  let raw = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch (e) {
      throw new Error(`Не получается прочитать JSON: ${e.message}`);
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Лист должен быть JSON-объектом { ... }");

  const errs = [];
  const name = String(raw.name ?? "").trim();
  if (!name) errs.push("нет имени (name)");
  const type = ["npc", "monster", "монстр", "нпс", "нип", "враг"].includes(lower(raw.type)) ? "npc" : "pc";
  const ac = num(raw.ac);
  if (Number.isNaN(ac)) errs.push("ac (КД) должно быть числом");
  const hp = num(raw.hp);
  if (!(hp > 0)) errs.push("hp (максимум ХП) должно быть числом больше 0");
  const level = num(raw.level);
  let prof = num(raw.prof);
  if (Number.isNaN(prof)) prof = level > 0 ? 2 + Math.floor((level - 1) / 4) : 2;

  // Характеристики: значение (16) или модификатор строкой ("+3").
  const src = raw.abilities && typeof raw.abilities === "object" ? raw.abilities : raw;
  const scores = {};
  const mods = {};
  for (const a of ABILITIES) {
    let v;
    for (const [k, val] of Object.entries(src)) if (abilityKey(k) === a) v = val;
    if (v === undefined || v === null || v === "") {
      scores[a] = 10;
      mods[a] = 0;
    } else if (typeof v === "string" && /^\s*[+\-−]/.test(v)) {
      const m = num(v);
      if (Number.isNaN(m)) errs.push(`${ABILITY_RU[a]}: «${v}» — не число`);
      mods[a] = m || 0;
      scores[a] = 10 + 2 * (m || 0);
    } else {
      const sc = num(v);
      if (Number.isNaN(sc)) errs.push(`${ABILITY_RU[a]}: «${v}» — не число`);
      scores[a] = Number.isNaN(sc) ? 10 : sc;
      mods[a] = modOf(scores[a]);
    }
  }

  // Спасброски: список владения ["str","con"] или явные бонусы {"dex": 5}.
  const saves = { ...mods };
  if (Array.isArray(raw.saves)) {
    for (const s of raw.saves) {
      const a = abilityKey(s);
      if (!a) errs.push(`saves: непонятная характеристика «${s}»`);
      else saves[a] = mods[a] + prof;
    }
  } else if (raw.saves && typeof raw.saves === "object") {
    for (const [k, v] of Object.entries(raw.saves)) {
      const a = abilityKey(k);
      const n = num(v);
      if (!a || Number.isNaN(n)) errs.push(`saves: «${k}: ${v}» — непонятно`);
      else saves[a] = n;
    }
  }

  // Навыки: список владения, expertise, или явные бонусы {"Скрытность": 7}.
  const skills = SKILLS.map(([sname, ab]) => ({ name: sname, ability: ab, bonus: mods[ab], prof: 0 }));
  const findSkill = (n) => {
    const i = skillIndex(n);
    if (i < 0) errs.push(`skills: неизвестный навык «${n}»`);
    return i;
  };
  if (Array.isArray(raw.skills)) {
    for (const n of raw.skills) {
      const i = findSkill(n);
      if (i >= 0) Object.assign(skills[i], { bonus: mods[skills[i].ability] + prof, prof: 1 });
    }
  } else if (raw.skills && typeof raw.skills === "object") {
    for (const [n, v] of Object.entries(raw.skills)) {
      const i = findSkill(n);
      const b = num(v);
      if (i >= 0 && Number.isNaN(b)) errs.push(`skills: «${n}: ${v}» — не число`);
      else if (i >= 0) Object.assign(skills[i], { bonus: b, prof: 1 });
    }
  }
  if (Array.isArray(raw.expertise)) {
    for (const n of raw.expertise) {
      const i = findSkill(n);
      if (i >= 0) Object.assign(skills[i], { bonus: mods[skills[i].ability] + 2 * prof, prof: 2 });
    }
  }

  const initRaw = num(raw.init);
  const init = Number.isNaN(initRaw) ? mods.dex : initRaw;

  // Заклинания: spellAbility посчитает СЛ и бонус сам, или укажите их явно.
  let spellDC = num(raw.spellDC);
  let spellAttack = num(raw.spellAttack);
  let spellMod = Number.isNaN(spellAttack) ? null : spellAttack - prof;
  if (raw.spellAbility != null) {
    const sa = abilityKey(raw.spellAbility);
    if (!sa) errs.push(`spellAbility: непонятная характеристика «${raw.spellAbility}»`);
    else {
      spellMod = mods[sa];
      if (Number.isNaN(spellDC)) spellDC = 8 + prof + mods[sa];
      if (Number.isNaN(spellAttack)) spellAttack = prof + mods[sa];
    }
  }

  const slots = {};
  if (Array.isArray(raw.slots)) {
    raw.slots.forEach((n, i) => {
      if (num(n) > 0) slots[i + 1] = num(n);
    });
  } else if (raw.slots && typeof raw.slots === "object") {
    for (const [k, v] of Object.entries(raw.slots)) {
      const l = num(k);
      const n = num(v);
      if (l >= 1 && l <= 9 && n >= 0) slots[l] = n;
      else errs.push(`slots: «${k}: ${v}» — нужен формат {"1": 4, "2": 2}`);
    }
  }

  const list = (v) =>
    (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,;]/) : []).map(damageType).filter(Boolean);

  const riders = (Array.isArray(raw.riders) ? raw.riders : []).map((r, i) => {
    const terms = parseDice(r?.damage);
    if (!r?.name || !terms.length) errs.push(`riders[${i + 1}]: нужны name и damage`);
    const lvl = num(r?.level);
    // Божественная кара из листов до версии 1.6: без роста за уровень ячейки — по правилам +1d8 за уровень, до 5d8
    const smite = /кара|smite/i.test(r?.name || "") && lvl === 1 && !r?.perLevel;
    const perLevel = smite ? "1d8" : r?.perLevel;
    const per = perLevel ? parseDice(perLevel) : [];
    const maxL = smite && r?.maxLevel == null ? 4 : num(r?.maxLevel);
    // доп. кубики против особых целей (кара: +1d8 по нежити и исчадиям) — отмечаются до броска
    const extra = r?.extra?.damage ? r.extra : /кара|smite/i.test(r?.name || "") && lvl === 1 && !r?.extra ? { vs: "нежить/исчадие", damage: "1d8" } : null;
    const extraTerms = extra ? parseDice(extra.damage) : [];
    return {
      name: String(r?.name ?? `Бонус ${i + 1}`),
      damage: String(r?.damage ?? ""),
      terms,
      level: lvl >= 1 && lvl <= 9 ? lvl : 0, // тратит ячейку не ниже этого уровня
      perLevel: perLevel ? String(perLevel) : "",
      perTerms: per, // кубики за каждый уровень ячейки выше level (кара: +1d8)
      maxLevel: maxL >= 1 && maxL <= 9 ? maxL : 9, // выше этого уровня кубики не растут
      extra: extra && extraTerms.length ? { vs: String(extra.vs || "особая цель"), damage: String(extra.damage), terms: extraTerms } : null,
    };
  });

  const critRaw = num(raw.critOn);
  const sheet = {
    name, type, ac, hp, prof, level: Number.isNaN(level) ? null : level,
    cls: raw.class ? String(raw.class) : "",
    // Щит { bonus, on } — КД в листе уже с ним, если надет. start — хиты из LSS на момент экспорта.
    shield: raw.shield && typeof raw.shield === "object" ? { bonus: num(raw.shield.bonus) || 2, on: !!raw.shield.on } : null,
    start: raw.start && typeof raw.start === "object" ? { hp: num(raw.start.hp), temp: num(raw.start.temp) || 0 } : null,
    lssSpells: Array.isArray(raw.lssSpells) ? raw.lssSpells.map(String) : [],
    scores, mods, saves, skills, init,
    spellDC: Number.isNaN(spellDC) ? null : spellDC,
    spellAttack: Number.isNaN(spellAttack) ? null : spellAttack,
    spellMod,
    slots, riders,
    extraAttack: num(raw.extraAttack) >= 2 ? Math.min(num(raw.extraAttack), 4) : 1, // атак за действие «Атака»
    resist: list(raw.resist), immune: list(raw.immune), vuln: list(raw.vuln),
    critOn: critRaw >= 2 && critRaw <= 20 ? critRaw : 20,
    notes: raw.notes ? String(raw.notes) : "",
    actions: [],
  };

  if (raw.actions != null && !Array.isArray(raw.actions)) errs.push("actions должен быть списком [ ... ]");
  (Array.isArray(raw.actions) ? raw.actions : []).forEach((a, i) => {
    try {
      sheet.actions.push(parseAction(a, sheet));
    } catch (e) {
      errs.push(`действие ${i + 1}${a?.name ? ` «${a.name}»` : ""}: ${e.message}`);
    }
  });
  for (const a of sheet.actions) {
    if (a.cost && !sheet.actions.some((b) => lower(b.name) === lower(a.cost) && b.uses > 0))
      errs.push(`«${a.name}»: тратит «${a.cost}», но в листе нет такого умения с использованиями`);
    if (a.kind !== "multi") continue;
    for (const n of a.multi) {
      if (!sheet.actions.some((b) => lower(b.name) === lower(n) && b.kind !== "multi"))
        errs.push(`«${a.name}»: в листе нет действия «${n}»`);
    }
  }

  if (errs.length) throw new Error("Ошибки в листе:\n• " + errs.join("\n• "));
  return sheet;
}

function parseAction(a, s) {
  if (!a || typeof a !== "object") throw new Error("ожидается объект { ... }");
  const name = String(a.name ?? "").trim();
  if (!name) throw new Error("нет name");
  const lvl = num(a.level);
  const uses = num(a.uses);
  const act = {
    name,
    level: lvl >= 0 && lvl <= 9 ? lvl : 0,
    uses: uses > 0 ? uses : 0,
    concentration: !!a.concentration,
    self: !!a.self,
    effect: a.effect ? String(a.effect) : "",
    note: a.note ? String(a.note) : "",
    spell: !!a.spell || (lvl >= 1 && lvl <= 9),
    count: num(a.count) > 1 ? Math.min(num(a.count), 10) : 1,
    // pool — запас очков (Наложение рук, ци): за раз тратится выбранное число очков, а не 1.
    pool: uses > 0 && (!!a.pool || !!a.poolHeal),
    poolHeal: uses > 0 && !!a.poolHeal,
    rest: a.rest === "short" ? "short" : "", // "short" — восстанавливается после короткого отдыха
    cost: a.cost ? String(a.cost).trim() : "", // тратит использование другого умения (Божественный канал)
  };
  if (Array.isArray(a.multi)) {
    act.kind = "multi";
    act.multi = a.multi.map(String);
    return act;
  }
  if (a.damage != null && a.damage !== "") {
    act.damage = String(a.damage);
    act.terms = parseDice(a.damage);
    if (!act.terms.length) throw new Error(`не понимаю урон «${a.damage}»`);
  }
  if (a.roll != null && a.roll !== "") {
    act.roll = String(a.roll);
    act.rollTerms = parseDice(a.roll);
    if (!act.rollTerms.length) throw new Error(`не понимаю бросок «${a.roll}»`);
  }
  if (a.heal != null && a.heal !== "") {
    act.heal = String(a.heal);
    act.healTerms = parseDice(a.heal);
    if (!act.healTerms.length) throw new Error(`не понимаю лечение «${a.heal}»`);
  }
  if (a.temp != null && a.temp !== "") {
    act.temp = String(a.temp);
    act.tempTerms = parseDice(a.temp);
    if (!act.tempTerms.length) throw new Error(`не понимаю временные хиты «${a.temp}»`);
  }
  if (a.attack != null && a.attack !== "") {
    act.kind = "attack";
    const ak = lower(a.attack);
    if (ak === "spell" || ak === "заклинание") {
      if (s.spellAttack == null) throw new Error('attack: "spell", но в листе нет spellAttack или spellAbility');
      act.bonus = s.spellAttack;
    } else if (abilityKey(ak)) {
      act.bonus = s.mods[abilityKey(ak)] + s.prof;
    } else {
      act.bonus = num(a.attack);
      if (Number.isNaN(act.bonus)) throw new Error(`attack: «${a.attack}» — нужен бонус (5), "spell" или характеристика ("str")`);
    }
  } else if (a.save != null && a.save !== "") {
    act.kind = "save";
    act.save = abilityKey(a.save);
    if (!act.save) throw new Error(`save: непонятная характеристика «${a.save}»`);
    const dc = a.dc == null || lower(a.dc) === "spell" ? s.spellDC : num(a.dc);
    if (dc == null || Number.isNaN(dc)) throw new Error("у спасброска нет СЛ: укажите dc или spellDC/spellAbility в листе");
    act.dc = dc;
    act.half = a.half != null ? !!a.half : act.level >= 1;
  } else if (act.healTerms || act.poolHeal) {
    act.kind = "heal";
  } else if (act.tempTerms) {
    act.kind = "temp";
  } else if (act.rollTerms) {
    act.kind = "roll";
  } else if (act.terms) {
    act.kind = "damage";
  } else {
    act.kind = "note";
  }
  return act;
}

const SHORT_TYPE = {
  рубящий: "руб.", колющий: "кол.", дробящий: "дроб.", огонь: "огонь", холод: "холод", молния: "молн.", звук: "звук",
  кислота: "кисл.", яд: "яд", некротический: "некр.", излучение: "изл.", психический: "псих.", "силовое поле": "сил.",
};

/** Кубики коротко: «1d8+3 руб.», «2d10+6+1d6 кол./огонь». */
function termsText(terms = []) {
  let out = "";
  for (const t of terms) {
    const part = t.flat != null ? String(t.flat) : `${t.count}d${t.sides}`;
    out += (out ? (t.sign < 0 ? "−" : "+") : t.sign < 0 ? "−" : "") + part;
  }
  const types = [...new Set(terms.map((t) => t.type).filter(Boolean))].map((x) => SHORT_TYPE[x] || x);
  return out + (types.length ? ` ${types.join("/")}` : "");
}

/** Коротко для строки в окне атаки: «+6 · 1d8+3 руб.», «МДР 15 · 6d6 псих. ½». Полное — describeAction. */
export function briefAction(act) {
  const bits = [];
  if (act.kind === "attack") {
    bits.push(signed(act.bonus) + (act.count > 1 ? ` ×${act.count}` : ""));
    if (act.terms) bits.push(termsText(act.terms));
  } else if (act.kind === "save") {
    bits.push(`${ABILITY_RU[act.save]} ${act.dc}`);
    if (act.terms) bits.push(termsText(act.terms) + (act.half ? " ½" : ""));
  } else if (act.kind === "damage") bits.push(termsText(act.terms));
  else if (act.kind === "heal") bits.push(act.poolHeal ? "лечит из запаса" : `лечит ${termsText(act.healTerms)}`);
  else if (act.kind === "temp") bits.push(`врем. ${termsText(act.tempTerms)}`);
  else if (act.kind === "multi") bits.push(`${act.multi.length} атаки`);
  else if (act.kind === "roll") bits.push(termsText(act.rollTerms));
  if (act.concentration) bits.push("◎");
  return bits.join(" · ");
}

/** Описание действия для кнопки: «+6 · 1d8+3 рубящий». */
export function describeAction(act, sheet) {
  const bits = [];
  if (act.kind === "multi") bits.push(act.multi.join(" + "));
  if (act.kind === "attack") bits.push(`${act.count > 1 ? act.count + "× " : ""}${signed(act.bonus)} к попаданию`);
  if (act.kind === "save") bits.push(`спас ${ABILITY_RU[act.save]} СЛ ${act.dc}${act.half && act.damage ? ", ½" : ""}`);
  if (act.damage) bits.push(act.damage);
  if (act.heal) bits.push(`лечит ${act.heal}`);
  if (act.poolHeal) bits.push("лечит очками из запаса");
  if (act.temp) bits.push(`врем. хиты ${act.temp}`);
  if (act.roll) bits.push(`бросок ${act.roll}`);
  if (act.kind === "note") bits.push(act.effect || (act.pool ? "потратить очки" : act.uses ? "отметить" : "объявить"));
  if (act.cost) bits.push(`тратит: ${act.cost}`);
  if (act.level) bits.push(`${act.level} ур.`);
  if (act.concentration) bits.push("конц.");
  return bits.join(" · ");
}

// ───────────────────────── состояние токена ─────────────────────────

export function freshState(sheet, prev) {
  const st = { hp: { cur: sheet.hp, max: sheet.hp, temp: 0 }, slots: {}, uses: {}, conc: null, death: { s: 0, f: 0 } };
  if (prev && prev.hp) {
    st.hp.cur = Math.min(prev.hp.cur, sheet.hp);
    st.hp.temp = prev.hp.temp || 0;
    st.slots = { ...(prev.slots || {}) };
    st.uses = { ...(prev.uses || {}) };
    st.conc = prev.conc ?? null;
    st.death = { s: 0, f: 0, ...(prev.death || {}) };
  }
  return st;
}

export function ensureState(sheet, st) {
  if (!st || !st.hp) return freshState(sheet);
  const out = freshState(sheet, st);
  out.hp.cur = Math.max(0, Math.min(st.hp.cur, sheet.hp));
  return out;
}

export function restState(sheet) {
  return freshState(sheet);
}

/** Короткий отдых: возвращаются умения «до короткого отдыха»; ХП и ячейки не трогаем. */
export function shortRestState(sheet, state) {
  const out = clone(ensureState(sheet, state));
  for (const a of sheet.actions) if (a.rest === "short") delete out.uses[a.name];
  return out;
}

export function slotsLeft(sheet, state, level) {
  return (sheet.slots[level] || 0) - ((state.slots || {})[level] || 0);
}

// ───────────────────────── журнал ─────────────────────────

// Строка журнала: pub — видят все; priv — только мастер (или все, если open).
function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function newEntry(actor, title, icon) {
  return { id: uid(), ts: Date.now(), actorId: actor?.id ?? null, actor: actor?.name ?? "", title, icon, lines: [], warns: [] };
}

export function entryText(entry, isGM) {
  return entry.lines.map((l) => l.pub + (isGM || l.open ? l.priv || "" : ""));
}

export function entrySummary(entry, isGM, max = 260) {
  const head = `${entry.icon} ${entry.actor ? entry.actor + " — " : ""}${entry.title}`;
  const body = entryText(entry, isGM).join("; ");
  const s = body ? `${head}: ${body}` : head;
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

// ───────────────────────── применение урона ─────────────────────────

/**
 * Урон по цели: иммунитеты/сопротивления/уязвимости, временные ХП,
 * проверка концентрации, провалы спасбросков от смерти.
 * Меняет state на месте. Возвращает описание для журнала.
 */
export function applyDamage(sheet, state, groups, { crit = false, rng = Math.random } = {}) {
  const notes = new Set();
  let taken = 0;
  for (const g of groups) {
    let v = g.value;
    if (g.type && sheet.immune.includes(g.type)) {
      v = 0;
      notes.add("иммунитет");
    } else if (g.type && sheet.resist.includes(g.type)) {
      v = Math.floor(v / 2);
      notes.add("сопротивление");
    }
    if (g.type && sheet.vuln.includes(g.type)) {
      v *= 2;
      notes.add("уязвимость");
    }
    taken += v;
  }
  const wasCur = state.hp.cur;
  let rest = taken;
  if (state.hp.temp > 0) {
    const a = Math.min(state.hp.temp, rest);
    state.hp.temp -= a;
    rest -= a;
  }
  state.hp.cur = Math.max(0, state.hp.cur - rest);
  const extra = [];

  if (taken > 0 && wasCur === 0 && sheet.type === "pc") {
    state.death.f += crit ? 2 : 1;
    extra.push(`провал спасброска от смерти (${state.death.f}/3)${state.death.f >= 3 ? " — погибает" : ""}`);
  }
  if (taken > 0 && state.conc) {
    if (state.hp.cur === 0) {
      extra.push(`концентрация на «${state.conc}» потеряна`);
      state.conc = null;
    } else {
      const dc = Math.max(10, Math.floor(taken / 2));
      const d = rollD20(0, rng);
      const total = d.nat + sheet.saves.con;
      if (total >= dc) extra.push(`концентрация удержана (${total} vs СЛ ${dc})`);
      else {
        extra.push(`концентрация на «${state.conc}» потеряна (${total} vs СЛ ${dc})`);
        state.conc = null;
      }
    }
  }
  const down = wasCur > 0 && state.hp.cur === 0;
  return { taken, notes: [...notes], extra, down };
}

function hpPriv(sheet, state) {
  const t = state.hp.temp ? ` +${state.hp.temp} врем.` : "";
  return ` · ХП ${state.hp.cur}/${state.hp.max}${t}`;
}

// ───────────────────────── действия ─────────────────────────

/**
 * Выполняет действие персонажа.
 * actor/targets: { id, name, sheet, state } (sheet/state у цели могут быть null).
 * riders — добавки, выбранные ДО удара: [{ rider: индекс в sheet.riders, level: уровень ячейки, extra: по особой цели }].
 * Срабатывают на первом попадании этого действия (на крите их кубики тоже удваиваются); ячейка
 * тратится только при попадании — промах ничего не тратит, и выбор можно оставить на следующий удар.
 * Возвращает { entry, states: {id: newState}, ridersUsed }.
 */
export function performAction({ actor, targets = [], actionName, mode = 0, riders = [], amount = 1, rng = Math.random }) {
  const act = actor.sheet.actions.find((a) => a.name === actionName);
  if (!act) throw new Error(`Нет действия «${actionName}»`);

  const states = new Map();
  const st = (c) => {
    if (!c.sheet) return null;
    if (!states.has(c.id)) states.set(c.id, clone(ensureState(c.sheet, c.state)));
    return states.get(c.id);
  };
  const icon = act.kind === "heal" ? "💚" : act.kind === "temp" ? "🛡️" : act.level > 0 || act.kind === "save" ? "✨" : act.kind === "note" ? "📜" : act.kind === "roll" ? "🎲" : "⚔️";
  const entry = newEntry(actor, act.name, icon);
  entry.who = [actor.name, ...targets.map((t) => t.name)]; // имена участников — карточка выделяет их в строках
  const run = {
    rng, entry, actor, st,
    // добавки — только к ударам оружием и способностями, не к заклинаниям
    riders: act.spell
      ? []
      : riders
          .map((x) => (typeof x === "number" ? { rider: x, level: 0 } : x))
          .map(({ rider, level, extra }) => ({
            r: actor.sheet.riders[rider],
            level: actor.sheet.riders[rider]?.level ? Math.max(actor.sheet.riders[rider].level, level || 0) : 0,
            extra: !!extra && !!actor.sheet.riders[rider]?.extra,
          }))
          .filter((x) => x.r),
    ridersUsed: false,
    amount: 0, // сколько очков запаса потрачено (для pool)
  };

  // Ресурсы: ячейки, использования, концентрация.
  const me = st(actor);
  if (act.level > 0 && actor.sheet.slots[act.level] != null) {
    if (slotsLeft(actor.sheet, me, act.level) > 0) {
      me.slots[act.level] = (me.slots[act.level] || 0) + 1;
      entry.warns.push(`ячейка ${act.level} ур.: осталось ${slotsLeft(actor.sheet, me, act.level)}`);
    } else entry.warns.push(`⚠ ячейки ${act.level} ур. закончились!`);
  }
  if (act.uses) {
    const used = me.uses[act.name] || 0;
    const left = act.uses - used;
    if (left <= 0) entry.warns.push(act.pool ? `⚠ «${act.name}»: запас исчерпан` : `⚠ «${act.name}»: использования закончились`);
    else {
      const n = act.pool ? Math.max(1, Math.min(Math.floor(Number(amount) || 1), left)) : 1;
      me.uses[act.name] = used + n;
      run.amount = n;
      if (act.pool) entry.title = `${act.name}: ${n} ${plural(n, "очко", "очка", "очков")}`;
      entry.warns.push(act.pool ? `осталось в запасе: ${left - n}/${act.uses}` : `осталось использований: ${left - 1}/${act.uses}`);
    }
  }
  if (act.cost) {
    const res = actor.sheet.actions.find((b) => b.name.toLowerCase() === act.cost.toLowerCase());
    const used = me.uses[res.name] || 0;
    if (used >= res.uses) entry.warns.push(`⚠ «${res.name}»: использования закончились`);
    else {
      me.uses[res.name] = used + 1;
      entry.warns.push(`${res.name}: осталось ${res.uses - used - 1}/${res.uses}`);
    }
  }
  if (act.concentration) {
    if (me.conc && me.conc !== act.name) entry.warns.push(`концентрация на «${me.conc}» прервана`);
    me.conc = act.name;
  }

  if (act.kind === "multi") {
    for (const n of act.multi) {
      const sub = actor.sheet.actions.find((b) => b.name.toLowerCase() === n.toLowerCase());
      entry.lines.push({ pub: `▸ ${sub.name}`, open: true, head: true });
      execute(run, sub, targets, mode);
    }
  } else {
    execute(run, act, targets, mode);
  }

  if (run.ridersUsed) {
    for (const { r, level, extra } of run.riders) {
      entry.warns.push(`+ ${r.name}${level ? ` (${level} ур.)` : ""}${extra ? `, ${r.extra.vs} +${r.extra.damage}` : ""}`);
      if (!level || actor.sheet.slots[level] == null) continue;
      if (slotsLeft(actor.sheet, me, level) > 0) {
        me.slots[level] = (me.slots[level] || 0) + 1;
        entry.warns.push(`ячейка ${level} ур.: осталось ${slotsLeft(actor.sheet, me, level)}`);
      } else entry.warns.push(`⚠ ячейки ${level} ур. закончились!`);
    }
  }

  const out = {};
  for (const [id, s] of states) out[id] = s;
  return { entry, states: out, ridersUsed: run.ridersUsed };
}

/**
 * Добавки к удару (кара, скрытая атака, метка охотника) — что можно выбрать перед атакой.
 * У добавки с ячейкой — вариант на каждый уровень, где ячейки ещё есть.
 */
export function riderOptions(actor) {
  const out = [];
  actor.sheet.riders.forEach((r, i) => {
    if (!r.level) return out.push({ rider: i, level: 0, label: r.name, dice: diceText(r, 0), left: Infinity });
    // все уровни, на которых у персонажа есть ячейки; потраченные — с left: 0 (видно, что нужен отдых)
    for (let l = r.level; l <= 9; l++) {
      if (!(actor.sheet.slots[l] > 0)) continue;
      out.push({ rider: i, level: l, label: `${r.name} · ${l} ур.`, dice: diceText(r, l), left: Math.max(0, slotsLeft(actor.sheet, actor.state, l)) });
    }
  });
  return out;
}

function riderTermsAt(r, level) {
  const extra = r.level && level > r.level ? Math.min(level, r.maxLevel) - r.level : 0;
  const terms = [...r.terms];
  for (let k = 0; k < extra; k++) terms.push(...r.perTerms);
  return terms;
}

function diceText(r, level) {
  const byKey = new Map();
  let flat = 0;
  for (const t of riderTermsAt(r, level)) {
    if (t.flat != null) flat += t.sign * t.flat;
    else byKey.set(t.sides, (byKey.get(t.sides) || 0) + t.count);
  }
  return [...byKey].map(([sides, n]) => `${n}d${sides}`).join("+") + (flat ? signed(flat) : "");
}

function execute(run, act, targets, mode) {
  const { entry, rng, actor } = run;
  const tgts = act.self ? [actor] : targets;

  if (act.kind === "attack") return doAttack(run, act, tgts, mode);
  if (act.kind === "save") return doSave(run, act, tgts);
  if (act.kind === "heal") return doHeal(run, act, act.self || !targets.length ? [actor] : targets);
  if (act.kind === "temp") return doTemp(run, act, act.self || !targets.length ? [actor] : targets);
  if (act.kind === "damage") {
    const dmg = rollTerms(act.terms, { rng });
    if (!tgts.length) entry.lines.push({ pub: `урон ${fmtGroups(dmg.groups)}`, detail: dmg.text, open: true });
    if (tgts.length) entry.lines.push({ pub: `урон ${fmtGroups(dmg.groups)}`, detail: dmg.text, open: true, head: false });
    for (const t of tgts) hitTarget(run, t, dmg, false, "", "", 1, false);
    if (act.effect) entry.lines.push({ pub: act.effect, open: true });
    return;
  }
  if (act.kind === "roll") {
    const r = rollTerms(act.rollTerms, { rng });
    entry.lines.push({ pub: `${r.total}${act.effect ? " · " + act.effect : ""}`, detail: r.text, open: true });
    return;
  }
  // note
  entry.lines.push({ pub: act.effect || "использует", open: true });
}

/** Добавки к первому попаданию действия; без своего типа урона — тип оружия (рапира → колющий). */
function riderTerms(run, act) {
  if (run.ridersUsed || !run.riders.length) return [];
  run.ridersUsed = true;
  const base = act.terms?.find((t) => t.type)?.type || "";
  return run.riders.flatMap(({ r, level, extra }) =>
    [...riderTermsAt(r, level), ...(extra ? r.extra.terms : [])].map((t) => (t.type ? t : { ...t, type: r.terms.find((x) => x.type)?.type || base })),
  );
}

function doAttack(run, act, tgts, mode) {
  const { entry, rng, actor } = run;
  const base = tgts.length ? tgts : [null];
  const list = act.count > 1 ? base.flatMap((t) => Array(act.count).fill(t)) : base;
  for (const t of list) {
    const d = rollD20(mode, rng);
    const total = d.nat + act.bonus;
    const crit = d.nat >= actor.sheet.critOn;
    const fumble = d.nat === 1;
    const dieTxt = d.rolls.join("|");
    const rollTxt = crit ? `КРИТ! (${dieTxt}${signed(act.bonus)})` : `${total} (${dieTxt}${signed(act.bonus)})`;

    if (!t || !t.sheet) {
      const who = t ? `${t.name}: ` : "";
      if (fumble) {
        entry.lines.push({ pub: `${who}${rollTxt} — промах (1 на кубе)`, open: true });
        continue;
      }
      let pub = `${who}атака ${rollTxt}`;
      let detail = "";
      // у цели нет листа — попадание не проверить: добавки не тратим (ячейки целы)
      if (act.terms) {
        const dmg = rollTerms(act.terms, { crit, rng });
        pub += ` · урон ${fmtGroups(dmg.groups)}`;
        detail = dmg.text;
      }
      if (t) pub += " (у цели нет листа — урон не применён)";
      entry.lines.push({ pub, detail, open: true });
      continue;
    }

    const hit = !fumble && (crit || total >= t.sheet.ac);
    const open = t.sheet.type === "pc";
    if (!hit) {
      entry.lines.push({ pub: `${t.name}: ${rollTxt} — мимо${fumble ? " (1 на кубе)" : ""}`, priv: ` · КД ${t.sheet.ac}`, open });
      continue;
    }
    if (act.terms) {
      const dmg = rollTerms([...act.terms, ...riderTerms(run, act)], { crit, rng });
      hitTarget(run, t, dmg, crit, `${rollTxt} — попал`, ` · КД ${t.sheet.ac}`);
    } else {
      entry.lines.push({ pub: `${t.name}: ${rollTxt} — попал`, priv: ` · КД ${t.sheet.ac}`, open });
    }
    if (act.effect) entry.lines.push({ pub: `  ${act.effect}`, open: true });
  }
}

/** Наносит готовый урон цели и пишет строку в журнал. */
function hitTarget(run, t, dmg, crit, prefix, privPrefix = "", factor = 1, showDetail = true) {
  const { entry, rng } = run;
  const groups = factor === 1 ? dmg.groups : scaleGroups(dmg.groups, factor);
  const lead = prefix ? `${t.name}: ${prefix} · ` : `${t.name}: `;
  if (!t.sheet) {
    entry.lines.push({ pub: `${lead}${fmtGroups(groups)} (нет листа — не применён)`, detail: showDetail ? dmg.text : "", open: true });
    return;
  }
  const s = run.st(t);
  const res = applyDamage(t.sheet, s, groups, { crit, rng });
  const open = t.sheet.type === "pc";
  let pub = `${lead}${res.taken} урона${groups.length === 1 && groups[0].type ? " (" + groups[0].type + ")" : ""}`;
  if (groups.length > 1) pub += ` (${fmtGroups(groups)})`;
  if (res.notes.length) pub += ` [${res.notes.join(", ")}]`;
  if (res.down) pub += t.sheet.type === "pc" ? " — без сознания!" : " — повержен ☠";
  entry.lines.push({ pub, priv: privPrefix + hpPriv(t.sheet, s), detail: showDetail ? dmg.text : "", open });
  for (const x of res.extra) entry.lines.push({ pub: `  ${t.name}: ${x}`, open: true });
}

function doSave(run, act, tgts) {
  const { entry, rng } = run;
  const ab = ABILITY_RU[act.save];
  const dmg = act.terms ? rollTerms(act.terms, { rng }) : null;
  entry.lines.push({
    pub: `спасбросок ${ab}, СЛ ${act.dc}${dmg ? ` · урон ${fmtGroups(dmg.groups)}${act.half ? " (½ при успехе)" : ""}` : ""}`,
    detail: dmg?.text || "",
    open: true,
  });
  for (const t of tgts) {
    if (!t.sheet) {
      entry.lines.push({ pub: `${t.name}: нет листа — бросьте спасбросок вручную`, open: true });
      continue;
    }
    const d = rollD20(0, rng);
    const bonus = t.sheet.saves[act.save];
    const total = d.nat + bonus;
    const ok = total >= act.dc;
    const rollTxt = `${total} (${d.nat}${signed(bonus)})`;
    if (dmg) {
      const factor = ok ? (act.half ? 0.5 : 0) : 1;
      if (factor === 0) {
        entry.lines.push({ pub: `${t.name}: ${rollTxt} — успех, без урона`, open: true });
      } else {
        hitTarget(run, t, dmg, false, `${rollTxt} — ${ok ? "успех" : "провал"}`, "", factor, false);
      }
    } else {
      entry.lines.push({ pub: `${t.name}: ${rollTxt} — ${ok ? "успех" : "ПРОВАЛ"}${!ok && act.effect ? ` → ${act.effect}` : ""}`, open: true });
    }
  }
  if (dmg && act.effect) entry.lines.push({ pub: `при провале: ${act.effect}`, open: true });
}

/** Временные хиты не складываются: остаётся большее из старых и новых. */
function doTemp(run, act, tgts) {
  const { entry, rng } = run;
  const r = rollTerms(act.tempTerms, { rng });
  for (const t of tgts) {
    if (!t.sheet) {
      entry.lines.push({ pub: `${t.name}: ${r.total} врем. хитов (нет листа — не применено)`, detail: r.text, open: true });
      continue;
    }
    const s = run.st(t);
    const before = s.hp.temp || 0;
    s.hp.temp = Math.max(before, r.total);
    entry.lines.push({
      pub: `${t.name}: ${r.total} временных хитов${before >= r.total ? ` (уже было ${before} — остаются они)` : ""}`,
      detail: r.text,
      open: true,
    });
  }
  if (act.effect) entry.lines.push({ pub: act.effect, open: true });
}

function doHeal(run, act, tgts) {
  const { entry, rng } = run;
  if (act.poolHeal && !run.amount) {
    entry.lines.push({ pub: "запас пуст — лечения нет", open: true });
    return;
  }
  const h = act.poolHeal ? { total: run.amount, text: `${run.amount} из запаса` } : rollTerms(act.healTerms, { rng });
  for (const t of tgts) {
    if (!t.sheet) {
      entry.lines.push({ pub: `${t.name}: +${h.total} ХП (нет листа — не применено)`, detail: h.text, open: true });
      continue;
    }
    const s = run.st(t);
    const before = s.hp.cur;
    s.hp.cur = Math.min(s.hp.max, s.hp.cur + h.total);
    if (before === 0 && s.hp.cur > 0) s.death = { s: 0, f: 0 };
    entry.lines.push({
      pub: `${t.name}: +${s.hp.cur - before} ХП${before === 0 && s.hp.cur > 0 ? " — приходит в себя" : ""}`,
      priv: hpPriv(t.sheet, s),
      detail: h.text,
      open: t.sheet.type === "pc",
    });
  }
  if (act.effect) entry.lines.push({ pub: act.effect, open: true });
}

// ───────────────────────── проверки ─────────────────────────

/** kind: "check" | "save" | "skill"; key: характеристика или индекс навыка. */
export function performCheck({ actor, kind, key, mode = 0, rng = Math.random }) {
  const s = actor.sheet;
  let label;
  let bonus;
  if (kind === "save") {
    label = `Спасбросок ${ABILITY_RU[key]}`;
    bonus = s.saves[key];
  } else if (kind === "check") {
    label = `Проверка ${ABILITY_RU[key]}`;
    bonus = s.mods[key];
  } else if (kind === "init") {
    label = "Инициатива";
    bonus = s.init;
  } else {
    const sk = s.skills[key];
    label = sk.name;
    bonus = sk.bonus;
  }
  const d = rollD20(mode, rng);
  const total = d.nat + bonus;
  const entry = newEntry(actor, label, "🎲");
  const mark = d.nat === 20 ? " — натуральная 20!" : d.nat === 1 ? " — натуральная 1" : "";
  const modeTxt = mode > 0 ? " [преим.]" : mode < 0 ? " [помеха]" : "";
  entry.lines.push({ pub: `${total} (${d.rolls.join("|")}${signed(bonus)})${modeTxt}${mark}`, open: true });
  return { entry, states: {}, total };
}

/** Мастер просит спасбросок у целей (ловушка, аура). */
export function performGroupSave({ by, targets, ability, dc, rng = Math.random }) {
  const entry = newEntry({ id: null, name: by }, `Спасбросок ${ABILITY_RU[ability]}, СЛ ${dc}`, "🛡️");
  entry.who = targets.map((t) => t.name);
  for (const t of targets) {
    if (!t.sheet) {
      entry.lines.push({ pub: `${t.name}: нет листа`, open: true });
      continue;
    }
    const d = rollD20(0, rng);
    const b = t.sheet.saves[ability];
    const total = d.nat + b;
    entry.lines.push({ pub: `${t.name}: ${total} (${d.nat}${signed(b)}) — ${total >= dc ? "успех" : "ПРОВАЛ"}`, open: true });
  }
  return { entry, states: {} };
}

export function performDeathSave({ actor, rng = Math.random }) {
  const s = clone(ensureState(actor.sheet, actor.state));
  const d = rollD20(0, rng);
  const entry = newEntry(actor, "Спасбросок от смерти", "💀");
  let pub;
  if (d.nat === 20) {
    s.hp.cur = 1;
    s.death = { s: 0, f: 0 };
    pub = "20! Приходит в себя с 1 ХП";
  } else if (d.nat === 1) {
    s.death.f += 2;
    pub = `1 — два провала (${s.death.f}/3)`;
  } else if (d.nat >= 10) {
    s.death.s += 1;
    pub = `${d.nat} — успех (${s.death.s}/3)`;
  } else {
    s.death.f += 1;
    pub = `${d.nat} — провал (${s.death.f}/3)`;
  }
  if (s.death.f >= 3) pub += " — персонаж погибает";
  else if (s.death.s >= 3) {
    pub += " — стабилизирован";
    s.death = { s: 0, f: 0 };
  }
  entry.lines.push({ pub, open: true });
  return { entry, states: { [actor.id]: s } };
}

/** Ручная правка ХП: kind "damage" | "heal" | "temp". */
export function adjustHp({ by, target, amount, kind, rng = Math.random }) {
  const s = clone(ensureState(target.sheet, target.state));
  const entry = newEntry({ id: null, name: by }, target.name, kind === "heal" ? "💚" : kind === "temp" ? "🛡️" : "🩸");
  const open = target.sheet.type === "pc";
  if (kind === "heal") {
    const before = s.hp.cur;
    s.hp.cur = Math.min(s.hp.max, s.hp.cur + amount);
    if (before === 0 && s.hp.cur > 0) s.death = { s: 0, f: 0 };
    entry.lines.push({ pub: `+${s.hp.cur - before} ХП`, priv: hpPriv(target.sheet, s), open });
  } else if (kind === "temp") {
    s.hp.temp = Math.max(s.hp.temp, amount);
    entry.lines.push({ pub: `временные ХП: ${s.hp.temp}`, priv: hpPriv(target.sheet, s), open });
  } else {
    const res = applyDamage(target.sheet, s, [{ type: "", value: amount }], { rng });
    entry.lines.push({ pub: `−${res.taken} ХП${res.down ? (open ? " — без сознания!" : " — повержен ☠") : ""}`, priv: hpPriv(target.sheet, s), open });
    for (const x of res.extra) entry.lines.push({ pub: x, open: true });
  }
  return { entry, states: { [target.id]: s } };
}

// ───────────────────────── инициатива ─────────────────────────

export function rollInitiative(list, rng = Math.random) {
  return list
    .map((c) => {
      const d = rollD20(0, rng);
      return { id: c.id, name: c.name, init: d.nat + c.sheet.init, nat: d.nat, bonus: c.sheet.init, tie: rng() };
    })
    .sort((a, b) => b.init - a.init || b.bonus - a.bonus || b.tie - a.tie)
    .map(({ id, name, init, nat, bonus }) => ({ id, name, init, nat, bonus }));
}

export function initiativeEntry(by, order) {
  const entry = newEntry({ id: null, name: by }, "Инициатива", "⏳");
  for (const o of order) entry.lines.push({ pub: `${o.init} — ${o.name} (${o.nat}${signed(o.bonus)})`, open: true });
  return entry;
}
