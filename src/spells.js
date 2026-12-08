// Справочник боевых заклинаний (механика по SRD 5.1, правила 2014).
// Только числа и эффекты — без описаний. СЛ и бонус атаки берутся из листа персонажа.
// [MOD] — модификатор заклинательной характеристики. scale — заговор усиливается с уровнем,
// beams — число лучей растёт с уровнем (Мистический заряд).

export const SPELLS = [
  // ── Заговоры ──
  { name: "Огненный снаряд", en: "Fire Bolt", level: 0, attack: "spell", damage: "1d10 огонь", scale: true },
  { name: "Мистический заряд", en: "Eldritch Blast", level: 0, attack: "spell", damage: "1d10 силовое", beams: true },
  { name: "Луч холода", en: "Ray of Frost", level: 0, attack: "spell", damage: "1d8 холод", scale: true, effect: "скорость цели −10 фт." },
  { name: "Электрошок", en: "Shocking Grasp", level: 0, attack: "spell", damage: "1d8 молния", scale: true, effect: "цель не может совершать реакции" },
  { name: "Леденящее прикосновение", en: "Chill Touch", level: 0, attack: "spell", damage: "1d8 некротический", scale: true, effect: "цель не восстанавливает хиты" },
  { name: "Сотворение пламени", en: "Produce Flame", level: 0, attack: "spell", damage: "1d8 огонь", scale: true },
  { name: "Терновый кнут", en: "Thorn Whip", level: 0, attack: "spell", damage: "1d6 колющий", scale: true, effect: "можно притянуть цель на 10 фт." },
  { name: "Священное пламя", en: "Sacred Flame", level: 0, save: "dex", damage: "1d8 излучение", scale: true },
  { name: "Злая насмешка", en: "Vicious Mockery", level: 0, save: "wis", damage: "1d4 психический", scale: true, effect: "помеха на следующую атаку" },
  { name: "Брызги кислоты", en: "Acid Splash", level: 0, save: "dex", damage: "1d6 кислота", scale: true },
  { name: "Ядовитые брызги", en: "Poison Spray", level: 0, save: "con", damage: "1d12 яд", scale: true },
  { name: "Погребальный звон", en: "Toll the Dead", level: 0, save: "wis", damage: "1d8 некротический", scale: true },
  { name: "Погребальный звон (цель ранена)", en: "Toll the Dead", level: 0, save: "wis", damage: "1d12 некротический", scale: true },
  { name: "Слово сияния", en: "Word of Radiance", level: 0, save: "con", damage: "1d6 излучение", scale: true },
  { name: "Раскат грома", en: "Thunderclap", level: 0, save: "con", damage: "1d6 звук", scale: true },
  { name: "Расщепление разума", en: "Mind Sliver", level: 0, save: "int", damage: "1d6 психический", scale: true, effect: "−1d4 к следующему спасброску" },

  // ── 1 круг ──
  { name: "Волшебная стрела", en: "Magic Missile", level: 1, damage: "3d4+3 силовое" },
  { name: "Волна грома", en: "Thunderwave", level: 1, save: "con", damage: "2d8 звук", half: true, effect: "отталкивает на 10 фт." },
  { name: "Огненные ладони", en: "Burning Hands", level: 1, save: "dex", damage: "3d6 огонь", half: true },
  { name: "Диссонирующий шёпот", en: "Dissonant Whispers", level: 1, save: "wis", damage: "3d6 психический", half: true, effect: "реакцией убегает от вас" },
  { name: "Адское возмездие", en: "Hellish Rebuke", level: 1, save: "dex", damage: "2d10 огонь", half: true },
  { name: "Руки Хадара", en: "Arms of Hadar", level: 1, save: "str", damage: "2d6 некротический", half: true, effect: "не может совершать реакции" },
  { name: "Направленный снаряд", en: "Guiding Bolt", level: 1, attack: "spell", damage: "4d6 излучение", effect: "следующая атака по цели — с преимуществом" },
  { name: "Ведьмин снаряд", en: "Witch Bolt", level: 1, attack: "spell", damage: "1d12 молния", concentration: true, effect: "в следующие ходы — 1d12 действием" },
  { name: "Луч болезни", en: "Ray of Sickness", level: 1, attack: "spell", damage: "2d8 яд", effect: "+ спасбросок ТЕЛ, провал — отравлена" },
  { name: "Лечение ран", en: "Cure Wounds", level: 1, heal: "1d8+[MOD]" },
  { name: "Лечащее слово", en: "Healing Word", level: 1, heal: "1d4+[MOD]" },
  { name: "Приказ", en: "Command", level: 1, save: "wis", effect: "выполняет приказ из одного слова" },
  { name: "Очарование личности", en: "Charm Person", level: 1, save: "wis", effect: "очарована на 1 час" },
  { name: "Жуткий смех Таши", en: "Tasha's Hideous Laughter", level: 1, save: "wis", concentration: true, effect: "лежит ничком и недееспособна" },
  { name: "Порча", en: "Bane", level: 1, save: "cha", concentration: true, effect: "−1d4 к атакам и спасброскам" },
  { name: "Огонь фей", en: "Faerie Fire", level: 1, save: "dex", concentration: true, effect: "атаки по цели с преимуществом" },
  { name: "Опутывание", en: "Entangle", level: 1, save: "str", concentration: true, effect: "опутана" },
  { name: "Благословение", en: "Bless", level: 1, concentration: true, effect: "до 3 союзников: +1d4 к атакам и спасброскам" },
  { name: "Сглаз", en: "Hex", level: 1, concentration: true, effect: "+1d6 некротического при попадании по цели" },
  { name: "Метка охотника", en: "Hunter's Mark", level: 1, concentration: true, effect: "+1d6 урона при попадании по цели" },
  { name: "Усыпление", en: "Sleep", level: 1, roll: "5d8", effect: "столько хитов существ засыпает" },
  { name: "Щит", en: "Shield", level: 1, effect: "+5 к КД до начала вашего хода" },
  { name: "Ложная жизнь", en: "False Life", level: 1, temp: "1d4+4", self: true },
  { name: "Доспех Агатиса", en: "Armor of Agathys", level: 1, temp: "5", self: true, effect: "кто ударит вас в ближнем бою — 5 урона холодом" },

  // ── 2 круг ──
  { name: "Палящий луч", en: "Scorching Ray", level: 2, attack: "spell", damage: "2d6 огонь", count: 3 },
  { name: "Дребезги", en: "Shatter", level: 2, save: "con", damage: "3d8 звук", half: true },
  { name: "Удержание личности", en: "Hold Person", level: 2, save: "wis", concentration: true, effect: "парализована" },
  { name: "Облако кинжалов", en: "Cloud of Daggers", level: 2, damage: "4d4 рубящий", concentration: true },
  { name: "Божественное оружие", en: "Spiritual Weapon", level: 2, attack: "spell", damage: "1d8+[MOD] силовое" },
  { name: "Кислотная стрела Мельфа", en: "Melf's Acid Arrow", level: 2, attack: "spell", damage: "4d4 кислота", effect: "в конце следующего хода ещё 2d4 кислотой" },
  { name: "Лунный луч", en: "Moonbeam", level: 2, save: "con", damage: "2d10 излучение", half: true, concentration: true },
  { name: "Паутина", en: "Web", level: 2, save: "dex", concentration: true, effect: "опутана" },
  { name: "Раскалённый металл", en: "Heat Metal", level: 2, damage: "2d8 огонь", concentration: true, effect: "помеха на атаки, пока держит предмет" },
  { name: "Слепота/глухота", en: "Blindness/Deafness", level: 2, save: "con", effect: "ослеплена или оглушена" },
  { name: "Молебен лечения", en: "Prayer of Healing", level: 2, heal: "2d8+[MOD]" },
  { name: "Туманный шаг", en: "Misty Step", level: 2, effect: "телепорт на 30 фт. бонусным действием" },
  { name: "Невидимость", en: "Invisibility", level: 2, concentration: true, effect: "цель невидима" },
  { name: "Отражения", en: "Mirror Image", level: 2, effect: "3 иллюзорных двойника" },

  // ── 3 круг ──
  { name: "Огненный шар", en: "Fireball", level: 3, save: "dex", damage: "8d6 огонь", half: true },
  { name: "Молния", en: "Lightning Bolt", level: 3, save: "dex", damage: "8d6 молния", half: true },
  { name: "Духовные стражи", en: "Spirit Guardians", level: 3, save: "wis", damage: "3d8 излучение", half: true, concentration: true },
  { name: "Призыв молнии", en: "Call Lightning", level: 3, save: "dex", damage: "3d10 молния", half: true, concentration: true },
  { name: "Вампирское прикосновение", en: "Vampiric Touch", level: 3, attack: "spell", damage: "3d6 некротический", concentration: true, effect: "вы лечитесь на половину урона" },
  { name: "Гипнотический узор", en: "Hypnotic Pattern", level: 3, save: "wis", concentration: true, effect: "очарована и недееспособна" },
  { name: "Замедление", en: "Slow", level: 3, save: "wis", concentration: true, effect: "−2 КД, одно действие или бонусное" },
  { name: "Ужас", en: "Fear", level: 3, save: "wis", concentration: true, effect: "испугана и бежит" },
  { name: "Зловонное облако", en: "Stinking Cloud", level: 3, save: "con", concentration: true, effect: "тратит действие на рвоту" },
  { name: "Ускорение", en: "Haste", level: 3, concentration: true, effect: "×2 скорость, +2 КД, доп. действие" },
  { name: "Множественное лечащее слово", en: "Mass Healing Word", level: 3, heal: "1d4+[MOD]" },
  { name: "Контрзаклинание", en: "Counterspell", level: 3, effect: "прерывает заклинание" },
  { name: "Рассеивание магии", en: "Dispel Magic", level: 3, effect: "заканчивает заклинание на цели" },

  // ── 4–5 круг ──
  { name: "Град", en: "Ice Storm", level: 4, save: "dex", damage: "2d8 дробящий + 4d6 холод", half: true },
  { name: "Стена огня", en: "Wall of Fire", level: 4, save: "dex", damage: "5d8 огонь", half: true, concentration: true },
  { name: "Изгнание", en: "Banishment", level: 4, save: "cha", concentration: true, effect: "изгнана" },
  { name: "Превращение", en: "Polymorph", level: 4, save: "wis", concentration: true, effect: "превращена" },
  { name: "Конус холода", en: "Cone of Cold", level: 5, save: "con", damage: "8d8 холод", half: true },
  { name: "Небесный огонь", en: "Flame Strike", level: 5, save: "dex", damage: "4d6 огонь + 4d6 излучение", half: true },
  { name: "Удержание чудовища", en: "Hold Monster", level: 5, save: "wis", concentration: true, effect: "парализовано" },
  { name: "Множественное лечение ран", en: "Mass Cure Wounds", level: 5, heal: "3d8+[MOD]" },
];

