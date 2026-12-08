// Справочник заклинаний из карточек «Гримуара» Long Story Short (редакция 2014, SRD).
//
//   node scripts/lss-spells.mjs [путь к выгрузке]   (по умолчанию .cache/lss-spells-2014.json)
//
// Выгрузка — карточки, прочитанные со страницы longstoryshort.app/spells/: номер LSS (как в экспорте
// персонажа), текст окна заклинания и краткая строка карточки (там LSS сам пишет атаку или спасбросок
// и кубики урона). Выгрузка в git не попадает (.cache/): тексты описаний — перевод SRD под лицензией
// CC BY-NC-SA 4.0, в справочник берём только названия, свойства и механику.
// Результат — src/spells-data.js.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC = process.argv[2] || join(ROOT, ".cache/lss-spells-2014.json");
const OUT = join(ROOT, "src/spells-data.js");

const SAVE = { сил: "str", лов: "dex", тел: "con", вын: "con", инт: "int", муд: "wis", хар: "cha" };
// Тип урона: прилагательное перед «урона» или слово после него → название в движке
const TYPES = [
  ["огонь", /^(огн|огон)/],
  ["холод", /^холод/],
  ["кислота", /^кисл/],
  ["яд", /^яд/],
  ["молния", /^(электр|молни)/],
  ["звук", /^(звук|гром)/],
  ["излучение", /^(излуч|лучист|сиян)/],
  ["некротический", /^некрот/],
  ["психический", /^псих/],
  ["силовое поле", /^(силов|сило[йю])$|^силов/],
  ["дробящий", /^дроб/],
  ["колющий", /^колю/],
  ["рубящий", /^(рубя|режущ)/],
];
const typeOf = (w) => (w ? TYPES.find(([, re]) => re.test(w.toLowerCase()))?.[0] : null) || null;
// Состояния, которые накладывает заклинание (ищем только во фразах про провал или попадание)
const CONDITIONS = [
  ["ослепл", "ослеплена"], ["оглох", "оглохла"], ["оглуш", "оглушена"], ["очарован", "очарована"], ["испуган", "испугана"],
  ["парализ", "парализована"], ["обездвиж", "обездвижена"], ["опутан", "опутана"], ["отравлен", "отравлена"],
  ["сбит\\S* с ног", "сбита с ног"], ["ничком", "лежит ничком"], ["недееспособ", "недееспособна"], ["ошеломл", "ошеломлена"],
  ["окамен", "окаменела"], ["схвачен", "схвачена"], ["бессознат", "без сознания"],
];
const NUM = { два: 2, две: 2, три: 3, четыре: 4, пять: 5 };

const D = String.raw`\d+\s*[dкд]\s*\d+`;
const dice = (s) => s.replace(/(\d+)\s*[dкд]\s*(\d+)/g, "$1d$2").replace(/\s+/g, "");

/** Строка карточки «Гримуара»: «…, Лов, 10, 2d6, SRD» — спасбросок, «+2» — атака, затем кубики. */
function cardFields(cardText) {
  const t = (cardText || "").split("\n").map((x) => x.trim()).filter(Boolean);
  const src = t.at(-1);
  const diceCol = t.at(-2) || "—";
  const prev = t.at(-3) || "";
  const prev2 = t.at(-4) || "";
  const out = { src, conc: t.slice(1, 3).includes("К"), ritual: t.slice(1, 3).includes("Р") };
  if (/^[+−-]\d+$/.test(prev)) out.attack = true;
  else if (/^\d+$/.test(prev) && /^(Сил|Лов|Тел|Вын|Инт|Муд|Хар)$/.test(prev2)) out.save = SAVE[prev2.toLowerCase()];
  if (diceCol !== "—") out.dice = diceCol.replace(/\s+/g, "").replace(/к/g, "d");
  return out;
}

