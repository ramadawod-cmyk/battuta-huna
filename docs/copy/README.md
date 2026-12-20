# App copy (English and Arabic)

Every piece of text in the app lives in `src/lib/i18n/en.ts` and `src/lib/i18n/ar.ts`, one key per string. This folder is the reference for that copy and its review status.

| File | What it is |
|---|---|
| `copy-reference.csv` | Every key with its English, Arabic and review status. Opens in Excel. Generated. |
| `copy-summary.md` | Counts per area, and any reviewed text that has changed since. Generated. |
| `reviewed.json` | The reviewer's sign-offs: for each reviewed key, the exact English and Arabic they approved, and the date. |

## Statuses

- **Reviewed**: the text is exactly what the reviewer approved.
- **Changed since review**: someone edited the English or Arabic after it was approved. Send it back for review.
- **Not reviewed**: never reviewed (new keys start here).

## Changing copy

1. Edit `en.ts` and `ar.ts`.
2. Run `npm run copy:update` and commit the regenerated files with the change.

The tests fail until step 2 is done, so the reference can't drift from the app.

## After a review round

Apply the reviewer's revised text to `en.ts` / `ar.ts`, then add each key they approved to `reviewed.json` with the final English and Arabic and the date, and run `npm run copy:update`.

## Not covered here yet

The About page (`src/pages/About.tsx`), blog posts (`src/lib/blogPosts.ts`) and city names (`src/lib/cities.ts`) keep their text inside those files, and the Settings page, nearby-place alerts and page title are still English only. They were in the first review sheet but have not been reviewed.
