// Новая версия расширения: номер в manifest.json и во всех адресах файлов (?v=…).
//
//   npm run release            → следующая patch-версия (1.5.1 → 1.5.2)
//   npm run release -- 1.6.0   → указанная версия
//
// Зачем: GitHub Pages разрешает браузеру держать каждый файл до 10 минут. Без версии в адресе после
// обновления часть модулей приходит новой, часть — из кэша, и в Owlbear получается смесь версий
// (например, новая панель и старое окно по ПКМ). С версией в адресе каждая версия загружается целиком.
// Адреса в manifest.json не трогаем: Owlbear хранит манифест при установке.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const manifestPath = join(ROOT, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const bump = (v) => v.replace(/(\d+)$/, (n) => String(+n + 1));
const next = process.argv[2] || bump(manifest.version);
if (!/^\d+\.\d+\.\d+$/.test(next)) throw new Error(`Версия должна быть вида 1.2.3, а не «${next}»`);

export const FILES = [
  "index.html",
  "menu.html",
  "background.html",
  "toast.html",
  "spell.html",
  ...readdirSync(join(ROOT, "src"))
    .filter((f) => f.endsWith(".js"))
    .map((f) => `src/${f}`),
];

/** Проставить версию во всех ссылках файла. */
export function stamp(text, version) {
  const v = `?v=${version}`;
  return (
    text
      // HTML: <script src="src/…"> и <link href="src/…">
      .replace(/(src|href)="(src\/[^"?]+)(\?v=[^"]*)?"/g, `$1="$2${v}"`)
      // JS: import … from "./x.js", export * from "./x.js" (кроме vendor — SDK Owlbear)
      .replace(/from "(\.\/[^"?]+\.js)(\?v=[^"]*)?"/g, `from "$1${v}"`)
      // адреса страниц расширения в коде: new URL("../menu.html", …)
      .replace(/new URL\("(\.\.\/[^"?]+\.html)(\?v=[^"]*)?"/g, `new URL("$1${v}"`)
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let changed = 0;
  for (const f of FILES) {
    const p = join(ROOT, f);
    const before = readFileSync(p, "utf8");
    const after = stamp(before, next);
    if (after !== before) {
      writeFileSync(p, after);
      changed++;
    }
  }
  manifest.version = next;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  console.log(`Версия ${next}: manifest.json и ссылки в ${changed} файлах.`);
}
