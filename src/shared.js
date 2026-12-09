// Общее для панели, меню на токенах и фонового скрипта: запись в токены, тема, журнал.
// Ключи и разбор данных токена — в tokens.js (без зависимостей от Owlbear, проверяется тестами).
import OBR from "../vendor/obr-sdk.js";
import { ID, statePatch, applyPatch, canUpdate } from "./tokens.js?v=1.9.0";

export * from "./tokens.js?v=1.9.0";
export const CH_LOG = `${ID}/log`;
export const CH_APPLY = `${ID}/apply`;
export const LABEL_OF = `${ID}/label-of`;

// ───────── окно атаки в правом клике ─────────
// Owlbear не подгоняет высоту встроенного окна под содержимое — задаём её сами (как Stat Bubbles):
// фоновый скрипт создаёт меню, а само окно пересоздаёт его со своей высотой, когда содержимое меняется.
export const MENU_ID = `${ID}/menu`;
export const MENU_MIN = 60;
export const MENU_MAX = 520;
export function menuConfig(height) {
  return {
    id: MENU_ID,
    icons: [
      {
        icon: new URL("../icon.svg", import.meta.url).href,
        label: "Автоброски",
        filter: { every: [{ key: "layer", value: "CHARACTER" }] },
      },
    ],
    embed: { url: new URL("../menu.html?v=1.9.0", import.meta.url).href, height: Math.round(Math.max(MENU_MIN, Math.min(MENU_MAX, height))) },
  };
}
export const MENU_H_KEY = "qf-menu-height";
export const menuOpenKey = () => `qf-menu-open-${OBR.player.id}`; // когда последний раз открылось окно атаки
export const menuAliveKey = () => `qf-menu-alive-${OBR.player.id}`; // окно атаки сейчас открыто: метка времени (каждые 0,5 с)

// ───────── окно результатов бросков поверх карты (toast.html) ─────────
export const TOAST_ID = `${ID}/toast`;
// Ключи — свои у каждого игрока: в одном браузере можно открыть комнату и мастером, и игроком,
// а записи «только мастеру» не должны попасть к игроку.
export const toastAliveKey = () => `qf-toast-alive-${OBR.player.id}`; // окно открыто: метка времени (каждые 0,5 с)
export const toastBootKey = () => `qf-toast-boot-${OBR.player.id}`; // записи, с которыми окно открывается
export const TOAST_WIDTH = 400;
/** side: "left" | "right" — в каком верхнем углу (см. toastSide в results.js). */
export function toastConfig(viewportWidth, side = "right") {
  const MARGIN = 16;
  const left = side === "left" ? MARGIN : viewportWidth - MARGIN;
  const horizontal = side === "left" ? "LEFT" : "RIGHT";
  return {
    id: TOAST_ID,
    url: new URL("../toast.html?v=1.9.0", import.meta.url).href,
    width: TOAST_WIDTH,
    height: 140,
    anchorReference: "POSITION",
    anchorPosition: { left, top: 64 },
    anchorOrigin: { horizontal, vertical: "TOP" },
    transformOrigin: { horizontal, vertical: "TOP" },
    disableClickAway: true,
    hidePaper: true,
    marginThreshold: 8,
  };
}

// ───────── карточка заклинания при наведении в окне атаки ─────────
export const SPELL_ID = "dnd-autoroll/spell";
export const SPELL_WIDTH = 360;
export const spellShowKey = () => `qf-spell-show-${OBR.player.id}`; // какое заклинание показать: { id, at }
/** Окно карточки в точке place (см. spellCardPlace в results.js); max — предел высоты. */
export function spellConfig(place, id) {
  const url = new URL("../spell.html?v=1.9.0", import.meta.url);
  url.searchParams.set("id", id);
  url.searchParams.set("max", String(Math.round(place.max)));
  return {
    id: SPELL_ID,
    url: url.href,
    width: SPELL_WIDTH,
    height: Math.round(place.max),
    anchorReference: "POSITION",
    anchorPosition: { left: Math.round(place.left), top: Math.round(place.top) },
    anchorOrigin: { horizontal: place.horizontal, vertical: place.vertical },
    transformOrigin: { horizontal: place.horizontal, vertical: place.vertical },
    disableClickAway: true,
    hidePaper: true,
    marginThreshold: 8,
  };
}

/** Выделенный (кликнутый) токен на экране: центр и половина ширины. Мир × масштаб + сдвиг вида. */
export async function selectionOnScreen() {
  const sel = (await OBR.player.getSelection()) || [];
  if (!sel.length) return { cx: NaN, cy: NaN, half: 0 };
  const [b, pos, scale] = await Promise.all([OBR.scene.items.getItemBounds(sel), OBR.viewport.getPosition(), OBR.viewport.getScale()]);
  return { cx: b.center.x * scale + pos.x, cy: b.center.y * scale + pos.y, half: (b.width * scale) / 2 };
}
/** Экранная X выделенного токена. Без выделения — NaN. */
export async function selectionScreenX() {
  return (await selectionOnScreen()).cx;
}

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
export const logKey = () => `qf-log-${OBR.room.id}-${OBR.player.id}`;
export const actorKey = () => `qf-actor-${OBR.room.id}-${OBR.player.id}`;
export const NOTIFY_KEY = "qf-notify";
/** Персонаж игрока в браузере ({ [имя]: лист }); у мастера библиотека — в "qf-library". */
export const MY_CHAR_KEY = "qf-my-character";
export const LOG_MAX = 80;

// ───────── запись метаданных ─────────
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
    await OBR.broadcast.sendMessage(
      CH_APPLY,
      { from: me.id, patches: Object.fromEntries(relay.map((id) => [id, patches[id]])) },
      { destination: "REMOTE" },
    );
  }
}

/** В журнал и окно результатов. gmOnly — только себе (мастеру): например, инициатива монстров. */
export async function publish(entry, me, { gmOnly = false } = {}) {
  entry.by = me.name;
  await OBR.broadcast.sendMessage(CH_LOG, entry, { destination: gmOnly ? "LOCAL" : "ALL" });
}

/** Записывает новые ХП/ячейки в токены и рассылает результат всем. */
export async function commitResult(result, me) {
  const patches = {};
  for (const [id, st] of Object.entries(result.states || {})) patches[id] = statePatch(st);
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
