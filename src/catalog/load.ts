import categoriesJson from "./categories.json";
import defectsJson from "./defects.json";
import type { Category, Defect } from "./types";

export const categories: Category[] = categoriesJson;
export const defects: Defect[] = defectsJson as Defect[];
