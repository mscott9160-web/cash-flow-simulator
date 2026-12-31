export type Event = {
  name: string;
  amount: string;
  source_date: string;
  posted_date: string;
  kind: "income" | "bill";
  /** A bill the person paid on posted_date, before source_date, its due date. */
  paid_early?: boolean;
  /** The saved bill it belongs to. Null for income. */
  item_id?: number | null;
};
export type ProjectedDay = {
  date: string;
  opening_balance: string;
  events: Event[];
  closing_balance: string;
};
export type OptimizationMove = {
  item_id: number;
  bill_name: string;
  original_date: string;
  new_date: string;
  after_min_balance: string;
  after_negative_days: number;
};
export type Optimization = {
  moves: OptimizationMove[];
  before_min_balance: string;
  before_negative_days: number;
};
export type Override = {
  id: number;
  item_id: number;
  bill_name: string;
  occurrence_date: string;
  new_date: string;
  created_at: string;
  /** True: the person paid it on new_date. False: a move from a suggestion. */
  paid_early?: boolean;
  /** Paid on the balance date, which already includes it. Only sent when true. */
  in_balance?: boolean;
};
export type RecurrenceKind = "ONCE" | "WEEKLY" | "BIWEEKLY" | "SEMI_MONTHLY" | "MONTHLY";
export type Recurrence = {
  kind: RecurrenceKind;
  anchor: string;
  day_of_month: number | null;
  second_day_of_month: number | null;
};
export type Flexibility = "FIXED" | "WINDOW" | "FLEXIBLE";
export type SavedItem = {
  item_id: number;
  kind: "income" | "bill";
  name: string;
  amount: string;
  variance_pct: string;
  enabled: boolean;
  recurrence: Recurrence;
  flexibility?: Flexibility;
  window_start?: number;
  window_end?: number;
};

import { endSession, getSession } from "./session";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

export type AuthResponse = { access_token: string; token_type: string; account_id?: number };
export type Account = {
  id: number;
  starting_balance: string;
  as_of: string;
  cushion: string;
  /** Everything dated on the balance date had already gone through, so the projection leaves it out. */
  day_complete?: boolean;
};
export type NewItem = Pick<
  SavedItem,
  "kind" | "name" | "amount" | "recurrence" | "flexibility" | "window_start" | "window_end"
>;
export type AccountExport = {
  email: string | null; // A sample plan has none.
  account: Account;
  incomes: SavedItem[];
  bills: SavedItem[];
  overrides: Override[];
};

type ErrorDetail = string | { loc: (string | number)[]; msg: string }[];

const FIELD_LABELS: Record<string, string> = { anchor: "First date", as_of: "Balance date" };

/** Rejected form values come back as a list, for example "Password: String should have at most 72 characters". */
function describe(detail: ErrorDetail) {
  if (typeof detail === "string") return detail;
  return detail
    .map(({ loc, msg }) => {
      const name = String(loc.at(-1));
      const field = (FIELD_LABELS[name] ?? name).replaceAll("_", " ");
      return `${field.charAt(0).toUpperCase()}${field.slice(1)}: ${msg}`;
    })
    .join(". ");
}

/** The server answered, but did not do what we asked. Any other error means the connection was lost. */
export class ServerError extends Error {
  status: number;
  /** Whether the message came from our own server and is worth showing. */
  explained: boolean;
  constructor(message: string, status: number) {
    super(message || "Request failed");
    this.status = status;
    this.explained = Boolean(message);
  }
}

/** When each change still waiting for the server was sent. Reads are left out. */
const waitingChanges = new Set<{ since: number }>();
const changeListeners = new Set<() => void>();

/** When the oldest change still waiting was sent, or null when none is. */
export function oldestWaitingChange() {
  let oldest: number | null = null;
  for (const { since } of waitingChanges) if (oldest === null || since < oldest) oldest = since;
  return oldest;
}

/** Calls the listener whenever a change is sent or answered. */
export function onWaitingChanges(listener: () => void) {
  changeListeners.add(listener);
  return () => void changeListeners.delete(listener);
}

