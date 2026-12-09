// Карточка заклинания поверх карты (OBR.popover) — открывает окно атаки при наведении на заклинание.
// Пока окно атаки открыто, карточка показывает последнее заклинание под мышью (его номер окно атаки
// пишет в spellShowKey); закрылось окно атаки — закрывается и карточка. Длинное описание прокручивается.
import OBR from "../vendor/obr-sdk.js";
import * as S from "./shared.js?v=1.9.0";
import { spellById } from "./spells.js?v=1.9.0";
import { spellCard } from "./spellcard.js?v=1.9.0";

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

const params = new URLSearchParams(location.search);
const MAX = Number(params.get("max")) || 520;
let shown = null;

function close() {
  S.store.set(S.spellShowKey(), { closed: Date.now() }); // окно атаки узнает, что карточки больше нет
  OBR.popover.close(S.SPELL_ID).catch(() => {});
}

function show(id) {
  const sp = spellById(id);
  if (!sp || id === shown) return;
  shown = id;
  const box = document.getElementById("spell");
  box.replaceChildren(spellCard(h, sp, { onClose: close }));
  box.scrollTop = 0;
  // Высота окна — по карточке, но не выше MAX. Предел самой карточки — настоящая высота окна (CSS 100vh),
  // а не число из Owlbear: если Owlbear дал окну меньше, текст всё равно прокручивается, а не обрезается.
  requestAnimationFrame(() => {
    const card = box.firstElementChild;
    const natural = Math.ceil(card.scrollHeight) + 2;
    OBR.popover.setHeight(S.SPELL_ID, Math.min(MAX, natural)).catch(() => {});
  });
}

OBR.onReady(async () => {
  try {
    S.applyTheme(await OBR.theme.getTheme());
  } catch {
    /* тема по умолчанию */
  }
  show(params.get("id"));
  window.addEventListener("storage", (e) => {
    if (e.key !== S.spellShowKey()) return;
    const want = S.store.get(S.spellShowKey(), null);
    if (want?.id) show(want.id);
    else if (want?.close) close();
  });
  // окно атаки закрылось (оно отмечается каждые 0,5 с) — закрыться следом
  setInterval(() => {
    if (Date.now() - S.store.get(S.menuAliveKey(), 0) > 1500) close();
  }, 500);
});
