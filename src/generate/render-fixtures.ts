import { type Defect, tierLabels } from "../catalog/types";

export type Specimen = {
  id: string;
  defect: { style: string; html: string };
  fixed: { style: string; html: string };
};

const escapeHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");

function stage(
  id: string,
  variant: "defect" | "fixed",
  specimen: Specimen["defect"],
): string {
  const style = specimen.style ? ` style="${escapeHtml(specimen.style)}"` : "";
  return `<div class="ux-st" data-defect-id="${id}" data-variant="${variant}"${style}>${specimen.html}</div>`;
}

/**
 * One page holding every catalog specimen as a planted defect beside its fixed control. Each stage carries
 * `data-defect-id` and `data-variant` so a check can be scoped to one specimen and must fail on the defect and pass on the fix.
 */
export function renderFixturePage(
  defects: Defect[],
  specimens: Specimen[],
): string {
  const byId = new Map(specimens.map((specimen) => [specimen.id, specimen]));
  const sections = defects.map((defect) => {
    const specimen = byId.get(defect.id);
    if (!specimen) throw new Error(`No specimen for ${defect.id}`);
    return [
      `<section class="ux-card" id="${defect.id}" data-category="${defect.category}" data-tier="${defect.detection.tier}">`,
      `<header class="ux-card-h"><span class="ux-id">${defect.id}</span><h3>${escapeHtml(defect.title)}</h3><span class="ux-id">${tierLabels[defect.detection.tier]}</span></header>`,
      `<div class="ux-pair">${stage(defect.id, "defect", specimen.defect)}${stage(defect.id, "fixed", specimen.fixed)}</div>`,
      "</section>",
    ].join("\n");
  });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Loupe specimens</title>
<link rel="stylesheet" href="specimens.css">
</head>
<body>
<main class="cat-wrap" id="specimens">
<h1 class="cat-title">Loupe specimens</h1>
<p class="cat-lede">Every catalog defect as a planted defect (left) beside its fixed control (right). A check scoped to one stage must flag the defect and pass the fix.</p>
<div class="cat-grid">
${sections.join("\n")}
</div>
</main>
<script src="specimen-behavior.js"></script>
</body>
</html>
`;
}
