# Admin portal

Invite-only staff app: React, Vite, Refine, Tailwind 3.4 and shadcn-style components. Talks to Supabase with the **publishable key only**; every rule is enforced by the database (RLS), including the requirement for a second factor.

## Sign-in flow

1. Email and password (accounts are created by invitation; public sign-up is turned off in Supabase).
2. First time: choose a password, then set up an authenticator app (TOTP). After that: enter the 6-digit code.
3. The database only answers a session that has passed the second factor (`aal2`) and belongs to active staff.

Each page sits inside `Guard` (`src/components/Guard.tsx`), which sends anyone in the wrong state to the right page. The decision logic is `src/lib/gate.ts` (unit-tested).

## Run locally

```
cd motrox-platform
npm install
npm run dev -w @motrox/admin     # http://localhost:5173
```

Needs `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `motrox-platform/.env.local` (public values only; never the secret key).

## Deploy (Vercel)

Root directory `motrox-platform`; `vercel.json` sets install, build, output and security headers. Set the two `VITE_` variables in the Vercel project settings. **Moving to Hostinger (admin.motroxauto.ae):** the workflow `deploy-admin.yml` builds and uploads it, with its rules in `hosting/admin.htaccess` (see `docs/hostinger.md`, "The admin on Hostinger"). Vercel stays until it is retired.
