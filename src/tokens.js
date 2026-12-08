// Данные в токенах: наш лист и состояние, а также поля соседних расширений.
// Без зависимостей от Owlbear SDK — чтобы проверять тестами.
//
// Хиты, максимум, временные хиты и КД живут в Stat Bubbles for D&D: он их и рисует.
// Мы читаем их оттуда и пишем туда же; в своём состоянии держим только ячейки, умения, концентрацию.
import { parseSheet, ensureState } from "./engine.js?v=1.5.1";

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

// ───────── кто атакует и кого ─────────

/**
 * Окно атаки по правому клику: кто атакует и по кому.
 *  • токен, по которому кликнули (он в выделении), — цель;
 *  • атакует запомненный (active): у игрока — последний выделенный им свой токен, а если свой лист
 *    на карте один — он; у мастера — последний выделенный им монстр;
 *  • клик правой по самому атакующему — без цели (лечение себя и т.п.);
 *  • выделили своего, потом Shift+клик по целям — атакует первый выделенный;
 *  • forced — после ⇄ (атакующий и цель поменялись местами), пока выделение не изменилось.
 * cs: Map id → участник с листом; items: Map id → предмет; me: { id, gm }.
 * Возвращает { actor, targets, actors } — actors: кем можно атаковать (для выпадающего списка).
 */
export function resolveAttack({ sel, cs, items, me, active, forced = null }) {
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
export const hpPatch = (state) => ({ health: state.hp.cur, "temporary health": state.hp.temp || 0 });

/** Патч результата: наше состояние + хиты в Stat Bubbles. */
export const statePatch = (state) => ({ [K.state]: state, [SB]: hpPatch(state) });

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
  if (keys.every((k) => k === K.state || k === SB) && fields(patch[SB], ["health", "temporary health"])) return !!md[K.sheet];
  if (!md[K.sheet] || md[K.owner] !== from) return false;
  if (keys.includes(K.name) || (keys.includes(K.owner) && patch[K.owner] !== from)) return false;
  if (keys.includes(K.sheet)) {
    if (patch[K.sheet] == null) return false;
    const { sheet: parsed } = sheetOf(patch[K.sheet]);
    if (!parsed || parsed.type !== "pc") return false;
  }
  return fields(patch[SB], ["health", "temporary health", "max health", "armor class"]);
}
