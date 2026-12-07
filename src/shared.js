// Общее для панели, меню на токенах и фонового скрипта: ключи метаданных, запись в токены, тема, журнал.
import OBR from "../vendor/obr-sdk.js";
import { parseSheet, ensureState } from "./engine.js";

export const ID = "dnd-autoroll";
export const K = {
  sheet: `${ID}/sheet`, // лист персонажа (JSON-объект)
  state: `${ID}/state`, // ХП, ячейки, использования, концентрация
  owner: `${ID}/owner`, // id игрока, который привязал лист
  name: `${ID}/name`, // имя токена в бою («Гоблин 2»)
};
export const CH_LOG = `${ID}/log`;
export const CH_APPLY = `${ID}/apply`;
export const LABEL_OF = `${ID}/label-of`;

// ───────── хранилище браузера (на случай, если оно недоступно — молча живём без него) ─────────
export const store = {
  get(k, def = null) {
    try {
      const v = localStorage.getItem(k);
      return v == null ? def : JSON.parse(v);
    } catch {
      return def;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* приватный режим и т.п. */
    }
  },
};
export const logKey = () => `qf-log-${OBR.room.id}`;
export const actorKey = () => `qf-actor-${OBR.room.id}-${OBR.player.id}`;
export const NOTIFY_KEY = "qf-notify";
export const LOG_MAX = 80;

// ───────── токены ─────────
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

export function toCombatant(item) {
  const raw = item?.metadata?.[K.sheet];
  if (!raw) return null;
  const { sheet, error } = sheetOf(raw);
  return {
    id: item.id,
    item,
    name: item.metadata[K.name] || sheet?.name || item.name,
    sheet: sheet || null,
    error: error || null,
    state: sheet ? ensureState(sheet, item.metadata[K.state]) : null,
    owner: item.metadata[K.owner] || null,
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

// ───────── запись метаданных ─────────
export function applyPatch(md, patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) delete md[k];
    else md[k] = v;
  }
}

/** Может ли игрок сам менять этот токен (иначе просим мастера через broadcast). */
export function canUpdate(item, perms, playerId) {
  if (!perms.includes(`${item.layer}_UPDATE`)) return false;
  if (item.layer === "CHARACTER" && perms.includes("CHARACTER_OWNER_ONLY") && item.createdUserId !== playerId) return false;
  return true;
}

/** patches: { [itemId]: { [metaKey]: value | null } } */
export async function writeMeta(patches, me) {
  const ids = Object.keys(patches);
  if (!ids.length) return;
  let direct = ids;
  let relay = [];
  if (me.role !== "GM") {
    const [items, perms] = await Promise.all([OBR.scene.items.getItems(ids), OBR.room.getPermissions()]);
    direct = [];
    relay = [];
    for (const it of items) (canUpdate(it, perms, me.id) ? direct : relay).push(it.id);
  }
  if (direct.length) {
    await OBR.scene.items.updateItems(direct, (drafts) => {
      for (const d of drafts) applyPatch(d.metadata, patches[d.id]);
    });
  }
  if (relay.length) {
    await OBR.broadcast.sendMessage(CH_APPLY, Object.fromEntries(relay.map((id) => [id, patches[id]])), {
      destination: "REMOTE",
    });
  }
}

export async function publish(entry, me) {
  entry.by = me.name;
  await OBR.broadcast.sendMessage(CH_LOG, entry, { destination: "ALL" });
}

/** Записывает новые ХП/ячейки в токены и рассылает результат всем. */
export async function commitResult(result, me) {
  const patches = {};
  for (const [id, st] of Object.entries(result.states || {})) patches[id] = { [K.state]: st };
  await writeMeta(patches, me);
  await publish(result.entry, me);
}

// ───────── тема Owlbear ─────────
export function applyTheme(t) {
  const r = document.documentElement;
  r.style.setProperty("--bg", t.background.paper);
  r.style.setProperty("--bg2", t.background.default);
  r.style.setProperty("--fg", t.text.primary);
  r.style.setProperty("--fg2", t.text.secondary);
  r.style.setProperty("--accent", t.primary.main);
  r.style.setProperty("--accent-fg", t.primary.contrastText);
  r.dataset.mode = t.mode.toLowerCase();
}
