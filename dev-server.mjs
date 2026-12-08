// Мини-сервер для локальной проверки «Автобросков»: node dev-server.mjs → http://localhost:5173/manifest.json
// Отдаёт файлы с заголовком CORS, без которого Owlbear не сможет прочитать манифест.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PORT = Number(process.env.PORT) || 5173;
// Пути в manifest.json начинаются с префикса репозитория на GitHub Pages — локально его срезаем.
const PREFIX = "/owlbear-autoroll";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };

createServer(async (req, res) => {
  let pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (pathname === PREFIX || pathname.startsWith(`${PREFIX}/`)) pathname = pathname.slice(PREFIX.length) || "/";
  const path = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  const file = join(ROOT, path.endsWith("/") ? path + "index.html" : path);
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  if (req.method === "OPTIONS") return res.end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(PORT, () => console.log(`Автоброски: http://localhost:${PORT}/manifest.json`));
