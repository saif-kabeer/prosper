# Prosper Academy bills

A Google Sheet with a menu that makes bill and receipt PDFs and emails them to students and parents.
Student data stays in the sheet. Nothing in this folder holds names, emails or keys.

## What is here

- `Code.gs`: the script behind the sheet's "Prosper bills" menu.
- `appsscript.json`: script settings (time zone Asia/Dhaka).
- `template/build_template.py`: builds the bill layout as HTML. Google Drive turns it into the template Doc.
- `template/fix_requests.py`: prints the Docs API requests that set A4, margins and column widths after upload.
- `template/edupen-logo.png`: EduPen logo, exported from the faculty posters Figma file.

## Install the script (once)

1. Open the "Prosper Academy bills" sheet.
2. Extensions > Apps Script.
3. Delete what is in `Code.gs` there, paste this folder's `Code.gs`, save.
4. Project Settings > tick "Show appsscript.json", then paste this folder's `appsscript.json` over it.
5. Reload the sheet. A "Prosper bills" menu appears.
6. Prosper bills > Set up sheet. Google asks for permission the first time; allow it.

## Monthly use

1. Keep Classes, Students and Enrolments current. A student name must be spelled the same in every tab.
2. Prosper bills > Create this month's bills. Check the Bills tab.
3. Prosper bills > Send unsent bills.
4. When someone pays: select their row in Bills > Mark paid and send receipt.
5. New offline student: select their row in Students > New admission bill, then Send unsent bills.

To change a bill before sending: delete its row, fix the enrolment or discount, create again.

## What the PDF hides

- No parent name: no Parent field.
- No discount on any line: no Monthly fee and Discount columns.
- Admission bill: no Due by field.
- Receipt: no "How to pay" band.
- Online student: no EduPen logo and no venue address (layout not checked yet).

## Email

Settings tab > "Send with":

- `Brevo`: sends from `invoices@prosper.academy`. Needs a Brevo key (Prosper bills > Set Brevo key) and the DNS records Brevo lists for the domain.
- `Gmail`: sends from the Google account that runs the script. For testing before Brevo is ready.

Settings tab > "Copy bills to": addresses, separated by commas, that get a hidden copy of every bill and receipt. Test bills are not copied.

## Rebuild the template

Only needed if the layout changes.

1. `python template/build_template.py <repo root> <output folder>`
2. Upload the HTML to Drive as a Google Doc.
3. Read the Doc with the Docs API, save the JSON, run `python template/fix_requests.py <json>` and send the printed requests as a batch update.
4. Put the new Doc's ID in Settings > "Template doc ID".
