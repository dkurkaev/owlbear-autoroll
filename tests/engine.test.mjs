import { test } from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/engine.js";
import { spellToAction, SPELLS } from "../src/spells.js";

// Кубики по заказу: roll(20, 15) — следующий d20 выпадет 15.
function rigged(...pairs) {
  const q = [];
  for (let i = 0; i < pairs.length; i += 2) q.push((pairs[i + 1] - 0.5) / pairs[i]);
  return () => {
    if (!q.length) throw new Error("кубики закончились");
    return q.shift();
  };
}

const FIGHTER = {
  name: "Торин", level: 5, ac: 18, hp: 44, str: 16, dex: 12, con: 14, int: 8, wis: 12, cha: 10,
  saves: ["str", "con"], skills: ["Атлетика"], expertise: [],
  riders: [{ name: "Кара", damage: "2d8 излучение", level: 1 }],
  slots: { 1: 1 },
  actions: [
    { name: "Мультиатака", multi: ["Меч", "Меч"] },
    { name: "Меч", attack: "str", damage: "1d8+3 рубящий" },
    { name: "Второе дыхание", heal: "1d10+5", self: true, uses: 1 },
  ],
};
const WIZARD = {
  name: "Элара", level: 5, ac: 12, hp: 27, int: 18, dex: 14, con: 14, spellAbility: "int",
  slots: { 1: 4, 2: 3, 3: 2 },
  actions: [
    { name: "Огненный шар", level: 3, save: "dex", damage: "8d6 огонь" },
    { name: "Огненный снаряд", attack: "spell", damage: "2d10 огонь" },
    { name: "Удержание", level: 2, save: "wis", concentration: true, effect: "парализован" },
  ],
};
const GOBLIN = { name: "Гоблин", type: "npc", ac: 15, hp: 7, dex: 14, resist: ["огонь"], actions: [{ name: "Скимитар", attack: 4, damage: "1d6+2 рубящий" }] };

const mk = (raw, id) => {
  const sheet = E.parseSheet(raw);
  return { id, name: sheet.name, sheet, state: E.freshState(sheet) };
};

test("разбор кубиков: типы, кириллица, мусорные слова", () => {
  const t = E.parseDice("1d8+3 рубящий + 2d6 огонь");
  assert.deepEqual(t.map((x) => [x.count ?? x.flat, x.sides ?? 0, x.type]), [[1, 8, "рубящий"], [3, 0, "рубящий"], [2, 6, "огонь"]]);
  assert.equal(E.parseDice("1д6 + 2, Колющий")[0].type, "колющий");
  assert.equal(E.parseDice("2к6")[0].count, 2);
  assert.equal(E.parseDice("4d8 + 4 / Звуковой")[1].type, "звук");
  assert.equal(E.parseDice("1к6 + 4 / Рубящий, метательное")[0].type, "рубящий");
  const heal = E.parseDice("1к10+8 Хитов");
  assert.equal(heal.length, 2);
  assert.equal(heal[0].type, "");
});

test("крит удваивает кости, но не модификатор", () => {
  const r = E.rollTerms(E.parseDice("1d8+3"), { crit: true, rng: rigged(8, 5, 8, 6) });
  assert.equal(r.total, 14);
});

test("лист: модификаторы, спасброски, навыки, ошибки", () => {
  const s = E.parseSheet(FIGHTER);
  assert.equal(s.prof, 3);
  assert.equal(s.mods.str, 3);
  assert.equal(s.saves.str, 6);
  assert.equal(s.saves.dex, 1);
  assert.equal(s.skills.find((x) => x.name === "Атлетика").bonus, 6);
  assert.equal(s.actions.find((a) => a.name === "Меч").bonus, 6);
  const w = E.parseSheet(WIZARD);
  assert.equal(w.spellDC, 15);
  assert.equal(w.spellAttack, 7);
  assert.equal(w.actions[0].half, true, "заклинания 1+ круга по умолчанию — половина при успехе");
  assert.throws(() => E.parseSheet({ name: "X", ac: "abc", hp: 0 }), /ac.*\n.*hp/s);
  assert.throws(() => E.parseSheet({ ...FIGHTER, actions: [{ name: "М", multi: ["Нет такого"] }] }), /нет действия/);
});

