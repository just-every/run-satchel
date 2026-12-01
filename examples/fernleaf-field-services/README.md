# Fernleaf Field Services

Fernleaf is a fictional 40-person Portland landscaping company with three field
crews. North and East handle recurring commercial grounds care. Projects handles
irrigation repairs and landscape enhancements. The pilot follows an office
dispatcher and one crew coordinator through customer intake, job opening and
handoff. It uses the seed's existing names for staff roles and records.

## Configure the pilot

1. In a fresh local installation, finish owner setup. Open **Firm → Import a
   firm settings file**, upload [firm-settings.json](firm-settings.json), and
   choose **Import settings**.
2. In **Matters → Intake forms**, use the intake values in
   [pilot.json](pilot.json). Choose **GRO · Recurring grounds care** for the
   practice area, and enter the signed-in owner's email as assignee. Create a
   draft, publish it and open its link in a signed-out browser. The customer
   sees Fernleaf's name, green accent, property-specific summary prompt and
   consent. Submit a test request as Ellis Goodwin for weekly mowing and edging
   at Maple Court. Keep the receipt so you can recognize it in **Intake
   submissions** on the lead.
3. In **Matters → Workflows → New workflow**, name the workflow **New property
   dispatch** and choose **On matter opening (proposed for review)**. Paste
   the steps below. Use the version note from the pilot file.

   ```text
   access | task | Confirm site access and arrival window | 0 | high
   crew | task | Brief assigned crew on site hazards and scope | 1 | normal
   ```

4. Create the two sample jobs through **Run conflict search → Open reviewed
   matter**, selecting the corresponding practice area for each. Review the
   recorded parties before opening each sample. Under **Lead pipeline**, choose
   **Convert Ellis Goodwin**, select the Maple Court job and choose **Link
   opened matter** to keep the request and its receipt tied to the job. With
   Maple Court selected as the current matter, open **Workflows**, preview
   **New property dispatch** and approve both steps. The day offsets start at
   approval.
5. Use **Reports → Report practice → Recurring grounds care → Apply report
   filters → Show Case status** for the searchable list by category. **Export
   Case status** saves the same cohort with `practiceCode` set to `GRO`. Clear
   the filter to see both jobs. The register's text search uses the client, job
   title and matter number.
6. Save Maya as an **Assistant**, grant her **Matter access** on Maple Court and
   send her invitation. In a separate browser session, sign in as Maya. She can
   find Maple Court and read its workflow. In **Tasks**, complete **Confirm site
   access and arrival window** with the site manager's confirmation as evidence.
   Cedar Annex stays outside her access. The principal reviews workflow changes,
   accesses firm reports and manages archives. Follow the
   [staff verification steps](../../docs/team-and-preparations.md).

## Rehearse an upgrade and recovery

Take a [private archive](../../docs/backup-and-restore.md), then follow the
[upstream upgrade procedure](../../docs/upgrading-an-adapted-copy.md). In the
rehearsal checkout, verify that the public form, category filter, workflow,
Maya's assignment and task completion survive. Reinvite Maya for the fresh
installation. Attach a test site plan when you submit the public inquiry and
upload a second small original on Maple Court under **Documents → Add a
document** before taking the backup. Check the recovered bytes of both files.

For the Git rehearsal, the example was committed separately on `v0.1.0` and
merged with the later Satchel main commit `a977a50`. The example files and their
source-lock entries merged cleanly. A second trial edited the same workspace
CSS as upstream and conflicted in both that file and `sources.lock.json`.
The resolution kept upstream's wordmark wrapping, reapplied the trial's font
size, then regenerated and checked the lock.

The adaptation is the two example files and the records entered through
Satchel. Public form styling uses a shared per-form extension. The legal seed's
staff review and access rules still apply to this pilot.
