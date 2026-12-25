import type { ConfigContext, ExpoConfig } from "expo/config";

// The app settings are in app.json. This file only stops an EAS build that has no server address.
// Expo loads this file on its own, so it cannot import other files from the app.

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::1]"]);

/**
 * Why an EAS build profile cannot be built with this address, or `undefined` when it can.
 * Builds outside EAS (no profile, for example the phone tests and `npx expo start`) and the
 * development profile are not checked.
 */
export function buildAddressProblem(profile: string | undefined, address: string | undefined) {
  if (!profile || profile === "development") return undefined;
  const fix = `Set EXPO_PUBLIC_API_URL to the https:// address of the server for the "${profile}" profile in eas.json or the EAS environment.`;
  const set = address?.trim();
  if (!set) return `The "${profile}" build requires a server address for release builds. ${fix}`;
  let url: URL;
  try {
    url = new URL(set);
  } catch {
    return `The "${profile}" build has a server address that is not a web address. ${fix}`;
  }
  if (url.protocol !== "https:")
    return `The "${profile}" build requires an https:// server address for release builds, not ${url.protocol}//. ${fix}`;
  if (url.username || url.password)
    return `The "${profile}" build has a server address with a user name or password in it. ${fix}`;
  if (LOCAL_HOSTS.has(url.hostname))
    return `The "${profile}" build has a server address on this computer (${url.hostname}). ${fix}`;
  return undefined;
}

export function appConfig({ config }: ConfigContext): ExpoConfig {
  const problem = buildAddressProblem(
    process.env.EAS_BUILD_PROFILE,
    process.env.EXPO_PUBLIC_API_URL,
  );
  if (problem) throw new Error(problem);
  return config as ExpoConfig;
}

export default appConfig;
