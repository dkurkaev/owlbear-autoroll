// Эффекты заклинаний: что остаётся на цели после заклинания и как это влияет на броски (src/effects.js).
// Ключ — английское название из «Гримуара» LSS (редакция 2014). Разобраны все 319 заклинаний справочника;
// здесь — те, после которых на ком-то остаётся бонус, штраф или состояние. Мгновенные (урон, лечение) и
// небоевые (свет, починка, телепортация…) эффекта не оставляют и в таблицу не входят.
//
//   on:  "cast" — сразу на цели (баффы), "hit" — при попадании атакой, "fail" — при проваленном спасброске
//   to:  "self" — на заклинателя; по умолчанию — на выбранные цели (без цели — на себя)
//   fx:  механика (см. effects.js); text — коротко для значка; repeat — повторный бросок, снимающий эффект
//   ally/enemy — разные эффекты на союзника и на противника («Увеличение/уменьшение»)
//   removes — снимает состояния; dispel — снимает эффекты заклинаний до 3 круга
//   pool — запас хитов («Усыпление», «Сверкающие брызги»): цели по возрастанию текущих хитов получают cond
//   hpMax/kill — «Слово силы»: действует, только если хитов у цели не больше hpMax; noSave — без спасброска;
//   noDamage / noTemp — урон / временные хиты из карточки не даются при сотворении (они — часть эффекта)
//   maxHp — прибавка к максимуму хитов (число или кубики — бросаются при наложении)
//   choose — варианты на выбор заклинателя: [{ label, fx, text }]; в окне атаки нажатие на заклинание
//            раскрывает их, выбранный накладывается (без выбора — первый)

const ALL = ["str", "dex", "con", "int", "wis", "cha"];

