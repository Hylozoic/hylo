# Rendering email in the repo

Hylo is moving email templating off SendWithUs (#1789). The backend can now render an email
itself and send it through SendGrid. Each template is switched over on its own, and switched
back the same way.

## How it works

- **Sources.** `scripts/i18n/i18n-templates/<Name>_i18n/` holds each email's `html.liquid`,
  `subject.liquid`, optional `text.liquid` and sample `template_data.json`. Shared pieces
  (header, footer, macros) are in `scripts/i18n/snippets/`. Translations are the gettext
  catalogs in `scripts/i18n/sendwithus-locales/*.po`. These are the same files that are
  uploaded to SendWithUs, so while both are in use there is one copy of every email.
- **Rendering.** `apps/backend/lib/email/render.js` renders them with Nunjucks:
  `renderEmail(templateIdOrName, data, locale)` returns `{ subject, html, text }`. The text
  part comes from `text.liquid`, or from the HTML when there is none. A locale without a
  catalog uses another catalog for the same language (`pt-PT` reads `pt-BR`), then English.
- **Sending.** `apps/backend/lib/email/transport/` has three transports: `sendgrid`, `file`
  (writes each email to `apps/backend/tmp/emails`) and `none`.
- **Choosing.** `Email.js` is unchanged for its callers. For each send it asks
  `usesNativeEmail(templateId)`; anything else goes to SendWithUs as before.

## Settings

| Variable | Meaning |
|---|---|
| `EMAIL_PROVIDER` | `native` renders every template that has a source here. Anything else: SendWithUs. |
| `NATIVE_EMAIL_TEMPLATES` | Templates to render here while `EMAIL_PROVIDER` is not `native`. Names (`Password_Reset`) or SendWithUs ids, comma separated. |
| `SENDWITHUS_EMAIL_TEMPLATES` | Templates to leave with SendWithUs while `EMAIL_PROVIDER=native`. |
| `EMAIL_TRANSPORT` | `sendgrid`, `file` or `none`. Unset: `sendgrid` when `SENDGRID_API_KEY` is set, otherwise `file` (and an error in production). |
| `SENDGRID_API_KEY` | A SendGrid key with Mail Send permission. |
| `EMAIL_FILE_DIR` | Where the `file` transport writes. |

Nothing is sent under `NODE_ENV=test` or `DISABLE_EMAIL_SENDING=1`, whichever provider is chosen.

If an email cannot be rendered, the failure is reported to Sentry and the email goes out
through SendWithUs instead. If SendGrid refuses an email there is no fallback, because it
may already have accepted it.

Emails sent this way carry the template name as a SendGrid category and as the
`hylo_template` custom argument.

## Looking at emails

```bash
cd apps/backend
yarn email:preview            # every template in English
yarn email:preview es-ES      # in a locale
yarn email:preview all        # in every locale
```

This writes `apps/backend/tmp/email-previews/index.html`. To see what the app really sends
in development, set `NATIVE_EMAIL_TEMPLATES` (or `EMAIL_PROVIDER=native`) with
`EMAIL_TRANSPORT=file`.

## Before switching a template over

1. **Check the source matches SendWithUs.** With a production `SENDWITHUS_KEY`:
   ```bash
   node scripts/i18n/download-templates.js           # lists what differs
   node scripts/i18n/download-templates.js --write   # updates the repo; review the diff
   ```
   The snippets matter most. `header_redesign` and `footer_redesign` were rebuilt from a
   template that had them inlined, `macro_actor_pill` was written from its CSS, and
   `macro_post_icon` renders nothing; none of them has been compared with the live snippet.
2. **Preview it** in each locale and compare with a recent real email.
3. **Send it to yourself** from staging with the template in `NATIVE_EMAIL_TEMPLATES`, and
   read it in Gmail, Outlook and Apple Mail.
4. Add the template to `NATIVE_EMAIL_TEMPLATES` in production. To go back, take it out.

## What is not covered yet

- Templates with no source in the repo keep going through SendWithUs: the user import email
  (`UserImport.js`) and the two donation emails.
- The paid-content emails are sent with the ids of the older SendWithUs templates and the
  `Redesign 2025` version. Here they render from the `_i18n` sources, which were made from
  those; compare them before switching.
- `version_name` is ignored: there is one source per email.
- SendWithUs's "View this email in a browser" link has no equivalent, so it is left out.
- Four strings in the digest ("in your Hylo groups", "in %(post_location)s",
  "in %(groups_label)s") have no entry in the catalogs and stay in English, as they do today.
