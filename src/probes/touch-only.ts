/**
 * Rules whose defect exists only on a touch device, because what they measure is styled under
 * `@media (pointer: coarse)` or `(hover: none)`. In a page without a coarse pointer they return `not-applicable`.
 * The report says once when a record has no touch cell, so these rules were not exercised.
 */
export const touchOnlyRules = ["UI-125"];

/** The text a touch-only probe gives when the page has no coarse pointer. */
export const noTouchReason =
  "This defect exists only on touch devices and this page has no coarse pointer. Capture it at a phone width (--touch-below) or pass --touch to ui-probe.";
