# Voyage

Voyage is a collaborative trip planner. It is a mobile-first web app (installable as a PWA), and the same interface runs in iOS and Android apps through Capacitor. People can plan a trip together: a day-by-day itinerary, a map, a budget, imported bookings, and optional server-side AI generation.

## Features

- **Trips** — Name, destination (automatic cover photo), dates, and a countdown. A trip can be archived and restored without being deleted.
- **Day-by-day itinerary** — Timeline of hotels, activities, and transport. Drag and drop items between days or into a “to plan” list; deletion can be undone.
- **Map** — Mapbox “Voyage” style when a public token is configured; otherwise OpenStreetMap (Leaflet). Numbered markers, photo popups, real driving / walking / cycling routes with distance and duration, a day filter, and automatic framing. Long-press or right-click to add a place. Each stop can open Google Maps directions.
- **Flights** — Flight number, airport search from an offline database of about 4,000 airports, local departure and arrival times with airport time zones, boarding-pass style cards, and great-circle routes on the map. Fares count toward the transport budget. Optional live status (gate, delay) when a provider key is set on the device.
- **Documents** — Boarding passes and attachments (PDF, screenshot, photo) on a flight or activity, available offline, with a scan mode (bright screen, wake lock) for airport barcodes.
- **Booking import** — Import a confirmation (flight, hotel, train, car rental, or activity). Secret values such as PIN or access codes are stripped and not stored.
- **Budget** — Totals for lodging, activities, and transport, including a per-day figure.
- **Collaboration** — Share a trip with a link or code. Signed-in people can edit together; changes are streamed in real time. Offline edits sync when the network returns.
- **Accounts** — Shared-password mode, or individual accounts with Google, Sign in with Apple, and email (magic link plus a one-time code), configured by environment variables.
- **AI itinerary** — “Plan it for me” runs on the server (OpenAI, xAI, Anthropic, or Gemini) and is disabled without an API key. The questionnaire covers dates, travelers, budget, and hotel vs rental preference. After generation, an optional animated journey can play on the map.
- **Reminders** — Web Push on the PWA, or local notifications in the native app, before a flight; an eve-of-departure recap; change alerts on shared trips; calendar export (`.ics`).
- **Language** — A first-launch picker offers ten widely spoken languages and sets document direction (including RTL). The main interface is still French; full UI translation is not implemented yet.
- **Settings** — Light, dark, or system theme (light by default), optional haptics, notifications, and account. A trip can be exported as JSON or a `.voyage` backup.

The app runs locally without API keys (OpenStreetMap, Nominatim, OSRM, Wikipedia photos). Mapbox, Google Places, and AI are optional and configured on the server.

## Tech stack

- **Web client** — Vite 5, vanilla JavaScript, Leaflet, Mapbox GL JS, SortableJS, PDF.js
- **Server** — Node.js 18+ HTTP server; better-sqlite3 for accounts
- **Auth** — Google, Sign in with Apple, email
- **Native** — Capacitor 8 (Android and iOS)
- **PWA** — Web manifest and service worker

## Project structure

```
src/          Web client
server/       API, auth, AI planning, booking import, push
shared/       Logic shared by client and server
android/      Capacitor Android project
ios/          Capacitor iOS project
tests/        Automated tests (`npm test`)
docs/         Auth and Gemini setup notes
```

## Getting started

Requires **Node.js 18 or later**.

```bash
npm install
cp .env.example .env
npm test
npm run build
npm start
```

