# Loan Scheduler

Track loan payments, see the interest still to pay, and understand how floating rates and extra payments change your tenure. Plain HTML, CSS and JavaScript: no build step, no server, no account. Private: data stays in your browser.

## Your data is not in this repository

Loan data is kept in the visitor's own browser. Everyone who opens the site starts with an empty app or a made-up sample. Use **Settings > Download backup** to keep a copy or move to another device.

**Never commit a backup file.** `.gitignore` already blocks `*backup*.json` and a `private/` folder.

## Put it on GitHub Pages

1. Copy everything in this folder to the top level of your repository, including the hidden files `.gitignore` and `.nojekyll`.
2. If you are replacing the old version, delete `GV - loan_schedule_V2.0.html`, `JS/` and `CSS/` first. `JS/loan_schedule.js` holds personal transactions. On Windows and macOS `JS` and `js` are the same folder, so delete the old ones before copying.
3. Commit and push.
4. On GitHub open **Settings > Pages**, choose **Deploy from a branch**, then your main branch and **/ (root)**.
5. The site appears at `https://<your-username>.github.io/<repository>/`.

Deleting a file does not remove it from earlier commits. If the repository is public and must not show the old transactions, start a new repository, or rewrite the history with `git filter-repo`.

To try it locally, open `index.html`.

## How interest is worked out

| Method | Calculation |
|---|---|
| Daily balance, 365 days | Closing balance of each day x that day's rate / 365, added on the posting day |
| Daily balance, 360 days | The same, divided by 360 |
| Monthly reducing | Opening balance x rate / 12; matches the standard EMI formula |

The rate is looked up for every day, so a change in mid-month splits that month. Recorded interest is always used as entered; months without an entry are estimated.

## Files

| Path | Purpose |
|---|---|
| `js/engine.js` | All calculations, with no page code |
| `js/store.js` | Browser storage, backup, CSV import, sample loan |
| `js/charts.js` | Chart styling |
| `js/app.js` | Pages, forms and actions |
| `tests/` | Run with `node --test tests/engine.test.js` |
| `vendor/` | Chart.js, jsPDF and jsPDF-AutoTable (MIT) |
| `fonts/` | Geologica (SIL Open Font License) |

CSV import needs the columns `Date, Type, Amount, Note`. Dates may be `YYYY-MM-DD` or `DD/MM/YYYY`.

Figures are estimates. Your lender's statement is final.
