// Данные в токенах: наш лист и состояние, а также поля соседних расширений.
// Без зависимостей от Owlbear SDK — чтобы проверять тестами.
//
// Хиты, максимум, временные хиты и КД живут в Stat Bubbles for D&D: он их и рисует.
// Мы читаем их оттуда и пишем туда же; в своём состоянии держим только ячейки, умения, концентрацию.
import { parseSheet, ensureState } from "./engine.js?v=1.9.0";

export const ID = "dnd-autoroll";
export const K = {
  sheet: `${ID}/sheet`, // лист персонажа (JSON-объект)
  state: `${ID}/state`, // ячейки, использования, концентрация, спасброски от смерти (+ запасная копия хитов)
  owner: `${ID}/owner`, // id игрока, который привязал лист
  name: `${ID}/name`, // имя токена в бою («Гоблин 2»)
};
/** Stat Bubbles for D&D (Seamus Finlayson): { health, "max health", "temporary health", "armor class", hide }. */
export const SB = "com.owlbear-rodeo-bubbles-extension/metadata";
/** Initiative Tracker (Owlbear Rodeo): { count: string, active: boolean }. */
export const INIT = "rodeo.owlbear.initiative-tracker/metadata";
/** Листы игрока в его метаданных Owlbear (массив) — так мастер видит, кого ставить на карту. */
export const PLAYER_CHARS = `${ID}/characters`;
/** Старый ключ (один персонаж) — читаем для совместимости, больше не пишем. */
export const PLAYER_CHAR = `${ID}/character`;
/** Листы игрока из его метаданных (новый формат — массив, старый — один лист). */
export function playerSheets(md) {
  const list = Array.isArray(md?.[PLAYER_CHARS]) ? md[PLAYER_CHARS] : md?.[PLAYER_CHAR] ? [md[PLAYER_CHAR]] : [];
  return list.filter((raw) => raw && typeof raw === "object" && raw.name);
}

/** Счёт инициативы для Initiative Tracker: формат { count: строка, active }; ход (active) не сбиваем. */
export function initPatch(md, count) {
  const prev = md?.[INIT];
  return { [INIT]: { count: String(count), active: prev?.active === true } };
}

/** Поля, которые дополняются, а не заменяются целиком (чужие данные в них не трогаем). */
const MERGE = new Set([SB]);

const cache = new Map();
export function sheetOf(raw) {
  const key = JSON.stringify(raw);
  if (!cache.has(key)) {
    try {
      cache.set(key, { sheet: parseSheet(raw) });
    } catch (e) {
      cache.set(key, { error: e.message });
    }
  }
  return cache.get(key);
}

/**
 * Токен участника боя — картинка на слое персонажей или маунтов (как у Stat Bubbles).
 * Слой предметов (PROP) не считаем: там факелы и костры со светом Dynamic Fog, а не существа.
 */
export const isToken = (it) => !!it && it.type === "IMAGE" && (it.layer === "CHARACTER" || it.layer === "MOUNT");

/** Числа из Stat Bubbles (null — поле не задано). */
export function bubbles(md) {
  const b = md?.[SB];
  if (!b || typeof b !== "object") return null;
  const n = (k) => (typeof b[k] === "number" && !Number.isNaN(b[k]) ? b[k] : null);
  return { cur: n("health"), max: n("max health"), temp: n("temporary health"), ac: n("armor class"), hide: typeof b.hide === "boolean" ? b.hide : null };
}

export function toCombatant(item) {
  const md = item?.metadata || {};
  const raw = md[K.sheet];
  if (!raw) return null;
  const parsed = sheetOf(raw);
  let sheet = parsed.sheet || null;
  let state = null;
  if (sheet) {
    // Что поправили в Stat Bubbles (максимум хитов, КД со щитом) — то и в силе.
    const b = bubbles(md);
    if (b && (b.max > 0 || b.ac > 0)) sheet = { ...sheet, ...(b.max > 0 ? { hp: b.max } : {}), ...(b.ac > 0 ? { ac: b.ac } : {}) };
    state = ensureState(sheet, md[K.state]);
    if (b && b.max > 0) state.hp = { cur: Math.max(0, Math.min(b.cur ?? state.hp.cur, b.max)), max: b.max, temp: Math.max(0, b.temp ?? 0) };
  }
  return {
    id: item.id,
    item,
    name: md[K.name] || sheet?.name || item.name,
    sheet,
    error: parsed.error || null,
    state,
    owner: md[K.owner] || null,
    visible: item.visible,
  };
}

export function bareTarget(item) {
  return { id: item.id, item, name: item.name || "Без имени", sheet: null, state: null, owner: null, visible: item.visible };
}

export function statusWord(state) {
  const { cur, max } = state.hp;
  if (cur <= 0) return "☠ повержен";
  if (cur >= max) return "цел";
  if (cur > max / 2) return "ранен";
  return "тяжело ранен";
}