export const SPELL_EFFECTS = {
  // ── заговоры ──
  "Vicious Mockery": { on: "fail", fx: { dis: true, once: "attack" }, text: "помеха на следующую атаку" },
  "Chill Touch": { on: "hit", fx: { noHeal: true }, text: "не восстанавливает хиты до вашего следующего хода; нежить — помеха на атаки по вам" },
  "Ray of Frost": { on: "hit", fx: {}, text: "скорость −10 фт до вашего следующего хода" },
  "Shocking Grasp": { on: "hit", fx: {}, text: "не может совершать реакции до своего хода" },
  "True Strike": { on: "cast", to: "self", fx: { adv: true, once: "attack" }, text: "преимущество на первую атаку по цели в следующий ход" },
  Resistance: { on: "cast", fx: { sv: "1d4", once: "save" }, text: "+1d4 к одному спасброску" },
  Guidance: { on: "cast", fx: { chk: "1d4", once: "check" }, text: "+1d4 к одной проверке характеристики" },
  Shillelagh: { on: "cast", to: "self", fx: {}, text: "дубинка/посох: урон d8, атака и урон — заклинательной характеристикой" },
  Light: { on: "fail", fx: {}, text: "светится (яркий свет 20 фт)" },

  // ── 1 круг ──
  Bless: { on: "cast", fx: { atk: "1d4", sv: "1d4" } },
  Bane: { on: "fail", fx: { atk: "-1d4", sv: "-1d4" } },
  "Divine Favor": { on: "cast", to: "self", fx: { wpn: "1d4 излучение" } },
  Heroism: { on: "cast", fx: { immuneCond: ["испуган"] }, text: "иммунитет к испугу; в начале хода — временные хиты = модификатор" },
  "Wrathful smite": { on: "cast", to: "self", fx: { wpn: "1d6 психический", once: "hit" }, text: "следующее попадание оружием: +1d6 психического, цель — спасбросок МДР или испугана" },
  "Mage Armor": { on: "cast", fx: { acMinDex: 13 }, text: "КД 13 + ЛОВ (без доспехов)" },
  "Animal Friendship": { on: "fail", fx: { cond: ["очарован"] } },
  "Hideous Laughter": { on: "fail", fx: { cond: ["ничком", "недееспособен"] }, repeat: { save: "wis" }, text: "хохочет: лежит ничком, недееспособна" },
  "Protection from Evil and Good": { on: "cast", fx: {}, text: "аберрации, исчадия, нежить, небожители, феи, элементали: помеха их атакам, не очаруют и не испугают" },
  "Hunter's Mark": { on: "cast", fx: { mark: "1d6", markWeapon: true }, text: "+1d6 к урону от ваших попаданий оружием" },
  "Guiding Bolt": { on: "hit", fx: { advVs: true, once: "attacked" }, text: "следующая атака по цели — с преимуществом" },
  "Faerie Fire": { on: "fail", fx: { advVs: true }, text: "подсвечена: атаки по ней с преимуществом, не может быть невидимой" },
  Entangle: { on: "fail", fx: { cond: ["обездвижен"] }, repeat: { check: "str" } },
  "Charm Person": { on: "fail", fx: { cond: ["очарован"] } },
  "Expeditious Retreat": { on: "cast", to: "self", fx: {}, text: "Рывок бонусным действием" },
  Command: { on: "fail", fx: {}, text: "выполняет приказ в свой следующий ход" },
  Jump: { on: "cast", fx: {}, text: "дальность прыжка ×3" },
  Grease: { on: "fail", fx: { cond: ["ничком"] } },
  Longstrider: { on: "cast", fx: {}, text: "скорость +10 фт" },
  Sanctuary: { on: "cast", fx: { sanctuary: true }, text: "нападающий — спасбросок МДР, иначе выбирает другую цель; кончается, если цель атакует" },
  Sleep: { on: "cast", pool: { cond: "без сознания" }, text: "спит" },
  "Color Spray": { on: "cast", pool: { cond: "ослеплён" }, text: "ослеплена до конца вашего следующего хода" },
  Shield: { on: "cast", to: "self", fx: { ac: 5 }, text: "+5 КД до начала вашего хода; Волшебная стрела не действует" },
  "Shield of Faith": { on: "cast", fx: { ac: 2 } },
  "Feather Fall": { on: "cast", fx: {}, text: "падает медленно, без урона" },
  "Disguise Self": { on: "cast", to: "self", fx: {}, text: "иллюзорная внешность" },

  // ── 2 круг ──
  "Pass without Trace": { on: "cast", fx: {}, text: "+10 к Скрытности, не оставляет следов" },
  "See Invisibility": { on: "cast", to: "self", fx: {}, text: "видит невидимое" },
  Suggestion: { on: "fail", fx: { cond: ["очарован"] }, text: "следует внушению" },
  "Blindness or Deafness": {
    on: "fail",
    repeat: { save: "con" },
    choose: [
      { label: "слепота", fx: { cond: ["ослеплён"] } },
      { label: "глухота", fx: { cond: ["оглох"] } },
    ],
  },
  "Flame Blade": { on: "cast", to: "self", fx: {}, text: "огненный клинок: рукопашная атака заклинанием 3d6 огнём" },
  Barkskin: { on: "cast", fx: { acMin: 16 } },
  "Protection from Poison": { on: "cast", fx: { resist: ["яд"] }, removes: ["отравлен"], text: "сопротивление яду, преимущество спасбросков от отравления" },
  "Branding Smite": { on: "cast", to: "self", fx: { wpn: "2d6 излучение", once: "hit" }, text: "следующее попадание оружием: +2d6 излучения, цель видна" },
  Levitate: { on: "fail", fx: {}, text: "левитирует" },
  "Ray of Enfeeblement": { on: "hit", fx: { halfWpn: true }, repeat: { save: "con" }, text: "атаки оружием на Силе — половина урона" },
  "Magic Weapon": { on: "cast", fx: { atk: 1, wpn: "1" }, text: "оружие +1 к атаке и урону" },
  "Lesser Restoration": { on: "cast", removes: ["ослеплён", "оглох", "парализован", "отравлен"], fx: null },
  Invisibility: { on: "cast", fx: { cond: ["невидим"], once: "attack" }, text: "невидима, пока не атакует и не сотворит заклинание" },
  "Zone of Truth": { on: "fail", fx: {}, text: "не может лгать" },
  "Mirror Image": { on: "cast", to: "self", fx: {}, text: "3 иллюзорных двойника отвлекают атаки" },
  "Warding Bond": { on: "cast", fx: { ac: 1, sv: 1, resist: ["all"] }, text: "+1 КД и спасброски, сопротивление всему урону; заклинатель получает тот же урон" },
  "Spider Climb": { on: "cast", fx: {}, text: "ходит по стенам и потолку" },
  Web: { on: "fail", noDamage: true, fx: { cond: ["обездвижен"] }, repeat: { check: "str" } }, // 2d4 огнём — только если паутину поджечь
  Aid: { on: "cast", fx: { maxHp: 5 }, text: "+5 к максимуму и текущим хитам" },
  "Gust of Wind": { on: "fail", fx: {}, text: "отброшена на 15 фт" },
  Blur: { on: "cast", to: "self", fx: { disVs: true } },
  // урон 2d8 — без спасброска; спасбросок ТЕЛ — только чтобы бросить предмет (помеха — пока держит)
  "Heat Metal": { on: "cast", noSave: true, fx: { dis: true }, text: "держит раскалённый предмет: помеха на атаки и проверки (бросил — снимите)" },
  Enthrall: { on: "fail", fx: {}, text: "помеха на Внимательность к другим существам" },
  "Alter Self": { on: "cast", to: "self", fx: {}, text: "изменённый облик" },
  Darkvision: { on: "cast", fx: {}, text: "тёмное зрение 60 фт" },
  "Enlarge or Reduce": {
    noDamage: true, // 1d4 в карточке — прибавка к урону оружием, а не урон
    ally: { on: "cast", fx: { wpn: "1d4", svAdv: ["str"] }, text: "увеличена: +1d4 к урону оружием, преимущество проверок и спасбросков СИЛ" },
    enemy: { on: "fail", fx: { wpn: "-1d4", svDis: ["str"] }, text: "уменьшена: −1d4 к урону оружием, помеха проверкам и спасброскам СИЛ" },
  },
  "Hold Person": { on: "fail", fx: { cond: ["парализован"] }, repeat: { save: "wis" } },
  "Enhance Ability": {
    on: "cast",
    noTemp: true, // 2d6 временных хитов — только у «Выносливости медведя»
    choose: [
      ["Выносливость медведя", "преимущество проверок ТЕЛ, 2d6 временных хитов"],
      ["Сила быка", "преимущество проверок СИЛ, грузоподъёмность ×2"],
      ["Грация кошки", "преимущество проверок ЛОВ, без урона от падения до 20 фт"],
      ["Великолепие орла", "преимущество проверок ХАР"],
      ["Хитрость лиса", "преимущество проверок ИНТ"],
      ["Мудрость совы", "преимущество проверок МДР"],
    ].map(([label, text]) => ({ label, fx: {}, text })),
  },
  "Calm Emotions": { on: "fail", fx: { immuneCond: ["очарован", "испуган"] }, text: "успокоена" },

  // ── 3 круг ──
  "Gaseous Form": { on: "cast", fx: { resist: ["дробящий", "колющий", "рубящий"] }, text: "облако: летает, сопротивление немагическому урону" },
  "Hypnotic Pattern": { on: "fail", fx: { cond: ["очарован", "недееспособен"] }, text: "заворожена: скорость 0" },
  Slow: { on: "fail", fx: { ac: -2, svMod: { dex: -2 } }, repeat: { save: "wis" }, text: "−2 КД и спасброски ЛОВ, скорость вдвое, одно действие, без реакций" },
  "Protection from Energy": {
    on: "cast",
    choose: ["кислота", "холод", "огонь", "молния", "звук"].map((t) => ({ label: t, fx: { resist: [t] }, text: `сопротивление: ${t}` })),
  },
  "Stinking Cloud": { on: "fail", fx: { cond: ["недееспособен"] }, text: "тратит действие на рвоту" },
  "Beacon of Hope": { on: "cast", fx: { svAdv: ["wis"], healMax: true }, text: "преимущество спасбросков МДР и от смерти; лечение — максимум" },
  Blink: { on: "cast", to: "self", fx: {}, text: "в конце хода — d20: 11+ уходит на Эфирный план" },
  "Sleet Storm": { on: "fail", fx: { cond: ["ничком"] } },
  Fly: { on: "cast", fx: {}, text: "летает со скоростью 60 фт" },
  "Bestow Curse": {
    on: "fail",
    noDamage: true, // 1d8 в карточке — урон проклятия при атаках, не при сотворении
    choose: [
      { label: "+1d8 от вас", fx: { mark: "1d8 некротический", curse: true }, text: "проклята: +1d8 некротического от ваших атак и заклинаний" },
      { label: "помеха атакам по вам", fx: { disVsCaster: true, curse: true }, text: "проклята: помеха на атаки по заклинателю" },
      ...[["str", "СИЛ"], ["dex", "ЛОВ"], ["con", "ТЕЛ"], ["int", "ИНТ"], ["wis", "МДР"], ["cha", "ХАР"]].map(([k, ru]) => ({
        label: `помеха ${ru}`,
        fx: { svDis: [k], curse: true },
        text: `проклята: помеха на проверки и спасброски ${ru}`,
      })),
      { label: "теряет ход", fx: { curse: true }, text: "проклята: в начале хода спасбросок МДР, провал — бездействует" },
    ],
  },
  "Remove Curse": { on: "cast", removes: ["curse"], fx: null },
  "Dispel Magic": { on: "cast", dispel: 3, fx: null },
  Fear: { on: "fail", fx: { cond: ["испуган"] }, repeat: { save: "wis" }, text: "испугана: бросает то, что держит, и бежит" },
  Haste: { on: "cast", fx: { ac: 2, svAdv: ["dex"] }, text: "+2 КД, преимущество спасбросков ЛОВ, скорость ×2, доп. действие" },
  "Water Breathing": { on: "cast", fx: {}, text: "дышит под водой" },
  "Water Walk": { on: "cast", fx: {}, text: "ходит по воде" },
  Tongues: { on: "cast", fx: {}, text: "понимает любой язык" },
  "Vampiric Touch": { on: "cast", to: "self", fx: {}, text: "каждое попадание лечит вас на половину урона" },
  "Magic Circle": { on: "cast", fx: {}, text: "круг: выбранный тип существ не войдёт, помеха их атакам" },

  // ── 4 круг ──
  "Phantasmal Killer": { on: "fail", noDamage: true, fx: { cond: ["испуган"] }, repeat: { save: "wis", fail: "4d10 психический" } },
  "Greater Invisibility": { on: "cast", fx: { cond: ["невидим"] }, text: "невидима (и при атаках)" },
  "Death Ward": { on: "cast", fx: { deathWard: true }, text: "первый раз при падении до 0 хитов остаётся 1" },
  Banishment: { on: "fail", fx: { cond: ["недееспособен"] }, text: "изгнана на другой план" },
  Stoneskin: { on: "cast", fx: { resist: ["дробящий", "колющий", "рубящий"] }, text: "сопротивление немагическому дробящему, колющему, рубящему урону" },
  "Fire Shield": {
    on: "cast",
    to: "self",
    choose: [
      { label: "тёплый", fx: { resist: ["холод"] }, text: "тёплый щит: сопротивление холоду; атакующий вблизи получает 2d8 огнём" },
      { label: "морозный", fx: { resist: ["огонь"] }, text: "морозный щит: сопротивление огню; атакующий вблизи получает 2d8 холодом" },
    ],
  },
  "Dominate Beast": { on: "fail", fx: { cond: ["очарован"] }, text: "под контролем заклинателя" },
  Polymorph: { on: "fail", fx: {}, text: "превращена в зверя" },
  Compulsion: { on: "fail", fx: {}, text: "двигается, куда велит заклинатель" },
  "Freedom of Movement": { on: "cast", removes: ["обездвижен", "схвачен", "парализован"], fx: { immuneCond: ["обездвижен", "парализован"] }, text: "не замедлить, не обездвижить, не парализовать" },
  Confusion: { on: "fail", fx: {}, repeat: { save: "wis" }, text: "в смятении: d10 в начале хода" },
  "Resilient Sphere": { on: "fail", fx: {}, text: "заключена в непроницаемую сферу" },
  "Black Tentacles": { on: "fail", fx: { cond: ["обездвижен"] }, repeat: { check: "str" } },

  // ── 5 круг ──
  "Greater Restoration": { on: "cast", removes: ["очарован", "окаменел", "curse"], fx: null },
  Contagion: { on: "hit", fx: { cond: ["отравлен"] }, text: "болеет" },
  "Modify Memory": { on: "fail", fx: { cond: ["очарован"] } },
  Geas: { on: "fail", noDamage: true, fx: { cond: ["очарован"] }, text: "под обетом: 5d10 психического при нарушении" },
  "Planar Binding": { on: "fail", fx: {}, text: "служит заклинателю" },
  "Dominate Person": { on: "fail", fx: { cond: ["очарован"] }, text: "под контролем заклинателя" },
  Seeming: { on: "cast", fx: {}, text: "иллюзорная внешность" },
  "Dispel Evil and Good": { on: "cast", to: "self", fx: {}, text: "небожители, элементали, феи, исчадия, нежить — помеха их атакам по вам" },
  "Hold Monster": { on: "fail", fx: { cond: ["парализован"] }, repeat: { save: "wis" } },
  Mislead: { on: "cast", to: "self", fx: { cond: ["невидим"], once: "attack" }, text: "невидимы, двойник отвлекает" },

  // ── 6 круг ──
  "True Seeing": { on: "cast", fx: {}, text: "истинное зрение 120 фт" },
  "Mass Suggestion": { on: "fail", fx: { cond: ["очарован"] }, text: "следует внушению" },
  "Irresistible Dance": { on: "cast", noSave: true, fx: { dis: true, advVs: true, svDis: ["dex"] }, repeat: { save: "wis" }, text: "танцует: помеха атакам и спасброскам ЛОВ, атаки по ней с преимуществом" },
  "Flesh to Stone": { on: "fail", fx: { cond: ["обездвижен"] }, repeat: { save: "con" }, text: "каменеет: 3 провала — окаменела" },
  "Heroes' Feast": { on: "cast", fx: { immune: ["яд"], immuneCond: ["испуган", "отравлен"], svAdv: ["wis"] }, maxHp: "2d10", text: "иммунитет к яду и испугу, преимущество спасбросков МДР, +2d10 к максимуму хитов" },
  Heal: { on: "cast", removes: ["ослеплён", "оглох"], fx: null },
  Eyebite: {
    on: "fail",
    choose: [
      { label: "сон", fx: { cond: ["без сознания"] }, text: "спит, пока не получит урон" },
      { label: "паника", fx: { cond: ["испуган"] }, text: "в панике: бежит от заклинателя" },
      { label: "болезнь", fx: { dis: true }, text: "больна: помеха на атаки и проверки" },
    ],
  },
  Sunbeam: { on: "fail", fx: { cond: ["ослеплён"] }, text: "ослеплена до конца вашего следующего хода" },
  "Globe of Invulnerability": { on: "cast", to: "self", fx: {}, text: "заклинания 5 круга и ниже не проникают в сферу" },
  "Wind Walk": { on: "cast", fx: {}, text: "облако: летает 300 фт, сопротивление немагическому урону" },
  Harm: { on: "fail", fx: {}, text: "максимум хитов уменьшен на полученный урон до продолжительного отдыха" },

  // ── 7 круг ──
  "Reverse Gravity": { on: "fail", fx: {}, text: "падает вверх" },
  Forcecage: { on: "cast", noSave: true, fx: {}, text: "заперта в силовой клетке" },
  Etherealness: { on: "cast", fx: {}, text: "на Эфирном плане" },
  Regenerate: { on: "cast", fx: {}, text: "восстанавливает 1 хит в начале каждого хода, отрастают конечности" },

  // ── 8 круг ──
  "Antipathy or Sympathy": { on: "fail", fx: { cond: ["испуган"] } },
  "Holy Aura": { on: "cast", fx: { svAdv: ALL, disVs: true }, text: "преимущество всех спасбросков, атаки по ней с помехой; исчадие или нежить, попавшие вблизи, — слепнут" },
  Glibness: { on: "cast", to: "self", fx: {}, text: "проверки Харизмы — не меньше 15, не уличить во лжи" },
  "Dominate Monster": { on: "fail", fx: { cond: ["очарован"] }, text: "под контролем заклинателя" },
  "Animal Shapes": { on: "cast", fx: {}, text: "в облике зверя" },
  Feeblemind: { on: "fail", fx: {}, text: "Интеллект и Харизма — 1, не колдует" },
  "Power Word Stun": { on: "cast", noSave: true, hpMax: 150, fx: { cond: ["ошеломлён"] }, repeat: { save: "con" } },
  "Mind Blank": { on: "cast", fx: { immune: ["психический"], immuneCond: ["очарован"] }, text: "иммунитет к психическому урону и очарованию" },
  Sunburst: { on: "fail", fx: { cond: ["ослеплён"] }, repeat: { save: "con" } },
  Maze: { on: "cast", fx: {}, text: "в лабиринте на полуплане" },

  // ── 9 круг ──
  "Storm of Vengeance": { on: "fail", fx: { cond: ["оглох"] } },
  "True Polymorph": { on: "fail", fx: {}, text: "превращена" },
  Shapechange: { on: "cast", to: "self", fx: {}, text: "в облике другого существа" },
  Foresight: { on: "cast", fx: { adv: true, disVs: true, svAdv: ALL }, text: "преимущество на атаки, проверки и спасброски; атаки по ней с помехой" },
  "Power Word Kill": { on: "cast", noSave: true, hpMax: 100, kill: true, fx: null },
  Weird: { on: "fail", noDamage: true, fx: { cond: ["испуган"] }, repeat: { save: "wis", fail: "4d10 психический" } },
  Imprisonment: { on: "fail", fx: {}, text: "заточена" },
};

/** Описание эффекта заклинания по английскому названию (регистр не важен). */
const BY_LOWER = new Map(Object.entries(SPELL_EFFECTS).map(([k, v]) => [k.toLowerCase(), v]));
export const spellEffect = (en) => (en ? BY_LOWER.get(String(en).toLowerCase()) || null : null);
