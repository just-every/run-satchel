# Satchel: agent instructions

Satchel is a Run Edit Run seed at just-every/run-satchel with the run site run-satchel.com.
Run commands from the seed root. Use the exact `@runeditrun/rer` version in
`package.json` for package-mode seeds. For example, run
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN dev` with the recorded pin.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Run `rer install`, then `rer setup --answers PATH --non-interactive` with
a private mode-0600 JSON file keyed by `rer-setup.json`. Use the company's
approved details and owner mailbox. Keep answers, credentials and sign-in
links out of Git and logs. Use `rer dev` to check setup and sign-in locally.
Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md)
for handover and owner approvals.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the affected
journeys and `rer build`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

## Take an update

Follow [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md)
to merge the release tag and rehearse schema changes on restored data.
For a rer pin move, run `node /path/to/base/foundation/pin-move.mjs --to VERSION`
from the seed root. Review the reported migrations and run the door tests.
Regenerate the edition source lock after the last source or documentation change.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Back up before destructive work and rehearse restore in an empty
destination. Use the product’s signed-in move-in flow to review and reconcile
incoming records. Keep exports private and follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Work in Satchel

Start with the [adaptation guide](docs/adapting-satchel.md). For setup answers,
use `OWNER_EMAIL` and `company.name`. Supply public practice names as
`company.offers` entries with a `name` to add choices to the starter intake.
The principal can edit or unpublish the form under **Matters → Intake forms**.
Set operating and billing defaults separately under **Firm**.

Keep package, project, Worker and D1 IDs stable across updates. Private
handlers check the native session, firm role and matter access. Preserve
conflict and ethical-wall fences, live delegation and consent, immutable
originals, reviewed bill artifacts, revision checks, import provenance and
erasure fences. Agents prepare proposals for human approval. Record whole
USD cents and keep trust accounting and fund movement external.

Run focused public-door tests. Check the 200-test cap with
`node scripts/test-satchel-shard.mjs --check`. Keep local settings, archives,
credentials and screenshots out of Git. Use Base's publication scan on the
exact commit before publication.

After editing a Status row in `CONTRACT.md`, regenerate its acceptance and
clause register with `node scripts/contract-docs.mjs write --clauses MOVE-001`
using the affected IDs. Stage new files before running
`node scripts/edition-authoring/cli.mjs lock` and verify with
`node scripts/edition-authoring/cli.mjs check`.

Lander-Regenerate: node scripts/contract-docs.mjs write --clauses BASE-AGENT-001,BASE-AGENT-002,BASE-AGENT-003,BASE-AGENT-004,BASE-AGENT-005,BASE-AGENT-006,BASE-AGENT-007,BASE-AGENT-008,BASE-AGENT-009,BASE-AGENT-010,BASE-AGENT-011,BASE-AGENT-012,BASE-AGENT-013
