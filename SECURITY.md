# Security (LeadFlow)
## Threat model (STRIDE summary)
- **Spoofing:** argon2id passwords, 12+ chars, common/username/last-5 reuse blocked, lockout after 5 failures (per account), login rate limit 5/15 min, mandatory TOTP 2FA for admins in production, generic login errors, dummy hash for unknown users (timing).
- **Tampering:** Zod strict schemas on every route (no mass assignment), NoSQL sanitize + Mongoose sanitizeFilter/strictQuery, CSRF double-submit token + Origin check, SameSite=Strict httpOnly cookies, payments are never deleted (void with reason).
- **Repudiation:** append-only audit log (logins, failures, 2FA, user/role changes, status changes, payments, attendance, exports, settings).
- **Information disclosure:** role-based serializer plus select:false hides fee/paid/payment/adminNotes from agents; ownership enforced inside queries (no IDOR); no stack traces; pino redaction; CSP, HSTS, nosniff, no-store on API responses.
- **Denial of service:** rate limits (global 100/min, login 5/15 min, writes, exports 5/hour) stored in MongoDB in production, 10 KB body limit, pagination cap 100.
- **Elevation of privilege:** deny-by-default RBAC, only admins create admins, last admin cannot be removed, step-up password confirmation for create-admin, password reset, void payment, export; admin idle timeout 30 min (server side); refresh token rotation with reuse detection.
## OWASP Top 10 mapping
A01 access control: RBAC + query-level ownership. A02 crypto: argon2id, AES-256-GCM for TOTP secrets, TLS required. A03 injection: Zod, sanitize, regex escaping, CSV formula guard. A04 design: step-up, lockout, audit. A05 misconfig: Helmet/CSP/CORS allow-list, env validation, no default credentials. A06 components: `npm audit` in CI, Dependabot recommended. A07 auth: see above. A08 integrity: lockfile, CI. A09 logging: audit log + pino. A10 SSRF: server makes no outbound requests.
## Deployment checklist
1. `NODE_ENV=production`, `JWT_SECRET` 64+ random chars, real `MONGODB_URI` (auth on, least-privilege user, IP allow-list, TLS), `CLIENT_ORIGIN` = https site URL.
2. Run behind HTTPS (reverse proxy / Cloudflare WAF). Admins must enrol 2FA on first login.
3. Commit `package-lock.json`, run `npm audit`, keep dependencies updated.
4. Encrypted backups and a tested restore. Restrict who can read `.env`.
## Secret rotation
Change `JWT_SECRET` (all sessions end and 2FA secrets must be re-enrolled, because they are encrypted with a key derived from it). Reset passwords through the admin UI.
## Incident response
Deactivate affected accounts, use "Log out everywhere", rotate secrets, review the audit log (login_failed, stepup_failed, leads_exported, user_created), restore from backup if data was altered, notify affected clients as required by law.
## Known gaps
No QR code for 2FA enrolment (key shown as text), cookies do not use the `__Host-` prefix, no CAPTCHA, no field-level encryption of phone/email, no anomaly detection beyond in-app notifications. Get an independent review or penetration test before handling real client data.
