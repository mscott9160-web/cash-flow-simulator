import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { flushSync } from "react-dom";
import { EVERYDAY_SPENDING, type SetupPart } from "./answer";
import {
  createAccount,
  getPlanId,
  ServerError,
  type NewItem,
  type RecurrenceKind,
  type SavedItem,
} from "./api";
import { relativeDate } from "./dates";
import { AmountInput, DayFields, RecurrenceOptions } from "./fields";
import { isAmount, money, plainAmount } from "./money";
import { CANNOT_CHECK, saveFailure, saveNewItem } from "./saveOnce";
import { onePress } from "./secondPress";
import { SlowSaveNotice } from "./SlowSaveNotice";
import { daysProblem, daysToSave } from "./twiceAMonth";

const words = {
  1: {
    heading: "What is in your account now?",
    amount: "Balance",
    hint: "Use the number your bank app shows. If you are overdrawn, start with a minus sign.",
    date: "",
  },
  2: {
    heading: "When do you get paid next?",
    amount: "Amount you take home",
    hint: "If it already arrived today, enter the payday after this one. If the amount changes, use a usual amount.",
    date: "Next payday",
  },
  3: {
    heading: "What bills are coming up?",
    amount: "Amount",
    hint: "Think of rent, power, phone, internet, insurance, loans, and subscriptions. If a bill already came out today, enter its next date.",
    date: "Next due date",
  },
  4: {
    heading: "What do you spend in a usual week?",
    amount: "Everyday spending each week",
    hint: "Groceries, gas, eating out, and other things you pay for as you go. Leave out bills you already added. A rough number is fine.",
    date: "",
  },
};

type Step = keyof typeof words;
type Field = "name" | "amount" | "days" | "date";
type Form = ReturnType<typeof blankForm>;
const stepOf: Record<SetupPart, Step> = { Pay: 2, Bills: 3, [EVERYDAY_SPENDING]: 4 };

function blankForm(step: Step, isFirst = true) {
  return {
    name: step === 2 && isFirst ? "Paycheck" : "",
    amount: "",
    recurrence: (step === 2 ? "BIWEEKLY" : "MONTHLY") as RecurrenceKind,
    firstDay: "",
    secondDay: "",
    date: "",
  };
}

