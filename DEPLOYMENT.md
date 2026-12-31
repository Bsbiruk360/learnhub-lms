# LearnHub LMS — run and deploy

## Requirements

- Node.js 22.13 or newer (Node 22.16+ recommended), or Docker with Docker Compose.
- No npm packages need to be installed for the native Node.js setup.

## Run locally (Node.js)

1. Open a terminal in this folder.
2. Start with your own admin credentials:

   **macOS/Linux**
   ```sh
   ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD='use-a-long-unique-password' npm start
   ```

   **PowerShell**
   ```powershell
   $env:ADMIN_EMAIL='admin@example.com'
   $env:ADMIN_PASSWORD='use-a-long-unique-password'
   npm start
   ```

3. Visit http://localhost:3000.
4. Sign in with the admin credentials. In Admin, add instructor accounts. Instructors can then publish courses; students can register themselves.

The database (`lms.db`), uploaded materials (`uploads/`), and backups (`backups/`) are stored next to the app by default. Keep these data directories backed up.

## Run with Docker Compose

1. Copy `.env.example` to `.env` and change `ADMIN_EMAIL` and `ADMIN_PASSWORD` to private values.
2. Run `docker compose up --build -d` from this folder.
3. Open http://localhost:3000.
4. View startup logs with `docker compose logs -f learnhub` and stop with `docker compose down`.

Docker Compose keeps the database, uploaded files, and backups in the persistent `learnhub_data` volume. `docker compose down -v` deletes that volume and all LMS data; avoid it unless you intentionally want to reset the site.

## Production deployment checklist

- Use a host that supports Node.js 22.13+ or Docker and persistent storage. SQLite needs a persistent writable disk; do not deploy this app to an ephemeral filesystem.
- Set `ADMIN_EMAIL` and a strong `ADMIN_PASSWORD` before the very first start. The initial admin password is printed once if you do not set it. Save it securely.
- In production (`NODE_ENV=production`, which the Docker image sets), session cookies receive the Secure flag and HSTS is enabled automatically, so the site must be served over HTTPS (localhost also works). Set `SECURE=1` when HTTPS is configured outside production. `SECURE=0` turns both off and is only for plain-HTTP testing on a private network.
- Requests that change data are refused when the browser reports they come from another website. If your reverse proxy rewrites the `Host` header, set `TRUST_PROXY_HOPS` (so `X-Forwarded-Host` is used) or list your public address in `ALLOWED_ORIGINS`.
- When using a trusted reverse proxy, set `TRUST_PROXY_HOPS` to the exact number of trusted proxies in front of the app (or use `TRUST_PROXY=1` for one proxy). The proxy must overwrite/append `X-Forwarded-For` consistently; never expose the app port directly when trusting forwarded headers.
- Keep automatic backups enabled and periodically copy the `backups/` directory off the server. Test restores before relying on them.
- Use HTTPS, keep Node.js patched, restrict server access, and monitor disk capacity because uploads and backups consume storage.
- Test registration, login/logout, instructor creation, course publishing, lesson files, assignments, grading, notifications, and backup/restore after deployment.

## Tests

Run `npm test`. The current suite has 77 tests covering authentication hardening, admin password resets, community access and cleanup, lesson files, materials, assignments, grading, announcements, notifications, Docker secret exclusions, backups, sign-in queueing, cross-site request blocking, upload limits, photo access and the v2.9.14 UI fixes (text size, phone layouts, dark mode, wording). Run it with Node.js 22.13 or newer using `npm test`.

## Project structure

- `server.js` — Node.js HTTP server, API routes, authentication, and SQLite persistence.
- `public/` — website frontend (HTML, CSS, JavaScript).
- `restore.js` — backup listing and restore utility.
- `tests/` — automated regression tests.

The app uses Node's built-in `node:sqlite`, so `npm install` is not required. All frontend assets (AngularJS, Bootstrap, Tabler icons) are bundled in `public/vendor`; nothing loads from a CDN.

## Known limitation

The frontend uses AngularJS 1.8.3, which no longer receives security updates. The app avoids its risky features (no `ng-bind-html`, no `$sce`) and runs under a strict Content-Security-Policy, so the current risk is low, but a move to a maintained framework should be planned.
