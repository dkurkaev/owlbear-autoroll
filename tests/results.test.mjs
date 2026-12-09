// Подсветка результата броска: что выделяется и чем (кириллица, имена участников).
import { test } from "node:test";
import assert from "node:assert/strict";
import { highlight, kindOf } from "../src/results.js";

// Простейший «DOM»: узел → строка <класс>текст</>.
const h = (tag, props, ...kids) => `<${props?.class || tag}>${kids.flat(9).join("")}</>`;
const hl = (text, who) => highlight(h, text, who).join("");

test("атака: имя цели, КРИТ, попал, урон, повержен", () => {
  assert.equal(
    hl("Гоблин 1: КРИТ! (20+5) — попал · 14 урона (огонь) — повержен ☠", ["Гоблин 1"]),
    "<who>Гоблин 1</>: <tag crit>КРИТ</> (20+5) — <ok>попал</> · <num dmg>14</> урона (огонь) — <bad>повержен ☠</>",
  );
  assert.equal(hl("Гоблин: 9 (5+4) — мимо", ["Гоблин"]), "<who>Гоблин</>: 9 (5+4) — <bad>мимо</>");
});

test("спасбросок и лечение", () => {
  assert.match(hl("Тень: 9 (5+4) — ПРОВАЛ · 52 урона — без сознания!", ["Тень"]), /<bad>ПРОВАЛ<\/>.*<num dmg>52<\/>.*<bad>без сознания!<\/>/);
  assert.match(hl("Лютнист: 19 (15+4) — успех · 26 урона", ["Лютнист"]), /<ok>успех<\/>/);
  assert.equal(hl("Тень: +8 ХП — приходит в себя", ["Тень"]), "<who>Тень</>: <num heal>+8</> ХП — <ok>приходит в себя</>");
});

test("не выделяет то, что не имя участника и не целое слово", () => {
  assert.equal(hl("до 3 союзников: +1d4 к атакам", ["Лютнист"]), "до 3 союзников: +1d4 к атакам");
  assert.equal(hl("попалось успехов: нет", []), "попалось успехов: нет");
});

test("цвет карточки — по значку записи", () => {
  assert.equal(kindOf({ icon: "⚔️" }), "attack");
  assert.equal(kindOf({ icon: "✨" }), "spell");
  assert.equal(kindOf({ icon: "💚" }), "heal");
  assert.equal(kindOf({ icon: "?" }), "note");
});

test("окно результатов — у всех справа; слева, только если там открытое окно по ПКМ", async () => {
  const { toastSide } = await import("../src/results.js");
  assert.equal(toastSide(NaN, 1400), "right"); // окна по ПКМ нет (обычно у всех, кроме бросавшего)
  assert.equal(toastSide(200, 1400), "right"); // окно по ПКМ слева
  assert.equal(toastSide(700, 1920), "right"); // середина широкого экрана: окно по ПКМ до угла не достаёт
  assert.equal(toastSide(1100, 1400), "left"); // токен у правого края — окно по ПКМ закрыло бы результат
});

test("карточка заклинания — вплотную к окну по ПКМ: справа, у правого края — слева, внизу экрана — вверх", async () => {
  const { spellCardPlace, MENU_W } = await import("../src/results.js");
  // окно по ПКМ слева вверху — карточка справа от него, от его верха вниз
  const a = spellCardPlace({ cx: 300, cy: 200, half: 40 }, 300, 1600, 900);
  assert.deepEqual([a.horizontal, a.vertical, a.left, a.top, a.max], ["LEFT", "TOP", 300 + MENU_W + 40 + 10, 200, 900 - 12 - 200]);
  // у правого края — слева от окна по ПКМ (Owlbear сдвигает окно внутрь экрана)
  const b = spellCardPlace({ cx: 1400, cy: 200, half: 40 }, 300, 1600, 900);
  assert.equal(b.horizontal, "RIGHT");
  assert.equal(b.left, 1600 - 12 - MENU_W - 40 - 10);
  // в нижней половине — от низа окна по ПКМ вверх, места почти на весь экран
  const c = spellCardPlace({ cx: 300, cy: 700, half: 40 }, 300, 1600, 900);
  assert.equal(c.vertical, "BOTTOM");
  assert.ok(c.max > 800);
  // узкий экран — рядом не влезает: нижний угол, как окно результатов
  assert.equal(spellCardPlace({ cx: 300, cy: 200 }, 300, 700, 900).vertical, "BOTTOM");
  assert.equal(spellCardPlace({ cx: NaN, cy: NaN }, 300, 1600, 900).horizontal, "RIGHT");
});
