# Clients

Every client is separate from the core: it reads state and events and sends
what I do through the API only. `npm run build:clients` bundles them into
`public/`, which the web Worker serves.

| Folder | Served at | What it is |
|---|---|---|
| `shared/` | | the data client (`api.ts`: requests, the event stream, live or demo mode), the JSON Schema form renderer, push subscription |
| `plain/` | `/` | the plain client: one unstyled page that can do everything except settings |
| `admin/` | `/admin/` | the admin panel: settings (every unit's, drawn from its definitions), agents' models, the Models page, tokens, push devices, problems, backups |
| `pwa/` | `/sw.js`, `/manifest.webmanifest` | the installable app: service worker (pushes, subscription renewal) and manifest |

Rules:

- Keep the data client (`shared/api.ts`) separate from what draws the page.
- A client is in live mode or demo mode, never both; demo mode is labelled DEMO
  and talks only to `/demo/api`.
- The admin panel draws a unit's settings from its `settings.ts` definitions,
  so a new unit needs no client change. Nothing in a client names a department.
- Mail action forms are drawn from the action's input schema; `args.defaults`
  pre-fills fields and `args.choices` ({field: [{id, name}]}) turns text fields
  into lists. The plain client keeps what I have typed when the tray is redrawn.
- `docs/admin-panel-mockup.html` is the admin panel's design reference only; its
  code is not reused.
- App icons are drawn in code by `scripts/build-clients.ts`; there are no image
  files.

Themes (the 3D office in phase 6) live in `themes/<name>/` with their own
`CLAUDE.md`; inside a theme the scene, the data client and the panels stay
separate, and the scene never calls the API.
