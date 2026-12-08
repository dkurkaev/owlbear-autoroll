// Owlbear отклоняет манифест, если поля длиннее лимитов из документации:
// https://docs.owlbear.rodeo/extensions/reference/manifest
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const m = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));

test("манифест укладывается в лимиты Owlbear", () => {
  assert.equal(m.manifest_version, 1);
  assert.ok(m.name && m.name.length <= 45, `name: ${m.name?.length} > 45`);
  assert.ok(m.description && m.description.length <= 128, `description: ${m.description?.length} > 128`);
  for (const k of ["version", "icon", "background_url"]) assert.equal(typeof m[k], "string", k);
  for (const k of ["title", "icon", "popover"]) assert.equal(typeof m.action[k], "string", `action.${k}`);
});
