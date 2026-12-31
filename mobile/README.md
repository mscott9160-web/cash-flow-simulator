# Cashflow Mobile

Expo React Native client for the Cashflow Simulator API.

## Features

- Login and registration
- Secure token storage with `expo-secure-store`
- Guided setup in four short steps: balance, pay, bills, and everyday spending. Each step is saved at once, and skipped ones can be finished later
- One sentence that says whether the balance could go below $0
- Daily projection dashboard
- Negative-day summary
- Safe to spend today, with a cushion you choose
- Try a purchase against the plan before making it. Nothing is saved
- Light, Dark, Ocean, and Dusk themes, or match the device. The choice is saved on the phone
- One suggested bill date change at a time, with its own result, Apply, and Undo
- Demo onboarding is intentionally scoped to web for this release; mobile keeps the authenticated login/register flow and does not create synthetic accounts.
- Add, edit, pause, resume, and delete income and bills

## Local Development

```powershell
cd mobile
npm install
$env:EXPO_PUBLIC_API_URL = 'http://192.168.1.183:8000'
npx expo start --dev-client --lan
```

The mobile project uses Expo SDK 57 and an Expo development build. For a physical iPhone, use the host computer's LAN IP and keep both devices on the same Wi-Fi network.

## Build A Development Client

```powershell
npx eas build --platform ios --profile development
```

Build again after changing `app.json`. For example, "Match device" cannot show Dark on an iPhone that has a build made before themes were added.

Install the resulting development build on the registered device, then run Metro with `npx expo start --dev-client --lan`.

## Release Builds

An EAS build with any profile other than `development` requires a server address for release builds. `app.config.ts` stops the build unless `EXPO_PUBLIC_API_URL` is an `https://` address that is not on the build computer. The `staging` profile sets the staging address in `eas.json`. The `production` and `preview` profiles have no address yet, so they do not build until one is added to `eas.json` or the EAS environment.

Only a development run uses `http://localhost:8000` when no address is set. A release build without an address shows a message instead of connecting to the phone itself.

Ship releases only through EAS Build. A release built another way (for example `npx expo run:android --variant release`) is not checked.

## Checks

```powershell
npm run typecheck
npx expo-doctor
npm run export
```

### Phone tests

The **Phone tests** workflow on GitHub builds the real app and uses it on an iPhone simulator and an Android emulator. It runs for pull requests that change `mobile/`, `backend/`, or the workflow, and can be started by hand from the Actions tab. It uses made-up data and a temporary API, never staging.

- The steps are in `e2e/plan.yaml` and run with [Maestro](https://docs.maestro.dev/).
- Each run keeps screenshots and logs for 14 days under **Artifacts**. Look there first when a test fails.
- On Android, `e2e/large-font.yaml` also opens the plan with the phone's text at twice its size (`font_scale 2.0`) and checks that every tab is on the screen. Its `android-large-font-*` pictures show whether a tab name is cut short.
- To run them on your own computer, install Maestro and the backend requirements, open a simulator or emulator with the app installed, and run `bash mobile/e2e/run.sh` from the repository root. Build the app with `EXPO_PUBLIC_API_URL` set to `http://localhost:8000`, or `http://10.0.2.2:8000` for Android. An Android release build also needs the manifest change in the workflow, because Android blocks plain HTTP.

The app stores the bearer token and selected account ID in `expo-secure-store`. Financial recommendations only change your plan in the app; it does not initiate real payments.
