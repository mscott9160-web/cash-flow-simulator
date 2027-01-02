import { expect, test, type Page } from "@playwright/test";
import type { Optimization, Override, SavedItem } from "../../src/api";
import { item, mockPlan } from "./mockPlan";
import { plan, TODAY } from "./plans";

type Move = Optimization["moves"][number];
const APPLY = "Apply this change →";
const NOT_ADVICE = "An estimate from your plan, not financial advice.";
const ONLY_HERE =
  "This only changes your plan here. It does not move a real payment or ask the company for a new date.";
const REASON =
  "You told us Insurance can be paid on any working day that month. If that is wrong, edit the bill.";
const HELPS = "This change helps, but some days would still be below $0.";
const CHECK =
  "Things to checkAre the amounts and dates of your bills right?Is all your income in the plan?Can a bill be paid on another day? If the company agrees, edit the bill to say so.Review billsReview income";
const movable = { flexibility: "FLEXIBLE" } as const;
const insurance = item("bill", 1, "Insurance", movable);
const dentist = item("bill", 2, "Dentist", movable);
const rent = item("bill", 3, "Rent", { ...movable, amount: "700" });
const pay = [item("income", 1, "Pay")];
const move = (
  bill: SavedItem,
  original_date: string,
  new_date: string,
  after_min_balance: string,
  after_negative_days: number,
): Move => ({
  item_id: bill.item_id,
  bill_name: bill.name,
  original_date,
  new_date,
  after_min_balance,
  after_negative_days,
});
const override = (id: number, bill: SavedItem): Override => ({
  id,
  item_id: bill.item_id,
  bill_name: bill.name,
  occurrence_date: "2026-12-18",
  new_date: "2026-12-22",
  created_at: "2026-12-16T12:00:00Z",
});

// The examples in the spec. Today is December 16 and the balance is $300.
const short = plan(TODAY, 300, [
  ["2026-12-18", -400],
  ["2026-12-22", 900],
]);
const shorter = plan(TODAY, 300, [
  ["2026-12-17", -350],
  ["2026-12-18", -400],
  ["2026-12-22", 900],
]);
const rentShort = plan(TODAY, 300, [
  ["2026-12-28", -700],
  ["2027-01-04", 900],
]);
const clear = plan(TODAY, 300, [["2026-12-22", 900]]);
const insuranceMove = move(insurance, "2026-12-18", "2026-12-22", "300", 0);
const firstOfTwo = [
  move(insurance, "2026-12-18", "2026-12-22", "-50", 5),
  move(dentist, "2026-12-17", "2026-12-22", "300", 0),
];

const panel = (page: Page) => page.getByRole("complementary");
const heading = (page: Page) => panel(page).getByRole("heading", { level: 2 });
// Both are beside the suggestion, and at the top of every page.
const apply = (page: Page) => panel(page).getByRole("button", { name: "Apply this change" });
const topApply = (page: Page) =>
  page.locator(".heading-actions").getByRole("button", { name: "Apply this change" });
const undo = (page: Page) => panel(page).getByRole("button", { name: "Undo change" });
const compare = (low: [string, string], days: [number, number]) =>
  `Lowest balanceNow: ${low[0]}With this change: ${low[1]}` +
  `Days below $0Now: ${days[0]}With this change: ${days[1]}`;

