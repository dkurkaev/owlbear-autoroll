// Эффекты заклинаний на токенах: накладываются, влияют на броски, снимаются (src/effects.js, engine.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/engine.js";
import { SPELLS, spellToAction } from "../src/spells.js";
import { isStale, liveEffects } from "../src/effects.js";
import { SPELL_EFFECTS } from "../src/spell-effects.js";
import { statePatch, SB } from "../src/tokens.js";

// Кубики по заказу: rigged(20, 15, 4, 3) — следующий d20 выпадет 15, затем d4 — 3.
function rigged(...pairs) {
  const q = [];
  for (let i = 0; i < pairs.length; i += 2) q.push((pairs[i + 1] - 0.5) / pairs[i]);
  return () => {
    if (!q.length) throw new Error("кубики закончились");
    return q.shift();
  };
}
const spell = (name, sheet) => spellToAction(SPELLS.find((s) => s.name === name), sheet);
const CLERIC = (spells) => ({
  name: "Жрица", level: 5, ac: 16, hp: 38, wis: 16, str: 14, spellAbility: "wis", slots: { 1: 4, 2: 3, 3: 2 },
  actions: [{ name: "Булава", attack: "str", damage: "1d6+2 дробящий" }, ...spells.map((n) => spell(n, { level: 5, spellMod: 3 }))],
});
const GOBLIN = { name: "Гоблин", type: "npc", ac: 15, hp: 20, dex: 14, wis: 8, actions: [{ name: "Скимитар", attack: 4, damage: "1d6+2 рубящий" }] };
const FIGHTER = { name: "Воин", level: 5, ac: 18, hp: 44, str: 16, actions: [{ name: "Меч", attack: "str", damage: "1d8+3 рубящий" }, { name: "Лук", attack: 5, damage: "1d8+2 колющий" }] };
const mk = (raw, id) => {
  const sheet = E.parseSheet(raw);
  return { id, name: sheet.name, sheet, state: E.freshState(sheet) };
};
const after = (c, r) => ({ ...c, state: r.states[c.id] ?? c.state });

test("каждый эффект из таблицы — у заклинания из справочника, «при провале» — у заклинаний со спасброском", () => {
  const byEn = new Map(SPELLS.map((s) => [s.en.toLowerCase(), s]));
  for (const [en, spec] of Object.entries(SPELL_EFFECTS)) {
    const sp = byEn.get(en.toLowerCase());
    assert.ok(sp, `нет заклинания «${en}»`);
    for (const v of spec.ally || spec.enemy ? [spec.ally, spec.enemy] : [spec]) {
      if (v.on === "fail" && !v.noSave) assert.ok(sp.save, `«${sp.name}»: эффект при провале, а спасброска нет`);
      if (v.on === "hit") assert.ok(sp.attack, `«${sp.name}»: эффект при попадании, а атаки нет`);
    }
  }
});

test("Благословение: +1d4 к атаке союзника, держится, пока жрица концентрируется", () => {
  let cl = mk(CLERIC(["Благословение"]), "cl");
  let f = mk(FIGHTER, "f");
  const r = E.performAction({ actor: cl, targets: [f], actionName: "Благословение", rng: rigged() });
  f = after(f, r);
  cl = after(cl, r);
  assert.equal(f.state.effects.length, 1);
  assert.equal(f.state.effects[0].name, "Благословение");
  // атака воина: d20=10, +3 к Благословению (d4) → 10+6+3 = 19 ≥ 18 — попал
  const g = mk({ ...GOBLIN, ac: 18 }, "g");
  const a = E.performAction({ actor: f, targets: [g], actionName: "Меч", rng: rigged(20, 10, 4, 3, 8, 4) });
  assert.match(a.entry.lines[0].pub, /19 \(10\+6 \+3 Благословение\) — попал/);
  // жрица сменила концентрацию — эффект «устарел»
  const casters = (id) => (id === "cl" ? { ...cl.state, conc: "Щит веры" } : undefined);
  assert.equal(liveEffects(f.state, casters).length, 0);
  assert.ok(isStale(f.state.effects[0], casters));
});