function parseOne(rec) {
  const lines = rec.text.split("\n").map((s) => s.trim()).filter(Boolean);
  const title = /^(.*?)\s*\[(.+?)\]\s*$/.exec(lines[0] || "") || [];
  const name = (title[1] || rec.card || "").trim();
  const en = (title[2] || "").trim();
  const ls = lines.find((l) => /^(Заговор|\d-й уровень)/.test(l)) || "";
  const field = (label) => lines.find((l) => l.startsWith(label + ":"))?.slice(label.length + 1).trim() || "";
  const iComp = lines.findIndex((l) => l.startsWith("Компоненты:"));
  const iCls = lines.findIndex((l) => /^Доступно классам/.test(l));
  const body = lines.slice(iComp + 1, iCls > 0 ? iCls : undefined);
  const iUp = body.findIndex((l) => /^На (высоких|более высоких) (кругах|уровнях)/.test(l));
  const text = (iUp >= 0 ? body.slice(0, iUp) : body).join(" ").replace(/\s+/g, " ");
  const higher = iUp >= 0 ? body.slice(iUp).join(" ") : "";
  const classes = iCls > 0 ? lines.slice(iCls + 1).filter((l) => /^[А-ЯЁ\s-]+$/.test(l)).map((l) => l[0] + l.slice(1).toLowerCase()) : [];
  const duration = field("Длительность");
  const compRaw = field("Компоненты");
  const comps = [];
  if (/вербальн/i.test(compRaw)) comps.push("В");
  if (/соматическ/i.test(compRaw)) comps.push("С");
  const mat = /материальн\S*\s*(\((.+)\))?/i.exec(compRaw);
  if (mat) comps.push(mat[2] ? `М (${mat[2]})` : "М");
  const card = cardFields(rec.cardText);

  const sp = { id: rec.id, name, en, level: rec.level };
  sp.school = (/,\s*([^,(]+)/.exec(ls)?.[1] || "").trim();
  if (/ритуал/i.test(ls) || card.ritual) sp.ritual = true;
  if (/концентрац/i.test(duration) || card.conc) sp.concentration = true;
  sp.time = field("Время сотворения");
  const trigger = field("Условие");
  if (trigger) sp.trigger = trigger;
  sp.range = field("Дистанция");
  sp.duration = duration;
  sp.components = comps.join(", ");
  sp.classes = classes;
  if (card.src && card.src !== "SRD") sp.source = card.src; // HB — своё заклинание в LSS

  // Атака или спасбросок — как в карточке LSS; если там пусто — из текста.
  const saveTxt = /(испытани|спасброс)\S*\s+(Силы|Ловкости|Выносливости|Телосложения|Интеллекта|Мудрости|Харизмы)/i.exec(text);
  const atkTxt = /(дистанционн\S*|рукопашн\S*)\s+атак\S*\s+заклинанием|атак\S*\s+заклинанием\s+(в ближнем бою|ближнего боя)/i.exec(text);
  if (card.attack || atkTxt) sp.attack = /ближн|рукопашн/i.test(atkTxt?.[0] || "") ? "melee" : "ranged";
  else if (card.save || saveTxt) sp.save = card.save || SAVE[saveTxt[2].slice(0, 3).toLowerCase()];

  // Урон из текста: «3d6 урона огнём», «2d6урона огнём», «1d8 некротического урона», «урон силой, равный 1d8 + модификатор»
  // Части урона ищем по фразам: вторая часть — только из той же фразы и не через «или»
  // («3d8 лучистого урона … или 3d8 некротического» — это выбор, а не сумма).
  const add = (list, d, t, sent, at) => {
    d = dice(d.replace(/\s*\+\s*модификатор.*$/i, "+[MOD]"));
    if (!list.some((p) => p.d === d && p.t === t)) list.push({ d, t, sent, at });
  };
  const parts = [];
  const sentences = text.split(/(?<=[.!?])\s*/);
  sentences.forEach((sent, si) => {
    const re1 = new RegExp(String.raw`(${D}(?:\s*\+\s*(?:\d+|модификатор\S*))?)\s*(?:([а-яё]+)\s+)?урона(?:\s+([а-яё]+))?`, "gi");
    for (const m of sent.matchAll(re1)) add(parts, m[1], typeOf(m[2]) || typeOf(m[3]), si, m.index);
    const re2 = new RegExp(String.raw`урон\s+([а-яё]+),?\s+равн\S*\s+(${D})(\s*\+\s*модификатор)?`, "gi");
    for (const m of sent.matchAll(re2)) add(parts, m[2] + (m[3] ? "+модификатор" : ""), typeOf(m[1]), si, m.index);
  });
  const allTyped = parts.filter((p) => p.t);
  const typed = allTyped.length ? [allTyped[0]] : [];
  const second = allTyped.find((p) => p !== allTyped[0] && p.sent === allTyped[0].sent && p.t !== allTyped[0].t);
  if (second && !/\sили\s/.test(sentences[second.sent].slice(allTyped[0].at, second.at))) typed.push(second);
  const firstType = typed[0]?.t || typeOf(/урона?\s+([а-яё]+)/i.exec(text)?.[1]) || typeOf(/([а-яё]+)\s+урона/i.exec(text)?.[1]);

  const heals = /восстанавлива|исцеля/i.test(text) && !/урон/i.test(text.split(/восстанавлива|исцеля/i)[0].slice(-80));
  const temps = /временн\S*\s+(ПЗ|хит)/i.test(text);
  // Кары и т.п.: прибавка к следующему попаданию оружием — не своя атака
  const weaponRider =
    !atkTxt && sentences.some((x, i) => /оружием/i.test(x) && /дополнительн/i.test(x + " " + (sentences[i + 1] || "")) && /атак|попад/i.test(x));
  if (weaponRider) delete sp.attack, delete sp.save;
  const autoHit = /(стрела|дротик|снаряд)\S* поража|поражает выбранное/i.test(text);
  // Кубики: из карточки LSS («1d8+0» — плюс модификатор заклинателя), иначе из текста
  let cardDice = card.dice ? card.dice.replace(/\+0$/, "+[MOD]") : null;
  if (cardDice === "0" && /модификатор/i.test(text)) cardDice = "[MOD]"; // «Героизм»: врем. хиты = модификатор
  if (temps && !sp.attack && !sp.save) {
    const tm = new RegExp(String.raw`(${D}(?:\s*\+\s*\d+)?|\d+)\s+временн\S*\s+(?:ПЗ|хит)`, "i").exec(text);
    sp.temp = cardDice || (tm ? dice(tm[1]) : null);
    if (!sp.temp) delete sp.temp;
    if (/^на себя/i.test(sp.range)) sp.self = true;
  } else if (heals && !sp.attack && !sp.save && (cardDice || parts.length === 0)) {
    const hm = new RegExp(String.raw`(${D}|\d+)(\s*\+\s*модификатор)?\s*(?:ПЗ|хит)`, "i").exec(text);
    const h = cardDice || (hm ? dice(hm[1]) + (hm[2] ? "+[MOD]" : "") : null);
    if (h) sp.heal = h;
  } else if (weaponRider) {
    const d = cardDice || parts[0]?.d;
    if (d) sp.effect = `+${d}${firstType ? " " + firstType : ""} к попаданиям оружием`;
  } else if (sp.attack || sp.save || autoHit) {
    if (typed.length) sp.damage = typed.slice(0, 2).map((p) => `${p.d} ${p.t}`).join(" + ");
    else if (cardDice) sp.damage = cardDice + (firstType ? " " + firstType : "");
    else if (parts.length) sp.damage = parts[0].d;
    // кубики из карточки важнее: в тексте бывают пояснения («2к6 за каждое …»)
    if (sp.damage && cardDice && !cardDice.includes("+ ") && !sp.damage.startsWith(cardDice.split("+")[0]) && typed.length < 2)
      sp.damage = cardDice + (firstType ? " " + firstType : "");
  } else if (cardDice && /^\d+d\d+$/.test(cardDice)) {
    sp.roll = cardDice; // бросок без цели: «Усыпление» 5d8 хитов существ и т.п.
  }
  if (sp.save && sp.damage && /(успех|успешн)[^.]*половин|половин\S* (этого )?урона при успехе|при успехе\s*[—-]\s*половин/i.test(text)) sp.half = true;

  // Число лучей/стрел
  const rays = /(два|две|три|четыре|пять)\s+(?:светящ\S+\s+)?(луча|снаряда|дротика|стрелы)/i.exec(text);
  if (rays && (sp.attack || autoHit)) sp.count = NUM[rays[1].toLowerCase()];
  // Рост: заговор — «урон увеличивается на 1d8, когда вы достигаете 5-го уровня»; заряд — больше разрядов
  if (rec.level === 0 && sp.damage && /урон\S*( этого)?( заклинания)? увеличивается/i.test(text + " " + higher)) sp.scale = true;
  if (rec.level === 0 && /больше (лучей|разрядов)/i.test(text)) sp.beams = true;
  const up = new RegExp(String.raw`(?:урон|лечение|исцеление|восстанавлива\S*\s+хит\S*|временн\S* (?:ПЗ|хит\S*))[^.]{0,60}?увеличива\S*\s+на\s+(${D}|\d+)\s+за каждый (?:круг|уровень)`, "i").exec(higher);
  if (up) sp.upcast = dice(up[1]);
  // Состояние при провале или попадании
  const hitSent = text.split(/(?<=[.!?])\s+/).filter((x) => /провал|при попадании|не преуспе/i.test(x)).join(" ");
  const cond = CONDITIONS.find(([w]) => new RegExp(w, "i").test(hitSent));
  if (cond && (sp.save || sp.attack) && !sp.effect) sp.effect = cond[1];
  return sp;
}

const raw = JSON.parse(readFileSync(SRC, "utf8"));
const recs = (raw.recs || raw).filter((r) => r.id && r.text);
const byId = new Map();
for (const r of recs) if (!byId.has(r.id)) byId.set(r.id, r);
const spells = [...byId.values()].map(parseOne).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name, "ru"));

