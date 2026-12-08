// Фоновый скрипт: работает всё время, пока открыта комната (даже если панель закрыта).
// 0) Добавляет в правый клик по токену меню с атаками и заклинаниями (menu.html).
// 1) Принимает броски всех игроков: пишет в журнал и показывает всплывающее уведомление.
// 2) У мастера — применяет изменения, которые игрок не может записать сам (нет прав на токен).
// 3) Рисует над токенами локальные подписи с ХП: мастер видит числа у всех,
//    игроки — числа у персонажей игроков и только «ранен / тяжело ранен / ☠» у монстров.
import OBR, { buildLabel } from "../vendor/obr-sdk.js";
import { entrySummary } from "./engine.js";
import * as S from "./shared.js";

let role = "PLAYER";

function labelSpec(c, gm) {
  const { cur, max, temp } = c.state.hp;
  const pct = cur / max;
  const bg = cur <= 0 ? "#7f1d1d" : pct <= 0.5 ? "#9a5b00" : "#1f6f3f";
  if (gm || c.sheet.type === "pc") {
    let text = cur > 0 ? `${cur}/${max}` : c.sheet.type === "pc" ? `⚠ 0/${max}` : `☠ 0/${max}`;
    if (temp) text += ` +${temp}`;
    if (c.state.conc) text += " ◎";
    return { text, bg };
  }
  if (cur >= max) return null; // целый монстр — без подписи
  return { text: S.statusWord(c.state), bg };
}

let timer = null;
let running = false;
let again = false;
function scheduleLabels() {
  clearTimeout(timer);
  timer = setTimeout(syncLabels, 150);
}

async function syncLabels() {
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    if (!(await OBR.scene.isReady())) return;
    const gm = role === "GM";
    const items = await OBR.scene.items.getItems((i) => !!i.metadata?.[S.K.sheet] && S.isToken(i));
    const labels = await OBR.scene.local.getItems((i) => !!i.metadata?.[S.LABEL_OF]);

    const want = new Map();
    for (const it of items) {
      if (!gm && !it.visible) continue;
      const c = S.toCombatant(it);
      if (!c?.sheet) continue;
      const spec = labelSpec(c, gm);
      if (spec) want.set(it.id, spec);
    }
    const have = new Map();
    const del = [];
    for (const l of labels) {
      const tid = l.metadata[S.LABEL_OF];
      if (!want.has(tid) || have.has(tid)) del.push(l.id);
      else have.set(tid, l);
    }
    if (del.length) await OBR.scene.local.deleteItems(del);

    const add = [];
    const upd = new Map();
    for (const [tid, spec] of want) {
      const l = have.get(tid);
      if (!l) {
        const b = await OBR.scene.items.getItemBounds([tid]);
        add.push(
          buildLabel()
            .plainText(spec.text)
            .position({ x: b.center.x, y: b.min.y })
            .attachedTo(tid)
            .layer("TEXT")
            .locked(true)
            .disableHit(true)
            .disableAttachmentBehavior(["SCALE", "ROTATION", "COPY"])
            // Шрифт и насыщенность — как у Owlbear по умолчанию: другие начертания он может не загрузить
            // и подставить системный шрифт с засечками.
            .fontFamily("Roboto")
            .fontSize(Math.max(14, Math.round(b.width / 7)))
            .padding(4)
            .backgroundColor(spec.bg)
            .backgroundOpacity(0.85)
            .cornerRadius(6)
            .pointerDirection("DOWN")
            .pointerWidth(0)
            .pointerHeight(0)
            .metadata({ [S.LABEL_OF]: tid })
            .build(),
        );
      } else if (l.text.plainText !== spec.text || l.style.backgroundColor !== spec.bg) {
        upd.set(l.id, spec);
      }
    }
    if (add.length) await OBR.scene.local.addItems(add);
    if (upd.size) {
      await OBR.scene.local.updateItems([...upd.keys()], (drafts) => {
        for (const d of drafts) {
          const s = upd.get(d.id);
          d.text.plainText = s.text;
          d.style.backgroundColor = s.bg;
        }
      });
    }
  } catch (e) {
    console.warn("[Быстрый бой] подписи ХП:", e);
  } finally {
    running = false;
    if (again) {
      again = false;
      scheduleLabels();
    }
  }
}

OBR.onReady(async () => {
  role = await OBR.player.getRole();

  OBR.contextMenu.create({
    id: `${S.ID}/menu`,
    icons: [
      {
        icon: new URL("../icon.svg", import.meta.url).href,
        label: "Автоброски",
        filter: { every: [{ key: "layer", value: "CHARACTER" }] },
      },
    ],
    embed: { url: new URL("../menu.html", import.meta.url).href, height: 430 },
  });
  OBR.player.onChange((p) => {
    if (p.role !== role) {
      role = p.role;
      scheduleLabels();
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
    if (S.store.get(S.NOTIFY_KEY, true)) OBR.notification.show(entrySummary(entry, role === "GM"));
  });

  OBR.broadcast.onMessage(S.CH_APPLY, async ({ data }) => {
    if (role !== "GM" || !data || typeof data !== "object") return;
    const ids = Object.keys(data);
    if (!ids.length) return;
    await OBR.scene.items.updateItems(ids, (drafts) => {
      for (const d of drafts) S.applyPatch(d.metadata, data[d.id] || {});
    });
  });

  OBR.scene.items.onChange(scheduleLabels);
  OBR.scene.onReadyChange((ready) => ready && scheduleLabels());
  scheduleLabels();
});