The app is served at [http://localhost:8787](http://localhost:8787). For hot reload during development, run `npm run server` and `npm run dev` in two terminals (UI on [http://localhost:5173](http://localhost:5173), API on port 8787).

### Native apps

The server must run with `NATIVE_APP=1`. Copy the native env file, set your server URL (https, no trailing slash), then sync Capacitor:

```bash
cp .env.native.example .env.native
# edit VITE_API_BASE
npm run cap:sync
```

`npm run cap:sync` builds the web app in native mode (`VITE_API_BASE` from [`.env.native.example`](.env.native.example) / `.env.native`) and copies it into `android/` and `ios/`. See [NATIVE-APP.md](NATIVE-APP.md) for Android and iOS build details, and [docs/AUTH-SETUP.md](docs/AUTH-SETUP.md) for OAuth setup. Gemini-specific notes are in [docs/GEMINI-SETUP.md](docs/GEMINI-SETUP.md).

## Configuration

Copy [`.env.example`](.env.example) to `.env`. Do not commit real secrets. The table below lists the variables from that file (purpose only; no values).

| Variable | Purpose |
| --- | --- |
| `AUTH_MODE` | Authentication mode: shared password, or individual accounts |
| `AUTH_PROVIDERS` | Enabled sign-in methods, comma-separated: `google`, `apple`, `email` |
| `PASSWORD_LOGIN` | Disable the email-and-password form even when accounts mode is on |
| `PUBLIC_URL` | Public origin of the server (email links and invitations); no trailing slash |
| `NATIVE_APP` | Enable CORS and bearer tokens for the Capacitor app |
| `TRUST_PROXY` | Trust forwarded headers from a reverse proxy |
| `GOOGLE_CLIENT_ID_WEB` | Google OAuth client ID for the web app |
| `GOOGLE_CLIENT_ID_ANDROID` | Google OAuth client ID for Android |
| `GOOGLE_CLIENT_ID_IOS` | Google OAuth client ID for iOS |
| `APPLE_SIGNIN` | Hide Sign in with Apple even if it is listed in `AUTH_PROVIDERS` |
| `APPLE_BUNDLE_ID` | Apple bundle ID of the native app |
| `APPLE_SERVICE_ID` | Apple Services ID for the web flow |
| `APPLE_REDIRECT_URI` | Redirect URI registered with Apple |
| `APPLE_TEAM_ID` | Apple Developer Team ID |
| `APPLE_KEY_ID` | Apple Sign in key ID |
| `APPLE_PRIVATE_KEY_FILE` | Path to the Sign in with Apple private key file (kept outside the repository) |
| `EMAIL_LOGIN` | Disable email login even if it is listed in `AUTH_PROVIDERS` |
| `MAIL_TRANSPORT` | How auth email is sent: log to the console, Resend, or a webhook |
| `MAIL_FROM` | From address for auth emails |
| `RESEND_API_KEY` | API key when using Resend |
| `MAIL_WEBHOOK_URL` | Endpoint when using the webhook mail transport |
| `MAIL_WEBHOOK_SECRET` | Shared secret for the mail webhook |
| `AI_PROVIDER` | AI backend: `openai`, `xai`, `anthropic`, or `gemini` |
| `AI_API_KEY` | API key for the chosen AI provider (AI stays off if unset) |
| `AI_MODEL` | Optional model override |
| `AI_DAILY_LIMIT` | Daily cap on AI generations |
| `AI_MOCK` | Use a mock planner (for tests and demos, no live model) |
| `GEMINI_BACKEND` | Gemini access path (for example Vertex) |
| `GEMINI_PROJECT` | Google Cloud project for Vertex AI |
| `GEMINI_LOCATION` | Gemini / Vertex region |
| `UNLIMITED_AI_EMAILS` | Verified account emails, comma-separated, exempt from the AI trip cap |
| `MAPBOX_ACCESS_TOKEN` | Public Mapbox token (`pk.` only) for the Voyage map style; served after login. Leave unset to keep OpenStreetMap |

The native web build also reads `VITE_API_BASE` from `.env.native` (see [`.env.native.example`](.env.native.example)): the absolute public URL of the Voyage server, baked in at build time.

## About this repository

This repository is a cleaned, history-free snapshot for review. It does not include production secrets or the production server configuration.

## Status

The web app and PWA can be run locally and hosted with the Node server in this repository. Native Android and iOS shells (Capacitor 8, application id `app.voyage.planner`) are included and under development. They are not published on the App Store or Google Play.
