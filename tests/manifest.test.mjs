// Owlbear отклоняет манифест, если поля длиннее лимитов из документации:
// https://docs.owlbear.rodeo/extensions/reference/manifest
// Пути Owlbear не разрешает относительно манифеста, а приклеивает к домену (origin + path),
// поэтому на GitHub Pages они обязаны начинаться с /owlbear-autoroll/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const ROOT = new URL("../", import.meta.url);
const PREFIX = "/owlbear-autoroll/";
const m = JSON.parse(readFileSync(new URL("manifest.json", ROOT), "utf8"));

test("манифест укладывается в лимиты Owlbear", () => {
  assert.equal(m.manifest_version, 1);
  assert.ok(m.name && m.name.length <= 45, `name: ${m.name?.length} > 45`);
  assert.ok(m.description && m.description.length <= 128, `description: ${m.description?.length} > 128`);
  assert.equal(typeof m.version, "string");
  for (const k of ["title", "icon", "popover"]) assert.equal(typeof m.action[k], "string", `action.${k}`);
});

test("пути в манифесте идут от корня сайта и ведут на существующие файлы", () => {
  for (const [k, p] of Object.entries({ icon: m.icon, background_url: m.background_url, "action.icon": m.action.icon, "action.popover": m.action.popover })) {
    assert.ok(p.startsWith(PREFIX), `${k}: «${p}» должен начинаться с ${PREFIX}`);
    assert.ok(existsSync(new URL(p.slice(PREFIX.length), ROOT)), `${k}: нет файла ${p}`);
  }
});

test("все адреса файлов помечены текущей версией (браузер не смешивает версии из кэша)", async () => {
  const { FILES, stamp } = await import("../scripts/release.mjs");
  for (const f of FILES) {
    const text = readFileSync(new URL(f, ROOT), "utf8");
    assert.equal(stamp(text, m.version), text, `${f}: есть ссылка без ?v=${m.version} — запустите npm run release`);
  }
});
