# Dependency Audit

**Audit date:** 2026-12-14

## Web

Command:

```powershell
npm audit --omit=dev --audit-level=high
```

Result: **0 vulnerabilities reported**, including development dependencies.

## Mobile

Command:

```powershell
Push-Location mobile
npm audit --omit=dev --audit-level=high
Pop-Location
```

Result: **0 vulnerabilities reported**, down from 7 (2 critical, 1 high, 4 moderate) before this update. The earlier `image-size`, `js-yaml`, and `uuid` findings are no longer reported.

- `npm audit fix` updated `cross-spawn`, `shell-quote`, `terser`, and `ws` within their allowed ranges.
- `@expo/fingerprint` depends on a vulnerable `minimatch` 10 with no patched 10.x release. `mobile/package.json` overrides it to 11, which Expo's own CLI already uses. The fingerprint output was identical before and after. Remove the override once Expo ships a fixed version.
- `xcode` (used by Expo's config plugins at build time) depends on `simple-plist`, which asks for `plist` 3, affected by GHSA-rwwr-mcmf-whxp (fixed in 5.0.1). `mobile/package.json` overrides `plist` to 5. It runs only while building, and the iOS prebuild output was identical before and after. `plist` 5 needs Node 22.12 or newer. The project now uses Node 24: `mobile/package.json` sets `engines` to `>=24`, and every profile in `mobile/eas.json` pins Node 24.24.0; bump that pin with Node security releases. Remove the override once `xcode` or `@expo/config-plugins` depends on `plist` 5 or newer.
- The app stays on Expo SDK 57. Do not run `npm audit fix --force`: it proposes Expo 52, a breaking downgrade.

These packages are build tools. This was checked with Expo Doctor, typecheck, and exports, not with a new EAS build.

## Python

Command, run with the Python 3.12 interpreter used by CI:

```powershell
python -m pip_audit -r backend/requirements.txt
```

Result: **No known vulnerabilities found.**

## Release Decision

- Web: clean for the audited production dependency set.
- Mobile: clean; no force downgrade is approved.
- Python: no known vulnerabilities reported by `pip-audit`.
- CI reruns the web, mobile, and Python audits on every push and pull request.
- Python packages are fixed to exact versions with hashes, and GitHub Actions to commits. CI and the container install the same Python packages.
- Dependabot proposes weekly updates to both. Expo-managed packages are excluded and updated with `npx expo install --fix`.
