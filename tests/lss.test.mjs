import { test } from "node:test";
import assert from "node:assert/strict";
import { calc, isLssExport, lssCharacters, lssToSheet } from "../src/lss.js";
import { parseSheet } from "../src/engine.js";

// Упрощённая запись в формате экспорта Long Story Short (поля как в реальном файле).
const data = {
  jsonType: "character",
  name: { value: "Тестовый плут" },
  info: { charClass: { value: "Плут" }, level: { value: 5 } },
  proficiency: 3,
  stats: { str: { score: 10 }, dex: { score: 18 }, con: { score: 14 }, int: { score: 12 }, wis: { score: 10 }, cha: { score: 8 } },
  saves: { dex: { isProf: true }, int: { isProf: true } },
  skills: { stealth: { baseStat: "dex", isProf: 2 }, perception: { baseStat: "wis", isProf: 1, bonus: 1 } },
  vitality: { ac: { value: "11+[DEX]" }, "hp-max": { value: 38 }, initiative: { value: null } },
  bonuses: [
    { target: "ac", expr: "+1", source: { kind: "user" } },
    { target: "initiative", expr: "[PROF]", source: { kind: "user" } },
    { target: "save.wis", expr: null },
  ],
  spells: { "slots-1": { value: 2 } },
  spellsInfo: { base: { code: "int" }, save: { value: "" }, mod: { value: "" } },
  resources: { r1: { name: "Хитрое действие", max: 3 } },
  weaponsList: [
    { name: { value: "Рапира" }, dmg: { value: "1d8+[DEX]" }, ability: "dex", isProf: true, dmgType: { value: "Колющий" } },
    { name: { value: "Дубина" }, mod: { value: "+0" }, dmg: { value: "1к4 + 0 / Дробящий" }, ability: null, isProf: true },
    { name: { value: "Психоклинок" }, dmg: { value: "1d6 + 4" }, ability: "dex", isProf: true, notes: { value: "Психический" } },
    { name: { value: "Второе дыхание" }, dmg: { value: "1к10+5 Хитов" }, ability: "none" },
    { name: { value: "Защитный манёвр" }, dmg: { value: "1к8 к КД" }, ability: "none" },
  ],
};
const file = [{ jsonType: "character", spells: { prepared: ["a", "b"] }, data: JSON.stringify(data) }];

test("формулы LSS", () => {
  const v = { STR: 0, DEX: 4, CON: 2, INT: 1, WIS: 0, CHA: -1, PROF: 3, LVL: 5 };
  assert.equal(calc("11+[DEX]", v), 15);
  assert.equal(calc("[CHA]", v), -1);
  assert.equal(calc("+2", v), 2);
  assert.equal(calc("(10+[PROF])*2", v), 26);
  assert.ok(Number.isNaN(calc("Наложение рук", v)));
});

test("распознаёт экспорт и список персонажей", () => {
  assert.equal(isLssExport(file), true);
  assert.equal(isLssExport({ name: "x" }), false);
  const [c] = lssCharacters(file);
  assert.equal(c.name, "Тестовый плут");
  assert.equal(c.spells, 2);
});

test("конвертация в лист «Автобросков»", () => {
  const { sheet: raw } = lssToSheet(data);
  const s = parseSheet(raw);
  assert.equal(s.ac, 16); // 11 + ЛОВ 4 + плащ 1
  assert.equal(s.init, 7); // ЛОВ 4 + БМ 3
  assert.equal(s.saves.dex, 7);
  assert.equal(s.saves.wis, 0);
  assert.equal(s.skills.find((x) => x.name === "Скрытность").bonus, 10); // экспертиза
  assert.equal(s.skills.find((x) => x.name === "Внимательность").bonus, 4);
  assert.equal(s.spellDC, 12);
  assert.deepEqual(s.slots, { 1: 2 });
  const by = Object.fromEntries(s.actions.map((a) => [a.name, a]));
  assert.equal(by["Рапира"].bonus, 7);
  assert.equal(by["Рапира"].damage, "1d8+4 колющий");
  assert.equal(by["Дубина"].bonus, 3, "без характеристики — Сила");
  assert.equal(by["Психоклинок"].terms[0].type, "психический", "тип урона из заметки");
  assert.equal(by["Второе дыхание"].kind, "heal");
  assert.equal(by["Защитный манёвр"].kind, "roll");
  assert.equal(by["Хитрое действие"].uses, 3);
  assert.equal(s.riders[0].damage, "3d6", "скрытая атака плута 5 уровня");
});

