import * as SecureStore from "expo-secure-store";
import { appServerAddress, NO_ADDRESS } from "./serverAddress";
import { clearExports } from "./shareFile";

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
export type RecurrenceKind = "ONCE" | "WEEKLY" | "BIWEEKLY" | "SEMI_MONTHLY" | "MONTHLY";
export type AuthResponse = { access_token: string; token_type: string; account_id?: number };
export type OptimizationMove = {
  item_id: number;
  bill_name: string;
  original_date: string;
  new_date: string;
  /** The whole plan after this move and the ones before it. */
  after_min_balance: string;
  after_negative_days: number;
};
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
  /** True: the person paid it on new_date. False: a move from a suggestion. */
  paid_early?: boolean;
  /** Paid on the balance date, which already includes it. Only sent when true. */
  in_balance?: boolean;
};
export type SavedItem = {
  id: number;
  item_id: number;
  kind: "income" | "bill";
  name: string;
  amount: string;
  variance_pct: string;
  enabled: boolean;
  recurrence: {
    kind: RecurrenceKind;
    anchor: string;
    day_of_month?: number | null;
    second_day_of_month?: number | null;
  };
  flexibility?: "FIXED" | "WINDOW" | "FLEXIBLE";
  window_start?: number;
  window_end?: number;
};
export type Bill = SavedItem & { kind: "bill" };
export type Account = {
  id: number;
  starting_balance: string;
  as_of: string;
  cushion: string;
  /** Whether everything due on the balance date had already gone through. */
  day_complete?: boolean;
};
export type AccountExport = {
  email: string | null; // A sample plan has none.
  account: Account;
  incomes: SavedItem[];
  bills: Bill[];
  overrides: Override[];
};

// Read as written here, so the build can fill it in. Only development runs fall back to this computer.
const API_URL = appServerAddress(process.env.EXPO_PUBLIC_API_URL, __DEV__);
const TOKEN_KEY = "cashflow-access-token";
const ACCOUNT_KEY = "cashflow-account-id";

type ErrorDetail = string | { loc: (string | number)[]; msg: string }[];

/** Rejected form values come back as a list, for example "Password: String should have at most 72 characters". */
const FIELD_LABELS: Record<string, string> = { anchor: "First date", as_of: "Balance date" };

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

/** An error that the server explained. Its message is safe to show. */
export class ServerError extends Error {}

let sessionEnded: (() => void) | undefined;
/** Runs when the server no longer accepts the current sign-in, for example after a password reset. */
export function onSessionEnded(handler: () => void) {
  sessionEnded = handler;
}

// When each request that changes data started, oldest first. Reads are not counted.
let waiting: number[] = [];
const waitingListeners = new Set<() => void>();
/** Start times, from performance.now(), of the saves that have not finished yet. */
export const waitingSaves = () => waiting;
/** Runs the listener whenever a save starts or finishes. Returns a function that stops it. */
export function onSavesChange(listener: () => void) {
  waitingListeners.add(listener);
  return () => void waitingListeners.delete(listener);
}
function setWaiting(next: number[]) {
  waiting = next;
  waitingListeners.forEach((listener) => listener());
}

async function request(path: string, init: RequestInit = {}, token?: string) {
  if (!init.method || init.method === "GET") return send(path, init, token);
  const startedAt = performance.now();
  setWaiting([...waiting, startedAt]);
  try {
    return await send(path, init, token);
  } finally {
    // Counted until it has finished, even when it failed.
    const index = waiting.indexOf(startedAt);
    setWaiting(waiting.filter((_, at) => at !== index));
  }
}

async function send(path: string, init: RequestInit, token?: string) {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  // Shown like a server message, because trying again cannot help.
  if (!API_URL) throw new ServerError(NO_ADDRESS);
  let response = await fetch(`${API_URL}${path}`, { ...init, headers });
  // Calculations wait in a short queue, which can be full for a moment.
  for (let retry = 1; response.status === 503 && !init.method && retry <= 3; retry += 1) {
    await new Promise((resolve) => setTimeout(resolve, retry * 500 + Math.random() * 500));
    response = await fetch(`${API_URL}${path}`, { ...init, headers });
  }
  if (response.status === 401 && token && (await isActiveSession(token))) sessionEnded?.();
  if (!response.ok) {
    let message = "";
    try {
      const body = (await response.json()) as { detail?: ErrorDetail };
      if (body.detail) message = describe(body.detail);
    } catch {
      /* Empty error responses are valid. */
    }
    throw message ? new ServerError(message) : new Error("Something went wrong");
  }
  return response;
}

