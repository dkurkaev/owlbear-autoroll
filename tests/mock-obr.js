// Заглушка Owlbear SDK для проверки интерфейса без Owlbear (tests/preview.html).
// Состояние сцены живёт в localStorage, сообщения ходят через BroadcastChannel —
// можно открыть две вкладки (?role=gm и ?role=player) и играть «за двоих».

const params = new URLSearchParams(location.search);
const ROLE = params.get("role") === "player" ? "PLAYER" : "GM";
const ME = ROLE === "GM" ? { id: "gm-1", name: "Мастер" } : { id: "pl-1", name: "Игрок" };
const KEY = "mock-obr-state";

const token = (id, name, x, y, extra = {}) => ({
  id, name, type: "IMAGE", layer: "CHARACTER", visible: true, locked: false,
  createdUserId: "gm-1", zIndex: 1, lastModified: "", lastModifiedUserId: "gm-1",
  position: { x, y }, rotation: 0, scale: { x: 1, y: 1 }, metadata: {},
  image: { url: "", width: 300, height: 300, mime: "image/png" }, grid: { dpi: 300, offset: { x: 150, y: 150 } },
  text: { plainText: "" }, textItemType: "LABEL", ...extra,
});
const DEFAULT = () => ({
  items: [
    token("hero", "Bard", 150, 330, { createdUserId: "pl-1" }),
    token("ally", "Rogue", 300, 130, { createdUserId: "pl-1" }),
    token("gob1", "Goblin", 560, 120),
    token("gob2", "Goblin", 560, 280),
    token("gob3", "Goblin", 560, 440),
    token("boss", "Dragon", 950, 140, { visible: false }),
  ],
  sceneMeta: {},
  perms: (params.get("perms") || "CHARACTER_UPDATE,CHARACTER_CREATE,TEXT_CREATE").split(","),
});

let shared = load();
// Игроки «в комнате»: у каждой вкладки свой, метаданные игрока видны остальным (как OBR.party).
shared.players = shared.players || {};
shared.players[ME.id] = { id: ME.id, connectionId: ME.id, name: ME.name, role: ROLE, metadata: shared.players[ME.id]?.metadata || {} };
save();
let local = [];
let selection = [];
const L = { player: [], items: [], meta: [], msg: new Map(), party: [] };
const partyList = () => Object.values(shared.players || {}).filter((p) => p.id !== ME.id).map((p) => clone({ ...p, selection: [], color: "#bb99ff", syncView: false }));
const chan = new BroadcastChannel("mock-obr");
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || DEFAULT();
  } catch {
    return DEFAULT();
  }
}
function save() {
  localStorage.setItem(KEY, JSON.stringify(shared));
}
export function resetMock() {
  localStorage.removeItem(KEY);
  location.reload();
}

const emitItems = () => {
  const snap = clone(visibleItems());
  L.items.forEach((cb) => cb(snap));
  window.dispatchEvent(new Event("mock-change"));
};
const emitMeta = () => L.meta.forEach((cb) => cb(clone(shared.sceneMeta)));
const playerObj = () => ({ id: ME.id, connectionId: ME.id, role: ROLE, name: ME.name, selection: [...selection], color: "#bb99ff", syncView: false, metadata: {} });
const emitPlayer = () => {
  L.player.forEach((cb) => cb(playerObj()));
  window.dispatchEvent(new Event("mock-change"));
};
const visibleItems = () => (ROLE === "GM" ? shared.items : shared.items.filter((i) => i.visible));

window.addEventListener("storage", (e) => {
  if (e.key !== KEY) return;
  const before = JSON.stringify(shared.sceneMeta);
  shared = load();
  emitItems();
  L.party.forEach((cb) => cb(partyList()));
  if (JSON.stringify(shared.sceneMeta) !== before) emitMeta();
});
chan.onmessage = ({ data }) => deliver(data.ch, data.payload, "remote");

