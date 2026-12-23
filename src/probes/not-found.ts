import type { Page } from "playwright";

/** Inspect the loaded error page itself, including after a scripted interaction. */
export async function missingPageProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const content = document.querySelector<HTMLElement>("main, [role=main]") ?? document.body;
    const visible = (element: Element) =>
      element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      element.getClientRects().length > 0;
    const heading = [...content.querySelectorAll<HTMLElement>("h1, h2, h3, [role=heading]")]
      .some((element) => visible(element) && element.innerText.trim());
    const explanation: string[] = [];
    const text = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    for (let node = text.nextNode(); node; node = text.nextNode()) {
      const parent = node.parentElement;
      if (!parent || parent.closest(
        "nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo], a, button, form, script, style, h1, h2, h3, [role=heading]",
      )) continue;
      if (visible(parent) && node.textContent?.trim()) explanation.push(node.textContent.trim());
    }
    const words = explanation.join(" ").split(/\s+/).filter(Boolean).length;
    const isHome = (anchor: HTMLAnchorElement) => {
      const url = URL.parse(anchor.href);
      return visible(anchor) && url?.origin === location.origin &&
        (url.pathname === "/" || /\b(home|homepage|back to (the )?(site|start))\b/i.test(anchor.innerText));
    };
    const homes = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].filter(isHome);
    const homePaths = new Set(homes.map((anchor) => URL.parse(anchor.href)?.pathname));
    const search = [...document.querySelectorAll(
      'input[type=search], input[name=q], input[name=search], input[name=query], [role=searchbox], [role=search] input, search input',
    )].some(field => visible(field) && !field.closest('[inert], [aria-disabled=true]') &&
      !field.matches(':disabled, [readonly], input[type=hidden]') &&
      field.matches('input:is([type=search], [type=text], :not([type])), textarea, [contenteditable=true]'));
    // A product with no search can still offer a second place to go, in the page's own words rather than its frame.
    const elsewhere = [...content.querySelectorAll<HTMLAnchorElement>("a[href]")].some((anchor) => {
      const url = URL.parse(anchor.href);
      return visible(anchor) && !!anchor.innerText.trim() && url?.origin === location.origin &&
        !homePaths.has(url.pathname) && url.pathname !== "/" && url.pathname !== location.pathname &&
        !anchor.closest("nav, header, footer, aside, [inert], [role=navigation], [role=banner], [role=contentinfo]");
    });
    const problems: string[] = [];
    if (!heading) problems.push("no visible heading on the 404 page");
    if (words < 6) problems.push(`only ${words} word(s) of explanation in the main content beside the heading, outside links and navigation (need >= 6, a sentence)`);
    if (!homes.length) problems.push("no visible link to the home page");
    if (!search && !elsewhere) problems.push("no visible, enabled search field, and no other place to go in the main content");
    return problems;
  });
}
