# Domain migration, Master Admin Console and module control: deployment

One Vercel project serves both applications; the hostname decides which one you get. The database is not migrated or reset.

## Order (do not change it)

1. Back up the Atlas database.
2. **Before deploying the new code**, run `npm run migrate:modules` against production. It adds the five module rows (all enabled) for every organization and never overwrites an existing row. If the code goes live first, every module is refused, because unknown entitlements fail closed.
3. Add the DNS records and Vercel domains (below).
4. Set the environment variables and deploy.
5. Create the Master Admin and enrol MFA.
6. Check the new domains, then redirect the old ones.

## DNS and hosting (manual)

Add these domains to the Vercel project, then create the records Vercel shows (normally CNAME) in the DNS zone of `theroylegalconsultant.com`. Vercel issues the HTTPS certificates.

- `hrms.theroylegalconsultant.com` (HRMS)
- `console.hrms.theroylegalconsultant.com` (Master Admin Console)
- `careers.hrms.theroylegalconsultant.com` (public careers site)

## Environment variables (Vercel, Production)

Production already defaults to the two addresses in the code; set these only to override them.

| Name | Value |
|---|---|
| `PLATFORM_HOST` | `console.hrms.theroylegalconsultant.com` |
| `TENANT_HOSTS` | `hrms.theroylegalconsultant.com=rlc` |
| `PUBLIC_SCHEME` | `https` |
| `BASE_DOMAIN` | keep the current value |
| `ENCRYPTION_KEY` | keep the current value. It now also protects MFA secrets, so changing it forces re-enrolment |

Email, invite and password-reset links follow these values. Cookies are host-only, so everyone signs in again on the new domain. No CORS change is needed (same origin).

## Master Admin

```powershell
npm run platform:admin -- you@example.com "Your Name"
```

Run it with the production `MONGODB_URI`, `PLATFORM_HOST` and `PUBLIC_SCHEME`. It prints a one-time set-password link. At first sign-in the console shows the authenticator QR code. Whoever first signs in with the password enrols the authenticator, so do this at once. Existing platform admins must also enrol. There are no recovery codes: a lost authenticator is reset with the same command plus `--reset-mfa`.

## Old URLs

After the new domains work, set Vercel domain redirects:

- `rlc.hrms.workfonic.com` → `hrms.theroylegalconsultant.com`
- `careers.rlc.hrms.workfonic.com` → `careers.hrms.theroylegalconsultant.com`
- `admin.hrms.workfonic.com` → `console.hrms.theroylegalconsultant.com`

Also check anything outside this repository that points at the old addresses: website links, the careers job feed, integration or device callbacks, bookmarks.

## Checks after deploy

- The console asks for password, then authenticator code; a tenant Super Admin account is refused there.
- Dashboard shows five modules enabled.
- A password-reset email links to the new domain.
- Disable and re-enable one module out of hours and confirm its menu disappears and returns.

## Known limits

- A write already in progress re-checks entitlement at most every 250 ms. Disabling a module during a bulk run (for example payroll processing) can leave partial work.
- Background jobs check entitlement when they start.
- Older notifications and audit entries may still mention a disabled module.
- Holiday calendars are core; with Leave off the menu group is shown as "Holidays".