const tierFor = (level) => (level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1);

/** Заклинание из справочника → действие для листа конкретного персонажа. */
export function spellToAction(sp, sheet) {
  const tier = tierFor(sheet?.level || 1);
  const mod = sheet?.spellMod ?? 0;
  const fix = (s) => s.replace(/\+\s*\[MOD\]/g, mod >= 0 ? `+${mod}` : `-${Math.abs(mod)}`);
  const scale = (s) => s.replace(/(\d*)\s*[dк](\d+)/, (_, n, sides) => `${(parseInt(n, 10) || 1) * tier}d${sides}`);
  const a = { name: sp.name, spell: true };
  if (sp.level) a.level = sp.level;
  for (const k of ["attack", "save", "half", "effect", "concentration", "count", "roll", "temp", "self"]) if (sp[k] != null) a[k] = sp[k];
  if (sp.damage) a.damage = sp.scale ? scale(fix(sp.damage)) : fix(sp.damage);
  if (sp.heal) a.heal = fix(sp.heal);
  if (sp.beams && tier > 1) a.count = tier;
  return a;
}

export function searchSpells(q) {
  const s = String(q || "").trim().toLowerCase();
  if (!s) return SPELLS;
  return SPELLS.filter((sp) => sp.name.toLowerCase().includes(s) || sp.en.toLowerCase().includes(s));
}