// Тексты описаний — отдельным файлом: их читает только карточка заклинания (spell.html), а окно атаки
// и панель не грузят лишние сотни килобайт. Чиним склейки вроде «урона.Пламя» и «2d6урона».
const tidy = (s) =>
  s
    .replace(/([.!?])(?=[А-ЯЁA-Z])/g, "$1 ")
    .replace(/(\d+[dк]\d+)(?=[а-яё])/g, "$1 ")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
function textOf(rec) {
  const lines = rec.text.split("\n").map((s) => s.trim()).filter(Boolean);
  const iComp = lines.findIndex((l) => l.startsWith("Компоненты:"));
  const iCls = lines.findIndex((l) => /^Доступно классам/.test(l));
  return tidy(lines.slice(iComp + 1, iCls > 0 ? iCls : undefined).join("\n"));
}
const texts = Object.fromEntries([...byId.values()].map((r) => [r.id, textOf(r)]));
writeFileSync(
  join(ROOT, "src/spells-text.js"),
  `// Сгенерировано scripts/lss-spells.mjs: описания заклинаний из «Гримуара» Long Story Short (редакция 2014).
// Текст — перевод System Reference Document 5.1 (cyborgsandmages; правки Long Story Short),
// лицензия Creative Commons BY-NC-SA 4.0: https://creativecommons.org/licenses/by-nc-sa/4.0/
// Этот файл распространяется на тех же условиях. Оригинал SRD 5.1 — Wizards of the Coast, OGL 1.0a.
// Не править руками — перезапустите скрипт. Ключ — номер заклинания в LSS.
export const SPELL_TEXT = {
${Object.entries(texts).map(([id, t]) => `  ${JSON.stringify(id)}: ${JSON.stringify(t)},`).join("\n")}
};
`,
);

