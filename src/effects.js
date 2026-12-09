// Эффекты на токенах: бонусы, штрафы и состояния от заклинаний («Благословение», «Удержание личности»,
// «Огонь фей», «Метка охотника»…). Хранятся в состоянии токена (state.effects) рядом с хитами и ячейками,
// пишутся тем же путём (за игрока — через мастера). Снимаются вручную (мастер, заклинатель), повторным
// спасброском, разовые — после использования, концентрационные — сами, когда заклинатель теряет
// концентрацию на этом заклинании. Модуль чистый: без Owlbear, только данные и правила.
//
// Эффект: { id, name, by, byId, spell, conc, dc, level, fx, text, dur }
//   fx — механика (все поля необязательны):
//     atk: "1d4" | "-1d4" | 1      — к броскам атаки носителя (Благословение, Порча, Магическое оружие)
//     sv:  "1d4" | "-1d4" | 1      — ко всем спасброскам носителя
//     svMod: { dex: -2 }           — к спасброскам отдельных характеристик (Замедление)
//     chk: "1d4"                   — к проверкам характеристик (Указание)
//     ac: 2 | -2                   — к КД (Щит веры, Ускорение, Замедление, Щит)
//     acMin: 16                    — КД не ниже (Дубовая кора); acMinDex: 13 — не ниже 13 + Ловкость (Доспехи мага)
//     adv / dis: true              — атаки носителя с преимуществом / помехой
//     advVs / disVs: true          — атаки ПО носителю с преимуществом / помехой
//     svAdv / svDis / svFail: ["dex"] — спасброски характеристик: преимущество / помеха / автоматический провал
//     critVsMelee: true            — попадание по носителю в ближнем бою — критическое (паралич, без сознания)
//     resist / immune: ["огонь"] | ["all"] — сопротивление / иммунитет к урону
//     immuneCond: ["испуган"]      — иммунитет к состояниям
//     wpn: "1d4 излучение"         — к урону попаданий оружием носителя (Божественное благоволение, кары)
//     mark: "1d6 некротический"    — к урону по носителю от заклинателя (Сглаз, Проклятие); markWeapon — только оружием (Метка охотника)
//     halfWpn: true                — урон оружием носителя вдвое меньше (Луч слабости)
//     noHeal: true                 — не восстанавливает хиты (Леденящее прикосновение)
//     healMax: true                — лечение носителя — максимум костей (Маяк надежды)
//     maxHp: 5 | "2d10"            — максимум хитов выше (Подмога, Пир героев)
//     deathWard: true              — первое падение до 0 — остаётся 1 хит (Защита от смерти)
//     sanctuary: true              — нападающий проходит спасбросок Мудрости, иначе выбирает другую цель (Убежище)
//     cond: ["парализован"]        — состояния (механика — из CONDITIONS)
//     once: "attack" | "hit" | "save" | "check" | "attacked" — разовый: снимается после первой атаки носителя,
//           первого попадания оружием, первого спасброска, первой проверки, первой атаки по нему
//     repeat: { save: "wis" } | { check: "str" } [, fail: "4d10 психический"] — повторный бросок, успех снимает эффект

export const CONDITIONS = {
  ослеплён: { dis: true, advVs: true },
  оглох: {},
  очарован: {},
  испуган: { dis: true },
  схвачен: {},
  недееспособен: {},
  невидим: { adv: true, disVs: true },
  парализован: { svFail: ["str", "dex"], advVs: true, critVsMelee: true },
  окаменел: { svFail: ["str", "dex"], advVs: true, resist: ["all"] },
  отравлен: { dis: true },
  ничком: { dis: true, advVsMelee: true, disVsRanged: true },
  обездвижен: { dis: true, advVs: true, svDis: ["dex"] },
  ошеломлён: { svFail: ["str", "dex"], advVs: true },
  "без сознания": { svFail: ["str", "dex"], advVs: true, critVsMelee: true },
};
const CONDITION_TEXT = {
  ослеплён: "помеха на атаки, атаки по нему с преимуществом",
  оглох: "ничего не слышит",
  очарован: "не атакует очаровавшего",
  испуган: "помеха на атаки и проверки, не приближается к источнику",
  схвачен: "скорость 0",
  недееспособен: "без действий и реакций",
  невидим: "атаки с преимуществом, по нему — с помехой",
  парализован: "провал спасбросков СИЛ/ЛОВ, атаки по нему с преимуществом, вблизи — крит",
  окаменел: "провал спасбросков СИЛ/ЛОВ, сопротивление всему урону",
  отравлен: "помеха на атаки и проверки",
  ничком: "помеха на атаки; вблизи по нему — с преимуществом, издали — с помехой",
  обездвижен: "скорость 0, помеха на атаки и спасброски ЛОВ, атаки по нему с преимуществом",
  ошеломлён: "провал спасбросков СИЛ/ЛОВ, атаки по нему с преимуществом",
  "без сознания": "провал спасбросков СИЛ/ЛОВ, атаки по нему с преимуществом, вблизи — крит",
};
export const conditionText = (c) => CONDITION_TEXT[c] || "";

