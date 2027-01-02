import { useState } from "react";
import type { ProjectedDay } from "./api";
import {
  calendarMonths,
  calendarWeeks,
  cellAmount,
  eventAmount,
  eventTag,
  monthDayLabel,
  monthGrid,
  monthName,
  monthOf,
  monthSummary,
  movedSuffix,
  openingMonth,
  openingWeek,
  rowDate,
  statusMarks,
  statusWords,
  weekGrid,
  weekOf,
  weekRowLabel,
  weekSummary,
  weekTitle,
} from "./calendar";
import type { DayStatus, IsMoved } from "./calendar";
import { relativeDate, shortDate } from "./dates";
import { daysViews, type DaysView } from "./daysView";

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

/** List, Week or Month. The list stays the first choice on a new device. */
export function DaysViewSwitch({
  view,
  onChange,
}: {
  view: DaysView;
  onChange: (view: DaysView) => void;
}) {
  return (
    <div className="segmented day-view" role="group" aria-label="Show days as">
      {daysViews.map(([key, label]) => (
        <button
          type="button"
          key={key}
          className={view === key ? "selected" : undefined}
          aria-pressed={view === key}
          onClick={() => onChange(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

type CalendarProps = {
  days: ProjectedDay[];
  cushion: string;
  /** Whether the weekend and holiday rule moved a payment, as the list decides it. */
  isMoved: IsMoved<ProjectedDay["events"][number]>;
  onOpen: (day: ProjectedDay) => void;
};

/** The same projected days as the list, a week or a month at a time. Nothing is worked out again here. */
export function ProjectionCalendar({
  view,
  ...props
}: CalendarProps & { view: Exclude<DaysView, "list"> }) {
  return view === "week" ? <WeekCalendar {...props} /> : <MonthCalendar {...props} />;
}

/** The title, the Today button and the arrows. The arrows stop at the projection's first and last period. */
function Heading({
  id,
  title,
  unit,
  periods,
  shown,
  current,
  onChoose,
}: {
  id: string;
  title: string;
  unit: "week" | "month";
  periods: string[];
  shown: string;
  /** The period with today in it, or "" when the projection does not cover today. */
  current: string;
  onChoose: (period: string) => void;
}) {
  const index = periods.indexOf(shown);
  return (
    <div className="calendar-heading">
      <h3 id={id} aria-live="polite">
        {title}
      </h3>
      <div className="calendar-steps">
        <button
          type="button"
          className="calendar-today"
          onClick={() => onChoose(current)}
          disabled={!current}
        >
          Today
        </button>
        <button
          type="button"
          className="calendar-step"
          onClick={() => onChoose(periods[index - 1])}
          disabled={index <= 0}
          aria-label={`Previous ${unit}`}
        >
          ‹
        </button>
        <button
          type="button"
          className="calendar-step"
          onClick={() => onChoose(periods[index + 1])}
          disabled={index === periods.length - 1}
          aria-label={`Next ${unit}`}
        >
          ›
        </button>
      </div>
    </div>
  );
}

/** The three states with their marks. The month also explains its dot. */
function Legend({ dot }: { dot: boolean }) {
  return (
    <ul className="calendar-legend" aria-label="What the colors mean">
      {legend.map((status) => (
        <li key={status} className={`calendar-chip ${status}`}>
          <span className="calendar-mark" aria-hidden="true">
            {statusMarks[status]}
          </span>
          {statusWords[status]}
        </li>
      ))}
      {dot && (
        <li className="calendar-chip items">
          <i className="calendar-dot" aria-hidden="true"></i>
          Has income or bills
        </li>
      )}
    </ul>
  );
}

/** The device's date, not the plan's first day: the balance date can be earlier than today. */
function useToday(days: ProjectedDay[]) {
  const today = relativeDate(0);
  return { today, covered: days.some((day) => day.date === today) };
}

function MonthCalendar({ days, cushion, isMoved, onOpen }: CalendarProps) {
  const months = calendarMonths(days);
  const [chosen, setChosen] = useState<string | null>(null);
  const { today, covered } = useToday(days);
  // Opens on the plan's first month, or the next when the first has only a few days, and goes back there
  // when a new projection no longer has the chosen one.
  const month = chosen && months.includes(chosen) ? chosen : openingMonth(days, cushion);
  if (!month) return null;

  return (
    <div className="calendar">
      <Heading
        id="calendar-month"
        title={monthName(month)}
        unit="month"
        periods={months}
        shown={month}
        current={covered ? monthOf(today) : ""}
        onChoose={setChosen}
      />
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
                        aria-label={monthDayLabel(
                          cell.projected,
                          cushion,
                          today,
                          shortDate,
                          isMoved,
                        )}
                        onClick={() => onOpen(cell.projected!)}
                      >
                        <span className="calendar-number">{cell.day}</span>
                        {cell.status !== "outside" && (
                          <span className="calendar-mark">{statusMarks[cell.status]}</span>
                        )}
                        <span className="calendar-amount">
                          {cellAmount(cell.projected.closing_balance)}
                        </span>
                        {movedSuffix(cell.projected, shortDate, isMoved) && (
                          <>
                            {" "}
                            <span className="calendar-moved">Moved</span>
                          </>
                        )}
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
      <Legend dot />
    </div>
  );
}

/** Seven rows from Sunday, each with its full balance and every bill and pay by name. */
function WeekCalendar({ days, cushion, isMoved, onOpen }: CalendarProps) {
  const weeks = calendarWeeks(days);
  const [chosen, setChosen] = useState<string | null>(null);
  const { today, covered } = useToday(days);
  // Opens on the plan's first week, or the next when the first has only a few days, and goes back there
  // when a new projection no longer has the chosen one.
  const week = chosen && weeks.includes(chosen) ? chosen : openingWeek(days, cushion);
  if (!week) return null;

  return (
    <div className="calendar">
      <Heading
        id="calendar-week"
        title={weekTitle(week)}
        unit="week"
        periods={weeks}
        shown={week}
        current={covered ? weekOf(today) : ""}
        onChoose={setChosen}
      />
      <p className="calendar-summary">{weekSummary(days, week, cushion)}</p>
      <ul className="week-rows" aria-labelledby="calendar-week">
        {weekGrid(days, week, cushion).map((cell) => (
          <li key={cell.date}>
            {cell.projected && cell.status !== "outside" ? (
              <button
                type="button"
                className={`week-row ${cell.status}${cell.date === today ? " today" : ""}`}
                aria-label={weekRowLabel(cell.projected, cushion, today, shortDate, isMoved)}
                onClick={() => onOpen(cell.projected!)}
              >
                {/* Real spaces between the parts, so the name holds the text as it reads. */}
                <span className="week-date">
                  <span className="calendar-mark">{statusMarks[cell.status]}</span>{" "}
                  {rowDate(cell.date)}
                  {cell.date === today && (
                    <>
                      {" "}
                      <span className="week-today">Today</span>
                    </>
                  )}
                </span>{" "}
                <span className="week-balance">{eventAmount(cell.projected.closing_balance)}</span>
                {cell.projected.events.length > 0 && " "}
                {cell.projected.events.length > 0 && (
                  <span className="week-items">
                    {cell.projected.events.map((event, index) => (
                      <span key={`${event.name}-${index}`} className={`week-item ${event.kind}`}>
                        {index > 0 && " "}
                        {event.name} <em>{eventAmount(event.amount)}</em>
                        {/* The same tags as the list: paid early, or moved by the weekend rule. */}
                        {eventTag(event, shortDate, isMoved) && (
                          <>
                            {" "}
                            <span className={event.paid_early ? "paid-tag" : "moved-tag"}>
                              {eventTag(event, shortDate, isMoved)}
                            </span>
                          </>
                        )}
                      </span>
                    ))}
                  </span>
                )}
              </button>
            ) : (
              <div className="week-row outside">
                <span className="week-date">{rowDate(cell.date)}</span>
                <span className="week-balance">Not in this projection</span>
              </div>
            )}
          </li>
        ))}
      </ul>
      <Legend dot={false} />
    </div>
  );
}
