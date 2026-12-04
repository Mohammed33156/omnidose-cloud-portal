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

## Current limits (demo build)
- Accounts and settings are saved in the browser's `localStorage`. All saving goes through the `db` helpers in `assets/app.js`, so it can later be moved to a cloud backend.
- WhatsApp messages are **simulated** until `CONFIG.whatsappEndpoint` in `assets/app.js` is set to a backend function. The app sends that function `{ to, text, kind, deviceId, testId }`.
- The escalation timer runs in the open browser tab. A server-side timer will come with the backend.

## Files
`index.html` · `assets/app.js` (app logic) · `assets/i18n.js` (all text, AR + EN) · `assets/app.css` (styles) · `assets/omnidose-device.jpg` (device image)

No build step: GitHub Pages serves the files as they are.