// ───────── шаблоны AoE Shapes (David Severwright) ─────────
// Шаблон на карте — общий PATH «AoE Area» (слой DRAWING) с metadata.createdBy = AOE_ID. Его commands —
// многоугольники ровно тех клеток, что подсвечены (MOVE=0, LINE=1, …, CLOSE=5), координаты — от position.
export const AOE_ID = "uk.co.davidsev.owlbear-aoe2";
export const isAoeArea = (it) => it?.type === "PATH" && it.name === "AoE Area" && it.metadata?.createdBy === AOE_ID;

/** Многоугольники шаблона в координатах сцены (с учётом position, scale, rotation). */
export function aoePolygons(it) {
  const { x: px, y: py } = it.position || { x: 0, y: 0 };
  const sx = it.scale?.x ?? 1;
  const sy = it.scale?.y ?? 1;
  const rad = ((it.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const at = (x, y) => ({ x: px + x * sx * cos - y * sy * sin, y: py + x * sx * sin + y * sy * cos });
  const polys = [];
  let cur = null;
  for (const c of it.commands || []) {
    if (c[0] === 0) polys.push((cur = [at(c[1], c[2])]));
    else if (c[0] >= 1 && c[0] <= 4 && cur) cur.push(at(c[c.length - (c[0] === 3 ? 3 : 2)], c[c.length - (c[0] === 3 ? 2 : 1)]));
  }
  return polys.filter((p) => p.length >= 3);
}

/** Точка внутри шаблона (правило «чёт-нечет» по всем контурам — дыры тоже учитываются). */
export function insideAoe(pt, polys) {
  let inside = false;
  for (const poly of polys)
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i];
      const b = poly[j];
      if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  return inside;
}

/** Последний шаблон, который положил этот игрок (мастер — любой последний). */
export function latestAoe(items, meId, gm = false) {
  return (
    items
      .filter((i) => isAoeArea(i) && (gm || i.createdUserId === meId))
      .sort((a, b) => String(b.lastModified || "").localeCompare(String(a.lastModified || "")) || (b.zIndex || 0) - (a.zIndex || 0))[0] || null
  );
}

/** Токены, чей центр внутри шаблона. */
export function tokensInAoe(area, tokens) {
  const polys = aoePolygons(area);
  return tokens.filter((t) => t.position && insideAoe(t.position, polys));
}

// ───────── кто атакует и кого ─────────

/**
 * Окно атаки по правому клику: кто атакует и по кому.
 *  • токен, по которому кликнули (он в выделении), — цель;
 *  • атакует запомненный (active): у игрока — последний выделенный им свой токен, а если свой лист
 *    на карте один — он; у мастера — последний выделенный им монстр;
 *  • клик правой по самому атакующему — без цели (лечение себя и т.п.);
 *  • выделили своего, потом Shift+клик по целям — атакует первый выделенный;
 *  • forced — после ⇄ (атакующий и цель поменялись местами), пока выделение не изменилось;
 *  • aoe — id токенов внутри шаблона AoE Shapes: тогда цели — они (кроме самого атакующего).
 * cs: Map id → участник с листом; items: Map id → предмет; me: { id, gm }.
 * Возвращает { actor, targets, actors } — actors: кем можно атаковать (для выпадающего списка).
 */
export function resolveAttack({ sel, cs, items, me, active, forced = null, aoe = null }) {
  const mine = (c) => !!c?.sheet && (me.gm || c.owner === me.id);
  const actors = [...cs.values()]
    .filter(mine)
    .sort((a, b) => (a.sheet.type === b.sheet.type ? a.name.localeCompare(b.name, "ru") : a.sheet.type === "pc" ? -1 : 1));
  const own = actors.filter((c) => c.owner === me.id);
  let act = cs.get(active);
  if (!mine(act)) act = me.gm ? null : own.length === 1 ? own[0] : own[0] || null;

  const ids = sel.filter((id) => items.has(id));
  let actor = act;
  let targetIds = ids;
  const first = cs.get(ids[0]);
  if (forced && forced.sel.join() === ids.join() && cs.get(forced.actor)) {
    actor = cs.get(forced.actor);
    targetIds = forced.targets;
  } else if (act && ids.includes(act.id)) {
    targetIds = ids.filter((id) => id !== act.id);
  } else if (ids.length >= 2 && mine(first) && (!me.gm || first.sheet.type === "npc")) {
    actor = first;
    targetIds = ids.slice(1);
  }
  if (aoe) targetIds = aoe;
  const targets = targetIds
    .filter((id) => id !== actor?.id)
    .map((id) => cs.get(id) || (items.get(id) ? bareTarget(items.get(id)) : null))
    .filter(Boolean);
  return { actor, targets, actors, mine };
}

/** Свой токен в выделении (первый) — его запоминаем как «последнего выбранного на карте». */
export function ownInSelection(sel, cs, meId) {
  for (const id of sel) {
    const c = cs.get(id);
    if (c?.sheet && c.owner === meId) return c.id;
  }
  return null;
}

// ───────── патчи метаданных ─────────

/** Может ли игрок сам менять этот токен (иначе просим мастера через broadcast). */
export function canUpdate(item, perms, playerId) {
  if (!perms.includes(`${item.layer}_UPDATE`)) return false;
  if (item.layer === "CHARACTER" && perms.includes("CHARACTER_OWNER_ONLY") && item.createdUserId !== playerId) return false;
  return true;
}

/** Хиты после броска — в Stat Bubbles. */
// максимум хитов пишем, только когда его поменял эффект («Подмога» +5) — иначе правки мастера в Stat Bubbles важнее
export const hpPatch = (state) => ({ health: state.hp.cur, "temporary health": state.hp.temp || 0, ...(state._maxChanged ? { "max health": state.hp.max } : {}) });

/** Патч результата: наше состояние + хиты в Stat Bubbles. */
export const statePatch = (state) => {
  const { _maxChanged, ...clean } = state; // служебная пометка — не в метаданные
  return { [K.state]: clean, [SB]: hpPatch(state) };
};

/**
 * Привязка листа к токену: максимум хитов и КД — из листа, текущие хиты сохраняем,
 * если Stat Bubbles уже вёл этот токен. Монстров по умолчанию прячем от игроков.
 */
export function bindPatch({ raw, sheet, state, item, owner, name }) {
  const b = bubbles(item?.metadata);
  const hadHp = b && b.max > 0 && b.cur != null;
  // хиты: что уже было в Stat Bubbles → что было в LSS на момент экспорта → полные
  const fromLss = sheet.start?.hp;
  const cur = hadHp ? Math.min(b.cur, sheet.hp) : Number.isFinite(fromLss) ? Math.min(fromLss, sheet.hp) : state.hp.cur;
  const sb = { "max health": sheet.hp, health: cur, "armor class": sheet.ac };
  if (b?.temp == null) sb["temporary health"] = sheet.start?.temp || 0;
  if (b?.hide == null) sb.hide = sheet.type === "npc";
  return {
    [K.sheet]: raw,
    [K.state]: { ...state, hp: { ...state.hp, cur } },
    [K.owner]: owner,
    [K.name]: name,
    [SB]: sb,
  };
}

/** Снять лист с токена: убираем и его хиты/КД из Stat Bubbles (настройки самого Stat Bubbles не трогаем). */
const SB_STATS = ["health", "max health", "temporary health", "armor class"];
export const unbindPatch = () => ({
  [K.sheet]: null,
  [K.state]: null,
  [K.owner]: null,
  [K.name]: null,
  [SB]: Object.fromEntries(SB_STATS.map((f) => [f, null])),
});

/** Токен с листом, у которого в Stat Bubbles нет хитов или КД (привязан старой версией) — дописать. */
export function missingBubbles(item) {
  const md = item?.metadata || {};
  if (!md[K.sheet]) return null;
  const { sheet } = sheetOf(md[K.sheet]);
  if (!sheet) return null;
  const b = bubbles(md);
  if (b && b.max > 0 && b.ac > 0) return null;
  const st = ensureState(sheet, md[K.state]);
  const sb = {};
  if (!(b?.max > 0)) Object.assign(sb, { "max health": sheet.hp, health: st.hp.cur, "temporary health": st.hp.temp || 0 });
  if (!(b?.ac > 0)) sb["armor class"] = sheet.ac;
  if (b?.hide == null) sb.hide = sheet.type === "npc";
  return { [SB]: sb };
}

export function applyPatch(md, patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) delete md[k];
    else if (MERGE.has(k) && typeof v === "object") {
      // поле со значением null — удалить, остальные дописать
      const next = { ...(md[k] && typeof md[k] === "object" ? md[k] : {}) };
      for (const [f, x] of Object.entries(v)) x === null ? delete next[f] : (next[f] = x);
      md[k] = next;
    }
    else md[k] = v;
  }
}