async function send(path: string, init: RequestInit) {
  if (!init.method) return fetch(`${API_URL}${path}`, init);
  // Counted until the browser gives up or the server answers, even with an error.
  const change = { since: Date.now() };
  waitingChanges.add(change);
  changeListeners.forEach((listener) => listener());
  try {
    return await fetch(`${API_URL}${path}`, init);
  } finally {
    waitingChanges.delete(change);
    changeListeners.forEach((listener) => listener());
  }
}

async function request(path: string, init: RequestInit = {}) {
  const { token } = getSession();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let response = await send(path, { ...init, headers });
  // Calculations wait in a short queue, which can be full for a moment.
  for (let retry = 1; response.status === 503 && !init.method && retry <= 3; retry += 1) {
    await new Promise((resolve) => setTimeout(resolve, retry * 500 + Math.random() * 500));
    response = await send(path, { ...init, headers });
  }
  // The sign-in expired, or a password reset on another device cancelled it.
  // A late answer for an earlier sign-in must not end the current one.
  if (response.status === 401 && token && token === getSession().token) endSession();
  if (!response.ok) {
    let message = "";
    try {
      const body = (await response.json()) as { detail?: ErrorDetail };
      if (body.detail) message = describe(body.detail);
    } catch {
      // Not an answer from our own server.
    }
    throw new ServerError(message, response.status);
  }
  return response;
}

