import { test } from "node:test";
import assert from "node:assert/strict";
import * as T from "../src/tokens.js";
import * as E from "../src/engine.js";

const GOBLIN = { name: "Гоблин", type: "npc", ac: 15, hp: 7, actions: [{ name: "Скимитар", attack: 4, damage: "1d6+2 рубящий" }] };
const HERO = { name: "Тень", type: "pc", ac: 16, hp: 38, actions: [{ name: "Рапира", attack: 7, damage: "1d8+4 колющий" }] };
const token = (id, md = {}, extra = {}) => ({ id, name: id, type: "IMAGE", layer: "CHARACTER", visible: true, createdUserId: "gm", metadata: md, ...extra });

test("хиты и КД берутся из Stat Bubbles", () => {
  const c = T.toCombatant(token("g", { [T.K.sheet]: GOBLIN, [T.SB]: { health: 4, "max health": 9, "temporary health": 2, "armor class": 17 } }));
  assert.deepEqual(c.state.hp, { cur: 4, max: 9, temp: 2 });
  assert.equal(c.sheet.ac, 17);
  assert.equal(c.sheet.hp, 9);
  // без Stat Bubbles — из нашего состояния
  const bare = T.toCombatant(token("g", { [T.K.sheet]: GOBLIN }));
  assert.deepEqual(bare.state.hp, { cur: 7, max: 7, temp: 0 });
});

test("привязка: максимум и КД из листа, текущие хиты Stat Bubbles сохраняются, монстр скрыт", () => {
  const sheet = E.parseSheet(GOBLIN);
  const item = token("g", { [T.SB]: { health: 3, "max health": 5, group: 1, index: 4 } });
  const p = T.bindPatch({ raw: GOBLIN, sheet, state: E.freshState(sheet), item, owner: "gm", name: "Гоблин 1" });
  assert.deepEqual(p[T.SB], { "max health": 7, health: 3, "armor class": 15, "temporary health": 0, hide: true });
  const md = { ...item.metadata };
  T.applyPatch(md, p);
  assert.deepEqual(md[T.SB], { health: 3, "max health": 7, "armor class": 15, "temporary health": 0, hide: true, group: 1, index: 4 });
  // новый токен без Stat Bubbles — полные хиты; персонаж игрока не скрыт
  const h = E.parseSheet(HERO);
  const q = T.bindPatch({ raw: HERO, sheet: h, state: E.freshState(h), item: token("hero"), owner: "pl", name: "Тень" });
  assert.equal(q[T.SB].health, 38);
  assert.equal(q[T.SB].hide, false);
});

test("результат атаки пишет хиты в Stat Bubbles, не затирая остальное", () => {
  const md = { [T.SB]: { health: 7, "max health": 7, "armor class": 15, hide: true } };
  const st = { hp: { cur: 2, max: 7, temp: 0 }, slots: {}, uses: {}, conc: null, death: { s: 0, f: 0 } };
  T.applyPatch(md, T.statePatch(st));
  assert.deepEqual(md[T.SB], { health: 2, "max health": 7, "armor class": 15, hide: true, "temporary health": 0 });
  assert.equal(md[T.K.state].hp.cur, 2);
});

test("снятие листа убирает хиты и КД, но оставляет настройки Stat Bubbles", () => {
  const md = { [T.K.sheet]: GOBLIN, [T.K.state]: {}, [T.SB]: { health: 3, "max health": 7, "armor class": 15, hide: true, group: 2 } };
  T.applyPatch(md, T.unbindPatch());
  assert.equal(md[T.K.sheet], undefined);
  assert.deepEqual(md[T.SB], { hide: true, group: 2 });
});

test("что мастер принимает от игрока", () => {
  const goblin = token("g", { [T.K.sheet]: GOBLIN, [T.K.owner]: "gm", [T.SB]: { health: 7, "max health": 7 } });
  const free = token("f");
  const mine = token("m", { [T.K.sheet]: HERO, [T.K.owner]: "pl", [T.SB]: { health: 30, "max health": 38 } });
  const st = { hp: { cur: 1, max: 7, temp: 0 }, slots: {}, uses: {}, conc: null, death: { s: 0, f: 0 } };
  const h = E.parseSheet(HERO);
  // урон по монстру и по себе — да
  assert.ok(T.allowRelay(goblin, T.statePatch(st), "pl"));
  assert.ok(T.allowRelay(mine, T.statePatch(st), "pl"));
  // ставить на карту и снимать — только мастер
  assert.ok(!T.allowRelay(free, T.bindPatch({ raw: HERO, sheet: h, state: E.freshState(h), item: free, owner: "pl", name: "Тень" }), "pl"));
  assert.ok(!T.allowRelay(mine, T.unbindPatch(), "pl"));
  assert.ok(!T.allowRelay(goblin, T.unbindPatch(), "pl"));
  // обновить свой лист (заклинания, щит → КД) — да; чужой — нет; подсунуть монстра — нет
  const upd = { [T.K.sheet]: { ...HERO, ac: 18 }, [T.K.state]: E.freshState(h), [T.SB]: { "max health": 38, "armor class": 18 } };
  assert.ok(T.allowRelay(mine, upd, "pl"));
  assert.ok(!T.allowRelay(mine, upd, "other"));
  assert.ok(!T.allowRelay(mine, { ...upd, [T.K.sheet]: GOBLIN }, "pl"));
  // переписать максимум хитов у монстра или прятать его — нет; посторонние ключи — нет
  assert.ok(!T.allowRelay(goblin, { [T.SB]: { "max health": 99 } }, "pl"));
  assert.ok(!T.allowRelay(mine, { [T.SB]: { hide: true } }, "pl"));
  assert.ok(!T.allowRelay(goblin, { "some.other/ext": 1 }, "pl"));
});

test("старые токены без Stat Bubbles получают хиты и КД; стартовые хиты из LSS", () => {
  const sheet = E.parseSheet({ ...HERO, start: { hp: 20, temp: 5 } });
  const p = T.missingBubbles(token("h", { [T.K.sheet]: HERO, [T.K.state]: { hp: { cur: 30, max: 38, temp: 0 } } }));
  assert.deepEqual(p[T.SB], { "max health": 38, health: 30, "temporary health": 0, "armor class": 16, hide: false });
  assert.equal(T.missingBubbles(token("h", { [T.K.sheet]: HERO, [T.SB]: { "max health": 38, health: 1, "armor class": 16 } })), null);
  const q = T.bindPatch({ raw: HERO, sheet, state: E.freshState(sheet), item: token("x"), owner: "pl", name: "Тень" });
  assert.equal(q[T.SB].health, 20);
  assert.equal(q[T.SB]["temporary health"], 5);
});
