import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { openTab, openUiPlan, TABS } from "./uiPlan";

/*
 * Runs axe on each main tab, in the light and dark themes, against WCAG 2.2 level A and AA.
 * A known issue is left out only for the rule and the parts it names, so the same rule still
 * guards everything else. When the polish item that fixes it lands, remove its entry here.
 */
const WCAG_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const KNOWN_ISSUES: { rule: string; target: string; fixedBy: string }[] = [
  {
    // WCAG 2.5.3 Label in Name. Each row of the day list shows "16 Dec" first, but its accessible
    // name starts "Wednesday, December 16", so the words a voice-control user sees do not open it.
    // Fixed by the polish item "grouped quiet days in the list" (DECISIONS.md), which redoes these rows.
    rule: "label-content-name-mismatch",
    target: ".day-row.day-button",
    fixedBy: "Polish: grouped quiet days in the list",
  },
];

for (const theme of ["light", "dark"])
  for (const tab of TABS)
    test(`${tab} has no WCAG 2.2 AA issues in the ${theme} theme`, async ({ page }) => {
      await openUiPlan(page, theme);
      await openTab(page, tab);
      const results = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
      const found = results.violations.flatMap((violation) => {
        const targets = violation.nodes
          .map((node) => node.target.join(" "))
          .filter(
            (target) =>
              !KNOWN_ISSUES.some(
                (known) => known.rule === violation.id && target.startsWith(known.target),
              ),
          );
        return targets.length
          ? [{ rule: violation.id, impact: violation.impact, help: violation.help, targets }]
          : [];
      });
      expect(found).toEqual([]);
    });