const list = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const uid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);

/** Эффекты токена, которые ещё действуют (концентрационный — пока заклинатель держит концентрацию). */
export function liveEffects(state, casterState) {
  return list(state?.effects).filter((e) => !isStale(e, casterState));
}

/**
 * Концентрационный эффект устарел: заклинатель больше не концентрируется на этом заклинании.
 * casterState(id) → состояние заклинателя или undefined, если его нет на сцене (тогда эффект снимаем).
 */
export function isStale(e, casterState) {
  if (!e?.conc || !e.byId || typeof casterState !== "function") return false;
  const cs = casterState(e.byId);
  if (cs === null) return false; // неизвестно (нет доступа) — не трогаем
  // заклинатель держит другую концентрацию или сотворил это заклинание заново (прежние цели теряют эффект)
  return !cs || cs.conc !== e.spell || (!!cs.concId && !!e.castId && cs.concId !== e.castId);
}

/** Сводка механики всех эффектов на носителе (с раскрытием состояний). */
export function fxSummary(effects) {
  const effs = list(effects);
  // иммунитет к состоянию отменяет его механику (Героизм — к испугу)
  const immuneCond = new Set(effs.flatMap((e) => list(e.fx?.immuneCond)));
  const out = {
    atk: [], sv: [], chk: [], wpn: [], ac: 0, acMin: 0, acMinDex: 0,
    svMod: {}, svAdv: new Set(), svDis: new Set(), svFail: new Set(),
    adv: false, dis: false, advVs: false, disVs: false, advVsMelee: false, disVsRanged: false,
    critVsMelee: false, resist: new Set(), immune: new Set(), immuneCond,
    halfWpn: false, noHeal: false, healMax: false, deathWard: null, sanctuary: null, conds: new Set(), maxHp: 0,
    // откуда преимущество/помеха — для журнала: «преим.: Огонь фей»
    why: { adv: [], dis: [], advVs: [], disVs: [], advVsMelee: [], disVsRanged: [] },
  };
  const add = (fx, e, label = e.name) => {
    if (!fx) return;
    for (const k of Object.keys(out.why)) if (fx[k] && !out.why[k].includes(label)) out.why[k].push(label);
    if (fx.atk != null) out.atk.push({ v: fx.atk, from: e });
    if (fx.sv != null) out.sv.push({ v: fx.sv, from: e });
    if (fx.chk != null) out.chk.push({ v: fx.chk, from: e });
    if (fx.wpn != null) out.wpn.push({ v: fx.wpn, from: e });
    if (fx.ac) out.ac += Number(fx.ac) || 0;
    if (fx.acMin) out.acMin = Math.max(out.acMin, Number(fx.acMin) || 0);
    if (fx.acMinDex) out.acMinDex = Math.max(out.acMinDex, Number(fx.acMinDex) || 0);
    for (const [k, v] of Object.entries(fx.svMod || {})) out.svMod[k] = (out.svMod[k] || 0) + (Number(v) || 0);
    for (const k of list(fx.svAdv)) out.svAdv.add(k);
    for (const k of list(fx.svDis)) out.svDis.add(k);
    for (const k of list(fx.svFail)) out.svFail.add(k);
    for (const f of ["adv", "dis", "advVs", "disVs", "advVsMelee", "disVsRanged", "critVsMelee", "halfWpn", "noHeal", "healMax"]) if (fx[f]) out[f] = true;
    for (const t of list(fx.resist)) out.resist.add(t);
    for (const t of list(fx.immune)) out.immune.add(t);
    if (fx.deathWard) out.deathWard = e;
    if (fx.sanctuary) out.sanctuary = e;
    if (typeof fx.maxHp === "number") out.maxHp += fx.maxHp;
  };
  for (const e of effs) {
    add(e.fx, e);
    for (const c of list(e.fx?.cond)) {
      if (immuneCond.has(c)) continue;
      out.conds.add(c);
      add(CONDITIONS[c], e, c);
    }
    if (typeof e.maxHpRolled === "number") out.maxHp += e.maxHpRolled; // брошенное при наложении («Пир героев»: 2d10)
  }
  return out;
}

