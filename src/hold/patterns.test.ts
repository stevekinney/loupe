import { describe, expect, test } from "bun:test";
import { defaultPatterns, globToRegExp, interfaceMatcher } from "./patterns";

const matches = (glob: string, path: string) => globToRegExp(glob).test(path);

describe("globToRegExp", () => {
  test("** matches zero folders at the start of a glob", () => {
    expect(matches("**/*.css", "app.css")).toBe(true);
    expect(matches("**/*.css", "src/styles/app.css")).toBe(true);
  });

  test("** matches zero folders in the middle of a glob", () => {
    expect(matches("src/**/page.svelte", "src/page.svelte")).toBe(true);
    expect(matches("src/**/page.svelte", "src/routes/patch/page.svelte")).toBe(true);
  });

  test("* stays inside one folder", () => {
    expect(matches("src/*.css", "src/app.css")).toBe(true);
    expect(matches("src/*.css", "src/styles/app.css")).toBe(false);
  });

  test("? stands for exactly one character", () => {
    expect(matches("page-?.svelte", "page-1.svelte")).toBe(true);
    expect(matches("page-?.svelte", "page-.svelte")).toBe(false);
    expect(matches("page-?.svelte", "page-12.svelte")).toBe(false);
  });

  test("braces match any one of the listed alternatives", () => {
    expect(matches("src/app.{css,scss}", "src/app.css")).toBe(true);
    expect(matches("src/app.{css,scss}", "src/app.scss")).toBe(true);
    expect(matches("src/app.{css,scss}", "src/app.less")).toBe(false);
  });

  test("the expression is anchored at both ends", () => {
    expect(matches("src/*.css", "packages/src/app.css")).toBe(false);
    expect(matches("src/*.css", "src/app.css.map")).toBe(false);
  });

  test("characters that mean something in a regular expression are ordinary in a glob", () => {
    expect(matches("*.css", "appxcss")).toBe(false);
    expect(matches("**/+page.svelte", "src/routes/+page.svelte")).toBe(true);
    expect(matches("**/+page.svelte", "src/routes/ppage.svelte")).toBe(false);
    expect(matches("src/(app)/*.svelte", "src/(app)/patch.svelte")).toBe(true);
    expect(matches("src/(app)/*.svelte", "src/app/patch.svelte")).toBe(false);
  });
});

describe("interfaceMatcher with the default patterns", () => {
  const isInterfaceFile = interfaceMatcher();

  test.each([
    "App.svelte",
    "index.html",
    "app.css",
    "src/lib/components/patch-editor.svelte",
    "src/components/PatchEditor.tsx",
    "src/components/PatchEditor.jsx",
    "src/components/PatchEditor.vue",
    "src/pages/index.astro",
    "public/help/about.htm",
    "src/styles/theme.scss",
    "src/styles/theme.sass",
    "src/styles/theme.less",
    "src/styles/theme.styl",
    "src/styles/theme.pcss",
    "src/styles/theme.postcss",
    "src/routes/patch/+page.svelte",
    "src/routes/(app)/[slug]/+page.svelte",
  ])("accepts %s", (path) => {
    expect(isInterfaceFile(path)).toBe(true);
  });

  test.each([
    "src/components/patch-editor.test.tsx",
    "src/components/patch-editor.spec.tsx",
    "src/components/patch-editor.stories.svelte",
    "src/components/patch-editor.story.vue",
    "src/routes/patch/page.e2e.html",
    "__tests__/patch-editor.svelte",
    "src/__mocks__/patch-editor.tsx",
    "src/__snapshots__/patch-editor.html",
    "src/__fixtures__/page.html",
    "fixtures/page.html",
    "src/fixtures/page.html",
    "test/page.html",
    "tests/pages/page.html",
    "e2e/page.html",
    "src/stories/patch-editor.svelte",
    "storybook-static/index.html",
    "playwright-report/index.html",
    "coverage/lcov-report/index.html",
    "node_modules/demo-kit/button.svelte",
    "packages/demo-app/dist/index.html",
    "build/index.html",
    "out/index.html",
    "target/doc/index.html",
    "vendor/demo-kit/kit.css",
    "src/generated/icons.tsx",
    "src/__generated__/icons.tsx",
    ".svelte-kit/output/page.html",
    ".next/server/page.html",
    ".nuxt/page.vue",
    ".astro/page.astro",
    ".output/public/index.html",
    ".turbo/cache/page.html",
    ".vercel/output/index.html",
    ".cache/page.html",
    "static/theme.min.css",
    "widget.min.js",
    "src/icons.generated.tsx",
    "src/lib/patch.ts",
    "src/routes/patch/+page.server.ts",
    "scripts/release.js",
    "README.md",
  ])("rejects %s", (path) => {
    expect(isInterfaceFile(path)).toBe(false);
  });

  test("uses the exported default patterns when none are given", () => {
    const explicit = interfaceMatcher(defaultPatterns);
    expect(explicit("src/routes/patch/+page.svelte")).toBe(true);
    expect(explicit("src/lib/patch.ts")).toBe(false);
  });
});

describe("interfaceMatcher with custom patterns", () => {
  const isInterfaceFile = interfaceMatcher({
    include: ["views/**/*.ts"],
    exclude: ["views/**/private/**"],
  });

  test("the custom includes replace the default ones", () => {
    expect(isInterfaceFile("views/patch.ts")).toBe(true);
    expect(isInterfaceFile("views/patch/editor.ts")).toBe(true);
    expect(isInterfaceFile("src/routes/patch/+page.svelte")).toBe(false);
  });

  test("the custom excludes replace the default ones", () => {
    expect(isInterfaceFile("views/patch.test.ts")).toBe(true);
    expect(isInterfaceFile("views/private/patch.ts")).toBe(false);
  });
});
