# Agent instructions

## Launch for review

When asked to launch, run or review this app, run this from the checkout root
and nothing else:

```sh
rer dev
```

- It installs and sets up a fresh checkout by itself and prints progress; a
  first launch can take several minutes. Give the shell tool at least 10
  minutes. If the tool times out, run the same `rer dev` again: it resumes.
- Never run install, setup, reset or deploy for this, and never ask for an
  email, port, password or answers file.
- If RER fails to download pinned Node or pnpm, use the README's user-local
  toolchain fallback, then retry `rer dev` from the checkout root.
- Give the owner the `RER_READY` address and the `RER_OPEN` link, and ask
  nothing. `RER_OPEN` is a credential. Share it only with the owner, in this chat. Local dev identity signs in without email.
- Stop the app with `rer dev --stop`. If a start is refused, follow the recovery
  command it prints. For the generic failure after owner claim, see the pinned
  launcher fallback in README.md.

Without `rer` on PATH, install it once with `npx -y @runeditrun/rer cli install`
or the installer script: `curl -fsSL https://runeditrun.com/install.sh | sh`.
For the current shell, run `export PATH="$HOME/.local/bin:$PATH"` after installing.
For a pinned runtime download error, see [the npm fallback](RUN-LOCALLY.md#when-runtime-downloads-fail).

## Work in Satchel

This is a runnable package-mode seed. The checkout pins RER in package.json.
README.md covers a real owner installation, development, backup and deployment.
Run `rer dev --stop` before builds or verification. `rer reset --yes` is destructive.
For company adaptations, start with [the adaptation guide](docs/adapt-satchel.md).

Keep product scope in ACCEPTANCE.md. Private handlers must check the native
session, firm role and matter access themselves. Agents prepare only; people
approve. USD cents are integers. Trust accounting and fund movement stay external.
Preserve immutable original files, reviewed bill artifacts, revision guards,
import provenance and erasure fences. New schema changes use new migrations.

Run focused public-door tests for changes. Keep the suite under 200 tests, with
no pin tests or mock application implementations. Build and deploy do not run
tests. CI is the full wall. Never change package, project, Worker or D1 IDs.
Do not commit private settings, local state, credentials, research or screenshots.
Before public pushes, use Base's publication scan on the exact tree with zero
findings and no added exclusions. Run the pinned scanner with
`node node_modules/@runeditrun/rer/scripts/publish-check.mjs --repo CHECKOUT --ref HEAD`
from the working checkout, passing a clean checkout of the commit to publish as
`CHECKOUT`. The scanner needs Gitleaks 8.30.1 and uses the GitHub CLI to verify
repository-link visibility. Do not alter sibling repositories.

## Contract projections and source lock

After changing a clause's Status row, regenerate its acceptance section and the
clause register with `node scripts/contract-docs.mjs write --clauses MOVE-001,MOVE-002`,
then use the same command with `check` instead of `write`. The `--clauses` list
names the rows being worked; other acceptance sections are preserved.
Stage new files before running `node scripts/edition-authoring/cli.mjs lock`;
`node scripts/edition-authoring/cli.mjs check` verifies the final source lock.

Lander-Regenerate: node scripts/contract-docs.mjs write --clauses BASE-AGENT-001,BASE-AGENT-002,BASE-AGENT-003,BASE-AGENT-004,BASE-AGENT-005,BASE-AGENT-006,BASE-AGENT-007,BASE-AGENT-008,BASE-AGENT-009,BASE-AGENT-010,BASE-AGENT-011,BASE-AGENT-012,BASE-AGENT-013
