import { expect, test } from "bun:test";
import { defects } from "../catalog/load";
import { allProbes } from "./all";
import { loadCategoryProbes } from "./registry";

test("the CLI's probe list includes every category file", async () => {
  const fromFiles = [...(await loadCategoryProbes()).values()]
    .flat()
    .map((probe) => probe.id)
    .sort();
  expect(allProbes.map((probe) => probe.id)).toEqual(fromFiles);
});

test("every rendered-measurement and scripted-interaction rule has exactly one probe", () => {
  const wanted = defects
    .filter(
      (defect) =>
        defect.detection.tier === "dom" || defect.detection.tier === "behavior",
    )
    .map((defect) => defect.id)
    .sort();
  expect(allProbes.map((probe) => probe.id)).toEqual(wanted);
});
