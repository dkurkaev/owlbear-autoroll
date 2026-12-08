// Кто атакует и кого в окне по правому клику (resolveAttack) и «последний выбранный свой токен».
import { test } from "node:test";
import assert from "node:assert/strict";
import * as T from "../src/tokens.js";

const SHEET = (name, type = "pc") => ({ name, type, ac: 12, hp: 10, actions: [{ name: "Удар", attack: 3, damage: "1d6" }] });
const tok = (id, md = {}) => ({ id, name: id, type: "IMAGE", layer: "CHARACTER", visible: true, metadata: md });
const bound = (id, sheet, owner) => tok(id, { [T.K.sheet]: sheet, [T.K.owner]: owner });

// Сцена: у игрока pl — Виктор и его фамильяр Сова; у мастера — два гоблина; у другого игрока — Тень.
const scene = [
  bound("viktor", SHEET("Виктор"), "pl"),
  bound("owl", SHEET("Сова"), "pl"),
  bound("gob1", SHEET("Гоблин", "npc"), "gm"),
  bound("gob2", SHEET("Гоблин", "npc"), "gm"),
  bound("ten", SHEET("Тень"), "pl2"),
  tok("tree"),
];
function ctx(list = scene) {
  const items = new Map(list.map((i) => [i.id, i]));
  const cs = new Map();
  for (const it of list) {
    const c = T.toCombatant(it);
    if (c?.sheet) cs.set(it.id, c);
  }
  return { items, cs };
}
const run = (sel, { me = { id: "pl", gm: false }, active = null, forced = null, aoe = null, list } = {}) => {
  const r = T.resolveAttack({ sel, ...ctx(list), me, active, forced, aoe });
  return { actor: r.actor?.id ?? null, targets: r.targets.map((t) => t.id), actors: r.actors.map((a) => a.id) };
};

test("один лист у игрока — атакует он, кликнутый правой — цель", () => {
  const only = scene.filter((i) => i.id !== "owl");
  assert.deepEqual(run(["gob1"], { list: only }), { actor: "viktor", targets: ["gob1"], actors: ["viktor"] });
});

test("несколько листов — атакует последний выбранный, в списке только свои", () => {
  const r = run(["gob1"], { active: "owl" });
  assert.equal(r.actor, "owl");
  assert.deepEqual(r.targets, ["gob1"]);
  assert.deepEqual(r.actors, ["viktor", "owl"]); // по имени: Виктор, Сова
});

test("правый клик по своему другому листу — это цель (Виктор лечит Сову)", () => {
  assert.deepEqual(run(["owl"], { active: "viktor" }).targets, ["owl"]);
  assert.equal(run(["owl"], { active: "viktor" }).actor, "viktor");
});

test("правый клик по самому атакующему — без цели", () => {
  assert.deepEqual(run(["viktor"], { active: "viktor" }), { actor: "viktor", targets: [], actors: ["viktor", "owl"] });
});

test("чужой токен не может быть атакующим у игрока", () => {
  assert.equal(run(["gob1"], { active: "ten" }).actor, "viktor"); // запомнен чужой — берём первый свой
});

test("выделил своего, потом Shift+клик по целям — атакует первый выделенный", () => {
  assert.deepEqual(run(["owl", "gob1", "gob2"], { active: "viktor" }), { actor: "owl", targets: ["gob1", "gob2"], actors: ["viktor", "owl"] });
});

test("мастер: атакует последний выбранный монстр, без него — никто", () => {
  const gm = { id: "gm", gm: true };
  assert.equal(run(["viktor"], { me: gm }).actor, null);
  assert.deepEqual(run(["viktor"], { me: gm, active: "gob2" }).targets, ["viktor"]);
  assert.equal(run(["viktor"], { me: gm, active: "gob2" }).actor, "gob2");
});

test("⇄: после обмена атакует бывшая цель, пока выделение то же", () => {
  const gm = { id: "gm", gm: true };
  const forced = { actor: "viktor", targets: ["gob2"], sel: ["viktor"] };
  assert.deepEqual(run(["viktor"], { me: gm, active: "viktor", forced }).targets, ["gob2"]);
  assert.equal(run(["gob1"], { me: gm, active: "viktor", forced }).actor, "viktor"); // выделение другое — обмен забыт
});

test("последний выбранный — первый свой токен в выделении", () => {
  const { cs } = ctx();
  assert.equal(T.ownInSelection(["gob1", "owl", "viktor"], cs, "pl"), "owl");
  assert.equal(T.ownInSelection(["gob1", "ten"], cs, "pl"), null);
  assert.equal(T.ownInSelection(["gob2"], cs, "gm"), "gob2");
});

test("по шаблону AoE — цели все внутри, кроме самого атакующего", () => {
  const r = run(["gob1"], { active: "viktor", aoe: ["gob1", "gob2", "viktor"] });
  assert.equal(r.actor, "viktor");
  assert.deepEqual(r.targets, ["gob1", "gob2"]);
});
