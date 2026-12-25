const TOKEN_KEY = "cashflow-access-token";
const ACCOUNT_KEY = "cashflow-account-id";
const DEMO_KEY = "cashflow-demo";

// All tabs share localStorage. Each tab keeps its own copy of the session it opened with,
// so its requests can never act on an account that was opened in another tab.
let session = read();

function read() {
  const token = localStorage.getItem(TOKEN_KEY) ?? "";
  return {
    token,
    accountId: token ? Number(localStorage.getItem(ACCOUNT_KEY)) || null : null,
    isDemo: Boolean(token) && localStorage.getItem(DEMO_KEY) !== null,
  };
}

function ownsStorage() {
  return (localStorage.getItem(TOKEN_KEY) ?? "") === session.token;
}

export function getSession() {
  return session;
}

export function startSession(token: string, accountId: number | null, isDemo = false) {
  session = { token, accountId, isDemo };
  if (accountId) localStorage.setItem(ACCOUNT_KEY, String(accountId));
  else localStorage.removeItem(ACCOUNT_KEY);
  if (isDemo) localStorage.setItem(DEMO_KEY, "1");
  else localStorage.removeItem(DEMO_KEY);
  localStorage.setItem(TOKEN_KEY, token);
}

export function rememberAccount(accountId: number) {
  session = { ...session, accountId };
  if (ownsStorage()) localStorage.setItem(ACCOUNT_KEY, String(accountId));
}

export function clearSession() {
  if (ownsStorage()) {
    localStorage.removeItem(ACCOUNT_KEY);
    localStorage.removeItem(DEMO_KEY);
    localStorage.removeItem(TOKEN_KEY);
  }
  session = { token: "", accountId: null, isDemo: false };
}

const NOTICE_KEY = "cashflow-signed-out-notice";

/** Ends the sign-in. A notice is shown once on the sign-in screen after the reload. */
export function endSession(notice = "") {
  clearSession();
  if (notice) sessionStorage.setItem(NOTICE_KEY, notice);
  // Reloading drops all of this user's on-screen data and any request still in flight,
  // so nothing can reach the next person to sign in on this tab.
  window.location.reload();
}

/** The notice left by the sign-out before the reload, read only once. */
export function takeSignedOutNotice() {
  const notice = sessionStorage.getItem(NOTICE_KEY) ?? "";
  sessionStorage.removeItem(NOTICE_KEY);
  return notice;
}

// When another tab signs in or out, a signed-in tab switches to match it.
window.addEventListener("storage", () => {
  if (session.token && !ownsStorage()) window.location.reload();
});
