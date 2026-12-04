# Changelog

## 0.1.3 — 2026-12-04

- **Company setup opens with first content.** Satchel uses the company name and optional public practice choices to create an editable inquiry form linked to the private lead pipeline.
- **Runs on rer 0.2.190.** The refreshed agent door uses Base's standalone policy defaults for authenticated agents and the signed company policy when paired.
- **Instructions for coding agents.** Base's setup, adaptation, deployment and update instructions now lead into Satchel's legal data safeguards.
- **Upgrade from 0.1.2.** The 21 migrations in `RELEASE.json` add firm, matter, portal, billing and agent workflow data. Back up the installation and rehearse the upgrade on a restored copy.

## 0.1.2 — 2026-12-02

- **Setup finishes inside an agent sandbox that refuses `ps`.** The pinned platform moves from rer 0.2.143 to 0.2.163: `install`, `build`, `setup` and `dev` no longer stop with "Could not read process identities" when the host will not show the process table (an outside Codex agent in workspace-write hit this after the dependencies downloaded).
- **Agent door copy at Base 729ab12a.** A Business token is refused until a signed policy envelope binds the Business, a missing Business settings row reads as a stopped Business, and a relay pull passes rows whose audit row is gone. rer 0.2.163's agent-door conformance passes 1412/1412.
- **AGENTS.md runs rer from the project folder.** The launch block uses `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION`, with no global install or PATH change, and points company set-up to the agent harness.
- **No migrations.**

## 0.1.1 — 2026-12-02

- **Long company names wrap on a phone.** The workspace, client portal and sign-in wordmark lets the company name shrink within its flex item and break inside an unusually long word, so "Marlow & Pike Advisory" and "Northern Rivers Community Legal Centre" no longer scroll the page sideways at 390 px. The logo keeps its size and the name is never truncated.
- **Platform and migrations unchanged.** It stays on rer 0.2.143 and adds no migrations.

## 0.1.0 — 2026-11-27

The first release. Satchel is practice management for a 1–10 lawyer US firm, and it runs in your own Cloudflare account.

- **Runs on rer 0.2.143.** The pinned platform moves from 0.2.91.
- **Mail optional.** `MAIL_PROVIDER=none` deploys with no sender or mail key: the owner signs in with `rer signin`, and sign-in email, letters, invoice notices, reminders, follow-ups, portal notices and report emails are refused and recorded as `mail_off` without contacting a provider. A configured provider works as before.
- **Agent door refreshed.** The agent-door and Business-settings copies move to Base c2efb501 (auth-first MCP negotiation, the Business decision relay, durable Business stop and roster retirement), so rer 0.2.143's agent-door conformance passes. Migrations 0133 (agent-door upgrade from the 0.2.94 schema, as Base's ADOPTING.md prescribes) and 0134 (Business roster tombstones) advance the existing tables.
- **Demo follows releases.** The run-demo workflow redeploys the demo at each published release's tag (Base fc087acf), instead of on pushes to main.

### Not in this release

CONTRACT.md tracks the product contract: 106 clauses done, 56 partial and 54 missing at this release. Trust funds stay in the firm's existing trust ledger.

### Earlier work

- Pin RER 0.2.30: the hosted demo runs on the native Worker Loader host (each visitor gets an isolate with its own SQLite storage); vendored Base copies refreshed from `rer-v0.2.30`.
- Apply Satchel’s picked paper, cognac leather and brass style across the run site, sign-in, setup and workspace.
- Add a static run site with local run instructions and Markdown owner guides; keep the installed Lobby.
- Pin RER 0.2.20 and add a run-site workflow with deployment disabled until the release gate enables it.
