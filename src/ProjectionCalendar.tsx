import { useState } from "react";
import type { ProjectedDay } from "./api";
import {
  calendarMonths,
  cellAmount,
  dayLabel,
  monthGrid,
  monthName,
  monthSummary,
  statusMarks,
  statusWords,
} from "./calendar";
import type { DayStatus } from "./calendar";
import { relativeDate } from "./dates";

const weekdays = [
  ["Su", "Sunday"],
  ["Mo", "Monday"],
  ["Tu", "Tuesday"],
  ["We", "Wednesday"],
  ["Th", "Thursday"],
  ["Fr", "Friday"],
  ["Sa", "Saturday"],
];

const legend: DayStatus[] = ["short", "tight", "ok"];

/** The same projected days as the list, one month at a time. Nothing is worked out again here. */
export function ProjectionCalendar({
  days,
  cushion,
  onOpen,
}: {
  days: ProjectedDay[];
  cushion: string;
  onOpen: (day: ProjectedDay) => void;
}) {
  const months = calendarMonths(days);
  const [chosen, setChosen] = useState<string | null>(null);
  // Opens on the plan's first month, and goes back there when a new projection no longer has the chosen one.
  const month = chosen && months.includes(chosen) ? chosen : months[0];
  if (!month) return null;
  const index = months.indexOf(month);
  const title = monthName(month);
  // The device's date, not the plan's first day: the balance date can be earlier than today.
  const today = relativeDate(0);

  return (
    <div className="calendar">
      <div className="calendar-heading">
        <h3 id="calendar-month" aria-live="polite">
          {title}
        </h3>
        <div className="calendar-steps">
          <button
            type="button"
            className="calendar-step"
            onClick={() => setChosen(months[index - 1])}
            disabled={index === 0}
            aria-label="Previous month"
          >
            ‹
          </button>
          <button
            type="button"
            className="calendar-step"
            onClick={() => setChosen(months[index + 1])}
            disabled={index === months.length - 1}
            aria-label="Next month"
          >
            ›
          </button>
        </div>
      </div>
      <p className="calendar-summary">{monthSummary(days, month, cushion)}</p>
      <table className="calendar-grid" aria-labelledby="calendar-month">
        <thead>
          <tr>
            {weekdays.map(([short, long]) => (
              <th key={long} scope="col" abbr={long}>
                {short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthGrid(days, month, cushion).map((week) => (
            <tr key={week.find(Boolean)?.date}>
              {week.map((cell, column) => (
                <td key={cell?.date ?? `empty-${column}`}>
                  {cell &&
                    (cell.projected ? (
                      <button
                        type="button"
                        className={`calendar-day ${cell.status}${
                          cell.projected.events.length ? " has-events" : ""
                        }${cell.date === today ? " today" : ""}`}
                        aria-label={dayLabel(cell.projected, cushion, today)}
                        onClick={() => onOpen(cell.projected!)}
                      >
                        <span className="calendar-number">{cell.day}</span>
                        {cell.status !== "outside" && (
                          <span className="calendar-mark">{statusMarks[cell.status]}</span>
                        )}
                        <span className="calendar-amount">
                          {cellAmount(cell.projected.closing_balance)}
                        </span>
                        {cell.projected.events.length > 0 && <i className="calendar-dot"></i>}
                      </button>
                    ) : (
                      <span className="calendar-day outside">
                        <span className="calendar-number">{cell.day}</span>
                        <span className="sr-only">: not in this projection</span>
                      </span>
                    ))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="calendar-legend" aria-label="What the colors mean">
        {legend.map((status) => (
          <li key={status} className={`calendar-chip ${status}`}>
            <span className="calendar-mark" aria-hidden="true">
              {statusMarks[status]}
            </span>
            {statusWords[status]}
          </li>
        ))}
        <li className="calendar-chip items">
          <i className="calendar-dot" aria-hidden="true"></i>
          Has income or bills
        </li>
      </ul>
    </div>
  );
}
