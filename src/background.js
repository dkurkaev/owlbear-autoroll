// Фоновый скрипт: работает всё время, пока открыта комната (даже если панель закрыта).
// 0) Добавляет в правый клик по токену окно атаки (menu.html).
// 1) Принимает броски всех игроков: пишет в журнал и показывает всплывающее уведомление.
// 2) У мастера — применяет изменения, которые игрок не может записать сам (нет прав на токен),
//    и дописывает в Stat Bubbles хиты/КД токенам, привязанным старой версией.
// 3) У игрока — показывает мастеру своего персонажа (метаданные игрока в Owlbear): ставит его на карту мастер.
// 4) У мастера — снимает эффекты концентрации, когда заклинатель её потерял (или его убрали со сцены).
// Хиты над токенами рисует Stat Bubbles for D&D — мы пишем хиты в его поля и своих подписей не делаем.
import OBR from "../vendor/obr-sdk.js";
import { dropEffect, entrySummary } from "./engine.js?v=1.9.0";
import { isStale } from "./effects.js?v=1.9.0";
import { toastSide } from "./results.js?v=1.9.0";
import * as S from "./shared.js?v=1.9.0";

let role = "PLAYER";

/**
 * «Кем ходить» — последний свой токен, выделенный на карте. Правый клик тоже выделяет токен,
 * поэтому выбор засчитывается через 0,9 с — если окно атаки не открылось сразу (до 0,6 с) на этом же
 * выделении: тогда это был правый клик, и токен — цель, а не выбор.
 */
function trackSelection(sel) {
  if (!sel?.length) return;
  const at = Date.now();
  setTimeout(async () => {
    const open = S.store.get(S.menuOpenKey(), null);
    if (open && open.sel?.join() === sel.join() && open.at - at < 600 && open.at >= at - 50) return;
    try {
      const items = await OBR.scene.items.getItems(sel);
      const cs = new Map();
      for (const it of items) {
        const c = S.isToken(it) ? S.toCombatant(it) : null;
        if (c?.sheet) cs.set(it.id, c);
      }
      const id = S.ownInSelection(sel, cs, OBR.player.id);
      if (id) S.store.set(S.actorKey(), id);
    } catch {
      /* сцена закрыта */
    }
  }, 900);
}

/**
 * Результат броска — карточкой в своём окне поверх карты (toast.html).
 * Если окно уже открыто, оно получит запись само; если открыть не вышло — обычное уведомление Owlbear.
 */
let toastSideNow = null;
async function showResult(entry) {
  const boot = S.store.get(S.toastBootKey(), []).filter((e) => Date.now() - (e._at || 0) < 20000 && e.id !== entry.id);
  S.store.set(S.toastBootKey(), [{ ...entry, _at: Date.now() }, ...boot].slice(0, 3));
  try {
    const vw = await OBR.viewport.getWidth();
    const menuOpen = Date.now() - S.store.get(S.menuAliveKey(), 0) < 1500; // у меня открыто окно по ПКМ
    const side = toastSide(menuOpen ? await S.selectionScreenX() : NaN, vw);
    const alive = Date.now() - S.store.get(S.toastAliveKey(), 0) < 1500;
    if (alive && side === toastSideNow) return; // окно уже открыто там, где нужно, — запись оно получит само
    if (alive) await OBR.popover.close(S.TOAST_ID); // переезжает на другую сторону (карточки — из очереди)
    toastSideNow = side;
    await OBR.popover.open(S.toastConfig(vw, side));
  } catch (e) {
    console.warn("[Автоброски] окно результатов:", e);
    OBR.notification.show(entrySummary(entry, role === "GM"));
  }
}


/** Игрок: свои листы — в метаданные игрока, чтобы мастер видел их в панели. */
async function publishCharacter() {
  if (role === "GM") return;
  const list = Object.values(S.store.get(S.MY_CHAR_KEY, {})).filter((raw) => raw?.name && String(raw.type || "pc") !== "npc");
  try {
    await OBR.player.setMetadata({ [S.PLAYER_CHARS]: list, [S.PLAYER_CHAR]: undefined });
  } catch (e) {
    console.warn("[Автоброски] не удалось показать персонажа мастеру:", e);
  }
}

/** Мастер: токенам с листом без хитов/КД в Stat Bubbles — дописать (одним обновлением). */
let filling = false;
async function fillBubbles() {
  if (role !== "GM" || filling) return;
  filling = true;
  try {
    if (!(await OBR.scene.isReady())) return;
    const items = await OBR.scene.items.getItems((i) => S.isToken(i) && !!i.metadata?.[S.K.sheet]);
    const patches = {};
    for (const it of items) {
      const p = S.missingBubbles(it);
      if (p) patches[it.id] = p;
    }
    const ids = Object.keys(patches);
    if (ids.length) await OBR.scene.items.updateItems(ids, (drafts) => drafts.forEach((d) => S.applyPatch(d.metadata, patches[d.id])));
  } catch (e) {
    console.warn("[Автоброски] Stat Bubbles:", e);
  } finally {
    filling = false;
  }
}

