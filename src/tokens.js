// Данные в токенах: наш лист и состояние, а также поля соседних расширений.
// Без зависимостей от Owlbear SDK — чтобы проверять тестами.
//
// Хиты, максимум, временные хиты и КД живут в Stat Bubbles for D&D: он их и рисует.
// Мы читаем их оттуда и пишем туда же; в своём состоянии держим только ячейки, умения, концентрацию.
import { parseSheet, ensureState } from "./engine.js";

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

export const isToken = (it) => it && it.type === "IMAGE" && ["CHARACTER", "MOUNT", "PROP"].includes(it.layer);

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
  const cur = hadHp ? Math.min(b.cur, sheet.hp) : state.hp.cur;
  const sb = { "max health": sheet.hp, health: cur, "armor class": sheet.ac };
  if (b?.temp == null) sb["temporary health"] = 0;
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
 *  • привязку или снятие листа — только своего персонажа (не монстра) и только на свободный или свой токен.
 */
export function allowRelay(item, patch, from) {
  const keys = Object.keys(patch || {});
  const known = new Set([...Object.values(K), SB]);
  if (!keys.length || keys.some((k) => !known.has(k))) return false;
  const md = item.metadata || {};
  const hpOnly = (sb) => sb == null || Object.keys(sb).every((f) => f === "health" || f === "temporary health");
  if (keys.every((k) => k === K.state || k === SB) && hpOnly(patch[SB])) return !!md[K.sheet];
  if (md[K.sheet] && md[K.owner] !== from) return false;
  const sheet = patch[K.sheet];
  if (sheet != null) {
    if (patch[K.owner] !== from) return false;
    const { sheet: parsed } = sheetOf(sheet);
    if (!parsed || parsed.type !== "pc") return false;
  } else if (patch[SB] && !Object.values(patch[SB]).every((x) => x === null)) {
    return false; // снять лист (и его хиты) можно, а переписывать поля Stat Bubbles — нет
  }
  return true;
}
