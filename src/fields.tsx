import type { InputHTMLAttributes } from "react";
import { isAmount, plainAmount } from "./money";
import { dayChoices } from "./twiceAMonth";

/** A text box, because a number box drops what it cannot read and would turn 1200,50 into 120050. */
export function AmountInput({
  value,
  onChange,
  problem,
  least,
  ...rest
}: {
  value: string;
  onChange: (value: string) => void;
  problem: string;
  least?: number;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const usable = isAmount(value) && (least === undefined || Number(plainAmount(value)) >= least);
  return (
    <input
      ref={(input) => input?.setCustomValidity(value && !usable ? problem : "")}
      required
      inputMode={least === undefined ? undefined : "decimal"} // Some number pads have no minus sign.
      autoComplete="off"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      {...rest}
    />
  );
}

export function RecurrenceOptions() {
  return (
    <>
      <option value="ONCE">One time</option>
      <option value="WEEKLY">Weekly</option>
      <option value="BIWEEKLY">Every two weeks</option>
      <option value="SEMI_MONTHLY">Twice a month</option>
      <option value="MONTHLY">Monthly</option>
    </>
  );
}

/** The two days for something that happens twice a month. Neither starts with a day chosen. */
export function DayFields({
  firstDay,
  secondDay,
  error,
  onChange,
}: {
  firstDay: string;
  secondDay: string;
  error: string | null;
  onChange: (change: { firstDay?: string; secondDay?: string }) => void;
}) {
  const days = { firstDay, secondDay };
  return (
    <>
      <div className="window-fields day-fields">
        {(["firstDay", "secondDay"] as const).map((field) => (
          <label key={field}>
            {field === "firstDay" ? "First day" : "Second day"}
            <select
              value={days[field]}
              onChange={(event) => onChange({ [field]: event.target.value })}
              aria-describedby={error ? "days-hint days-error" : "days-hint"}
              // With one day missing, only that list is wrong.
              aria-invalid={Boolean(error && (!days[field] || (firstDay && secondDay)))}
            >
              <option value="">Choose a day</option>
              {dayChoices.map(({ day, label }) => (
                <option key={day} value={day}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {error && (
        <p className="form-error" id="days-error" role="alert">
          {error}
        </p>
      )}
      <p className="form-note" id="days-hint">
        In a shorter month, we use the last day.
      </p>
    </>
  );
}
