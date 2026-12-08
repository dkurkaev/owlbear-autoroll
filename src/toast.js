// Окно результатов поверх карты (OBR.popover): карточки бросков вместо однострочного уведомления Owlbear.
// Открывает его фоновый скрипт при первом броске; дальше окно само слушает журнал, держит до трёх карточек,
// каждую 12 секунд (наведение мыши — пауза, × — закрыть) и закрывается, когда карточек не осталось.
import OBR from "../vendor/obr-sdk.js";
import { renderEntry } from "./results.js?v=1.6.3";
import * as S from "./shared.js?v=1.6.3";

const LIFE = 12000;
const MAX = 3;
const TICK = 100;
const st = { list: [], gm: false, paused: false, closing: false };

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}

function add(entry) {
  if (!entry?.id || st.list.some((t) => t.entry.id === entry.id)) return;
  st.list.unshift({ entry, left: LIFE });
  st.list.length = Math.min(st.list.length, MAX);
  render();
}

function remove(id) {
  st.list = st.list.filter((t) => t.entry.id !== id);
  render();
}

function render() {
  const box = document.getElementById("toasts");
  if (!st.list.length) return close();
  box.replaceChildren(
    ...st.list.map((t) => {
      const card = renderEntry(h, t.entry, { gm: st.gm, onClose: () => remove(t.entry.id) });
      t.bar = h("div", { class: "toast-bar" });
      t.bar.style.width = `${(t.left / LIFE) * 100}%`;
      card.append(t.bar);
      return card;
    }),
  );
  fit();
}

/** Высота окна — по карточкам (Owlbear сам её не подгоняет). */
function fit() {
  const box = document.getElementById("toasts");
  const hgt = Math.ceil(box.getBoundingClientRect().height) + 2;
  OBR.popover.setHeight(S.TOAST_ID, hgt).catch(() => {});
}

async function close() {
  if (st.closing) return;
  st.closing = true;
  S.store.set(S.toastAliveKey(), 0);
  await OBR.popover.close(S.TOAST_ID).catch(() => {});
}

function tick() {
  if (st.paused || !st.list.length) return;
  let expired = false;
  for (const t of st.list) {
    t.left -= TICK;
    if (t.left <= 0) expired = true;
    else if (t.bar) t.bar.style.width = `${(t.left / LIFE) * 100}%`;
  }
  if (expired) {
    st.list = st.list.filter((t) => t.left > 0);
    render();
  }
}

OBR.onReady(async () => {
  st.gm = (await OBR.player.getRole()) === "GM";
  S.applyTheme(await OBR.theme.getTheme());
  // Пока окно открыто, фоновый скрипт не открывает его заново — новые записи окно ловит само.
  const beat = () => S.store.set(S.toastAliveKey(), Date.now());
  beat();
  setInterval(beat, 500);
  setInterval(tick, TICK);
  const box = document.getElementById("toasts");
  box.addEventListener("mouseenter", () => (st.paused = true));
  box.addEventListener("mouseleave", () => (st.paused = false));
  OBR.broadcast.onMessage(S.CH_LOG, ({ data }) => S.store.get(S.NOTIFY_KEY, true) && add(data));
  // Записи, из-за которых окно открылось (пока оно грузилось, они уже пришли).
  const boot = S.store.get(S.toastBootKey(), []).filter((e) => Date.now() - (e._at || 0) < 20000);
  for (const e of boot.reverse()) add(e);
  if (!st.list.length) close();
});
