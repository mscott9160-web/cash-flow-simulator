// Where the app finds its server. app.config.ts checks the address before an EAS build.

/** Only development runs may use a server on this computer when no address is set. */
export const DEVELOPMENT_ADDRESS = "http://localhost:8000";

export const NO_ADDRESS =
  "This version of the app has no server address. Install the latest version and try again.";

/** The server address for the app, or `undefined` when a release build was made without one. */
export function appServerAddress(address: string | undefined, development: boolean) {
  const set = address?.trim();
  if (set) return set;
  return development ? DEVELOPMENT_ADDRESS : undefined;
}