export async function register(email: string, password: string) {
  const response = await request("/api/v1/auth/register", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  return (await response.json()) as AuthResponse;
}

export type AuthOptions = { verify_email: boolean; invite_only: boolean; sample_data: boolean };

/** How a new account starts, and whether the sample plan is offered. */
export async function getAuthOptions() {
  const response = await request("/api/v1/auth/options");
  return (await response.json()) as AuthOptions;
}

export async function requestSignUp(email: string) {
  await request("/api/v1/auth/sign-up", { method: "POST", body: JSON.stringify({ email }) });
}

export async function confirmSignUp(token: string, password: string) {
  const response = await request("/api/v1/auth/sign-up/confirm", {
    method: "POST",
    body: JSON.stringify({ token, password }),
  });
  return (await response.json()) as AuthResponse;
}

export async function login(email: string, password: string) {
  const response = await request("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  return (await response.json()) as AuthResponse;
}

export async function requestPasswordReset(email: string) {
  await request("/api/v1/auth/password-reset", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export async function resetPassword(token: string, password: string) {
  await request("/api/v1/auth/password-reset/confirm", {
    method: "POST",
    body: JSON.stringify({ token, password }),
  });
}

export async function startDemo(asOf: string) {
  const response = await request("/api/v1/auth/demo", {
    method: "POST",
    body: JSON.stringify({ as_of: asOf }),
  });
  return (await response.json()) as AuthResponse;
}

/** The plan this person has, or null. The browser can miss one when the reply that created it was lost. */
export async function getPlanId() {
  const response = await request("/api/v1/users/me");
  const { account_id } = (await response.json()) as { account_id?: number | null };
  if (account_id === undefined) throw new Error("The server did not say whether there is a plan");
  return account_id;
}

export async function createAccount(startingBalance: string, asOf: string) {
  const response = await request("/api/v1/accounts", {
    method: "POST",
    // Setup asks only for what comes next, so anything dated today still has to be counted.
    body: JSON.stringify({ starting_balance: startingBalance, as_of: asOf, day_complete: false }),
  });
  return (await response.json()) as { id: number };
}

export async function updateAccount(
  accountId: number,
  startingBalance: string,
  asOf: string,
  dayComplete: boolean,
) {
  await request(`/api/v1/accounts/${accountId}`, {
    method: "PUT",
    body: JSON.stringify({
      starting_balance: startingBalance,
      as_of: asOf,
      day_complete: dayComplete,
    }),
  });
}

export async function getAccount(accountId: number) {
  const response = await request(`/api/v1/accounts/${accountId}`);
  return (await response.json()) as Account;
}

export async function setCushion(accountId: number, cushion: string) {
  await request(`/api/v1/accounts/${accountId}/cushion`, {
    method: "PUT",
    body: JSON.stringify({ cushion }),
  });
}

export async function getProjection(accountId: number, horizonDays = 90) {
  const response = await request(
    `/api/v1/accounts/${accountId}/projection?horizon_days=${horizonDays}`,
  );
  return (await response.json()) as ProjectedDay[];
}

export async function getOptimization(accountId: number, horizonDays = 90) {
  const response = await request(
    `/api/v1/accounts/${accountId}/optimization?horizon_days=${horizonDays}`,
  );
  return (await response.json()) as Optimization;
}

export async function getItems(accountId: number, kind: "income" | "bill") {
  const response = await request(
    `/api/v1/accounts/${accountId}/${kind === "income" ? "incomes" : "bills"}`,
  );
  return (await response.json()) as SavedItem[];
}

export async function getOverrides(accountId: number) {
  const response = await request(`/api/v1/accounts/${accountId}/overrides`);
  return (await response.json()) as Override[];
}

export async function exportAccount(accountId: number) {
  const response = await request(`/api/v1/accounts/${accountId}/export`);
  return (await response.json()) as AccountExport;
}

/** The plan as an Excel workbook. It is a read, so a full calculation queue is retried like the others. */
export async function exportSpreadsheet(accountId: number) {
  const response = await request(`/api/v1/accounts/${accountId}/export.xlsx`);
  return await response.blob();
}

export async function deleteAccount() {
  await request("/api/v1/users/me", { method: "DELETE" });
}

/** Cancels every sign-in this person has, including this one. */
export async function signOutEverywhere() {
  await request("/api/v1/users/me/sign-out-everywhere", { method: "POST" });
}

export async function createOverride(
  accountId: number,
  itemId: number,
  occurrenceDate: string,
  newDate: string,
) {
  const response = await request(`/api/v1/accounts/${accountId}/overrides`, {
    method: "POST",
    body: JSON.stringify({ item_id: itemId, occurrence_date: occurrenceDate, new_date: newDate }),
  });
  return (await response.json()) as { id: number };
}

/** The person paid one payment of a bill on `paidDate`, before it was due. Undo it with deleteOverride. */
export async function markPaidEarly(
  accountId: number,
  billId: number,
  dueDate: string,
  paidDate: string,
  inBalance = false, // Paid on the balance date, and the balance already includes it.
) {
  const response = await request(`/api/v1/accounts/${accountId}/bills/${billId}/paid-early`, {
    method: "POST",
    body: JSON.stringify({
      due_date: dueDate,
      paid_date: paidDate,
      ...(inBalance ? { in_balance: true } : {}), // Older servers know only the dates.
    }),
  });
  return (await response.json()) as Override;
}

export async function deleteOverride(accountId: number, overrideId: number) {
  await request(`/api/v1/accounts/${accountId}/overrides/${overrideId}`, { method: "DELETE" });
}

export async function deleteItem(accountId: number, item: SavedItem) {
  await request(
    `/api/v1/accounts/${accountId}/${item.kind === "income" ? "incomes" : "bills"}/${item.item_id}`,
    { method: "DELETE" },
  );
}

export async function setItemEnabled(accountId: number, item: SavedItem, enabled: boolean) {
  await request(
    `/api/v1/accounts/${accountId}/${item.kind === "income" ? "incomes" : "bills"}/${item.item_id}/enabled`,
    {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    },
  );
}

export async function addItem(accountId: number, { kind, ...item }: NewItem) {
  const response = await request(
    `/api/v1/accounts/${accountId}/${kind === "income" ? "incomes" : "bills"}`,
    { method: "POST", body: JSON.stringify(item) },
  );
  return ((await response.json()) as { id: number }).id;
}

export async function updateIncome(
  accountId: number,
  itemId: number,
  name: string,
  amount: string,
  recurrence: Recurrence,
  enabled: boolean,
) {
  await request(`/api/v1/accounts/${accountId}/incomes/${itemId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, amount, enabled, recurrence }),
  });
}

export async function updateBill(
  accountId: number,
  itemId: number,
  name: string,
  amount: string,
  recurrence: Recurrence,
  flexibility: Flexibility,
  windowStart: number | undefined,
  windowEnd: number | undefined,
  enabled: boolean,
) {
  await request(`/api/v1/accounts/${accountId}/bills/${itemId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      amount,
      enabled,
      flexibility,
      window_start: windowStart,
      window_end: windowEnd,
      recurrence,
    }),
  });
}
