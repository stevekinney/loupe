import { describe, expect, test } from "bun:test";
import { categories, defects } from "./load";

describe("catalog", () => {
  test("every defect has a unique, well-formed ID", () => {
    const ids = defects.map((defect) => defect.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^UI-\d{3}$/);
  });

  test("every defect belongs to a known category, and every category has defects", () => {
    const keys = new Set(categories.map((category) => category.key));
    for (const defect of defects) expect(keys.has(defect.category)).toBe(true);
    for (const key of keys)
      expect(defects.some((defect) => defect.category === key)).toBe(true);
  });

  test("judgment checks ask a question; every other check states a pass condition", () => {
    for (const { id, detection } of defects) {
      if (detection.tier === "judgment") {
        expect({ id, question: detection.question }).toEqual({
          id,
          question: expect.stringMatching(/\?$/),
        });
      } else {
        expect({ id, threshold: detection.threshold }).toEqual({
          id,
          threshold: expect.any(String),
        });
      }
    }
  });
});
