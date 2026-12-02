# Agent instructions

## Launch for review

When asked to launch, run or review this app as it is (a local look; nothing is
being set up for a company), run these two lines from the checkout root
(the second with the version the first prints) and nothing else:

```sh
npm view @runeditrun/rer time dist-tags --json | node -e 'const p=JSON.parse(require("fs").readFileSync(0)),t=p.time,l=t[p["dist-tags"].latest];console.log(Object.keys(t).filter(v=>/^\d+\.\d+\.\d+$/.test(v)&&t[v]<=l&&Date.now()-Date.parse(t[v])>=6e5).sort((a,b)=>t[a]<t[b]?-1:1).pop())'
npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev
```

- It installs and sets up a fresh checkout by itself and prints progress; a
  first launch can take several minutes. Give the shell tool at least 10
  minutes. If the tool times out, run the same `rer dev` again: it resumes.
- Never run install, setup, reset or deploy for a review launch, and never ask
  for an email, port, password or answers file. These rules cover review
  launches only, not setting the seed up for a company (next section).
- Give the owner the `RER_READY` address and the `RER_OPEN` link, and ask
  nothing. `RER_OPEN` is a credential: share it only with the owner, in this
  chat. Independently authored apps use their own declared sign-in flow.
- Stop the app with `rer dev --stop`. If a start is refused, the message names
  the cause and the next command: run that command.

Never install `rer` or change PATH for this. Every `rer` in this file means
`npx -y --cache .rer-home/npm @runeditrun/rer@VERSION`, run from the project folder (Node 22 or later;
with none, that is your first fix), so `rer dev` is that line followed by `dev`.
`VERSION` is one rer version for the whole session: the newest npm has listed for at least
10 minutes (for minutes after each publish, `@latest` can name a version npm cannot install yet).
Print it once with the first line of the launch block and write that number into every
command, as rer's own messages do.
A person who wants a bare `rer` can run `npx -y @runeditrun/rer cli install` themselves.

## Set up for a company

To set this seed up for a company (its name, brand and data, a deploy to its own
Cloudflare account, or a connection to the company's own agent), do not use the
review launch above. Follow
[github.com/runeditrun/agent-harness](https://github.com/runeditrun/agent-harness):
its `README.md`, then `skills/bring-it-up`. There, asking the owner for the
company's name and details is right.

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
