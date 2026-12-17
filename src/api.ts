export type Event = {
  name: string;
  amount: string;
  source_date: string;
  posted_date: string;
  kind: "income" | "bill";
};
export type ProjectedDay = {
  date: string;
  opening_balance: string;
  events: Event[];
  closing_balance: string;
};
export type OptimizationMove = { bill_name: string; original_date: string; new_date: string };
export type Optimization = {
  moves: OptimizationMove[];
  before_min_balance: string;
  after_min_balance: string;
  before_negative_days: number;
  after_negative_days: number;
  recommendation: string;
};
export type Override = {
  id: number;
  item_id: number;
  bill_name: string;
  occurrence_date: string;
  new_date: string;
  created_at: string;
};
export type RecurrenceKind = "ONCE" | "WEEKLY" | "BIWEEKLY" | "SEMI_MONTHLY" | "MONTHLY";
export type SavedItem = {
  item_id: number;
  kind: "income" | "bill";
  name: string;
  amount: string;
  variance_pct: string;
  enabled: boolean;
  recurrence: { kind: RecurrenceKind; anchor: string };
  flexibility?: "FIXED" | "WINDOW" | "FLEXIBLE";
  window_start?: number;
  window_end?: number;
};

import { endSession, getSession } from "./session";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

export type AuthResponse = { access_token: string; token_type: string; account_id?: number };
export type Account = { id: number; starting_balance: string; as_of: string; cushion: string };
export type AccountExport = {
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

async function request(path: string, init: RequestInit = {}) {
  const { token } = getSession();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let response = await fetch(`${API_URL}${path}`, { ...init, headers });
  // Calculations wait in a short queue, which can be full for a moment.
  for (let retry = 1; response.status === 503 && !init.method && retry <= 3; retry += 1) {
    await new Promise((resolve) => setTimeout(resolve, retry * 500 + Math.random() * 500));
    response = await fetch(`${API_URL}${path}`, { ...init, headers });
  }
  // The sign-in expired, or a password reset on another device cancelled it.
  // A late answer for an earlier sign-in must not end the current one.
  if (response.status === 401 && token && token === getSession().token) endSession();
  if (!response.ok) {
    let message = "Request failed";
    try {
      const body = (await response.json()) as { detail?: ErrorDetail };
      if (body.detail) message = describe(body.detail) || message;
    } catch {
      message = "Request failed";
    }
    throw new Error(message);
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

export async function createAccount(startingBalance: string, asOf: string) {
  const response = await request("/api/v1/accounts", {
    method: "POST",
    body: JSON.stringify({ starting_balance: startingBalance, as_of: asOf }),
  });
  return (await response.json()) as { id: number };
}

export async function updateAccount(accountId: number, startingBalance: string, asOf: string) {
  await request(`/api/v1/accounts/${accountId}`, {
    method: "PUT",
    body: JSON.stringify({ starting_balance: startingBalance, as_of: asOf }),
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

export async function deleteAccount() {
  await request("/api/v1/users/me", { method: "DELETE" });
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

export async function addIncome(
  accountId: number,
  name: string,
  amount: string,
  anchor: string,
  recurrence: RecurrenceKind,
) {
  await request(`/api/v1/accounts/${accountId}/incomes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, amount, recurrence: { kind: recurrence, anchor } }),
  });
}

export async function updateIncome(
  accountId: number,
  itemId: number,
  name: string,
  amount: string,
  anchor: string,
  recurrence: RecurrenceKind,
  enabled: boolean,
) {
  await request(`/api/v1/accounts/${accountId}/incomes/${itemId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, amount, enabled, recurrence: { kind: recurrence, anchor } }),
  });
}

export async function addBill(
  accountId: number,
  name: string,
  amount: string,
  anchor: string,
  recurrence: RecurrenceKind,
  flexibility: "FIXED" | "WINDOW" | "FLEXIBLE",
  windowStart?: number,
  windowEnd?: number,
) {
  await request(`/api/v1/accounts/${accountId}/bills`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      amount,
      flexibility,
      window_start: windowStart,
      window_end: windowEnd,
      recurrence: { kind: recurrence, anchor },
    }),
  });
}

export async function updateBill(
  accountId: number,
  itemId: number,
  name: string,
  amount: string,
  anchor: string,
  recurrence: RecurrenceKind,
  flexibility: "FIXED" | "WINDOW" | "FLEXIBLE",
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
      recurrence: { kind: recurrence, anchor },
    }),
  });
}