test("Огонь фей: атаки по цели с преимуществом; Порча: −1d4 к атаке цели", () => {
  const cl = mk(CLERIC(["Огонь фей", "Порча"]), "cl");
  let g = mk(GOBLIN, "g");
  // спасбросок ЛОВ гоблина: d20=3 (+2) — провал
  let r = E.performAction({ actor: cl, targets: [g], actionName: "Огонь фей", rng: rigged(20, 3) });
  g = after(g, r);
  const f = mk(FIGHTER, "f");
  // атака воина: два d20 (преимущество) — 4 и 17 → берётся 17
  const a = E.performAction({ actor: f, targets: [g], actionName: "Меч", rng: rigged(20, 4, 20, 17, 8, 1) });
  assert.match(a.entry.lines[0].pub, /\[преим\.: Огонь фей\]/);
  assert.match(a.entry.lines[0].pub, /4\|17/);
  // Порча на гоблина: спасбросок ХАР d20=2 — провал; его атака: d20=15, −1d4 (=2)
  r = E.performAction({ actor: cl, targets: [g], actionName: "Порча", rng: rigged(20, 2) });
  g = after(g, r);
  const b = E.performAction({ actor: g, targets: [f], actionName: "Скимитар", rng: rigged(20, 15, 4, 2) });
  assert.match(b.entry.lines[0].pub, /\(15\+4 −2 Порча\)/);
});

test("Удержание личности: паралич — провал спасбросков ЛОВ, удар вблизи — крит; повторный спасбросок снимает", () => {
  const cl = mk(CLERIC(["Удержание личности", "Огненный шар"]), "cl");
  let g = mk({ ...GOBLIN, hp: 60 }, "g");
  let r = E.performAction({ actor: cl, targets: [g], actionName: "Удержание личности", rng: rigged(20, 4) });
  g = after(g, r);
  assert.deepEqual(g.state.effects[0].fx.cond, ["парализован"]);
  // удар мечом вблизи: d20=12 (+6=18 ≥ 15) — попадание становится критом: 2d8
  const f = mk(FIGHTER, "f");
  // (атаки по парализованному — с преимуществом: два d20)
  const a = E.performAction({ actor: f, targets: [g], actionName: "Меч", rng: rigged(20, 12, 20, 3, 8, 4, 8, 4) });
  assert.match(a.entry.lines[0].pub, /КРИТ.*парализован/);
  // лук издалека — не крит
  const b = E.performAction({ actor: f, targets: [g], actionName: "Лук", rng: rigged(20, 12, 20, 3, 8, 4) });
  assert.doesNotMatch(b.entry.lines[0].pub, /КРИТ/);
  // спасбросок ЛОВ от огненного шара — автоматический провал
  const c = E.performAction({ actor: cl, targets: [g], actionName: "Огненный шар", rng: rigged(6, 1, 6, 1, 6, 1, 6, 1, 6, 1, 6, 1, 6, 1, 6, 1) });
  assert.match(c.entry.lines.map((l) => l.pub).join("\n"), /автоматический провал \(парализован\)/);
  // повторный спасбросок МДР в конце хода: d20=19 — успех, паралич снят
  const rep = E.performRepeatSave({ target: g, effectId: g.state.effects[0].id, rng: rigged(20, 19) });
  assert.equal(rep.states.g.effects.length, 0);
  assert.match(rep.entry.lines[0].pub, /успех/);
});

test("Щит веры +2 КД; Метка охотника — +1d6 только от охотника и только оружием", () => {
  const cl = mk(CLERIC(["Щит веры"]), "cl");
  let f = mk(FIGHTER, "f");
  const r = E.performAction({ actor: cl, targets: [f], actionName: "Щит веры", rng: rigged() });
  f = after(f, r);
  assert.equal(E.effectiveAC(f.sheet, f.state), 20);
  const g = mk(GOBLIN, "g");
  // гоблин: d20=15 +4 = 19 < 20 — мимо
  const a = E.performAction({ actor: g, targets: [f], actionName: "Скимитар", rng: rigged(20, 15) });
  assert.match(a.entry.lines[0].pub, /мимо/);

  const ranger = mk({ ...FIGHTER, name: "Следопыт", spellAbility: "wis", wis: 14, slots: { 1: 3 }, actions: [...FIGHTER.actions, spell("Метка охотника", { level: 5 })] }, "rg");
  let tgt = mk({ ...GOBLIN, hp: 60 }, "t");
  const m = E.performAction({ actor: ranger, targets: [tgt], actionName: "Метка охотника", rng: rigged() });
  tgt = after(tgt, m);
  // попадание мечом: d20=15 → 1d8=4 +3, метка d6=5 → 12 урона
  const hit = E.performAction({ actor: ranger, targets: [tgt], actionName: "Меч", rng: rigged(20, 15, 8, 4, 6, 5) });
  assert.equal(hit.states.t.hp.cur, 60 - 12);
  // воин бьёт ту же цель — без метки
  const other = E.performAction({ actor: mk(FIGHTER, "f2"), targets: [tgt], actionName: "Меч", rng: rigged(20, 15, 8, 4) });
  assert.equal(other.states.t.hp.cur, 60 - 7);
});

