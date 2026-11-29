# Website patch - 28 November 2026

- Added a dedicated Admin login tab and `Admin/login.html`; workers and administrators use separate sign-in forms.
- Fixed registration success feedback being cleared immediately after account creation.
- Worker login accepts username, email, or phone; Admin Owner 1 and appointed administrators use the Admin Portal form.
- Added church branch management with required address fields and optional OpenStreetMap pin/coordinate selection.
- Added announcements for all workers and administrators, workers only, or administrators only, with optional branch targeting and read receipts.
- Added Admin Owner 1 actions to suspend, sack, reassign, reactivate, and archive workers.
- Added an owner-protected deleted-workers archive with restore and permanent-delete actions, plus `Admin/deleted-workers.html`.
- Added two administrator role templates and their PDF job descriptions.
- Added a second Supabase migration and an owner-only worker lifecycle Edge Function foundation.
- Kept the project organized under `Admin`, `Js`, `Css`, and `Supabase/migrations` / `Supabase/functions`.
