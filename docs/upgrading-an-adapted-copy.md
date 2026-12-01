# Upgrade an adapted Satchel copy

Keep company-specific files in their own directory and commit any changes to
shared seed files separately. Keep the last adopted upstream tag or commit in
your adaptation notes. Preserve seed identity, migration history and package
pins. Settings entered in Firm, intake forms, workflow templates and assignments
live in the installation and travel with its archive. Keep source files and an
installation archive together in your recovery plan.

1. Stop local serving and take a fresh [firm archive](backup-and-restore.md) on
   your current version. The backup guide covers using the in-app download if
   an older CLI refuses the export. Retain that archive and record the source
   commit.
2. Fetch your Satchel upstream. Choose an explicit release tag or commit from
   its history and review the changes since the last version you adopted.
   From your company branch, create a disposable worktree for the upgrade.

   ```sh
   git fetch upstream --tags
   git diff --stat <last-adopted> <next-release>
   git worktree add -b upgrade/satchel ../satchel-upgrade HEAD
   cd ../satchel-upgrade
   git merge --no-commit --no-ff <next-release>
   ```

   Use `origin` in place of `upstream` when it names Satchel. Replace the
   angle-bracketed arguments with the actual refs. If you copied sources without
   retaining Git history, first reconstruct a branch from the exact release you
   adopted and apply your customization commits on that branch.
3. Inspect `git status` and review both sides of any shared-file conflict.
   Preserve upstream dependency, migration and authorization changes. Reapply
   the smallest required company behavior and test it through its normal entry
   point. If the merge is unsuitable, use `git merge --abort` in the rehearsal
   worktree. Regenerate source locks from the resolved staged tree using the
   commands in `AGENTS.md`. Preserve upstream contract projections and regenerate
   with the contract commands only if you also resolve changes to the contract.
4. Install the candidate's pinned dependencies. Restore a copy of the archive
   into the candidate's empty local state. Follow the fresh-checkout commands in
   [Backup and restore](backup-and-restore.md). Check a representative record,
   its originals, category and workflow, and sign in as both the owner and an
   assigned staff member. Run focused tests and `rer verify` from the stopped
   checkout. If the new version requires an intermediate archive or schema
   version, follow its release notes and repeat the rehearsal.
5. Commit the verified merge and advance the company branch to it. To roll back
   after data has been migrated, restore the pre-upgrade archive into a fresh
   checkout at the recorded source commit. Keep the upgraded state available
   until you have accounted for writes made since the backup.
