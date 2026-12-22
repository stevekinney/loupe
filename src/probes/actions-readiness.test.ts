import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright";
import { probes as controls } from "./categories/controls";
import { probes as focus } from "./categories/focus";

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); });
afterAll(async () => { await browser.close(); });

async function measure(id: string, html: string) {
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    const probe = [...controls, ...focus].find(candidate => candidate.id === id)!;
    return await probe.run({ page, scope: page.locator("body"), mode: "page" });
  } finally { await page.close(); }
}

test("UI-060 distinguishes choices from destructive actions without assuming a filter is disposable", async () => {
  const row = (button: string) => `<div style="display:flex">${button}<button>Keep</button></div>`;
  for (const choice of [
    '<button role="radio" aria-checked="true">Delete after</button>',
    '<button role="option" aria-selected="false">Remove after a week</button>',
  ]) expect((await measure("UI-060", row(choice))).status).toBe("not-applicable");
  for (const action of [
    '<button aria-label="Remove filter: Saved billing query">×</button>',
    '<button>Permanently delete</button>',
    '<button>Edit or remove project</button>',
    '<button aria-label="Remove step 1">×</button>',
    '<button aria-labelledby="name"><svg aria-hidden="true"></svg></button><span id="name">Delete item</span>',
    '<button title="Delete item"><svg></svg></button>',
    '<button><span><span>Memory forget</span><span>Delete a memory record you stored</span></span></button>',
  ]) expect((await measure("UI-060", row(action))).status, action).toBe("fail");
});

test("UI-169 identifies the clipped element and ancestor without exposing their text", async () => {
  const result = await measure("UI-169", `<div id="wrapper" class="clip" style="overflow:hidden;width:100px;height:40px"><a id="agent" class="agent-name" href="#" style="display:block;width:100%;height:100%;outline:2px solid">Private agent name</a></div>`);
  expect(result.status).toBe("fail");
  if (result.status !== "fail") throw new Error("Expected clipped focus ring");
  expect(result.findings[0]!.element).toBe("a#agent.agent-name in div#wrapper.clip");
  expect(JSON.stringify(result)).not.toContain("Private agent name");
});
