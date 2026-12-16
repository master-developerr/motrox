# Google Sheet copy of the enquiries

Every enquiry that is sent, and every entry a visitor started but never sent, is also written to one Google Sheet with two tabs:

| Tab | What is on it |
|---|---|
| Sent enquiries | One row per enquiry: reference, time (Dubai), name, phone, email, car, service, message, contact preference, page, status, verified, source, IP address, country. The staff's internal note is never sent. |
| Unfinished entries | Entries that were never sent: reference, started, last typed, name, phone, email, car, service, message, page, source, times updated, IP address, country. When the visitor later sends the enquiry, the row leaves this tab and the enquiry appears on the other one. |

The sheet is a **copy**. Staff keep working in the admin. A change made in the sheet is not sent back, and an enquiry deleted in the admin (or by the retention job) stays in the sheet.

## How it works

1. The Worker's 2-minute timer asks the database which rows changed since last time (`sheet_sync_pending`).
2. It sends them to a small Google Apps Script that belongs to the sheet (`docs/google-sheet-script.gs`).
3. The script finds each row by its reference (column A) and updates it, or adds it. Sending a row twice never makes a duplicate.
4. Only when the script answers "ok" does the Worker move its marker forward (`sheet_sync_advance`). If anything fails, the same rows are sent again two minutes later.

A person who is still typing is not sent until they have been quiet for 2 minutes. A freshly sent enquiry is sent about 10 seconds later, so a normal enquiry shows up in the sheet within 2 to 3 minutes.

Nothing is sent until the Worker has both secrets below. Without them the timer skips the sheet completely.

## Set up (once)

### 1. The sheet and the script (in the Motrox Google account)

1. Sign in to Google as the Motrox account and create a new Google Sheet. Name it, for example, "Motrox enquiries". Leave it empty.
2. In the sheet: **Extensions > Apps Script**.
3. Delete what is in the editor, paste the whole of `docs/google-sheet-script.gs`, and save (the disk icon).
4. Left menu: **Project Settings** (the gear) > **Script properties** > **Add script property**. Name: `TOKEN`. Value: the long random password (see step 3 below; it is the same value that goes on the Worker). Save.
5. **Deploy > New deployment** > the gear next to "Select type" > **Web app**. Description: "Motrox". **Execute as: Me**. **Who has access: Anyone**. Press Deploy and allow the permissions Google asks for (Google may say the app is not verified: Advanced > Go to project). Copy the **Web app URL** (it ends in `/exec`).

"Anyone" only means the address can be called without a Google sign-in. The script refuses every call that does not carry the TOKEN, and the address is long and not listed anywhere.

Test: open the Web app URL in a browser. It must show `{"ok":true,"message":"Motrox sheet script is running"}` and no data.

### 2. Who can open the sheet

Share the sheet only with the people who should see it (**Share**, add their email addresses, role Viewer or Editor). Keep "General access" on **Restricted**. The sheet holds names, phone numbers, emails and IP addresses.

### 3. The two Worker secrets (the owner types them, never in chat)

From `motrox-platform/apps/api`:

```
npx wrangler secret put SHEETS_WEBHOOK_URL
npx wrangler secret put SHEETS_WEBHOOK_TOKEN
```

Paste the Web app URL for the first and the same TOKEN value for the second. Each command makes a new Worker version (same code).

### 4. Check

Within a few minutes the two existing enquiries and any unfinished entry appear in the sheet. If not: the database table `sheet_sync_state` shows `last_ok`, `last_pushed` and a short `last_error` code per list (`leads` is the Sent tab, `captures` is the Unfinished tab). Codes: `sheet_bad_token` (the TOKEN differs), `http_4xx/5xx` (wrong address, or the deployment is not "Anyone"), `bad_reply`, `timeout`, `network`.

## Changing things later

- **Code changed in the script:** Deploy > Manage deployments > the pencil > Version: New version > Deploy. The address stays the same.
- **Change the TOKEN:** change it in both places (script property and Worker secret) at about the same time. Rows are simply sent again afterwards.
- **Start over / re-send everything:** delete the data rows in a tab and reset the marker in the database (`update sheet_sync_state set cursor_at = 'epoch', cursor_id = 0`). Everything is sent again within a few minutes.
- **Switch it off:** `npx wrangler secret delete SHEETS_WEBHOOK_URL`.
- **Columns:** the column list lives in `apps/api/src/sheets.ts` (`SENT_HEADERS`, `UNFINISHED_HEADERS`). If the columns change the script rewrites the header row by itself; old rows keep their old column positions.

## Privacy

The sheet copies personal data (name, phone, email, message, IP address) to Google. The privacy page must say so (Google Sheets as a processor, who can open it) before relying on it. That wording needs the owner's and the adviser's review.
