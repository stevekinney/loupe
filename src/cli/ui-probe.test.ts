import { expect, test } from "bun:test";
import { join } from "node:path";
import { repositoryRoot } from "../generate/generate";
import { allProbes } from "../probes/all";

const script = join(
  repositoryRoot,
  "plugins",
  "loupe",
  "scripts",
  "ui-probe.mjs",
);

test("the committed ui-probe.mjs runs on Node and lists every probe (run `bun run compile` when this fails)", () => {
  const result = Bun.spawnSync(["node", script, "--list"]);
  expect(result.exitCode).toBe(0);
  const listed = result.stdout
    .toString()
    .trim()
    .split("\n")
    .map((line) => line.split("\t")[0]);
  expect(listed).toEqual(allProbes.map((probe) => probe.id));
});

test("standalone probes report the failing accordion sibling even when another passes", () => {
  const html = `<style>input {display:block}</style>
    <details name="group"><summary>General</summary><form><input><input></form></details>
    <details name="group" ontoggle="if(this.open)setTimeout(() => this.querySelector('details').hidden=false, 180)"><summary>Advanced</summary>
      <details hidden><summary>Output</summary><form><input><input style="margin-left:20px"></form></details></details>`;
  const result = Bun.spawnSync(["node", script, "--url", "data:text/html," + encodeURIComponent(html), "--rules", "UI-013", "--json"]);
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout.toString())).toEqual([
    expect.objectContaining({ id: "UI-013", status: "fail", detail: expect.stringContaining("Advanced / Output") }),
  ]);
});

test("a disclosure can reveal a sibling panel without aria-controls", () => {
  const html = `<h2><button aria-expanded="false" onclick="this.setAttribute('aria-expanded','true');this.parentElement.nextElementSibling.hidden=false">More</button></h2>
    <section hidden><form style="display:grid"><input><input></form></section>`;
  const result = Bun.spawnSync(["node", script, "--url", "data:text/html," + encodeURIComponent(html), "--rules", "UI-013", "--json"]);
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout.toString())[0].status).toBe("pass");
}, 10_000);

test("standalone discovery includes disclosures mounted after the initial paint", () => {
  const html = `<main>Audio</main><script>setTimeout(() => {
    document.querySelector("main").innerHTML = '<details><summary>Output</summary><form style="display:grid"><input><input style="margin-left:20px"></form></details>';
  }, 180)</script>`;
  const result = Bun.spawnSync(["node", script, "--url", "data:text/html," + encodeURIComponent(html), "--rules", "UI-013", "--json"]);
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout.toString())[0].detail).toContain("Output");
});

test("an accordion may insert the panel before the next visible heading", () => {
  const html = `<h2><button aria-expanded="false" onclick="this.setAttribute('aria-expanded','true');this.parentElement.after(document.querySelector('template').content.cloneNode(true))">More</button></h2>
    <h2>Following topic</h2><template><section><form style="display:grid"><input><input></form></section></template>`;
  const result = Bun.spawnSync(["node", script, "--url", "data:text/html," + encodeURIComponent(html), "--rules", "UI-013", "--json"]);
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout.toString())[0].status).toBe("pass");
}, 10_000);