test("атака: попадание применяет урон, промах — нет", () => {
  const f = mk(FIGHTER, "f");
  const g = mk(GOBLIN, "g");
  // d20=12 (+6 = 18 ≥ 15) → попал, d8=4 → 7 урона
  let r = E.performAction({ actor: f, targets: [g], actionName: "Меч", rng: rigged(20, 12, 8, 4) });
  assert.equal(r.states.g.hp.cur, 0);
  assert.match(r.entry.lines[0].pub, /повержен/);
  // d20=5 (+6 = 11 < 15) → мимо
  r = E.performAction({ actor: f, targets: [g], actionName: "Меч", rng: rigged(20, 5) });
  assert.equal(r.states.g, undefined);
  assert.match(r.entry.lines[0].pub, /мимо/);
  assert.equal(r.entry.lines[0].open, false, "КД монстра скрыт от игроков");
});

test("атака: натуральная 20 — крит, натуральная 1 — промах", () => {
  const f = mk(FIGHTER, "f");
  const ogre = mk({ name: "Огр", type: "npc", ac: 30, hp: 59, actions: [] }, "o");
  let r = E.performAction({ actor: f, targets: [ogre], actionName: "Меч", rng: rigged(20, 20, 8, 8, 8, 8) });
  assert.equal(r.states.o.hp.cur, 59 - 19);
  r = E.performAction({ actor: f, targets: [mk(GOBLIN, "g")], actionName: "Меч", rng: rigged(20, 1) });
  assert.match(r.entry.lines[0].pub, /1 на кубе/);
});

test("преимущество берёт лучший d20", () => {
  const f = mk(FIGHTER, "f");
  const g = mk(GOBLIN, "g");
  const r = E.performAction({ actor: f, targets: [g], actionName: "Меч", mode: 1, rng: rigged(20, 3, 20, 17, 8, 1) });
  assert.match(r.entry.lines[0].pub, /3\|17/);
  assert.equal(r.states.g.hp.cur, 3);
});

test("огненный шар: спасбросок, половина при успехе, сопротивление, ячейка", () => {
  const w = mk(WIZARD, "w");
  const g1 = mk(GOBLIN, "g1");
  const g2 = mk({ ...GOBLIN, resist: [] }, "g2");
  // 8d6: все шестёрки = 48; g1: d20=19 (+2) успех → 24 → сопротивление 12; g2: d20=2 провал → 48
  const rng = rigged(...Array(8).fill([6, 6]).flat(), 20, 19, 20, 2);
  const r = E.performAction({ actor: w, targets: [g1, g2], actionName: "Огненный шар", rng });
  assert.equal(r.states.g1.hp.cur, 0); // 7 − 12
  assert.match(r.entry.lines[1].pub, /успех.*12 урона.*сопротивление/);
  assert.equal(r.states.g2.hp.cur, 0);
  assert.equal(r.states.w.slots[3], 1);
  assert.match(r.entry.warns.join(), /осталось 1/);
});

test("концентрация: новая сбивает старую, урон требует спасброска", () => {
  const w = mk(WIZARD, "w");
  const g = mk(GOBLIN, "g");
  let r = E.performAction({ actor: w, targets: [g], actionName: "Удержание", rng: rigged(20, 3) });
  assert.equal(r.states.w.conc, "Удержание");
  assert.match(r.entry.lines[1].pub, /ПРОВАЛ → парализован/);
  w.state = r.states.w;
  // Гоблин бьёт волшебницу: 18 vs КД 12, урон 1d6+2 = 8 → СЛ 10, спас ТЕЛ d20=4 (+2) = 6 → провал
  const gob = mk(GOBLIN, "g");
  r = E.performAction({ actor: gob, targets: [w], actionName: "Скимитар", rng: rigged(20, 14, 6, 6, 20, 4) });
  assert.equal(r.states.w.conc, null);
  assert.match(r.entry.lines.map((l) => l.pub).join("\n"), /концентрация на «Удержание» потеряна/);
});

