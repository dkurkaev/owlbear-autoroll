---
name: obr-compat
description: Обязательная совместимость «Автобросков» с расширениями Owlbear Rodeo, которые стоят у пользователя в комнате (Stat Bubbles for D&D, Initiative Tracker, Token Auras, Dynamic Fog, Weather, Marked!, AoE Shapes). Использовать при ЛЮБОЙ правке, которая читает или пишет метаданные токенов, сцены, комнаты или игрока, создаёт предметы на сцене, меняет меню по правому клику, фоновый скрипт или выбор «что считается токеном», — и перед каждым пушем.
---

# Совместимость с расширениями пользователя

В комнате пользователя одновременно работают: **Stat Bubbles for D&D**, **Initiative Tracker** (базовый),
**Token Auras**, **Dynamic Fog**, **Weather**, **Marked!**, **AoE Shapes**. «Автоброски» не должны ни
дублировать их, ни ломать их данные. Ошибка здесь видна сразу всей группе — например, второй набор хитов
над токенами или исчезнувшие метки.

## Что делает каждое расширение (по исходникам)

| Расширение | Ключи | Что создаёт | Меню по ПКМ |
|---|---|---|---|
| **Stat Bubbles for D&D** (Seamus Finlayson, [github](https://github.com/SeamusFinlayson/Bubbles-for-Owlbear-Rodeo)) | на токене `com.owlbear-rodeo-bubbles-extension/metadata` = `{ health, "max health", "temporary health", "armor class", hide, group, index }` — числа, `hide` — boolean | полоски хитов и пузыри КД (сам) | «Edit Stats», CHARACTER/MOUNT, свои окна для мастера и игрока |
| **Initiative Tracker** (Owlbear Rodeo, [github](https://github.com/owlbear-rodeo/initiative-tracker)) | на токене `rodeo.owlbear.initiative-tracker/metadata` = `{ count: string, active: boolean }` | — | Add/Remove from Initiative |
| **Token Auras** (Seamus Finlayson, [github](https://github.com/SeamusFinlayson/token-auras)) | на предметах ничего; инструмент `com.token-auras/tool` | общий SHAPE на слое DRAWING, `id = <token>-aura`, привязан к токену | нет |
| **Dynamic Fog** (Owlbear Rodeo, [github](https://github.com/owlbear-rodeo/dynamic-fog)) | `rodeo.owlbear.dynamic-fog/light` на **любой картинке** (и на токенах), `…/doors` на рисунках тумана | локальные LIGHT/WALL на FOG, значки на POPOVER/CONTROL | «Add Light», «Light Settings» (окно 194px на освещённых токенах) |
| **Weather** (Owlbear Rodeo, [github](https://github.com/owlbear-rodeo/weather)) | `rodeo.owlbear.weather/weather` на предметах MAP/FOG | локальный EFFECT | только на MAP/FOG |
| **Marked!** (Battle-System, [github](https://github.com/ManuelLovell/mark)) | комната `com.battle-system.mark/m`; на своих надписях `com.battle-system.mark/*` | общие TEXT (TEXT) и PATH (DRAWING), привязаны к токену; при загрузке — временный TEXT далеко за картой | «Mark It» на CHARACTER/MOUNT для всех, окно 200px |
| **AoE Shapes** (David Severwright, [github](https://github.com/davidsev/owlbear-aoe2)) | комната `uk.co.davidsev.owlbear-aoe2`; на своих фигурах **голый** ключ `createdBy` | PATH «AoE Area» на DRAWING (многоугольники клеток, координаты от `item.position`) | нет; «Delete All Shapes» удаляет всё с этим `createdBy` |

Ни одно из них не читает и не пишет `dnd-autoroll/*` и данные игрока (`OBR.player.setMetadata`).
Наши данные игрока: `dnd-autoroll/characters` — массив листов игрока (мастер видит их в панели);
старый ключ `dnd-autoroll/character` (один лист) только читаем и при записи очищаем.

## Правила (нарушать нельзя)

1. **Хиты, временные хиты и КД — в Stat Bubbles.** Читать и писать только его поля. Над токенами
   ничего своего не рисовать (никаких подписей и меток хитов). Поля: при привязке — `max health`,
   `health`, `armor class`, `temporary health` (если пусто), `hide` (только если не задан: монстр —
   `true`, персонаж — `false`). При бросках — только `health` и `temporary health`. При снятии с карты —
   удалить четыре числа, а `hide`/`group`/`index` не трогать. Всё — через `applyPatch` со слиянием
   (`MERGE` в `src/tokens.js`), никогда не заменять объект Stat Bubbles целиком.
2. **Initiative Tracker** — формат `{ count: string, active: boolean }`, через `initPatch`: значение
   `active` (чей ход) не сбивать. Инициатива из «Автобросков» — только монстрам (игроки бросают сами).
3. **Только свои ключи.** Свои метаданные — с префиксом `dnd-autoroll/`. Никаких голых ключей
   (особенно `createdBy` — его стирает AoE Shapes). Никогда не заменять `item.metadata` целиком —
   только `updateItems` с правкой своих полей.
4. **Токен = картинка на слое CHARACTER или MOUNT** (`isToken` в `src/tokens.js`, как у Stat Bubbles).
   Слой PROP не считать: там факелы и костры со светом Dynamic Fog. Не путать с токенами
   привязанных к ним детей (аура Token Auras, надписи Marked!) — у них другие типы и слои.
5. **Ничего не создавать на слоях CHARACTER/MOUNT/PROP** и не трогать предметы с чужими ключами и
   `attachedTo` от других расширений.
6. **Окно по ПКМ Owlbear рисуется поверх всех всплывающих окон** — наше окно результатов у всех
   справа сверху; слева — только у игрока с открытым окном по ПКМ у правого края (`toastSide`).
   Карточка заклинания (`dnd-autoroll/spell`) — вплотную к окну по ПКМ (`spellCardPlace`), не под ним;
   закрывается вместе с окном по ПКМ.
7. **Окно по ПКМ компактное.** На тех же токенах встают окна Stat Bubbles, Marked! (200px, у всех)
   и Dynamic Fog (194px, на освещённых). Своё окно — по содержимому (`fitHeight`), без пустоты,
   максимум `MENU_MAX`.
8. **Сцену дёргают часто** (туман, Marked!, перетаскивание): обработчики `scene.items.onChange`
   сглаживать по времени (панель и меню — 120 мс, фоновый скрипт — 400 мс) и реагировать на свои ключи.
9. **Мастер принимает от игроков** только то, что разрешает `allowRelay` (урон, ячейки и эффекты в
   `dnd-autoroll/state` на любом токене с листом; `max health` Stat Bubbles — только вместе с состоянием,
   когда его меняет эффект «Подмога»; обновление своего листа). Новые поля в записи игрока — сначала
   добавить в `allowRelay` и тесты.
10. **Эффекты заклинаний** — в нашем `dnd-autoroll/state` (`effects`), ничего на сцене не рисуем.
   Фоновый скрипт мастера снимает эффекты концентрации, когда заклинатель её потерял (тот же сглаженный
   обработчик `scene.items.onChange`, что и Stat Bubbles, — одним `updateItems`).

## Обязательная проверка

1. `npm test` — в том числе `tests/compat.test.mjs` (свои ключи, сохранение чужих данных на токене,
   формат Initiative Tracker, что считается токеном) и `tests/tokens.test.mjs` (Stat Bubbles, права).
   Меняешь запись в токены — сначала тест.
2. `npm run ui:audit` (скилл `obr-ui`) — окно по ПКМ без пустоты и обрезки.
3. Перед пушем — проверка в **живой комнате** (делает пользователь или ты через его браузер, если он
   разрешил), со всеми семью расширениями:
   - мастер ставит монстра на токен → у токена полоска Stat Bubbles с хитами и КД, у игроков скрыта;
   - атака игрока → хиты меняются в Stat Bubbles, вторых подписей над токеном нет;
   - «Бросить за монстров» → числа в Initiative Tracker только у монстров, ход не сбит;
   - на токене с аурой (Token Auras), меткой (Marked!) и светом (Dynamic Fog) всё это остаётся после
     привязки, атаки и «снять с карты»;
   - факел со светом на слое предметов не попадает в цели и в «все монстры на карте»;
   - «Delete All Shapes» в AoE Shapes не трогает ничего наше;
   - правый клик по токену: наше окно, Marked! и Stat Bubbles помещаются, наше без пустоты.
   Не проверено в комнате — так и скажи пользователю, не пиши «совместимо» по одним тестам.

## Как мы используем AoE Shapes (только читаем)

Цели по шаблону: PATH с `name === "AoE Area"` и `metadata.createdBy === "uk.co.davidsev.owlbear-aoe2"`
(`isAoeArea`), контуры `commands` (MOVE=0, LINE=1, QUAD/CONIC/CUBIC — берём конечную точку, CLOSE=5)
со сдвигом на `position` (и `scale`/`rotation`, хотя у самого расширения они ненадёжны), проверка
«чёт-нечет» центра токена (`aoePolygons`, `insideAoe`, `tokensInAoe`). Шаблон — последний по
`lastModified`, положенный этим игроком (`createdUserId`). Шаблоны мы не создаём, не меняем и не
удаляем. Тест — в `tests/compat.test.mjs`.

## Возможности на будущее (без просьбы пользователя не делать)
- **Marked! → концентрация меткой:** широковещательный канал `com.battle-system.marked-connect`,
  `[{ TokenId, LabelName, Show, Color?, Direction? }]`, `destination: "LOCAL"`; работает, только если
  мастер хоть раз сохранил настройки Marked!.
