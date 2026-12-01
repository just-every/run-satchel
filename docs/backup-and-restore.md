# Backup and restore

The principal manages firm archives and document erasure in **Team & safety**. Store archives privately: they include matter data and original files.

## Download an archive

1. Open **Team & safety**.
2. Under **Backup & restore**, choose **Download firm archive**.
3. Keep the downloaded `.rer` archive in your firm's backup storage.

The `.rer` archive is the full portable export. It includes domain records,
firm settings, custom categories, workflow versions and runs, team role and
assignment records, document originals and versions, public intake originals
and their receipt and consent, reviewed bills and approvals, and import journals
and originals. The separate **Download firm settings** file carries the
settings fields and a download timestamp. Importing that file records new
provenance for the supplied file. Use the `.rer` archive to preserve the
previous settings provenance. Sign-in credentials, sessions, private
configuration, agent and integration keys, and local outboxes are excluded.
Keep custom source files at
the Git commit used for the backup. For a spreadsheet handoff, export the
relevant reports and reviewed bills separately.

For a local checkout, stop serving first and write to a new archive path:

```sh
rer dev --stop
rer export --output exports/firm.rer
```

If an older checkout reports `missing_bucket` for a firm with uploaded
matter originals, start that original checkout and download the archive from
**Team & safety**. Use that archive as input to a newer checkout with the
corrected CLI bucket mapping.

## Restore into an empty installation

Restore requires an empty destination; it does not merge two firms.

1. Sign in as the destination's principal and open **Team & safety**.
2. Expand **Restore into this empty firm** under **Backup & restore**.
3. Select the `.rer` file in **Satchel archive**.
4. Enter `RESTORE` in **Type RESTORE**, then choose **Restore archive**.

The screen streams the selected file; native archive transport has no total-byte ceiling. An upload still in progress asks you to retry the archive after it finishes. Temporary intake tokens and network digests are excluded.

For a CLI rehearsal, start in a separate checkout of the same or compatible
newer Satchel version. Install its pinned dependencies before importing. Keep
the source checkout and its original archive intact. Copy the archive into the
destination's ignored `exports/` directory, then import before adding any data.
An existing compatible UI archive can also be supplied as the input file.
Use the in-app restore when you need the supplied archive's SHA-256 recorded
in the firm action audit. A local CLI restore preserves the action history
carried in the archive.

```sh
pnpm install --frozen-lockfile
mkdir -p exports
cp /path/to/private/backup/firm.rer exports/firm.rer
rer import --input exports/firm.rer --yes
rer setup --owner-email you@example.com
rer dev
```

Use the same owner email when possible so email-based historical assignments
still identify the same person. If the email changes, assign public forms to
an active destination user before accepting inquiries. Re-enter private
configuration and create new agent preparation keys as needed. Have staff
sign in through the destination's mail flow and verify their restored grants.
Check a known matter, its category
and workflow, a downloaded original against its expected bytes or SHA-256, a
reviewed bill package and an import journal before resuming work.

For an original retained in quarantine, compare the recorded SHA-256 before
and after restore. The restored document stays quarantined and its download
remains blocked.

## Legal holds and retention

Counsel (the principal or a lawyer on the matter) manages holds and schedules in **Documents**, under **Legal holds & retention** for the current matter.

- **Place a legal hold** on the whole matter or one document, with a reason. While a hold is active, Satchel refuses to erase or dispose of the documents it covers.
- **Release hold** records who released it and why. Released holds stay in the history.
- **Set a retention schedule** records the date after which the matter's documents, or one document, may be disposed of, and its basis. A newer schedule replaces the older one; a document's own schedule takes precedence over its matter's.

When a schedule passes (in the firm's timezone), the document appears under **Retention disposal** in **Team & safety** for the principal. Documents whose schedule passed while on hold are listed separately and cannot be disposed of. **Approve disposal** removes the bytes of every original version and records a disposal journal of the versions removed. Satchel keeps no previews, OCR text, search indexes or connector caches of documents, so the originals are the only bytes to remove. As with erasure, download a new firm archive afterward.

## Erase document originals

Erasure removes every version's bytes. A document under a legal hold cannot be erased. Names, hashes and decision history remain, and affected deadlines are invalidated.

1. Under **Erase document originals**, choose the **Matter** and expand the document name.
2. Enter its exact name in **Document name to confirm** and record an **Erasure reason**.
3. Choose **Erase all original bytes**.
4. Download a new firm archive and retire older backups according to your firm's retention policy.

An older offline archive cannot know that a later erasure occurred. If an old archive must be restored elsewhere, supply a trusted newer archive containing the erasure journal:

```sh
rer import --input exports/old.rer --journal exports/after-erasure.rer --yes
```

The newer journal prevents restoration of erased original bytes. Prefer the latest archive.