test("мультиатака: кара выбрана до удара — только к первому попаданию, с тратой ячейки", () => {
  const f = mk(FIGHTER, "f");
  const ogre = mk({ name: "Огр", type: "npc", ac: 11, hp: 59, actions: [] }, "o");
  // две атаки, обе попадают; кара (2d8) только к первой
  const rng = rigged(20, 10, 8, 4, 8, 8, 8, 8, 20, 10, 8, 4);
  const r = E.performAction({ actor: f, targets: [ogre], actionName: "Мультиатака", riders: [{ rider: 0, level: 1 }], rng });
  assert.equal(r.states.o.hp.cur, 59 - (7 + 16) - 7);
  assert.equal(r.ridersUsed, true);
  assert.equal(r.states.f.slots[1], 1);
});

test("кара: промах ячейку не тратит, уровень ячейки добавляет кубики, на крите кубики ×2", () => {
  const pal = mk({ name: "Виктор", level: 5, ac: 19, hp: 44, str: 16, slots: { 1: 4, 2: 2 },
    riders: [{ name: "Божественная кара", damage: "2d8 излучение", level: 1, perLevel: "1d8", maxLevel: 4 }],
    actions: [{ name: "Меч", attack: 6, damage: "1d8+3 рубящий" }] }, "p");
  const t = mk({ name: "Гоблин", type: "npc", ac: 15, hp: 100, actions: [] }, "g");
  assert.deepEqual(E.riderOptions(pal).map((o) => [o.level, o.dice, o.left]), [[1, "2d8", 4], [2, "3d8", 2]]);
  // потраченный уровень не пропадает из списка — виден с остатком 0
  const spent = { ...pal, state: { ...pal.state, slots: { 1: 4 } } };
  assert.deepEqual(E.riderOptions(spent).map((o) => [o.level, o.left]), [[1, 0], [2, 2]]);
  // промах (5+6 < 15): ничего не потрачено, кара «не сработала»
  let r = E.performAction({ actor: pal, targets: [t], actionName: "Меч", riders: [{ rider: 0, level: 2 }], rng: rigged(20, 5) });
  assert.equal(r.ridersUsed, false);
  assert.equal(r.states.p.slots[2] || 0, 0);
  // попадание: кара 2-го уровня — 3d8, ячейка 2-го уровня
  r = E.performAction({ actor: pal, targets: [t], actionName: "Меч", riders: [{ rider: 0, level: 2 }], rng: rigged(20, 15, 8, 1, 8, 1, 8, 1, 8, 1) });
  assert.equal(r.ridersUsed, true);
  assert.equal(r.states.g.hp.cur, 100 - (1 + 3) - 3);
  assert.equal(r.states.p.slots[2], 1);
  // крит: кубики меча и кары удваиваются (1d8 ×2 + 2d8 ×2)
  r = E.performAction({ actor: pal, targets: [t], actionName: "Меч", riders: [{ rider: 0, level: 1 }], rng: rigged(20, 20, 8, 1, 8, 1, 8, 1, 8, 1, 8, 1, 8, 1) });
  assert.equal(r.states.g.hp.cur, 100 - (2 + 3) - 4);
});

test("кара из старых листов (без роста за уровень) тоже растёт: 3d8 на ячейке 2-го уровня", () => {
  const s = E.parseSheet({ name: "Старый", ac: 18, hp: 40, slots: { 1: 4, 2: 2 }, riders: [{ name: "Божественная кара", damage: "2d8 излучение", level: 1 }], actions: [] });
  assert.deepEqual(E.riderOptions({ sheet: s, state: E.freshState(s) }).map((o) => [o.level, o.dice]), [[1, "2d8"], [2, "3d8"]]);
});

test("кара по нежити/исчадию: +1d8 излучением, отмечается до броска; без кары не срабатывает", () => {
  const pal = mk({ name: "П", level: 5, ac: 18, hp: 40, slots: { 1: 4, 2: 2 },
    riders: [{ name: "Божественная кара", damage: "2d8 излучение", level: 1 }], // старый лист — extra добавится сам
    actions: [{ name: "Меч", attack: 6, damage: "1d8+3 рубящий" }] }, "p");
  const z = mk({ name: "Зомби", type: "npc", ac: 8, hp: 50, resist: ["рубящий"], actions: [] }, "z");
  // 2 ур. (3d8) + нежить (1d8) — всё излучением, меч рубящий (сопротивление)
  const r = E.performAction({ actor: pal, targets: [z], actionName: "Меч", riders: [{ rider: 0, level: 2, extra: true }], rng: rigged(20, 15, 8, 5, 8, 1, 8, 1, 8, 1, 8, 1) });
  assert.equal(r.states.z.hp.cur, 50 - Math.floor((5 + 3) / 2) - 4);
  assert.match(r.entry.warns.join(" "), /нежить\/исчадие \+1d8/);
});

