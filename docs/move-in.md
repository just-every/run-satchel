# Move data into Satchel

The principal uses **Move in** to add Clio contacts to the firm's conflict-search register. Imported contacts still need the normal [matter conflict review](matters.md) before a matter opens.

To bring over a Filevine project register, use the [Filevine import guide](filevine-move-in.md).

## Prepare the contacts file

Use UTF-8 CSV with these four headers, even where cells are empty:

| Header | Value |
| --- | --- |
| `first_name` | Person's first name |
| `last_name` | Person's last name |
| `company` | Company name when both person-name fields are empty |
| `email_address` | Primary email, or empty |

For a person, supply both first and last names. Optional `id` preserves the original contact ID; optional `aliases` adds conflict-search names. A file supports 1–1,000 contacts and at most 1 MB. Satchel expects these headers rather than guessing mappings from an arbitrary export.

Keep source IDs where possible. Without an ID, identity comes from the normalized name and email, so changing either creates a different identity. If a person has a company value too, the person is imported and the company remains in provenance with a warning. Other columns remain in the retained source file and raw row provenance.

See the repository's [import format reference](../IMPORTING.md) and [example CSV](../fixtures/clio-contacts.csv) for preparation details.

## Preview and commit

1. Open **Move in** and select **Contacts CSV**, or enter the CSV in **CSV contents**.
2. Choose **Preview import**. The **Dry run** makes no contact changes. Review its counts, summary, warnings and normalized parties; resolve errors before continuing.
3. Choose **Commit reviewed import** for that exact file. Editing its contents requires another preview.
4. Check **Import journal**. If the job is still applying, choose **Resume** until it completes. Choose **View journal** to inspect its progress and retained source names and hashes.

An identical replay reuses the source import. Changed content for an already imported identity needs deliberate reconciliation; Satchel does not silently overwrite edited or native contacts.

## Undo an import

Choose **Undo import** on the completed job. If its state remains `undoing`, repeat **Undo import** until processing finishes. Use **View journal** to inspect the **Journal and undo report**.

Undo removes only unchanged contacts created by that job. Edited contacts and contacts linked to a matter remain, with their retention reasons in the journal. The originals and import journal are included in your [firm archive](backup-and-restore.md).

## PracticePanther matters

1. In PracticePanther, open **Matters**. Select **Number**, **Matter**, **Contact**, **Status** and **Matter ID**. Include **Opened Date** and **Closed Date** if available. Satchel uses the matter ID when present and falls back to the matter number. If your export combines the number and title in **Matter**, use the **Number - Matter name** display setting in Company Settings. Choose **Export → CSV → View** for your selected columns, or **All** for the full grid. [PracticePanther export instructions](https://support.practicepanther.com/en/articles/8912775-the-modern-matters-grid) · [Display name settings](https://support.practicepanther.com/en/articles/479889-changing-how-names-display)
2. In Satchel, open **Move in**, choose **PracticePanther** as the matter CSV source, upload the downloaded UTF-8 CSV, and choose **Preview matters**. The limit is 1,000 rows and 1 MB per file. Optional dates accept US month/day/year or ISO year-month-day. [Example CSV](https://github.com/just-every/run-satchel/blob/main/fixtures/practicepanther-matters.csv)
3. For each valid row, enter the adverse party, search conflicts, and record your conclusion before importing. Satchel preserves the number, title, client, open or closed status, and any opening date. It records date-only openings at noon in the firm timezone, or UTC before firm setup. The preview lists fields retained only in the source journal, including the closing date and any extra columns. Identical rows are skipped. The preview gives line numbers for conflicting duplicates, invalid values and statuses that need separate handling.

This workflow imports open and closed matters. Pending and archived matters, full client profiles, related records, documents, time, billing and trust history require separate migration work. The journal keeps the original CSV after the first successful row and can reload it to continue the import.
