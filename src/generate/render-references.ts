import { type Category, type Defect, tierLabels } from '../catalog/types';

export type ReferenceCard = {
  /** File name inside the skill's `references/` folder. */
  fileName: string;
  category: Category;
  markdown: string;
};

export type RulesIndexEntry = {
  id: string;
  title: string;
  category: string;
  tier: Defect['detection']['tier'];
  card: string;
};

function renderDefect(defect: Defect): string {
  const { detection } = defect;
  const lines = [
    `### ${defect.id} ${defect.title}`,
    '',
    `- **Why it fails**: ${defect.why}`,
    `- **Fix**: ${defect.fix}`,
    `- **Check** (${tierLabels[detection.tier]}): ${detection.check}`,
  ];
  if (detection.tier === 'judgment') {
    lines.push(`- **Reviewer asks**: ${detection.question}`);
  } else {
    lines.push(`- **Passes when**: ${detection.threshold}`);
  }
  if (detection.alternatives.length > 0) {
    lines.push(`- **Also**: ${detection.alternatives.join('; ')}`);
  }
  return lines.join('\n');
}

/** One reference card per category, each listing that category's defects in catalog order. */
export function renderReferenceCards(categories: Category[], defects: Defect[]): ReferenceCard[] {
  return categories.map((category) => {
    const members = defects.filter((defect) => defect.category === category.key);
    const markdown = [
      `# ${category.name}`,
      '',
      `${category.summary} Each rule names the defect, the fix, and one check with its pass condition.`,
      '',
      members.map(renderDefect).join('\n\n'),
      '',
    ].join('\n');
    return { fileName: `${category.key}.md`, category, markdown };
  });
}

export function renderRulesIndex(cards: ReferenceCard[], defects: Defect[]): RulesIndexEntry[] {
  const cardFor = new Map(cards.map((card) => [card.category.key, `references/${card.fileName}`]));
  return defects.map((defect) => ({
    id: defect.id,
    title: defect.title,
    category: defect.category,
    tier: defect.detection.tier,
    card: cardFor.get(defect.category) ?? '',
  }));
}

/** The area table the skill's router uses to pick which cards to read. */
export function renderCardTable(cards: ReferenceCard[], defects: Defect[]): string {
  const rows = cards.map((card) => {
    const count = defects.filter((defect) => defect.category === card.category.key).length;
    return `| [${card.category.name}](references/${card.fileName}) | ${count} | ${card.category.summary} |`;
  });
  return ['| Card | Rules | Covers |', '| :-- | --: | :-- |', ...rows].join('\n');
}
