// Совместимость с расширениями, которые стоят в комнате вместе с «Автобросками»:
// Stat Bubbles, Initiative Tracker, Token Auras, Dynamic Fog, Weather, Marked!, AoE Shapes.
// Ключи и предметы этих расширений — из их исходников (см. .claude/skills/obr-compat/SKILL.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as T from "../src/tokens.js";
import * as E from "../src/engine.js";

const GOBLIN = { name: "Гоблин", type: "npc", ac: 15, hp: 7, actions: [{ name: "Скимитар", attack: 4, damage: "1d6+2 рубящий" }] };
const HERO = { name: "Тень", type: "pc", ac: 16, hp: 38, actions: [{ name: "Рапира", attack: 7, damage: "1d8+4 колющий" }] };

// Чужие данные, которые могут лежать на токене.
const FOREIGN = {
  "rodeo.owlbear.dynamic-fog/light": { attenuationRadius: 600, sourceRadius: 50, falloff: 1 },
  "rodeo.owlbear.initiative-tracker/metadata": { count: "17", active: true },
  "com.battle-system.mark/place": 1,
  "some.other-extension/data": { keep: true },
};
const SB_FOREIGN = { group: 2, index: 5 }; // служебные поля Stat Bubbles (сортировка) — не наши

const OWN = new Set([...Object.values(T.K), T.SB, T.INIT]);
const SB_FIELDS = new Set(["health", "max health", "temporary health", "armor class", "hide"]);

const img = (id, layer, md = {}, extra = {}) => ({ id, name: id, type: "IMAGE", layer, visible: true, metadata: md, ...extra });

function allPatches() {
  const g = E.parseSheet(GOBLIN);
  const h = E.parseSheet(HERO);
  const item = img("t", "CHARACTER", { ...FOREIGN, [T.SB]: { ...SB_FOREIGN, health: 3, "max health": 7 } });
  return {
    bind: T.bindPatch({ raw: GOBLIN, sheet: g, state: E.freshState(g), item, owner: "gm", name: "Гоблин 1" }),
    bindPc: T.bindPatch({ raw: HERO, sheet: h, state: E.freshState(h), item: img("x", "CHARACTER"), owner: "pl", name: "Тень" }),
    state: T.statePatch({ hp: { cur: 1, max: 7, temp: 2 }, slots: {}, uses: {}, conc: null, death: { s: 0, f: 0 } }),
    unbind: T.unbindPatch(),
    fill: T.missingBubbles(img("y", "CHARACTER", { [T.K.sheet]: HERO })),
    init: T.initPatch(item.metadata, 12),
  };
}

test("пишем только свои ключи, поля Stat Bubbles и Initiative Tracker", () => {
  for (const [name, p] of Object.entries(allPatches())) {
    for (const k of Object.keys(p)) assert.ok(OWN.has(k), `${name}: чужой ключ ${k}`);
    if (p[T.SB]) for (const f of Object.keys(p[T.SB])) assert.ok(SB_FIELDS.has(f), `${name}: поле Stat Bubbles ${f}`);
    // AoE Shapes «Delete All» удаляет всё с голым createdBy — у нас его быть не должно
    assert.ok(!("createdBy" in p), `${name}: голый ключ createdBy`);
  }
});

test("чужие данные на токене переживают привязку, атаку и снятие с карты", () => {
  const md = { ...structuredClone(FOREIGN), [T.SB]: { ...SB_FOREIGN, hide: false } };
  const g = E.parseSheet(GOBLIN);
  const bind = T.bindPatch({ raw: GOBLIN, sheet: g, state: E.freshState(g), item: { metadata: structuredClone(md) }, owner: "gm", name: "Гоблин 1" });
  const p = allPatches();
  for (const step of [bind, p.state, p.init, p.unbind]) T.applyPatch(md, step);
  for (const [k, v] of Object.entries(FOREIGN)) {
    if (k === T.INIT) continue; // инициативу мы как раз пишем
    assert.deepEqual(md[k], v, `потерялось ${k}`);
  }
  assert.equal(md[T.SB].group, 2);
  assert.equal(md[T.SB].index, 5);
  assert.equal(md[T.SB].hide, false, "скрытие, выставленное мастером в Stat Bubbles, не переписываем");
});

