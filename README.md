# OmniDose console

Web app for following an OmniDose smart medication dispenser. It uses the same branding as the OmniDose landing page and is bilingual, with Arabic first and English second.

## Tabs
- **Dashboard:** the next dose (time, medicines and countdown), today's progress, upcoming doses, device status and recent activity. It also has the **alert-chain test**: the patient gets a WhatsApp reminder, and if the drawer isn't opened within the escalation time (15 minutes by default), the first caregiver gets a WhatsApp alert.
- **Device:** medication schedule, caregivers (in alert order), reminders and alerts, Ramadan mode, patient details, and device and Wi‑Fi settings.
- **Account:** profile, password, language, time format, fast demo mode, your devices, and sign out.

There are also login and registration pages, and a device switcher at the top of the page.

## Demo account
`Asim` / `123456` is a caregiver with two devices:
- **Dad's OmniDose** (Abdulaziz): 3 doses a day, Ramadan mode set to automatic, uses a family voice.
- **Mom's OmniDose** (Noura): a weekly vitamin D dose, quiet hours, and only 2 compartments loaded, so it shows a refill warning.

## Backend (Supabase + WhatsApp)
- **Accounts, devices and settings** are stored in Supabase: tables `profiles`, `devices` and `alert_tests`, with row-level security so each user sees only their own data. People can log in with a username or an email.
- **WhatsApp:** the `omnidose-alerts` edge function sends messages through the Meta WhatsApp Cloud API. The access token lives only in Supabase secrets.
- **Escalation:** a `pg_cron` job calls the function every minute and messages the first caregiver once a test's time is up, even if no browser is open. The open app also triggers it right on time.
- **Without Supabase:** if the Supabase library can't load, the console falls back to the offline demo stored in the browser.

### One-time setup
1. In the SQL Editor, run `supabase/schema.sql`.
2. In Authentication → Sign In / Providers → Email, turn off **Confirm email** (for testing).
3. In Edge Functions, create `omnidose-alerts`, paste in `supabase/functions/omnidose-alerts/index.ts`, deploy it, then turn off **Verify JWT**.
4. In Edge Functions → Secrets, add `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `CRON_SECRET` and `DEMO_PHONE`.
5. In the SQL Editor, run `supabase/cron.sql`, with your `CRON_SECRET` value pasted in.
6. From each phone that should receive messages, send "Hi" to the WhatsApp test number. This opens WhatsApp's 24-hour window for free-form messages. Alternatively, set `WHATSAPP_TEMPLATE` to an approved template that has one variable.

## Files
`index.html` · `supabase/` (database, cron, edge function) · `assets/app.js` (app logic) · `assets/i18n.js` (all text, AR + EN) · `assets/app.css` (styles) · `assets/omnidose-device.jpg` (device image)

No build step: GitHub Pages serves the files as they are.
