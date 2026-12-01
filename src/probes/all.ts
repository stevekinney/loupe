// Every probe, in catalog order, for the compiled CLI. A test fails when a category file is missing here.
import { probes as a11y } from "./categories/a11y";
import { probes as alignment } from "./categories/alignment";
import { probes as async } from "./categories/async";
import { probes as color } from "./categories/color";
import { probes as controls } from "./categories/controls";
import { probes as copy } from "./categories/copy";
import { probes as data } from "./categories/data";
import { probes as display } from "./categories/display";
import { probes as feedback } from "./categories/feedback";
import { probes as focus } from "./categories/focus";
import { probes as formmech } from "./categories/formmech";
import { probes as forms } from "./categories/forms";
import { probes as i18n } from "./categories/i18n";
import { probes as layers } from "./categories/layers";
import { probes as media } from "./categories/media";
import { probes as modals } from "./categories/modals";
import { probes as navigation } from "./categories/navigation";
import { probes as overflow } from "./categories/overflow";
import { probes as patterns } from "./categories/patterns";
import { probes as prompts } from "./categories/prompts";
import { probes as rich } from "./categories/rich";
import { probes as search } from "./categories/search";
import { probes as touch } from "./categories/touch";
import { probes as type } from "./categories/type";
import { probes as values } from "./categories/values";
import type { Probe } from "./types";

export const allProbes: Probe[] = [
  ...a11y,
  ...alignment,
  ...async,
  ...color,
  ...controls,
  ...copy,
  ...data,
  ...display,
  ...feedback,
  ...focus,
  ...formmech,
  ...forms,
  ...i18n,
  ...layers,
  ...media,
  ...modals,
  ...navigation,
  ...overflow,
  ...patterns,
  ...prompts,
  ...rich,
  ...search,
  ...touch,
  ...type,
  ...values,
].sort((a, b) => a.id.localeCompare(b.id));