test("Initiative Tracker: формат { count: строка, active } и ход не сбивается", () => {
  const p = T.initPatch({ [T.INIT]: { count: "3", active: true } }, 15);
  assert.deepEqual(p[T.INIT], { count: "15", active: true });
  assert.deepEqual(T.initPatch({}, 9)[T.INIT], { count: "9", active: false });
});

test("токены — только картинки на слоях персонажей и маунтов", () => {
  assert.ok(T.isToken(img("hero", "CHARACTER")));
  assert.ok(T.isToken(img("horse", "MOUNT")));
  // факел со светом Dynamic Fog на слое предметов — не участник боя
  assert.ok(!T.isToken(img("torch", "PROP", { "rodeo.owlbear.dynamic-fog/light": { attenuationRadius: 300 } })));
  // аура Token Auras, надписи Marked!, шаблон AoE Shapes, погода — не токены
  assert.ok(!T.isToken({ id: "hero-aura", type: "SHAPE", layer: "DRAWING", attachedTo: "hero", metadata: {} }));
  assert.ok(!T.isToken({ id: "m1", type: "TEXT", layer: "TEXT", attachedTo: "hero", metadata: { "com.battle-system.mark/place": 1 } }));
  assert.ok(!T.isToken({ id: "m2", type: "PATH", layer: "DRAWING", attachedTo: "hero", metadata: {} }));
  assert.ok(!T.isToken({ id: "aoe", type: "PATH", name: "AoE Area", layer: "DRAWING", metadata: { createdBy: "uk.co.davidsev.owlbear-aoe2" } }));
  assert.ok(!T.isToken({ id: "w", type: "EFFECT", layer: "RULER", metadata: {} }));
});

test("свет Dynamic Fog на токене не мешает читать лист и хиты", () => {
  const c = T.toCombatant(img("g", "CHARACTER", { ...FOREIGN, [T.K.sheet]: GOBLIN, [T.SB]: { health: 5, "max health": 7, "armor class": 15 } }));
  assert.equal(c.sheet.name, "Гоблин");
  assert.deepEqual(c.state.hp, { cur: 5, max: 7, temp: 0 });
});

test("AoE Shapes: цели — токены, чей центр внутри шаблона", () => {
  // «AoE Area»: две клетки 100×100 (квадрат 200×100) и отдельная клетка; координаты — от position
  const area = {
    id: "a", type: "PATH", name: "AoE Area", layer: "DRAWING", createdUserId: "pl", lastModified: "2026-12-09T10:00:00Z",
    position: { x: 400, y: 100 }, rotation: 0, scale: { x: 1, y: 1 }, metadata: { createdBy: T.AOE_ID },
    commands: [[0, 0, 0], [1, 200, 0], [1, 200, 100], [1, 0, 100], [5], [0, 300, 0], [1, 400, 0], [1, 400, 100], [1, 300, 100], [5]],
  };
  assert.ok(T.isAoeArea(area));
  assert.ok(!T.isAoeArea({ ...area, name: "AoE Outline" }));
  const toks = [img("in1", "CHARACTER", {}, { position: { x: 450, y: 150 } }), img("in2", "CHARACTER", {}, { position: { x: 750, y: 150 } }),
    img("gap", "CHARACTER", {}, { position: { x: 650, y: 150 } }), img("out", "CHARACTER", {}, { position: { x: 450, y: 250 } })];
  assert.deepEqual(T.tokensInAoe(area, toks).map((t) => t.id), ["in1", "in2"]);
  // последний шаблон своего игрока; мастеру — любой последний
  const older = { ...area, id: "old", lastModified: "2026-12-09T09:00:00Z" };
  const other = { ...area, id: "x", createdUserId: "pl2", lastModified: "2026-12-09T11:00:00Z" };
  assert.equal(T.latestAoe([older, area, other], "pl").id, "a");
  assert.equal(T.latestAoe([older, area, other], "gm", true).id, "x");
});
