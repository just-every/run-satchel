# Import Filevine projects

## Export the project register

1. In Filevine's **Report Builder**, choose **List of Projects** and filter to one organization. Select `Org Name`, `Project ID`, `Name`, `Client Full Name`, `Create Date`, `Phase`, and `Phase Date`. Add `Project Number` to preserve your firm's numbers and `Project Type` to retain it in history. To include finished projects, set **Include Archived Projects** to **Yes**. In **Run Report**, right-click the ungrouped results and choose **Export Loaded Data → CSV**. Filevine exports the current page. Export pages of up to 500 rows separately as UTF-8 CSV, with up to 1 MB per file. [Report Builder instructions](https://support.filevine.com/hc/en-us/articles/360004186471-Build-a-Report) · [Archived projects instructions](https://support.filevine.com/hc/en-us/articles/360004140452-Archived-Phase)

## Review and import

1. As principal, open **Move in → Whole firm move** and upload the **Filevine List of Projects CSV**. Enter the archived phase names your firm uses, one per line. The default is `Archived`. Choose **Preview whole firm move** and resolve any errors by CSV line before choosing **Commit reviewed package**.
2. Use the package checkpoint to apply the client records and review each matter. Enter the adverse party from the project file or confirm the file names none. Search for conflicts, review the matches, then record your conclusion and authorize the import. The journal lets you resume and download the exact original CSV.

## What Satchel keeps

Satchel uses `FV-<Project ID>` when the project number is blank. It keeps the calendar date shown in Filevine and closes matters whose phase matches the archived phase names you supplied. Client names come from the report and are recorded per project because this report shape contains no client IDs. The preview lists columns retained in source history without a native matter field, including the project type, phase date and optional report columns. The principal can inspect the raw project row from matter history, subject to the matter's ethical wall. Replaying an unchanged project keeps the existing matter. Changed source rows and number collisions require reconciliation.

The project register is part of Satchel's Filevine migration contract (MOVE-006). Firm-wide counts, financial totals and cutover approval require reconciliation. Documents, role assignments, structured custom sections, tasks, billing and other history require separate exports and import support. [Example Filevine CSV](../fixtures/filevine-list-of-projects.csv)
