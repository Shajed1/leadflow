# LeadFlow - Agency Lead Management Dashboard (React + Express + MongoDB)

## Quick start (Node 20+)
    npm install
    npm run dev

- First run creates `.env` with random secrets and prints the first admin login (change the password at first login).
- With `MONGODB_URI` empty, an embedded MongoDB is used in development (data kept in `.data/mongo`; the first start downloads a mongod binary, so internet is needed once).
- App: http://localhost:5173   API health: http://localhost:5000/api/v1/health
- Demo data (5 agents, 40 leads, payments, attendance, calls): stop the server, run `npm run seed:demo`, then `npm run dev` again. Agent temporary passwords are printed once.
- Tests: `npm test`

## MongoDB Atlas
1. Open `.env` and replace `<db_password>` in `MONGODB_URI` with your database user password (URL-encode special characters: `@` = `%40`, `#` = `%23`, `/` = `%2F`). Never paste the password into chats or commit `.env`.
2. In Atlas, Network Access: add your IP address (or your server IP). Database Access: the user needs read and write on the `leadflow` database.
3. Restart `npm run dev`. If the placeholder is still there, the app warns loudly and uses the embedded local database instead.

## Production
1. Set in `.env`: `NODE_ENV=production`, a real `MONGODB_URI` (Atlas or self-hosted with auth), `JWT_SECRET` (64+ chars), `ADMIN_PASSWORD`, and `CLIENT_ORIGIN` = your site URL (https).
2. `npm run build` then `npm start` (Express serves the built React app). Put it behind HTTPS (reverse proxy or Cloudflare).

## Roles
- Admin: everything, including payments, attendance, agents, other admins, audit log. Agents: own leads and own profile only; no money data; attendance is view-only.

## Included
Admin/agent roles, multiple admins, leads with status flow, bulk actions, edit, CSV export (password confirmation), payments in CAD/AUD/USD, admin-only attendance with calendar, call log, targets, reports (daily/monthly), notifications, global search, settings, audit log, TOTP 2FA for admins (mandatory in production), step-up password confirmation, password history, server-side admin idle timeout, log out everywhere, MongoDB-backed rate limits in production.
Docker: set `MONGO_PASSWORD` plus the usual secrets in `.env`, then `docker compose up --build`. Security details: see SECURITY.md. After your first `npm install`, commit `package-lock.json`.

## Not included / known gaps
2FA enrolment shows the key as text (no QR), no CAPTCHA, no `__Host-` cookie prefix, no field-level encryption of phone/email. Nothing here has been run in the build environment (no internet), so expect to fix small issues on first run, and get an independent security review before real client data goes live.