/**
 * Что мастер принимает от игрока, который не может сам менять токен:
 *  • хиты/ячейки — у токенов с листом: это результаты атак и заклинаний;
 *  • обновление листа своего персонажа (заклинания, щит) на токене, который мастер уже отдал игроку.
 * Ставить на карту и снимать с неё — только мастер.
 */
export function allowRelay(item, patch, from) {
  const keys = Object.keys(patch || {});
  const known = new Set([...Object.values(K), SB]);
  if (!keys.length || keys.some((k) => !known.has(k))) return false;
  const md = item.metadata || {};
  const fields = (sb, ok) => sb == null || Object.entries(sb).every(([f, v]) => ok.includes(f) && v !== null);
  // урон, лечение, эффекты — на любом токене с листом; максимум хитов — только вместе с состоянием
  // (эффект «Подмога» +5), а не сам по себе
  const hpFields = keys.includes(K.state) ? ["health", "temporary health", "max health"] : ["health", "temporary health"];
  if (keys.every((k) => k === K.state || k === SB) && fields(patch[SB], hpFields)) return !!md[K.sheet];
  if (!md[K.sheet] || md[K.owner] !== from) return false;
  if (keys.includes(K.name) || (keys.includes(K.owner) && patch[K.owner] !== from)) return false;
  if (keys.includes(K.sheet)) {
    if (patch[K.sheet] == null) return false;
    const { sheet: parsed } = sheetOf(patch[K.sheet]);
    if (!parsed || parsed.type !== "pc") return false;
  }
  return fields(patch[SB], ["health", "temporary health", "max health", "armor class"]);
}