/** Asks for the balance, pay, bills, and everyday spending. Each step is saved before the next one opens. */
export function Setup({
  accountId,
  items,
  missing,
  onAccount,
  onPlanFound,
  onItem,
  onDone,
  shown = true,
}: {
  accountId: number | null;
  items: SavedItem[];
  missing: SetupPart[];
  onAccount: (id: number) => void;
  onPlanFound: (id: number) => void;
  onItem: (id: number, item: NewItem) => void;
  onDone: () => void;
  /** Setup stays while another page is open, but must not hold the slow save message then. */
  shown?: boolean;
}) {
  // Chosen once, so a step does not go away as soon as its first item is saved.
  const [steps] = useState<Step[]>(() => [
    ...(accountId ? [] : [1 as const]),
    ...missing.map((part) => stepOf[part]),
  ]);
  const [index, setIndex] = useState(0);
  const step = steps[index];
  const [form, setForm] = useState(() => blankForm(step));
  const [added, setAdded] = useState<{ id: number; name: string; amount: string }[]>([]);
  const [problem, setProblem] = useState<{ field: Field; text: string } | null>(null);
  const [failure, setFailure] = useState("");
  const [saving, setSaving] = useState<"" | "next" | "another">("");
  const [announcement, setAnnouncement] = useState("");
  const knownIds = useRef(items.map((item) => item.item_id));
  const tries = useRef<NewItem[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const formElement = useRef<HTMLFormElement>(null);

  useEffect(() => heading.current?.focus(), [index]);

  const isItem = step === 2 || step === 3;
  // Anything typed is saved or explained, never dropped.
  const typed =
    form.name.trim() !== blankForm(step, !added.length).name ||
    [form.amount, form.date, form.firstDay, form.secondDay].some((value) => value.trim());

  function change(change: Partial<Form>) {
    setForm({ ...form, ...change });
    setProblem(null);
  }

  function findProblem(): typeof problem {
    if (step === 1)
      return isAmount(form.amount)
        ? null
        : { field: "amount", text: "Enter a balance, such as 1200.50." };
    if (isItem && !form.name.trim()) return { field: "name", text: "Enter a name." };
    if (!isAmount(form.amount) || Number(plainAmount(form.amount)) <= 0)
      return { field: "amount", text: "Enter an amount above $0." };
    if (!isItem) return null;
    const days =
      form.recurrence === "SEMI_MONTHLY"
        ? daysProblem(Number(form.firstDay), Number(form.secondDay))
        : null;
    if (days) return { field: "days", text: days };
    if (!form.date) return { field: "date", text: "Choose a date." };
    return form.date < relativeDate(0)
      ? { field: "date", text: "Pick today or a later day." }
      : null;
  }

  function goOn() {
    if (index + 1 === steps.length) return onDone();
    setIndex(index + 1);
    setForm(blankForm(steps[index + 1]));
    setAdded([]);
    setProblem(null);
    setFailure("");
    setAnnouncement("");
  }

  async function save(then: "next" | "another") {
    setFailure("");
    setAnnouncement("");
    const found = findProblem();
    if (found) {
      flushSync(() => setProblem(found));
      formElement.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
      return;
    }
    const amount = plainAmount(form.amount);
    const name = isItem ? form.name.trim() : EVERYDAY_SPENDING;
    const kind = isItem ? form.recurrence : "WEEKLY";
    const item: NewItem = {
      kind: step === 2 ? "income" : "bill",
      name,
      amount,
      recurrence: {
        kind,
        anchor: isItem ? form.date : relativeDate(0),
        ...daysToSave(kind, Number(form.firstDay), Number(form.secondDay)),
      },
      ...(step === 2 ? {} : { flexibility: "FIXED" }),
    };
    setSaving(then);
    try {
      if (!accountId) {
        // An earlier try, or another device, may have made the plan. A second one would hide it.
        const planId = await getPlanId().catch(() => {
          throw new ServerError(CANNOT_CHECK, 0);
        });
        if (planId) return onPlanFound(planId);
        onAccount((await createAccount(amount, relativeDate(0))).id);
      } else {
        const keep = (id: number, name: string, amount: string) => {
          knownIds.current = [...knownIds.current, id];
          setAdded((all) => [...all, { id, name, amount }]);
        };
        const id = await saveNewItem(tries, accountId, knownIds.current, item, (found) => {
          keep(found.item_id, found.name, found.amount);
          onItem(found.item_id, found);
        });
        onItem(id, item);
        if (then === "another") {
          flushSync(() => {
            keep(id, name, amount);
            setForm(blankForm(step, false));
            setAnnouncement(`${name} added.`);
            setSaving("");
          });
          formElement.current?.querySelector("input")?.focus();
          return;
        }
        knownIds.current = [...knownIds.current, id];
      }
      setSaving("");
      goOn();
    } catch (error) {
      flushSync(() => {
        setFailure(saveFailure(error));
        setSaving("");
      });
      // The button was disabled while saving, which takes the keyboard away from it.
      if (document.activeElement === document.body)
        formElement.current?.querySelector<HTMLElement>(`[data-save=${then}]`)?.focus();
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isItem && !typed) goOn();
    else void save("next");
  }

  /** Links a field to its error, which is shown right under it. */
  const errorProps = (field: Field, hint = "") => {
    const isWrong = problem?.field === field;
    return {
      "aria-invalid": isWrong,
      "aria-describedby": `${hint} ${isWrong ? `setup-${field}-error` : ""}`.trim() || undefined,
    };
  };
  const errorText = (field: Field) =>
    problem?.field === field && (
      <p className="form-error" id={`setup-${field}-error`} role="alert">
        {problem.text}
      </p>
    );

  return (
    <form
      className="item-form setup-form"
      onSubmit={handleSubmit}
      {...onePress}
      noValidate
      ref={formElement}
    >
      <h2 ref={heading} tabIndex={-1}>
        <span className="eyebrow">Step {step} of 4</span> {words[step].heading}
      </h2>
      {added.length > 0 && (
        <div className="setup-added">
          <ul>
            {added.map((item) => (
              <li key={item.id}>
                Added: {item.name}, {money(Number(item.amount))}
              </li>
            ))}
          </ul>
          <p className="form-note">You can change these later.</p>
        </div>
      )}
      <p className="form-note" id="setup-hint">
        {words[step].hint}
      </p>
      {isItem && (
        <>
          <label>
            Name
            <input
              autoComplete="off"
              value={form.name}
              onChange={(event) => change({ name: event.target.value })}
              {...errorProps("name")}
            />
          </label>
          {errorText("name")}
        </>
      )}
      <label>
        {words[step].amount}
        <AmountInput
          value={form.amount}
          onChange={(amount) => change({ amount })}
          problem=""
          least={step === 1 ? undefined : 0.01}
          {...errorProps("amount", "setup-hint")}
        />
      </label>
      {errorText("amount")}
      {step === 4 && (
        <p className="form-note">
          We count this once a week, starting today. You can change it later under Bills.
        </p>
      )}
      {isItem && (
        <>
          <label>
            How often
            <select
              value={form.recurrence}
              onChange={(event) => change({ recurrence: event.target.value as RecurrenceKind })}
            >
              <RecurrenceOptions />
            </select>
          </label>
          {form.recurrence === "SEMI_MONTHLY" && (
            <DayFields
              firstDay={form.firstDay}
              secondDay={form.secondDay}
              error={problem?.field === "days" ? problem.text : null}
              onChange={change}
            />
          )}
          <label>
            {words[step].date}
            <input
              type="date"
              value={form.date}
              onChange={(event) => change({ date: event.target.value })}
              {...errorProps("date")}
            />
          </label>
          {errorText("date")}
        </>
      )}
      {failure && (
        <p className="form-error" role="alert">
          {failure}
        </p>
      )}
      <SlowSaveNotice active={shown} />
      <div className="setup-actions">
        <button className="primary-button" data-save="next" disabled={Boolean(saving)}>
          {saving === "next"
            ? "Saving…"
            : step === 1
              ? "Save and continue"
              : step === 4
                ? "Save and see my plan"
                : typed || added.length
                  ? "Continue"
                  : "Skip for now"}
        </button>
        {isItem && (
          <button
            type="button"
            className="outline-button"
            data-save="another"
            disabled={Boolean(saving)}
            onClick={() => void save("another")}
          >
            {saving === "another" ? "Saving…" : "Save and add another"}
          </button>
        )}
        {step === 4 && (
          <button
            type="button"
            className="outline-button"
            disabled={Boolean(saving)}
            onClick={goOn}
          >
            Skip for now
          </button>
        )}
      </div>
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </form>
  );
}
