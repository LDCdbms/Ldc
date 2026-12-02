# LDC Photo Albums Patch

## What this patch adds

- A public Photo Albums directory page and five separate album pages:
  - Ministers Councils
  - Officiating Ministers (Section One)
  - Officiating Ministers (Section Two)
  - LDC PRESIDENT (FOUNDER)
  - LDC (GENERAL OVERSEER)
- An Admin Portal control at **Website Settings → Photo albums**.
- Each uploaded card stores a person's name, office name or role, destination album, image and publication status.
- Draft cards remain hidden from visitors until an authorized administrator publishes them.
- Administrators can edit card names/roles, publish, unpublish or delete photo cards.
- Founder and General Overseer album cards use a larger presentation.
- Public albums use two columns on mobile and four columns on desktop.
- Photos are optimized in the browser before upload; the original selected file may be up to 20 MB, and the optimized upload must be 8 MB or less.
- Admin album lists and public pages refresh after updates, on return to the page, and periodically.
- Photo lists are paginated in the background, so there is no hard-coded card-count limit in the pages.

## Deployment

1. Back up the current website files.
2. Copy the patch files into the matching project folders, preserving the folder structure. The ZIP contains only changed and new files.
3. Apply `Supabase/migrations/20261202150000_ldc_photo_albums.sql` in the Supabase SQL Editor. It creates the photo-card table, public image bucket and access policies. Do this before uploading any photos.
4. Deploy the updated website files to the same Cloudflare Worker/static asset deployment used by the current LDC site.
5. Sign in to **Admin Portal → Website Settings → Photo albums**. Admin Owner 1 can manage albums immediately. To delegate this to another administrator, assign the new **Photo Albums Administrator** role to that person in **Administrator team**. This role grants album access only.
6. Upload a photograph, choose its destination album, enter the person's name and office/role, then choose **Save as draft** or **Publish photo**.

## Public URLs after deployment

- `photo-albums.html`
- `photo-album-ministers-councils.html`
- `photo-album-officiating-ministers-section-one.html`
- `photo-album-officiating-ministers-section-two.html`
- `photo-album-ldc-president-founder.html`
- `photo-album-ldc-general-overseer.html`

## Notes

- No service-role key is added to the browser.
- Public album pages can query published photo-card records only. The image bucket uses public object URLs so approved photos can display without a visitor login; anonymous bucket listing is not granted. Upload and delete actions remain restricted by Supabase Storage policies. Draft cards are not linked or displayed on public album pages.
- The album cards are not stored in localStorage, so uploads and edits are shared across devices after the migration is applied.

## Publishing recommendations

- Confirm the person has approved the photograph for public church use before uploading it.
- Verify the spelling of the full name and official office or ministry title before publishing.
- Use clear, well-lit portrait photographs and keep a separate original copy for future replacement.
- Save new uploads as drafts first when a leader needs to review the image or title.