test("ресурсы: предметы из снаряжения не берём, Наложение рук — запас для лечения", () => {
  const d = {
    ...data,
    info: { charClass: { value: "Паладин" }, level: { value: 5 } },
    resources: {
      a: { name: "Наложение рук", max: 25, location: "traits", isLongRest: true },
      b: { name: "Божественный канал", max: 1, location: "traits", isShortRest: true },
      c: { name: "Зелье лечения", current: 2, resolvedMax: 1, location: "equipment" },
    },
  };
  const { sheet } = lssToSheet(d, ["id1", "id2", "id1"]);
  const names = sheet.actions.map((a) => a.name);
  assert.ok(!names.includes("Зелье лечения"));
  assert.deepEqual(sheet.actions.find((a) => a.name === "Наложение рук"), { name: "Наложение рук", uses: 25, poolHeal: true });
  assert.equal(sheet.actions.find((a) => a.name === "Божественный канал").rest, "short");
  assert.deepEqual(sheet.lssSpells, ["id1", "id2"]);
  assert.equal(sheet.class, "Паладин");
  const s = parseSheet(sheet);
  assert.equal(s.actions.find((a) => a.name === "Наложение рук").kind, "heal");
});

test("способности из текста LSS: спасбросок с СЛ и уроном по формулам, расход ресурса, доп. атака", async () => {
  const { lssAbilities } = await import("../src/lss.js");
  const t = (text, marks) => ({ type: "text", text, ...(marks ? { marks: marks.map((m) => ({ type: m })) } : {}) });
  const para = (...content) => ({ type: "paragraph", content });
  const doc = (...content) => ({ value: { data: { type: "doc", content } } });
  const d = {
    text: {
      attacks: doc(para(t("Если вы в свой ход совершаете действие Атака, вы можете совершить две атаки вместо одной."))),
      traits: doc(
        { type: "resource", attrs: { id: "r1" } },
        para(t("Гром небес", ["bold"])),
        para(
          t("Существа рядом совершают спасбросок Телосложения ("),
          { type: "formula", attrs: { formula: "8+[CHA]+[PROF]", label: "Сл" } },
          t("). Провал: "),
          { type: "formula", attrs: { formula: "(2*[PROF])d6", label: "" } },
          t(" звукового урона ("),
          { type: "roller", content: [t("2к6")] },
          t(" за очко мастерства) и сбит с ног. Успех: половина урона."),
        ),
        // реакция без СЛ — не способность для атаки
        para(t("Если вы проваливаете спасбросок Ловкости, вы можете реакцией бросить "), { type: "roller", content: [t("1d4")] }, t(".")),
      ),
    },
  };
  const { actions, extraAttack } = lssAbilities(d, { CHA: 3, PROF: 3 }, [{ id: "r1", name: "Канал", max: 1 }]);
  assert.equal(extraAttack, 2);
  assert.equal(actions.length, 1);
  const a = actions[0];
  assert.equal(a.name, "Гром небес");
  assert.equal(a.save, "con");
  assert.equal(a.dc, 14);
  assert.equal(a.damage, "6d6 звук"); // урон — первые кубики после «Провал», а не пояснение 2к6
  assert.equal(a.half, true);
  assert.equal(a.effect, "сбит с ног");
  assert.equal(a.cost, "Канал");
  assert.match(a.note, /\(СЛ 14\)/);
});

test("уровень класса по тексту LSS: мультикласс, порядок, без чисел", async () => {
  const { classLevel } = await import("../src/lss.js");
  const pal = (t, total = 5) => classLevel(t, total, "паладин|paladin");
  assert.equal(pal("Паладин"), 5);
  assert.equal(pal("Паладин 3 / Колдун 2"), 3);
  assert.equal(pal("Колдун 2, Паладин 3"), 3);
  assert.equal(pal("3 ур. паладина / 2 колдуна"), 3);
  assert.equal(pal("Paladin 4", 4), 4);
  assert.equal(pal("Колдун"), 0);
  assert.equal(pal("Паладин/Колдун"), null); // не угадываем
});

test("кара и скрытая атака — по уровню своего класса, а не персонажа", () => {
  const mk = (cls, level) => lssToSheet({ ...data, info: { charClass: { value: cls }, level: { value: level } } });
  // паладин 1 + колдун 4: общий уровень 5, но кары ещё нет
  assert.equal(mk("Паладин 1 / Колдун 4", 5).sheet.riders?.find((r) => r.name === "Божественная кара"), undefined);
  const pal = mk("Паладин 2 / Колдун 3", 5).sheet.riders.find((r) => r.name === "Божественная кара");
  assert.deepEqual(pal.extra, { vs: "нежить/исчадие", damage: "1d8" });
  // плут 3 + воин 2: скрытая атака 2d6 (а не 3d6 по общему уровню 5)
  assert.equal(mk("Плут 3 / Воин 2", 5).sheet.riders.find((r) => r.name === "Скрытая атака").damage, "2d6");
  // мультикласс без чисел — предупреждение, кару не придумываем
  const r = mk("Паладин/Колдун", 5);
  assert.equal(r.sheet.riders, undefined);
  assert.ok(r.warnings.some((w) => /Паладин в мультиклассе/.test(w)));
});