test("Направленный снаряд: следующая атака по цели с преимуществом — один раз", () => {
  const cl = mk(CLERIC(["Направленный снаряд"]), "cl");
  let g = mk({ ...GOBLIN, hp: 60 }, "g");
  let r = E.performAction({ actor: cl, targets: [g], actionName: "Направленный снаряд", rng: rigged(20, 15, 6, 1, 6, 1, 6, 1, 6, 1) });
  g = after(g, r);
  const f = mk(FIGHTER, "f");
  const a1 = E.performAction({ actor: f, targets: [g], actionName: "Меч", rng: rigged(20, 2, 20, 12, 8, 1) });
  assert.match(a1.entry.lines[0].pub, /преим\.: Направленный снаряд/);
  g = after(g, a1);
  const a2 = E.performAction({ actor: f, targets: [g], actionName: "Меч", rng: rigged(20, 12, 8, 1) });
  assert.doesNotMatch(a2.entry.lines[0].pub, /преим/);
});

test("Убежище: нападающий провалил спасбросок МДР — атаки нет", () => {
  const cl = mk(CLERIC(["Убежище"]), "cl");
  let f = mk(FIGHTER, "f");
  f = after(f, E.performAction({ actor: cl, targets: [f], actionName: "Убежище", rng: rigged() }));
  const g = mk(GOBLIN, "g");
  const a = E.performAction({ actor: g, targets: [f], actionName: "Скимитар", rng: rigged(20, 3) });
  assert.match(a.entry.lines[0].pub, /Убежище.*ПРОВАЛ, выбирает другую цель/);
  assert.equal(a.states.f, undefined, "воин не пострадал");
});

test("Усыпление: по возрастанию хитов, пока хватает запаса", () => {
  const wiz = mk({ name: "Маг", level: 1, ac: 12, hp: 8, int: 16, spellAbility: "int", slots: { 1: 2 }, actions: [spell("Усыпление", { level: 1 })] }, "w");
  const a = mk({ ...GOBLIN, hp: 7 }, "a");
  const b = mk({ ...GOBLIN, hp: 12 }, "b");
  const c = mk({ ...GOBLIN, hp: 30 }, "c");
  // 5d8 = 5+5+5+5+3 = 23: 7 (a) + 12 (b) = 19 ≤ 23, на c (30) не хватает
  const r = E.performAction({ actor: wiz, targets: [c, a, b], actionName: "Усыпление", rng: rigged(8, 5, 8, 5, 8, 5, 8, 5, 8, 3) });
  assert.deepEqual(r.states.a.effects[0].fx.cond, ["без сознания"]);
  assert.deepEqual(r.states.b.effects[0].fx.cond, ["без сознания"]);
  assert.ok(!r.states.c?.effects?.length);
});

test("Подмога: +5 к максимуму и текущим хитам — и в Stat Bubbles; снятие возвращает", () => {
  const cl = mk(CLERIC(["Подмога"]), "cl");
  let f = mk(FIGHTER, "f");
  const r = E.performAction({ actor: cl, targets: [f], actionName: "Подмога", rng: rigged() });
  assert.deepEqual([r.states.f.hp.cur, r.states.f.hp.max], [49, 49]);
  assert.equal(statePatch(r.states.f)[SB]["max health"], 49);
  assert.equal("_maxChanged" in statePatch(r.states.f)["dnd-autoroll/state"], false);
  f = after(f, r);
  const off = E.removeEffectBy({ by: "Мастер", target: f, effectId: f.state.effects[0].id });
  assert.deepEqual([off.states.f.hp.cur, off.states.f.hp.max], [44, 44]);
});