test("every state uses the exact words, and only a move can be applied", async ({ page }) => {
  test.slow();
  const bills = [insurance, dentist, rent];
  async function expectPanel(
    days: ReturnType<typeof plan>,
    rest: Parameters<typeof mockPlan>[2],
    lines: string[],
    canApply = false,
  ) {
    await mockPlan(page, days, rest);
    // Every state ends with the same note.
    await expect(panel(page)).toHaveText(["↗Suggested change", ...lines, NOT_ADVICE].join(""));
    for (const button of [apply(page), topApply(page)])
      await expect(button).toHaveCount(canApply ? 1 : 0);
    await expect(
      page.getByText(/No schedule change needed|Every move at once|hypothetical/i),
    ).toHaveCount(0);
  }

  const last = plan("2026-09-17", 300, []);
  await expectPanel(last, { bills }, [
    "Update your balance",
    "Your plan ended on Dec 15. Update your balance to see what is ahead.",
  ]);
  await expectPanel(plan(TODAY, 300, []), {}, [
    "Nothing to check yet",
    "Add your income and bills to see what is ahead.",
  ]);
  await expectPanel(clear, { incomes: pay }, [
    "No days below $0",
    "Your plan stays at or above $0 through Mar 15.",
  ]);
  await expectPanel(clear, { incomes: pay, cushion: "300" }, [
    "No days below $0",
    "Your plan stays at or above $0 through Mar 15.",
  ]);
  await expectPanel(clear, { incomes: pay, cushion: "300.01" }, [
    "No days below $0",
    "Your plan stays at or above $0 through Mar 15, but it goes below your $300.01 cushion. We only suggest changes for days below $0.",
  ]);
  const old = plan("2026-12-10", 300, [
    ["2026-12-11", -400],
    ["2026-12-14", 900],
  ]);
  await expectPanel(
    old,
    { bills, moves: [move(insurance, "2026-12-11", "2026-12-14", "300", 0)] },
    [
      "Update your balance",
      "The change we found uses a date that has passed. Update your balance to see a new one.",
    ],
  );
  await expectPanel(
    short,
    { bills, moves: [insuranceMove] },
    [
      "Move Insurance from Dec 18 to Dec 22",
      "With this change, no days would be below $0.",
      compare(["-$100", "$300"], [4, 0]),
      REASON,
      ONLY_HERE,
      APPLY,
    ],
    true,
  );
  await expectPanel(
    shorter,
    { bills, moves: firstOfTwo },
    [
      "Move Insurance from Dec 18 to Dec 22",
      `${HELPS} After you apply it, we will look for another.`,
      compare(["-$450", "-$50"], [5, 5]),
      REASON,
      ONLY_HERE,
      APPLY,
    ],
    true,
  );
  const window = { ...rent, flexibility: "WINDOW", window_start: 15, window_end: 31 } as const;
  await expectPanel(
    rentShort,
    { bills: [window], moves: [move(rent, "2026-12-28", "2026-12-31", "-400", 4)] },
    [
      "Move Rent from Dec 28 to Dec 31",
      `${HELPS} We did not find another date change that helps.`,
      compare(["-$400", "-$400"], [7, 4]),
      "You told us Rent can be paid between the 15th and 31st. If that is wrong, edit the bill.",
      ONLY_HERE,
      APPLY,
      CHECK,
    ],
    true,
  );
  await expectPanel(rentShort, { bills: [{ ...rent, flexibility: "FIXED" }] }, [
    "Your plan goes below $0 on Dec 28",
    "None of your active bills are marked as able to move, so we have no date change to suggest.",
    CHECK,
  ]);
  await expectPanel(
    plan(TODAY, 300, [
      ["2026-12-31", -700],
      ["2027-01-04", 900],
    ]),
    { bills: [rent] },
    ["Your plan goes below $0 on Dec 31", "We did not find a bill date change that helps.", CHECK],
  );

  // The two buttons open the lists, and the keyboard goes with them.
  for (const [button, view] of [
    ["Review bills", "Bills"],
    ["Review income", "Income"],
  ]) {
    await page.getByRole("button", { name: "Projection", exact: true }).click();
    await page.getByRole("button", { name: button }).press("Enter");
    await expect(page.getByRole("heading", { name: view, level: 1 })).toBeFocused();
  }
});

test("an old balance is named beside a move", async ({ page }) => {
  const days = plan("2026-12-10", 300, [
    ["2026-12-18", -400],
    ["2026-12-22", 900],
  ]);
  await mockPlan(page, days, { bills: [insurance], moves: [insuranceMove] });
  await expect(panel(page)).toContainText(
    "no days would be below $0.Based on your Dec 10 balance.Lowest balance",
  );
});

