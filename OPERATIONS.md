# Satchel operations

Run all first-party operations from the composed, runnable edition checkout
with `rer`. To get a runnable checkout, run `npx -y @runeditrun/rer dev just-every/run-satchel` (set up only: `npx -y @runeditrun/rer setup just-every/run-satchel`; without Node: `curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-satchel`). Inside that checkout, `rer dev` alone launches it for review. The detailed flags and effects are in
`RUN-LOCALLY.md` and `SEED-COMMAND-CONTRACT.md`.

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

Use the setup prompt instead of the owner-email flag when entering the real
mailbox. Use the private owner entry link printed by `rer dev` to sign in
locally. Stop `dev` with
`rer dev --stop` or Ctrl-C, and stop `preview` with
`rer preview --stop` before build or verification.

```sh
rer verify
rer reset --yes
rer export --output exports/installation.rer
rer import --input exports/installation.rer --yes
rer deploy
rer describe
```

Use `rer describe` to inspect the checkout's actual
capabilities. `rer check --profile first-party` validates the
declared command contract; it does not run application journeys or contact a
provider.

## Local data and recovery

Setup and development use explicit owner identity and real local migrations.
Dev and preview use the same owner and canonical `.wrangler/state`. Keep the
local owner entry link private. Private settings are
kept in `.dev.vars` with mode 0600 and are not copied into build output.

Local export creates a private archive with an integrity receipt and explicit
exclusions. Satchel archives matters, work, bill packages, document originals, deadlines,
preparations and import provenance. Owner/auth, outbox, bookkeeping, private settings and
transient runtime state are excluded. Import validates and restores atomically
into an empty destination; confirmed reset preserves export archives. Run setup
after restore to establish a fresh owner. Each first-party seed verifies local
export/import/export equivalence across its supported resources. Remote transfer
is available only when the adapter declares complete resource coverage.

Preserve ambiguous state and applied migration history. Never place a remote
credential, owner secret or local resource ID in source. A schema change needs
a forward migration and verified transition/recovery.

## Deployment

`rer deploy --dry-run` validates the real owner-account
deployment declaration and builds locally without provider requests. Real
deployment requires privately supplied `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN`, the declared owner/session/setup secrets, and a real
verified mail sender in `deploy.json`. Follow the owner-account deploy-kit
instructions under `node_modules/@runeditrun/rer/modules/deploy-kit`; account scope,
resource ownership, migrations, receipt and health checks are defined there.
Local validation does not prove hosted acceptance, provider delivery or remote
health.

## Hosted installation package

`packaging.json` declares Satchel's Worker, the DB database, the ORIGINALS
bucket and the unchanged migration directory. Run `pnpm run build`, then
`pnpm delivery:spec` to update the committed import specification.
`pnpm check:deployment-spec` compares that specification with the real build.
The descriptor's verification operation requires that comparison.

Run `node scripts/delivery/base/cli.mjs package --config packaging.json --output rer-package`
to produce the descriptor, dispatch-only Managed workflow and delivery artifact.
The package directory and `delivery-artifact` directory are generated outputs.
Packaging creates no installation, deployment, tag or release.

Managed hosting assigns the RER mail provider, sender, relay URL and private
API key. Assisted hosting asks for the selected provider's sender and private
API key, plus the relay URL for RER or the account ID for Cloudflare.
Resend and SendGrid connect directly to the selected provider. Provider
configuration does not grant authority for firm reminders or scheduled sends.
The principal must still record the existing provider review.

## Recovering Business access

Back up the installation before upgrading. Rehearse the migration on a restored
copy. Installer grants stay with the installation and never travel in archives.
Same-installation backups retain Business token denials. If an older backup
lacks any active denials, carry them forward or keep Business bearer access
closed until those tokens expire. Keep revocation enforcement in place through
the last such expiry before returning to an older Worker. Leave applied migrations,
current settings and live data intact.