test("Защита от смерти: первое падение до 0 — остаётся 1 хит", () => {
  const cl = mk(CLERIC(["Защита от смерти"]), "cl");
  let f = mk(FIGHTER, "f");
  f = after(f, E.performAction({ actor: { ...cl, sheet: { ...cl.sheet, slots: { 4: 1 } } }, targets: [f], actionName: "Защита от смерти", rng: rigged() }));
  const s = structuredClone(f.state);
  const res = E.applyDamage(f.sheet, s, [{ type: "", value: 100 }]);
  assert.equal(s.hp.cur, 1);
  assert.equal(s.effects.length, 0);
  assert.match(res.extra.join(" "), /Защита от смерти/);
});

test("Малое восстановление снимает паралич; новая концентрация снимает прежние эффекты с затронутых", () => {
  const cl = mk({ ...CLERIC(["Удержание личности", "Малое восстановление", "Благословение"]) }, "cl");
  let g = mk(GOBLIN, "g");
  let r = E.performAction({ actor: cl, targets: [g], actionName: "Удержание личности", rng: rigged(20, 2) });
  g = after(g, r);
  const cl2 = after(cl, r);
  const fix = E.performAction({ actor: cl2, targets: [g], actionName: "Малое восстановление", rng: rigged() });
  assert.equal(fix.states.g.effects.length, 0);
  // жрица переключает концентрацию на Благословение, цель — тот же гоблин: удержание снимается сразу
  const sw = E.performAction({ actor: cl2, targets: [g], actionName: "Благословение", rng: rigged() });
  assert.deepEqual(sw.states.g.effects.map((e) => e.name), ["Благословение"]);
});

test("Злая насмешка: помеха только на следующую атаку", () => {
  const bard = mk({ name: "Бард", level: 5, ac: 13, hp: 30, cha: 16, spellAbility: "cha", actions: [spell("Злая насмешка", { level: 5, spellMod: 3 })] }, "bd");
  let g = mk({ ...GOBLIN, hp: 40 }, "g");
  g = after(g, E.performAction({ actor: bard, targets: [g], actionName: "Злая насмешка", rng: rigged(20, 2, 4, 1, 4, 1) }));
  const f = mk(FIGHTER, "f");
  const a1 = E.performAction({ actor: g, targets: [f], actionName: "Скимитар", rng: rigged(20, 18, 20, 3) });
  assert.match(a1.entry.lines[0].pub, /помеха: Злая насмешка/);
  g = after(g, a1);
  const a2 = E.performAction({ actor: g, targets: [f], actionName: "Скимитар", rng: rigged(20, 3) });
  assert.doesNotMatch(a2.entry.lines[0].pub, /помеха/);
});

test("выбор заклинателя: Защита от энергии (огонь) — половина огненного урона; Проклятие — помеха атакам по заклинателю", () => {
  const wiz = mk({ name: "Маг", level: 5, ac: 12, hp: 30, int: 16, spellAbility: "int", slots: { 3: 2 }, actions: [spell("Защита от энергии", { level: 5 }), spell("Проклятие", { level: 5 }), spell("Огненный шар", { level: 5 })] }, "w");
  let f = mk(FIGHTER, "f");
  const r = E.performAction({ actor: wiz, targets: [f], actionName: "Защита от энергии", choice: 2, rng: rigged() });
  f = after(f, r);
  assert.equal(f.state.effects[0].name, "Защита от энергии: огонь");
  const s = structuredClone(f.state);
  const res = E.applyDamage(f.sheet, s, [{ type: "огонь", value: 20 }, { type: "холод", value: 10 }]);
  assert.equal(res.taken, 10 + 10);
  // Проклятие, вариант 2 — помеха на атаки по заклинателю (спасбросок МДР гоблина d20=2 — провал)
  let g = mk({ ...GOBLIN, hp: 40 }, "g");
  g = after(g, E.performAction({ actor: wiz, targets: [g], actionName: "Проклятие", choice: 1, rng: rigged(20, 2) }));
  const a = E.performAction({ actor: g, targets: [wiz], actionName: "Скимитар", rng: rigged(20, 18, 20, 3) });
  assert.match(a.entry.lines[0].pub, /помеха: Проклятие: помеха атакам по вам/);
  // по другим — без помехи
  const b = E.performAction({ actor: g, targets: [f], actionName: "Скимитар", rng: rigged(20, 3) });
  assert.doesNotMatch(b.entry.lines[0].pub, /помеха/);
});
