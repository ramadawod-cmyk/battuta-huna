# Emails

Supabase doesn't send our emails itself. Its **Send Email hook** posts each one to
`netlify/functions/send-email.ts`, which writes it in the traveller's site language and sends it
through Resend from `support@battutahuna.com`.

- **Design and layout:** `netlify/functions/_shared/emails.ts`.
- **Words:** the `email.*` keys in `src/lib/i18n/en.ts` and `ar.ts`, so they appear in the copy reference (`docs/copy/`) and go through review.
- **Images:** `public/email/`, served from `https://battutahuna.com/email/`. Email apps need absolute image URLs, so new images show only after a release to `main`.
- **Samples:** `sign-in-en.html` and `sign-in-ar.html` here are rendered with a sample code by `netlify/functions/_shared/send-email.test.ts` (test files must stay out of the top of `netlify/functions/`, where Netlify treats every file as a function). Update them with `npx vitest run -u netlify/functions/_shared/send-email.test.ts`.
- **Language:** the language saved on the account (`auth-proxy`'s `sendOtp` saves the site language there before asking for the code), else the profile's language, else English.

## Settings

| Where | Setting |
|---|---|
| Netlify (each site) | `RESEND_API_KEY`, `SEND_EMAIL_HOOK_SECRET` (the `v1,whsec_...` secret Supabase shows), optional `EMAIL_FROM` |
| Supabase (each project) | Authentication → Hooks → Send Email → HTTPS → `https://<site>/.netlify/functions/send-email` |