/** Короткое описание эффекта для значка и подсказки: «+1d4 к атакам и спасброскам». */
export function effectText(e) {
  if (e.text) return e.text;
  const fx = e.fx || {};
  const bits = [];
  const sign = (v) => (String(v).startsWith("-") ? `−${String(v).slice(1)}` : `+${v}`);
  if (fx.atk != null && fx.sv != null && String(fx.atk) === String(fx.sv)) bits.push(`${sign(fx.atk)} к атакам и спасброскам`);
  else {
    if (fx.atk != null) bits.push(`${sign(fx.atk)} к атакам`);
    if (fx.sv != null) bits.push(`${sign(fx.sv)} к спасброскам`);
  }
  if (fx.chk != null) bits.push(`${sign(fx.chk)} к проверке`);
  if (fx.ac) bits.push(`${fx.ac > 0 ? "+" : "−"}${Math.abs(fx.ac)} КД`);
  if (fx.acMin) bits.push(`КД не ниже ${fx.acMin}`);
  if (fx.acMinDex) bits.push(`КД ${fx.acMinDex} + ЛОВ`);
  if (fx.wpn) bits.push(`+${fx.wpn} к попаданиям оружием`);
  if (fx.mark) bits.push(`+${fx.mark} урона от заклинателя`);
  if (fx.disVsCaster) bits.push("помеха на атаки по заклинателю");
  if (fx.advVs) bits.push("атаки по цели с преимуществом");
  if (fx.disVs) bits.push("атаки по цели с помехой");
  if (fx.adv) bits.push("атаки с преимуществом");
  if (fx.dis) bits.push("атаки с помехой");
  for (const c of list(fx.cond)) bits.push(c);
  if (list(fx.resist).length) bits.push(`сопротивление: ${list(fx.resist).join(", ").replace("all", "весь урон")}`);
  return bits.join(", ");
}

/** Новый эффект от действия act заклинателя actor на носителя. */
export function makeEffect(actor, act, extra = {}) {
  const fx = { ...(act.fx?.fx || {}) };
  return {
    id: uid(),
    name: act.fx?.name || act.name,
    spell: act.name,
    by: actor.name,
    byId: actor.id,
    conc: !!act.concentration,
    level: act.level || 0,
    dc: act.dc ?? actor.sheet?.spellDC ?? null,
    fx,
    text: act.fx?.text || "",
    dur: act.fx?.dur || "",
    repeat: act.fx?.repeat || null,
    ...extra,
  };
}

/** Добавить эффект: такой же от того же заклинателя заменяется (повторное наложение не копится). */
export function addEffect(state, e) {
  const keep = list(state.effects).filter((x) => !(x.spell === e.spell && x.byId === e.byId));
  state.effects = [...keep, e];
  return state;
}

export function removeEffect(state, id) {
  state.effects = list(state.effects).filter((e) => e.id !== id);
  return state;
}

/** Снять разовые эффекты вида kind («attack», «save»…) — после того, как они сработали. */
export function consumeOnce(state, kind, pred = () => true) {
  const before = list(state.effects);
  const used = before.filter((e) => e.fx?.once === kind && pred(e));
  if (used.length) state.effects = before.filter((e) => !used.includes(e));
  return used;
}