test("добавки не срабатывают на заклинаниях", () => {
  const pal = mk({ name: "П", level: 5, ac: 10, hp: 10, cha: 16, spellAbility: "cha", slots: { 1: 2 },
    riders: [{ name: "Кара", damage: "2d8 излучение", level: 1 }],
    actions: [{ name: "Снаряд", attack: "spell", damage: "1d10 огонь", spell: true }] }, "p");
  const t = mk({ name: "Г", type: "npc", ac: 5, hp: 50, actions: [] }, "g");
  const r = E.performAction({ actor: pal, targets: [t], actionName: "Снаряд", riders: [{ rider: 0, level: 1 }], rng: rigged(20, 15, 10, 5) });
  assert.equal(r.ridersUsed, false);
  assert.equal(r.states.p.slots[1] || 0, 0);
});

test("скрытая атака без типа получает тип оружия (важно для сопротивлений)", () => {
  const rogue = mk({ name: "Тень", level: 5, ac: 15, hp: 38, dex: 18, riders: [{ name: "Скрытая атака", damage: "3d6" }],
    actions: [{ name: "Рапира", attack: "dex", damage: "1d8+4 колющий" }] }, "r");
  const golem = mk({ name: "Голем", type: "npc", ac: 10, hp: 100, resist: ["колющий"], actions: [] }, "x");
  const r = E.performAction({ actor: rogue, targets: [golem], actionName: "Рапира", riders: [{ rider: 0 }], rng: rigged(20, 15, 8, 4, 6, 6, 6, 6, 6, 6) });
  assert.equal(r.states.x.hp.cur, 100 - Math.floor((8 + 18) / 2)); // всё колющее → сопротивление ко всему
  assert.match(r.entry.lines[0].pub, /13 урона \(колющий\) \[сопротивление\]/);
});

test("лечение себя, использования, ячейки заканчиваются", () => {
  const f = mk(FIGHTER, "f");
  f.state.hp.cur = 10;
  let r = E.performAction({ actor: f, targets: [], actionName: "Второе дыхание", rng: rigged(10, 10) });
  assert.equal(r.states.f.hp.cur, 25);
  assert.equal(r.states.f.uses["Второе дыхание"], 1);
  f.state = r.states.f;
  r = E.performAction({ actor: f, targets: [], actionName: "Второе дыхание", rng: rigged(10, 1) });
  assert.match(r.entry.warns.join(), /закончились/);
});

test("персонаж на 0 ХП: провалы от урона, спасброски от смерти, лечение поднимает", () => {
  const f = mk(FIGHTER, "f");
  f.state.hp.cur = 0;
  const res = E.applyDamage(f.sheet, f.state, [{ type: "", value: 5 }], { crit: true });
  assert.equal(f.state.death.f, 2);
  assert.match(res.extra[0], /провал/);
  let r = E.performDeathSave({ actor: f, rng: rigged(20, 20) });
  assert.equal(r.states.f.hp.cur, 1);
  r = E.adjustHp({ by: "ГМ", target: f, amount: 5, kind: "heal" });
  assert.equal(r.states.f.hp.cur, 5);
  assert.deepEqual(r.states.f.death, { s: 0, f: 0 });
});

test("временные ХП поглощают урон первыми", () => {
  const f = mk(FIGHTER, "f");
  f.state.hp.temp = 5;
  E.applyDamage(f.sheet, f.state, [{ type: "", value: 8 }]);
  assert.equal(f.state.hp.temp, 0);
  assert.equal(f.state.hp.cur, 41);
});

test("инициатива: порядок по убыванию, ничья — по бонусу", () => {
  const list = [mk(FIGHTER, "f"), mk(GOBLIN, "g"), mk(WIZARD, "w")];
  const order = E.rollInitiative(list, rigged(20, 10, 1, 0.5, 20, 15, 1, 0.5, 20, 10, 1, 0.5));
  assert.deepEqual(order.map((o) => o.id), ["g", "w", "f"]);
  assert.match(E.initiativeEntry("ГМ", order).lines[0].pub, /^17 — Гоблин/);
});

