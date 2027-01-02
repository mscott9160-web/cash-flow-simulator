import { useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import type { Event } from "./api";
import { relativeDate, shortDate } from "./dates";
import {
  answerAfterDateChange,
  asksInBalance,
  canMarkPaid,
  earliestPaidDate,
  IN_BALANCE_UNANSWERED,
  inBalanceNote,
  inBalanceQuestion,
  inBalanceToSend,
  latestPaidDate,
  markButtonName,
  movedNote,
  paidHelp,
  paidNotice,
  paidQuestion,
  paidTag,
  paymentKey,
  startingPaidDate,
  type Balance,
} from "./paidEarly";
import { saveFailure } from "./saveOnce";

/**
 * The payments on one day in its details, each bill with "I paid this early".
 * `onSave` marks the payment and loads the plan again. It throws when the server refuses, and the form says why.
 */
export function DayEvents({
  events,
  isMoved,
  amountOf,
  balance,
  disabled,
  onSave,
  onSaving,
}: {
  events: Event[];
  /** Whether the weekend and holiday rule moved a payment, so its details say why. */
  isMoved: (event: Event) => boolean;
  /** Such as "-$700". */
  amountOf: (event: Event) => string;
  /** The plan's starting balance, so a payment on its date can be asked about. */
  balance: Balance | null;
  disabled: boolean;
  /** `inBalance`: paid on the balance date, and the balance already includes it. */
  onSave: (event: Event, paidDate: string, inBalance: boolean) => Promise<void>;
  /** Locks the day details while a save is on its way. */
  onSaving: (saving: boolean) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  function close(key: string) {
    flushSync(() => setOpen(null));
    buttons.current.get(key)?.focus();
  }

  return (
    <>
      {notice && (
        <p className="notice paid-notice" role="status" tabIndex={-1} ref={noticeRef}>
          {notice}
        </p>
      )}
      {events.length ? (
        events.map((event, index) => {
          const key = paymentKey(event);
          const tag = paidTag(event, shortDate);
          return (
            <div className="day-event" key={`${key}-${index}`}>
              <div className="day-event-line">
                <p>
                  {event.name}: {amountOf(event)}
                  {tag && <span className="paid-tag">{tag}</span>}
                  {isMoved(event) && (
                    <span className="moved-note">{movedNote(event, shortDate)}</span>
                  )}
                </p>
                {canMarkPaid(event) && open !== key && (
                  <button
                    type="button"
                    className="outline-button paid-button"
                    ref={(button) => {
                      if (button) buttons.current.set(key, button);
                      else buttons.current.delete(key);
                    }}
                    onClick={() => {
                      setNotice("");
                      setOpen(key);
                    }}
                    disabled={disabled || open !== null}
                    aria-label={markButtonName(event, events, amountOf(event))}
                  >
                    I paid this early
                  </button>
                )}
              </div>
              {open === key && (
                <PaidEarlyForm
                  event={event}
                  balance={balance}
                  onCancel={() => close(key)}
                  onSave={async (paidDate, inBalance) => {
                    onSaving(true);
                    try {
                      await onSave(event, paidDate, inBalance);
                    } finally {
                      onSaving(false);
                    }
                    flushSync(() => {
                      setOpen(null);
                      setNotice(
                        paidNotice(event.name, event.source_date, paidDate, shortDate, inBalance),
                      );
                    });
                    noticeRef.current?.focus(); // Brings it into view and reads it out.
                  }}
                />
              )}
            </div>
          );
        })
      ) : (
        <p>No scheduled items.</p>
      )}
    </>
  );
}

function PaidEarlyForm({
  event,
  balance,
  onSave,
  onCancel,
}: {
  event: Event;
  balance: Balance | null;
  onSave: (paidDate: string, inBalance: boolean) => Promise<void>;
  onCancel: () => void;
}) {
  const due = event.source_date;
  const latest = latestPaidDate(event);
  const [date, setDate] = useState(() => startingPaidDate(relativeDate(0), due, latest));
  const [inBalance, setInBalance] = useState<boolean | null>(null);
  const [unanswered, setUnanswered] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const firstAnswer = useRef<HTMLInputElement>(null);
  const id = useId();
  const asks = asksInBalance(date, balance);

  async function handleSave(submit: FormEvent) {
    submit.preventDefault();
    if (saving) return;
    if (!date) {
      setError("Pick the day you paid it.");
      input.current?.focus();
      return;
    }
    const send = inBalanceToSend(date, balance, inBalance);
    if (send === null) {
      flushSync(() => {
        setError("");
        setUnanswered(true);
      });
      firstAnswer.current?.focus();
      return;
    }
    setError("");
    setSaving(true);
    try {
      await onSave(date, send);
      // Gone once it is saved, so it stays locked until then.
    } catch (saveError) {
      flushSync(() => {
        setError(saveFailure(saveError));
        setSaving(false);
      });
      input.current?.focus();
    }
  }

  return (
    // The server checks the dates and says what is wrong, inside the form.
    <form
      className="paid-form"
      onSubmit={handleSave}
      noValidate
      aria-labelledby={`${id}-question`}
      onKeyDown={(key) => {
        if (key.key !== "Escape") return;
        key.stopPropagation(); // Closes only this form, not the day details.
        key.preventDefault();
        if (!saving) onCancel();
      }}
    >
      <h3 id={`${id}-question`}>{paidQuestion(event.name)}</h3>
      <label>
        Date paid
        <input
          ref={(element) => {
            if (element && !input.current) element.focus(); // Moves the keyboard into the form.
            input.current = element;
          }}
          type="date"
          required
          min={earliestPaidDate(due)}
          max={latest}
          value={date}
          onChange={(change) => {
            const next = change.target.value;
            setDate(next);
            setInBalance((answer) => answerAfterDateChange(date, next, answer));
            setUnanswered(false);
          }}
          disabled={saving}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-help ${id}-error` : `${id}-help`}
        />
      </label>
      <p className="form-note" id={`${id}-help`}>
        {paidHelp(due, shortDate, latest)}
      </p>
      {asks && balance && (
        <fieldset>
          <legend>{inBalanceQuestion(balance.amount)}</legend>
          {[true, false].map((value) => (
            <label key={String(value)}>
              <input
                ref={value ? firstAnswer : undefined}
                type="radio"
                name={`${id}-in-balance`}
                checked={inBalance === value}
                onChange={() => {
                  setInBalance(value);
                  setUnanswered(false);
                }}
                disabled={saving}
                aria-invalid={unanswered}
                aria-describedby={unanswered ? `${id}-unanswered` : undefined}
              />
              {value ? "Yes" : "No"}
            </label>
          ))}
          {/* Always there, even empty: a screen reader reads a status only when it was already on the page. */}
          <p className="form-note" role="status">
            {inBalance !== null && inBalanceNote(inBalance, date, shortDate)}
          </p>
          {unanswered && (
            <p className="form-error" id={`${id}-unanswered`} role="alert">
              {IN_BALANCE_UNANSWERED}
            </p>
          )}
        </fieldset>
      )}
      {error && (
        <p className="form-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="outline-button" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button className="primary-button form-submit" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
