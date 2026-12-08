// Фоновый скрипт: работает всё время, пока открыта комната (даже если панель закрыта).
// 0) Добавляет в правый клик по токену окно атаки (menu.html).
// 1) Принимает броски всех игроков: пишет в журнал и показывает всплывающее уведомление.
// 2) У мастера — применяет изменения, которые игрок не может записать сам (нет прав на токен).
// Хиты над токенами рисует Stat Bubbles for D&D — мы пишем хиты в его поля и своих подписей не делаем.
import OBR from "../vendor/obr-sdk.js";
import { entrySummary } from "./engine.js";
import * as S from "./shared.js";

let role = "PLAYER";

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
  OBR.player.onChange((p) => (role = p.role));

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
});