test("журнал: игроки не видят ХП монстров", () => {
  const f = mk(FIGHTER, "f");
  const g = mk({ ...GOBLIN, hp: 30 }, "g");
  const r = E.performAction({ actor: f, targets: [g], actionName: "Меч", rng: rigged(20, 15, 8, 3) });
  assert.doesNotMatch(E.entrySummary(r.entry, false), /ХП/);
  assert.match(E.entrySummary(r.entry, true), /ХП 24\/30/);
});

test("справочник заклинаний: заговоры растут с уровнем, [MOD] подставляется", () => {
  const w = E.parseSheet(WIZARD);
  const fb = spellToAction(SPELLS.find((s) => s.name === "Огненный снаряд"), w);
  assert.equal(fb.damage, "2d10 огонь");
  const cure = spellToAction(SPELLS.find((s) => s.name === "Лечение ран"), w);
  assert.equal(cure.heal, "1d8+4");
  const eb = spellToAction(SPELLS.find((s) => s.name === "Мистический заряд"), { level: 11, spellMod: 3 });
  assert.equal(eb.count, 3);
  // все записи справочника должны давать корректный лист
  for (const sp of SPELLS) E.parseSheet({ ...WIZARD, actions: [spellToAction(sp, w)] });
});

test("запас очков: Наложение рук лечит выбранным числом, ци тратится пачкой", () => {
  const s = E.parseSheet({ name: "Паладин", level: 5, ac: 18, hp: 44, actions: [{ name: "Наложение рук", uses: 25, poolHeal: true }, { name: "Ци", uses: 5, pool: true }] });
  const pal = { id: "p", name: "Паладин", sheet: s, state: E.freshState(s) };
  const ally = { id: "a", name: "Союзник", sheet: s, state: { ...E.freshState(s), hp: { cur: 10, max: 44, temp: 0 } } };
  let r = E.performAction({ actor: pal, targets: [ally], actionName: "Наложение рук", amount: 7 });
  assert.equal(r.states.a.hp.cur, 17);
  assert.equal(r.states.p.uses["Наложение рук"], 7);
  pal.state = r.states.p;
  r = E.performAction({ actor: pal, targets: [ally], actionName: "Наложение рук", amount: 99 }); // больше, чем осталось
  assert.equal(r.states.p.uses["Наложение рук"], 25);
  assert.equal(r.states.a.hp.cur, 28);
  pal.state = r.states.p;
  r = E.performAction({ actor: pal, targets: [], actionName: "Ци", amount: 3 });
  assert.equal(r.states.p.uses["Ци"], 3);
  assert.match(r.entry.title, /3 очка/);
});

test("короткий отдых возвращает только умения «до короткого отдыха»", () => {
  const s = E.parseSheet({ name: "П", ac: 10, hp: 20, slots: { 1: 2 }, actions: [{ name: "Канал", uses: 1, rest: "short" }, { name: "Чувство", uses: 3 }] });
  const st = { ...E.freshState(s), uses: { Канал: 1, Чувство: 2 }, slots: { 1: 1 }, hp: { cur: 5, max: 20, temp: 0 } };
  const out = E.shortRestState(s, st);
  assert.deepEqual(out.uses, { Чувство: 2 });
  assert.equal(out.slots[1], 1);
  assert.equal(out.hp.cur, 5);
});

test("краткое описание для строки в окне атаки", () => {
  const f = E.parseSheet(FIGHTER);
  const w = E.parseSheet(WIZARD);
  const by = (s, n) => E.briefAction(s.actions.find((a) => a.name === n));
  assert.equal(by(f, "Меч"), "+6 · 1d8+3 руб.");
  assert.equal(by(f, "Мультиатака"), "2 атаки");
  assert.equal(by(f, "Второе дыхание"), "лечит 1d10+5");
  assert.equal(by(w, "Огненный шар"), "ЛОВ 15 · 8d6 огонь ½");
  assert.equal(by(w, "Огненный снаряд"), "+7 · 2d10 огонь");
  assert.equal(by(w, "Удержание"), "МДР 15 · ◎");
});