const line = (sp) => "  " + JSON.stringify(sp) + ",";
const out = `// Сгенерировано scripts/lss-spells.mjs из «Гримуара» Long Story Short (редакция 2014, заклинания SRD).
// Не править руками — перезапустите скрипт. id — номер заклинания в LSS (как в экспорте персонажа).
// Названия и свойства — по переводу SRD 5.1 (cyborgsandmages, Long Story Short; CC BY-NC-SA 4.0);
// этот файл распространяется на тех же условиях: с указанием авторства, некоммерчески, CC BY-NC-SA 4.0.
// Механика (атака/спасбросок, урон, лечение, рост) разобрана из текста карточек.
export const SPELLS = [
${spells.map(line).join("\n")}
];
`;
writeFileSync(OUT, out);

// отчёт: что разобралось, что нет
const n = (f) => spells.filter(f).length;
console.log(`Заклинаний: ${spells.length} (карточек в выгрузке: ${recs.length})`);
console.log(`атака: ${n((s) => s.attack)}, спасбросок: ${n((s) => s.save)}, урон: ${n((s) => s.damage)}, половина: ${n((s) => s.half)}, лечение: ${n((s) => s.heal)}, врем. хиты: ${n((s) => s.temp)}, бросок: ${n((s) => s.roll)}, рост заговора: ${n((s) => s.scale)}, выше круга: ${n((s) => s.upcast)}, состояния: ${n((s) => s.effect)}`);
const noType = spells.filter((s) => s.damage && /\d$/.test(s.damage.split(" + ")[0]));
if (noType.length) console.log("урон без типа:", noType.map((s) => `${s.name} (${s.damage})`).join("; "));