test("a move finds its bill by number, not by name", async ({ page }) => {
  const other = { ...insurance, item_id: 8, flexibility: "WINDOW", window_start: 5, window_end: 9 };
  const { answers, sent } = await mockPlan(page, short, {
    bills: [other as SavedItem, insurance],
    moves: [insuranceMove],
  });
  await expect(panel(page)).toContainText(REASON);
  await apply(page).click();
  await expect.poll(() => sent).toHaveLength(1);
  expect(sent[0]).toEqual({
    method: "POST",
    path: "/overrides",
    body: { item_id: 1, occurrence_date: "2026-12-18", new_date: "2026-12-22" },
  });

  answers.bills = [other as SavedItem];
  await page.reload();
  await expect(panel(page)).toHaveText(
    "↗Suggested changeMove Insurance from Dec 18 to Dec 22This bill is no longer in your plan. Refresh to see a new suggestion." +
      NOT_ADVICE,
  );
  await expect(apply(page)).toHaveCount(0);
});

test("applying and undoing two moves works from the keyboard and says what comes next", async ({
  page,
}) => {
  const bills = [insurance, dentist];
  const { answers, sent } = await mockPlan(page, shorter, { bills, moves: firstOfTwo });
  const announced = page.locator(".sr-only[role=status]");
  const notice = page.locator(".recommendation-applied");
  await expect(undo(page)).toHaveCount(0);

  // Another move is left, so Apply stays and the new heading is announced.
  answers.overrides = [override(1, insurance)];
  answers.moves = [firstOfTwo[1]];
  await apply(page).press("Enter");
  await expect(announced).toHaveText("Move Dentist from Dec 17 to Dec 22");
  await expect(apply(page)).toBeFocused();
  await expect(undo(page)).toBeVisible();
  await expect(notice).toContainText("Change applied to your plan for Insurance.");

  // Nothing is left to apply, so the keyboard moves to the heading, which is read out once.
  answers.days = clear;
  answers.overrides = [override(1, insurance), override(2, dentist)];
  answers.moves = [];
  await apply(page).press("Enter");
  await expect(heading(page)).toHaveText("No days below $0");
  await expect(heading(page)).toBeFocused();
  await expect(announced).toBeEmpty();
  await expect(notice).toContainText("Change applied to your plan for Dentist.");

  // Undo takes back the latest move first.
  answers.days = shorter;
  answers.overrides = [override(1, insurance)];
  answers.moves = [firstOfTwo[1]];
  await undo(page).press("Enter");
  await expect(undo(page)).toBeFocused();
  await expect(announced).toHaveText("Move Dentist from Dec 17 to Dec 22");
  await expect(notice).toContainText("Change applied to your plan for Insurance.");
  answers.overrides = [];
  answers.moves = firstOfTwo;
  await undo(page).press("Enter");
  await expect(heading(page)).toBeFocused();
  await expect(notice).toHaveCount(0);
  expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
    "POST /overrides",
    "POST /overrides",
    "DELETE /overrides/2",
    "DELETE /overrides/1",
  ]);

  // From another page the heading is not there, so the keyboard goes to the top and the heading is announced.
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  answers.days = clear;
  answers.moves = [];
  await topApply(page).press("Enter");
  await expect(page.getByRole("heading", { name: "Bills", level: 1 })).toBeFocused();
  await expect(announced).toHaveText("No days below $0");
  answers.days = shorter;
  answers.moves = firstOfTwo;
  await page.reload();

  // A failure keeps the plan and the keyboard where they were.
  await page.route("**/overrides", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 500, json: { detail: "Synthetic failure" } })
      : route.fallback(),
  );
  await apply(page).press("Enter");
  await expect(page.locator(".error-notice")).toContainText("Synthetic failure");
  await expect(apply(page)).toBeFocused();
  await expect(announced).toBeEmpty();
});