/**
 * Мастер: эффекты концентрации кончаются вместе с концентрацией заклинателя (сменил заклинание, сбили уроном,
 * прервал, ушёл со сцены). Окно атаки и панель такие уже не показывают — здесь их убираем из токенов.
 */
let cleaning = false;
async function cleanEffects() {
  if (role !== "GM" || cleaning) return;
  cleaning = true;
  try {
    if (!(await OBR.scene.isReady())) return;
    const items = await OBR.scene.items.getItems((i) => S.isToken(i) && !!i.metadata?.[S.K.sheet]);
    const cs = new Map(items.map((i) => [i.id, S.toCombatant(i)]));
    const casterState = (id) => cs.get(id)?.state ?? undefined;
    const patches = {};
    for (const [id, c] of cs) {
      const stale = (c?.state?.effects || []).filter((e) => isStale(e, casterState));
      if (!stale.length) continue;
      const s = structuredClone(c.state);
      for (const e of stale) dropEffect(s, e);
      patches[id] = S.statePatch(s);
    }
    const ids = Object.keys(patches);
    if (ids.length) await OBR.scene.items.updateItems(ids, (drafts) => drafts.forEach((d) => S.applyPatch(d.metadata, patches[d.id])));
  } catch (e) {
    console.warn("[Автоброски] эффекты:", e);
  } finally {
    cleaning = false;
  }
}

OBR.onReady(async () => {
  role = await OBR.player.getRole();

  // Высота окна — последняя, которую окно подобрало под себя (у каждого игрока своя).
  OBR.contextMenu.create(S.menuConfig(S.store.get(S.MENU_H_KEY, 300)));
  let lastSel = "";
  OBR.player.onChange((p) => {
    const sel = p.selection || [];
    if (sel.join() !== lastSel) {
      lastSel = sel.join();
      trackSelection(sel);
    }
    if (p.role !== role) {
      role = p.role;
      publishCharacter();
      fillBubbles();
    }
  });

  OBR.broadcast.onMessage(S.CH_LOG, async ({ data: entry }) => {
    if (!entry?.id) return;
    const log = S.store.get(S.logKey(), []);
    if (!log.some((e) => e.id === entry.id)) {
      log.unshift(entry);
      log.length = Math.min(log.length, S.LOG_MAX);
      S.store.set(S.logKey(), log);
    }
    if (S.store.get(S.NOTIFY_KEY, true)) showResult(entry);
  });

  // Запись за игрока, у которого нет прав на токен. Мастер принимает только то, что игроку положено.
  OBR.broadcast.onMessage(S.CH_APPLY, async ({ data }) => {
    if (role !== "GM" || !data?.patches || !data.from) return;
    const ids = Object.keys(data.patches);
    if (!ids.length) return;
    const items = await OBR.scene.items.getItems(ids);
    const ok = items.filter((it) => S.allowRelay(it, data.patches[it.id], data.from)).map((it) => it.id);
    if (ok.length < items.length) console.warn("[Автоброски] отклонены изменения игрока для токенов:", items.filter((it) => !ok.includes(it.id)).map((it) => it.name));
    if (!ok.length) return;
    await OBR.scene.items.updateItems(ok, (drafts) => {
      for (const d of drafts) S.applyPatch(d.metadata, data.patches[d.id]);
    });
  });

  // Подписи с хитами от прошлых версий (локальные, видны только в этом браузере) — убираем.
  const dropOldLabels = async () => {
    try {
      if (!(await OBR.scene.isReady())) return;
      const old = await OBR.scene.local.getItems((i) => !!i.metadata?.[S.LABEL_OF]);
      if (old.length) await OBR.scene.local.deleteItems(old.map((i) => i.id));
    } catch {
      /* сцена закрыта — неважно */
    }
  };
  OBR.scene.onReadyChange((ready) => ready && dropOldLabels());
  dropOldLabels();

  OBR.scene.onReadyChange((ready) => ready && fillBubbles());
  // Сцена меняется часто (туман, Marked!, перетаскивание) — проверяем не чаще раза в 400 мс.
  let fillTimer = null;
  OBR.scene.items.onChange(() => {
    clearTimeout(fillTimer);
    fillTimer = setTimeout(() => (fillBubbles(), cleanEffects()), 400);
  });
  fillBubbles();
  cleanEffects();

  // Персонаж игрока хранится в браузере; панель меняет его — переопубликуем.
  window.addEventListener("storage", (e) => e.key === S.MY_CHAR_KEY && publishCharacter());
  publishCharacter();
});
