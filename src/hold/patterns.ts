/**
 * Which files render interface. The hold compares files, not tool calls, so this list is what decides whether a
 * change is the kind a reviewer should have seen. Tests, stories, fixtures and generated files are left out.
 */

export type Patterns = { include: string[]; exclude: string[] };

export const defaultPatterns: Patterns = {
  include: ["**/*.{svelte,vue,astro,tsx,jsx,html,htm,css,scss,sass,less,styl,pcss,postcss}"],
  exclude: [
    "**/*.{test,spec,stories,story,e2e}.*",
    "**/{__tests__,__mocks__,__snapshots__,__fixtures__,fixtures,test,tests,e2e,stories,storybook-static,playwright-report,coverage}/**",
    "**/{node_modules,dist,build,out,target,vendor,generated,__generated__,.svelte-kit,.next,.nuxt,.astro,.output,.turbo,.vercel,.cache}/**",
    "**/*.min.{css,js}",
    "**/*.generated.*",
  ],
};

const escape = (text: string) => text.replace(/[.+^$()|[\]\\]/g, "\\$&");

/**
 * A glob as an anchored expression. `**` spans any number of folders, including none; `*` stops at a slash; `?`
 * is one character; `{a,b}` is either. Paths use forward slashes and no leading `./`.
 */
export function globToRegExp(glob: string): RegExp {
  let source = "";
  let index = 0;
  let depth = 0;
  while (index < glob.length) {
    const character = glob[index]!;
    if (character === "*" && glob[index + 1] === "*") {
      // `**/` may match nothing, so `**/a.css` also matches `a.css`; a trailing `**` takes the rest of the path.
      if (glob[index + 2] === "/") {
        source += "(?:.*/)?";
        index += 3;
      } else {
        source += ".*";
        index += 2;
      }
      continue;
    }
    if (character === "*") source += "[^/]*";
    else if (character === "?") source += "[^/]";
    else if (character === "{") {
      source += "(?:";
      depth += 1;
    } else if (character === "}" && depth > 0) {
      source += ")";
      depth -= 1;
    } else if (character === "," && depth > 0) source += "|";
    else source += escape(character);
    index += 1;
  }
  // An unclosed brace is closed here, so a mistyped pattern matches little instead of throwing.
  return new RegExp(`^${source}${")".repeat(depth)}$`);
}

/** True for a path that matches an include pattern and no exclude pattern. */
export function interfaceMatcher(patterns: Patterns = defaultPatterns): (path: string) => boolean {
  const include = patterns.include.map(globToRegExp);
  const exclude = patterns.exclude.map(globToRegExp);
  return (path) => {
    const normal = path.replaceAll("\\", "/").replace(/^\.\//, "");
    return include.some((pattern) => pattern.test(normal)) && !exclude.some((pattern) => pattern.test(normal));
  };
}
