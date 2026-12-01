# Brightpath Physio

Brightpath Physio is an invented Leeds group with 30 practitioners across City
Centre, Headingley, Chapel Allerton and Horsforth. This example adapts Satchel
for first-visit booking coordination with synthetic records. Satchel's firm
settings and billing still use US addresses and USD. The walkthrough leaves
those settings empty. Use fictional names and booking details throughout.

## Apply the example

Use a fresh checkout and run [the standard local launch](../../README.md#clone-and-run)
once to prepare the owner and D1. Stop it and apply the example from the
checkout root:

```sh
rer dev --stop
cp examples/brightpath-physio/branding.json src/branding.json
pnpm exec wrangler d1 execute foundation --local --persist-to .wrangler/state \
  --file examples/brightpath-physio/clinic-sites.sql
rer dev
```

The SQL fixture adds four clinic choices to the default local database while
the firm settings and matter register are empty. It can be repeated on that
empty workspace. The branding file is a local source edit. Keep it in
your own adaptation branch if you want to retain the example configuration.
If the launcher needed the [pinned command](../../RUN-LOCALLY.md#when-runtime-downloads-fail),
use that command to restart and Ctrl+C in its terminal to stop it.

Open the private owner entry link and complete **Finish setup**. The Lobby,
sign-in and workspace show **Brightpath Physio**. In **Matters → Intake forms**,
create a draft titled **Request a first appointment** with **Physiotherapy
bookings** as the practice, **HEA · Headingley** as the **Clinic site** and
the local owner as assignee. The form's clinic is recorded on each inquiry it
receives. Use the prefilled business name, set review consent to “I agree that
Brightpath Physio may use these details to contact me about this booking
enquiry”, then choose **Publish form** and open the public link in a signed-out
browser. Check the green button,
booking wording and receipt with a synthetic submission. In the owner's
**Lead pipeline**, open **Intake submissions** on the resulting lead and
check its receipt and clinic code.

## Try a first visit

1. In **Matters → Workflows → New workflow**, enter **First-visit booking
   checklist**, choose **On matter opening (proposed for review)** and use
   **First-visit hand-off to the bookings team** as the version note. Paste:

   ```text
   availability | task | Confirm clinic and practitioner availability | 0 | high
   arrival | task | Review arrival and access instructions | 1 | normal
   ```

   The same template is in [workflow.json](workflow.json) for the native
   human-session `POST /api/satchel/workflows` endpoint. Save the template
   once before opening the example record.
2. Run the normal reviewed conflict search using the lead's fictional name
   as the client and a distinct fictional referring organisation as the
   second party. In **Open reviewed matter**, choose **HEA · Headingley**
   under **Clinic site**. Use
   a title such as **First-visit booking** so a search for the clinic can
   only match the category. Complete the existing review and open the record.
   On the lead, choose **Convert** and **Link opened matter** to keep the
   booking record associated with the original inquiry.
3. Find the record in **Matter register** by typing **Headingley**. Search
   for **Headingley** or **HEA** in the workspace search and open its
   **Matters** result. Under **Reports**, filter **Case status** by the
   Headingley practice, open the rows and download the CSV. The
   `practiceCode` column contains `HEA`.
4. Under **Workflows**, the new record has a proposed run. Preview it and
   approve the tasks you want. Check **Tasks** for the approved steps. Dates
   count from approval and the checklist sends no messages or bookings.