function deliver(ch, payload, from) {
  if (ch.endsWith("/apply") && from === "remote" && ROLE === "GM") {
    // фоновый скрипт мастера сам применит; здесь ничего
  }
  (L.msg.get(ch) || []).forEach((cb) => cb({ data: clone(payload), connectionId: from }));
}

function pick(list, filter) {
  if (!filter) return list;
  if (typeof filter === "function") return list.filter(filter);
  const ids = filter.map((f) => (typeof f === "string" ? f : f.id));
  return list.filter((i) => ids.includes(i.id));
}

function makeUpdate(getList, setList, after) {
  return async (filter, fn) => {
    const targets = clone(pick(getList(), filter));
    fn(targets);
    const byId = new Map(targets.map((t) => [t.id, t]));
    setList(getList().map((i) => byId.get(i.id) || i));
    after();
  };
}

export const toasts = [];
export const menus = [];
const OBR = {
  isAvailable: true,
  isReady: true,
  onReady: (cb) => setTimeout(cb, 0),
  player: {
    get id() {
      return ME.id;
    },
    getName: async () => ME.name,
    getRole: async () => ROLE,
    getSelection: async () => [...selection],
    select: async (ids, replace = true) => {
      selection = replace ? [...ids] : [...new Set([...selection, ...ids])];
      emitPlayer();
    },
    deselect: async (ids) => {
      selection = ids ? selection.filter((i) => !ids.includes(i)) : [];
      emitPlayer();
    },
    onChange: (cb) => (L.player.push(cb), () => {}),
    getMetadata: async () => clone(shared.players[ME.id].metadata),
    setMetadata: async (u) => {
      shared = load();
      const me = (shared.players = shared.players || {})[ME.id] || (shared.players[ME.id] = { id: ME.id, connectionId: ME.id, name: ME.name, role: ROLE, metadata: {} });
      for (const [k, v] of Object.entries(u)) v === undefined ? delete me.metadata[k] : (me.metadata[k] = clone(v));
      save();
    },
  },
  party: {
    getPlayers: async () => partyList(),
    onChange: (cb) => (L.party.push(cb), () => {}),
  },
  scene: {
    isReady: async () => true,
    onReadyChange: () => () => {},
    getMetadata: async () => clone(shared.sceneMeta),
    setMetadata: async (u) => {
      for (const [k, v] of Object.entries(u)) {
        if (v === undefined) delete shared.sceneMeta[k];
        else shared.sceneMeta[k] = clone(v);
      }
      save();
      emitMeta();
    },
    onMetadataChange: (cb) => (L.meta.push(cb), () => {}),
    items: {
      getItems: async (filter) => clone(pick(visibleItems(), filter)),
      // перед записью перечитываем сцену: другая вкладка могла её изменить (как сервер Owlbear, правим по токенам)
      updateItems: makeUpdate(() => ((shared = load()), shared.items), (l) => (shared.items = l), () => (save(), emitItems())),
      onChange: (cb) => (L.items.push(cb), () => {}),
      getItemBounds: async (ids) => {
        const it = shared.items.find((i) => i.id === ids[0]);
        const { x, y } = it.position;
        return { min: { x: x - 75, y: y - 75 }, max: { x: x + 75, y: y + 75 }, width: 150, height: 150, center: { x, y } };
      },
    },
    local: {
      getItems: async (filter) => clone(pick(local, filter)),
      addItems: async (items) => ((local = [...local, ...clone(items)]), window.dispatchEvent(new Event("mock-change"))),
      updateItems: makeUpdate(() => local, (l) => (local = l), () => window.dispatchEvent(new Event("mock-change"))),
      deleteItems: async (ids) => ((local = local.filter((i) => !ids.includes(i.id))), window.dispatchEvent(new Event("mock-change"))),
    },
  },
  room: {
    get id() {
      return "mock-room";
    },
    getPermissions: async () => [...shared.perms],
    onPermissionsChange: () => () => {},
  },
  broadcast: {
    sendMessage: async (ch, payload, opts = {}) => {
      const dest = opts.destination || "REMOTE";
      if (dest !== "LOCAL") chan.postMessage({ ch, payload });
      if (dest !== "REMOTE") deliver(ch, payload, "local");
    },
    onMessage: (ch, cb) => {
      if (!L.msg.has(ch)) L.msg.set(ch, []);
      L.msg.get(ch).push(cb);
      return () => {};
    },
  },
  contextMenu: {
    // как в Owlbear: повторный create с тем же id заменяет меню (так меняют высоту окна)
    create: async (cfg) => {
      const i = menus.findIndex((m) => m.id === cfg.id);
      i >= 0 ? (menus[i] = cfg) : menus.push(cfg);
      window.dispatchEvent(new CustomEvent("mock-menu", { detail: cfg }));
    },
    remove: async () => {},
  },
  // Всплывающие окна (OBR.popover): страница предпросмотра рисует их как iframe поверх «карты».
  popover: {
    open: async (cfg) => window.dispatchEvent(new CustomEvent("mock-popover", { detail: { op: "open", cfg } })),
    close: async (id) => window.dispatchEvent(new CustomEvent("mock-popover", { detail: { op: "close", id } })),
    setHeight: async (id, height) => window.dispatchEvent(new CustomEvent("mock-popover", { detail: { op: "height", id, height } })),
    setWidth: async (id, width) => window.dispatchEvent(new CustomEvent("mock-popover", { detail: { op: "width", id, width } })),
    getHeight: async () => 0,
    getWidth: async () => 0,
  },
  viewport: {
    getPosition: async () => ({ x: 0, y: 0 }),
    getScale: async () => 1,
    getWidth: async () => document.getElementById("map")?.clientWidth || window.innerWidth,
    getHeight: async () => document.getElementById("map")?.clientHeight || window.innerHeight,
  },
  notification: {
    show: async (message, variant = "DEFAULT") => {
      toasts.push({ message, variant });
      window.dispatchEvent(new CustomEvent("mock-toast", { detail: { message, variant } }));
      return String(toasts.length);
    },
  },
  theme: {
    getTheme: async () => ({
      mode: "DARK",
      primary: { main: "#bb99ff", light: "#d6c2ff", dark: "#8f6fd6", contrastText: "rgba(0,0,0,0.87)" },
      secondary: { main: "#ee99ff", light: "", dark: "", contrastText: "" },
      background: { default: "#1e2231", paper: "#222639" },
      text: { primary: "#ffffff", secondary: "rgba(255,255,255,0.7)", disabled: "rgba(255,255,255,0.5)" },
    }),
    onChange: () => () => {},
  },
};
// Меню токена открывается в iframe — пусть оно пользуется той же «комнатой», что и страница.
const PARENT = (() => {
  try {
    return window.parent !== window ? window.parent.__OBR_MOCK__ : null;
  } catch {
    return null;
  }
})();
if (!PARENT) window.__OBR_MOCK__ = OBR;
export default PARENT || OBR;
export const mockState = { get local() { return local; }, get shared() { return shared; }, get selection() { return selection; }, ROLE };

export function buildLabel() {
  const item = {
    id: Math.random().toString(36).slice(2), type: "LABEL", name: "Label", visible: true, locked: false,
    layer: "TEXT", metadata: {}, position: { x: 0, y: 0 },
    text: { plainText: "", style: {} }, style: { backgroundColor: "#3D4051" },
  };
  const b = {
    build: () => item,
    plainText: (t) => ((item.text.plainText = t), p),
    position: (pos) => ((item.position = pos), p),
    attachedTo: (id) => ((item.attachedTo = id), p),
    backgroundColor: (c) => ((item.style.backgroundColor = c), p),
    metadata: (m) => ((item.metadata = m), p),
  };
  const p = new Proxy(b, { get: (t, k) => t[k] || (() => p) });
  return p;
}
