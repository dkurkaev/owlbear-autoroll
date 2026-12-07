// README.md → README.pdf (A4, кириллица, скриншоты, кликабельное оглавление, номера страниц).
//
//   npm run docs:pdf          (нужен Google Chrome; путь можно задать в CHROME_PATH)
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { marked } from "marked";
import puppeteer from "puppeteer-core";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

// Якоря как у GitHub, чтобы ссылки оглавления работали и в PDF.
const slug = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s/g, "-");
marked.use({
  gfm: true,
  renderer: {
    heading(text, level, raw) {
      return `<h${level} id="${slug(raw)}">${text}</h${level}>\n`;
    },
  },
});

const css = `
:root { --accent: #6b4fd8; --line: #e3e0ef; --soft: #f6f4fc; --code: #f3f2f7; }
* { box-sizing: border-box; }
body { font: 10.5pt/1.5 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #1d1b26; margin: 0; }
h1 { font-size: 24pt; margin: 0 0 6pt; color: var(--accent); letter-spacing: -0.01em; }
h2 { font-size: 16pt; margin: 18pt 0 8pt; padding-bottom: 4pt; border-bottom: 2px solid var(--accent); color: #2a2440; }
h3 { font-size: 12.5pt; margin: 14pt 0 6pt; color: #2a2440; }
h4 { font-size: 11pt; margin: 12pt 0 4pt; color: var(--accent); }
h2, h3, h4 { break-after: avoid; }
#содержание, #мастеру, #кто-что-видит, #формат-листа-json, #для-разработчиков { break-before: page; }
p, li { orphans: 3; widows: 3; }
a { color: var(--accent); text-decoration: none; }
ul, ol { padding-left: 18pt; margin: 4pt 0 8pt; }
li { margin: 2pt 0; }
hr { display: none; }
blockquote { margin: 8pt 0; padding: 6pt 10pt; background: var(--soft); border-left: 3px solid var(--accent); border-radius: 0 6px 6px 0; break-inside: avoid; }
blockquote p { margin: 2pt 0; }
code { font: 9pt "SF Mono", Menlo, Consolas, monospace; background: var(--code); padding: 1px 4px; border-radius: 4px; }
pre { background: var(--code); border: 1px solid var(--line); border-radius: 8px; padding: 8pt 10pt; white-space: pre-wrap; word-break: break-word; break-inside: avoid; }
pre code { background: none; padding: 0; font-size: 8.6pt; line-height: 1.45; }
table { width: 100%; border-collapse: collapse; margin: 6pt 0 10pt; font-size: 9.5pt; }
tr { break-inside: avoid; }
th { background: var(--soft); text-align: left; font-weight: 600; }
th, td { border: 1px solid var(--line); padding: 4pt 6pt; vertical-align: top; }
td code { white-space: pre-wrap; word-break: break-word; }
#содержание + ul { columns: 2; column-gap: 20pt; }
#содержание + ul ul { margin: 0; }

/* скриншоты */
img { max-width: 100%; height: auto; border-radius: 8px; border: 1px solid #d9d5e6; }
p:has(> img) { margin: 10pt 0 4pt; text-align: center; break-inside: avoid; break-after: avoid; }
table:has(img) { margin: 10pt 0 4pt; break-inside: avoid; break-after: avoid; }
table:has(img) td { border: none; padding: 0 4pt; width: 50%; vertical-align: top; text-align: center; }
table:has(img) img { width: 84%; }
table:has(img) img[src*="map"], table:has(img) img[src*="menu"], table:has(img) img[src*="gm-sees"], table:has(img) img[src*="player-sees"], table:has(img) img[src*="monster-"] { width: 100%; }
p > em:only-child { display: block; margin: 0 auto 12pt; max-width: 88%; text-align: center; font-size: 9pt; color: #6a6580; }
`;

const md = readFileSync(join(ROOT, "README.md"), "utf8");
const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<base href="${pathToFileURL(ROOT).href}">
<title>Автоброски 5e — руководство</title><style>${css}</style></head>
<body>${marked.parse(md)}</body></html>`;
const tmp = join(tmpdir(), `autoroll-readme-${process.pid}.html`);
writeFileSync(tmp, html);

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(tmp).href, { waitUntil: "load" });
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))));
  const broken = await page.evaluate(() => [...document.images].filter((i) => !i.naturalWidth).map((i) => i.getAttribute("src")));
  if (broken.length) throw new Error(`Не загрузились картинки: ${broken.join(", ")}`);
  await page.pdf({
    path: join(ROOT, "README.pdf"),
    format: "A4",
    printBackground: true,
    margin: { top: "16mm", bottom: "18mm", left: "15mm", right: "15mm" },
    displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    footerTemplate:
      '<div style="width:100%;text-align:center;font:8px -apple-system,Helvetica,sans-serif;color:#888;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
  });
  console.log("README.pdf готов");
} finally {
  await browser.close();
  rmSync(tmp, { force: true });
}