export async function signIn(email: string, password: string, mode: "login" | "register") {
  const response = await request(`/api/v1/auth/${mode}`, {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  const auth = (await response.json()) as AuthResponse;
  await SecureStore.setItemAsync(TOKEN_KEY, auth.access_token);
  if (auth.account_id) await SecureStore.setItemAsync(ACCOUNT_KEY, String(auth.account_id));
  else await SecureStore.deleteItemAsync(ACCOUNT_KEY);
}

export type AuthOptions = { verify_email: boolean; invite_only: boolean };

/** How a new account starts. */
export async function getAuthOptions() {
  const response = await request("/api/v1/auth/options");
  return (await response.json()) as AuthOptions;
}

export async function requestSignUp(email: string) {
  await request("/api/v1/auth/sign-up", { method: "POST", body: JSON.stringify({ email }) });
}

export async function requestPasswordReset(email: string) {
  await request("/api/v1/auth/password-reset", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export async function restoreSession() {
  const token = await SecureStore.getItemAsync(TOKEN_KEY);
  const accountId = await SecureStore.getItemAsync(ACCOUNT_KEY);
  return token ? { token, accountId: accountId ? Number(accountId) : null } : null;
}

const hiddenKey = (accountId: number) => `cashflow-setup-hidden-${accountId}`;
/** Whether "Finish setting up" was hidden on this phone for this plan. */
export function isSetupHidden(accountId: number) {
  try {
    return SecureStore.getItem(hiddenKey(accountId)) === "yes";
  } catch {
    return false;
  }
}
export function hideSetup(accountId: number) {
  try {
    SecureStore.setItem(hiddenKey(accountId), "yes");
  } catch {
    /* It stays hidden until the app closes. */
  }
}

// Guards against a slow response for one user landing after another has signed in.
export async function isActiveSession(token: string) {
  return (await SecureStore.getItemAsync(TOKEN_KEY)) === token;
}

/** Also after the server ended the session. Removes the last exported file too. */
export async function signOut() {
  clearExports();
  await SecureStore.deleteItemAsync(TOKEN_KEY);
  await SecureStore.deleteItemAsync(ACCOUNT_KEY);
}

/** The plan this person already has, or null. It may have been made on another device. */
export async function findPlan(token: string) {
  const response = await request("/api/v1/users/me", {}, token);
  const { account_id } = (await response.json()) as { account_id?: number | null };
  if (account_id === undefined) throw new Error("The server did not say whether there is a plan");
  if (account_id && (await isActiveSession(token)))
    await SecureStore.setItemAsync(ACCOUNT_KEY, String(account_id));
  return account_id;
}

export async function createAccount(token: string, startingBalance: string, asOf: string) {
  const response = await request(
    "/api/v1/accounts",
    { method: "POST", body: JSON.stringify({ starting_balance: startingBalance, as_of: asOf }) },
    token,
  );
  const account = (await response.json()) as { id: number };
  if (await isActiveSession(token)) await SecureStore.setItemAsync(ACCOUNT_KEY, String(account.id));
  return account.id;
}

export async function updateAccount(
  token: string,
  accountId: number,
  startingBalance: string,
  asOf: string,
  dayComplete: boolean,
) {
  await request(
    `/api/v1/accounts/${accountId}`,
    {
      method: "PUT",
      body: JSON.stringify({
        starting_balance: startingBalance,
        as_of: asOf,
        day_complete: dayComplete,
      }),
    },
    token,
  );
}

export async function getAccount(token: string, accountId: number) {
  const response = await request(`/api/v1/accounts/${accountId}`, {}, token);
  return (await response.json()) as Account;
}

export async function setCushion(token: string, accountId: number, cushion: string) {
  await request(
    `/api/v1/accounts/${accountId}/cushion`,
    { method: "PUT", body: JSON.stringify({ cushion }) },
    token,
  );
}

export async function getProjection(token: string, accountId: number, horizonDays = 90) {
  const response = await request(
    `/api/v1/accounts/${accountId}/projection?horizon_days=${horizonDays}`,
    {},
    token,
  );
  return (await response.json()) as ProjectedDay[];
}

export async function getOptimization(token: string, accountId: number, horizonDays = 90) {
  const response = await request(
    `/api/v1/accounts/${accountId}/optimization?horizon_days=${horizonDays}`,
    {},
    token,
  );
  return (await response.json()) as Optimization;
}

export async function getOverrides(token: string, accountId: number) {
  const response = await request(`/api/v1/accounts/${accountId}/overrides`, {}, token);
  return (await response.json()) as Override[];
}

export async function createOverride(
  token: string,
  accountId: number,
  override: { item_id: number; occurrence_date: string; new_date: string },
) {
  const response = await request(
    `/api/v1/accounts/${accountId}/overrides`,
    { method: "POST", body: JSON.stringify(override) },
    token,
  );
  return (await response.json()) as { id: number };
}

/** The person paid one payment of a bill on `paidDate`, before it was due. Undo it with deleteOverride. */
export async function markPaidEarly(
  token: string,
  accountId: number,
  billId: number,
  dueDate: string,
  paidDate: string,
  inBalance = false, // Paid on the balance date, and the balance already includes it.
) {
  const response = await request(
    `/api/v1/accounts/${accountId}/bills/${billId}/paid-early`,
    {
      method: "POST",
      body: JSON.stringify({
        due_date: dueDate,
        paid_date: paidDate,
        ...(inBalance ? { in_balance: true } : {}), // Older servers know only the dates.
      }),
    },
    token,
  );
  return (await response.json()) as Override;
}

export async function deleteOverride(token: string, accountId: number, overrideId: number) {
  await request(
    `/api/v1/accounts/${accountId}/overrides/${overrideId}`,
    { method: "DELETE" },
    token,
  );
}

export type BillFlexibility = "FIXED" | "WINDOW" | "FLEXIBLE";
type BillFields = { flexibility: BillFlexibility; windowStart?: number; windowEnd?: number };
function billPayload(item: BillFields) {
  return {
    flexibility: item.flexibility,
    ...(item.flexibility === "WINDOW"
      ? { window_start: item.windowStart, window_end: item.windowEnd }
      : {}),
  };
}
export type NewItem = {
  kind: "income" | "bill";
  name: string;
  amount: string;
  recurrence: SavedItem["recurrence"];
  flexibility?: BillFlexibility;
  windowStart?: number;
  windowEnd?: number;
};
/** Returns the new item's id. */
export async function addItem(token: string, accountId: number, item: NewItem) {
  const payload = {
    name: item.name,
    amount: item.amount,
    recurrence: item.recurrence,
    ...(item.kind === "bill"
      ? billPayload({
          flexibility: item.flexibility ?? "FIXED",
          windowStart: item.windowStart,
          windowEnd: item.windowEnd,
        })
      : {}),
  };
  const response = await request(
    `/api/v1/accounts/${accountId}/${item.kind === "income" ? "incomes" : "bills"}`,
    { method: "POST", body: JSON.stringify(payload) },
    token,
  );
  return ((await response.json()) as { id: number }).id;
}

export async function getIncomes(token: string, accountId: number) {
  const response = await request(`/api/v1/accounts/${accountId}/incomes`, {}, token);
  return (await response.json()) as SavedItem[];
}

export async function getBills(token: string, accountId: number) {
  const response = await request(`/api/v1/accounts/${accountId}/bills`, {}, token);
  return (await response.json()) as Bill[];
}

export async function updateIncome(token: string, accountId: number, item: SavedItem) {
  await request(
    `/api/v1/accounts/${accountId}/incomes/${item.item_id}`,
    {
      method: "PUT",
      body: JSON.stringify({
        name: item.name,
        amount: item.amount,
        enabled: item.enabled,
        recurrence: item.recurrence,
      }),
    },
    token,
  );
}

export async function updateBill(token: string, accountId: number, item: Bill) {
  await request(
    `/api/v1/accounts/${accountId}/bills/${item.item_id}`,
    {
      method: "PUT",
      body: JSON.stringify({
        name: item.name,
        amount: item.amount,
        enabled: item.enabled,
        ...billPayload({
          flexibility: item.flexibility ?? "FIXED",
          windowStart: item.window_start,
          windowEnd: item.window_end,
        }),
        recurrence: item.recurrence,
      }),
    },
    token,
  );
}

export async function setItemEnabled(
  token: string,
  accountId: number,
  item: SavedItem,
  enabled: boolean,
) {
  await request(
    `/api/v1/accounts/${accountId}/${item.kind === "income" ? "incomes" : "bills"}/${item.item_id}/enabled`,
    { method: "PATCH", body: JSON.stringify({ enabled }) },
    token,
  );
}

export async function deleteItem(token: string, accountId: number, item: SavedItem) {
  await request(
    `/api/v1/accounts/${accountId}/${item.kind === "income" ? "incomes" : "bills"}/${item.item_id}`,
    { method: "DELETE" },
    token,
  );
}

export async function exportAccount(token: string, accountId: number) {
  const response = await request(`/api/v1/accounts/${accountId}/export`, {}, token);
  return (await response.json()) as AccountExport;
}

/** The plan as an Excel workbook. A read, so it is retried when the queue is full and never counted as a save. */
export async function exportSpreadsheet(token: string, accountId: number) {
  const response = await request(`/api/v1/accounts/${accountId}/export.xlsx`, {}, token);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) throw new Error("The spreadsheet was empty");
  return bytes;
}

/** Cancels every sign-in this person has, including this one. Returns false if this session had already ended on the device. */
export async function signOutEverywhere(token: string) {
  await request("/api/v1/users/me/sign-out-everywhere", { method: "POST" }, token);
  if (!(await isActiveSession(token))) return false;
  await signOut();
  return true;
}

/** Returns false if this session had already ended on the device. */
export async function deleteAccount(token: string) {
  await request("/api/v1/users/me", { method: "DELETE" }, token);
  clearExports(); // Even when this session had already ended.
  if (!(await isActiveSession(token))) return false;
  await signOut();
  return true;
}
