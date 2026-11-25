import { expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildOperationsDocument } from "../../web/src/operations-document.js";
import { REPO_ROOT } from "../src/config.js";

const read = (name: string) => fs.readFileSync(path.join(REPO_ROOT, "src/web", name), "utf8");

it("bundles the original templates, styles and interactions without another HTML URL", () => {
  const css = read("mt.css"), tokens = read("tokens.css");
  const html = buildOperationsDocument({ template: read("pages.html"), css, tokens, script: read("mt.js"), route: "#/calendar", origin: "http://localhost:5173" });
  expect(html).toContain(tokens);
  expect(html).toContain(css.replace(/@import\s+["']\.\/tokens\.css["'];?/, ""));
  for (const name of ["vSystem", "vCalendar", "vTraffic", "render", "platformRow"]) expect(html).toContain(`function ${name}(`);
  expect(html).toContain('window.__maitianRoute={hash:"#/calendar"}');
  expect(html).toContain("/api/operations/account-traffic");
  expect(html).not.toContain('src="/static/mt.js"');
  expect(html).not.toContain('href="/static/mt.css"');
  expect(html).not.toContain("/legacy");
  expect(html).not.toContain("完整视图");
});

it("retains the original dashboard charts, switching and image routes", () => {
  const html = buildOperationsDocument({ template: read("board.html"), css: read("mt.css"), tokens: read("tokens.css"), route: "", origin: "http://localhost:5173" });
  expect(html).toContain("function numsHTML(");
  expect(html).toContain("function barsHTML(");
  expect(html).toContain("/api/operations/overview");
  expect(html).toContain("/api/operations/cover?");
  expect(html.includes('class="ctabs"')).toBe(true);
});
