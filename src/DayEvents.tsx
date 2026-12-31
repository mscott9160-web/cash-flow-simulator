import { useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import type { Event } from "./api";
import { relativeDate, shortDate } from "./dates";
import {
  canMarkPaid,
  earliestPaidDate,
  latestPaidDate,
  markButtonName,
  paidHelp,
  paidNotice,
  paidQuestion,
  paidTag,
  paymentKey,
  startingPaidDate,
} from "./paidEarly";
import { saveFailure } from "./saveOnce";

/**
 * The payments on one day in its details, each bill with "I paid this early".
 * `onSave` marks the payment and loads the plan again. It throws when the server refuses, and the form says why.
 */
export function DayEvents({
  events,
  amountOf,
  disabled,
  onSave,
  onSaving,
}: {
  events: Event[];
  /** Such as "-$700". */
  amountOf: (event: Event) => string;
  disabled: boolean;
  onSave: (event: Event, paidDate: string) => Promise<void>;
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
                  onCancel={() => close(key)}
                  onSave={async (paidDate) => {
                    onSaving(true);
                    try {
                      await onSave(event, paidDate);
                    } finally {
                      onSaving(false);
                    }
                    flushSync(() => {
                      setOpen(null);
                      setNotice(paidNotice(event.name, event.source_date, paidDate, shortDate));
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
  onSave,
  onCancel,
}: {
  event: Event;
  onSave: (paidDate: string) => Promise<void>;
  onCancel: () => void;
}) {
  const due = event.source_date;
  const latest = latestPaidDate(event);
  const [date, setDate] = useState(() => startingPaidDate(relativeDate(0), due, latest));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const id = useId();

  async function handleSave(submit: FormEvent) {
    submit.preventDefault();
    if (saving) return;
    if (!date) {
      setError("Pick the day you paid it.");
      input.current?.focus();
      return;
    }
    setError("");
    setSaving(true);
    try {
      await onSave(date);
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
          onChange={(change) => setDate(change.target.value)}
          disabled={saving}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-help ${id}-error` : `${id}-help`}
        />
      </label>
      <p className="form-note" id={`${id}-help`}>
        {paidHelp(due, shortDate, latest)}
      </p>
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
