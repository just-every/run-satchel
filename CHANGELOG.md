# Changelog

## 0.1.9 — 2026-12-27

Imported source history now stays with the matter you selected. In 0.1.8 and earlier, switching matters quickly could show the previous matter’s historic invoice and PDF link in that panel, or leave the panel blank. Saved records and invoices were not changed.

Keep rer 0.2.239 and existing installation settings. No new migrations. Reload tabs left open across the update.

To go back, serve v0.1.8 again on the same data and settings. Matters, imported history, invoices and PDFs stay, but the fault returns. There, reopen the intended matter and check the invoice against the original source before you use the imported history or its PDF.

## 0.1.8 — 2026-12-27

Time corrections retain recorded minutes. Pre-bill previews show selected, reserved, excluded and available minutes by project, including what would change if a returned draft were revised.

Keep rer 0.2.239 and existing installation settings. No new migrations.

To go back, serve v0.1.7 again on the same data and settings. Time entries, corrections, drafts and invoices stay. The preview's selected, reserved, excluded and available minutes go away until you return.

## 0.1.7 — 2026-12-17

Satchel's staff workspace opens on the work in front of you. Navigation is grouped by Practice, Schedule, Oversight and Administration. Matters starts with a searchable register and the selected matter beside it. Time & bills starts with the week, one-tap days and an Add time button. On a phone, every section is reachable from All sections, the pickers are labelled and the whole register shows in the page.

Version 0.1.6 was tagged but never released, so 0.1.7 is the first release with this workspace and supersedes it. The browser journeys now match the Current matter picker label exactly.

No migrations. It stays on rer 0.2.239. Update from 0.1.5 with the normal procedure and frozen dependencies, and preserve local settings and all unexpired access denials.

## 0.1.6 — 2026-12-17

Tagged but never released. Superseded by 0.1.7, which carries the same product.

## 0.1.5 — 2026-12-12

Business can now verify the active owner of this Satchel installation. When you’re signed in, Open app takes you straight to the practice workspace. Revoking one Business access token leaves other tokens working.

Uses rer 0.2.239. Apply `0139_agent_access_revocations.sql` before updating the Worker.

## 0.1.4 — 2026-12-06

- **Isolated application preparation completes.** The command adapter declares the hosted setup-token owner bootstrap: it posts the private setup token to `/auth/bootstrap`, returns to `/` and keeps an existing owner. rer's isolated build guest admits this declaration, where 0.1.3's function-valued owner name was refused before deployment. Local installs keep their own lifecycle, and the signed `/auth/owner-claim` route in `rer-setup.json` is unchanged.
- **No migrations.** It stays on rer 0.2.200.

## 0.1.3 — 2026-12-05

- Fresh installations include **Open matter deadlines** under **Reports → Saved reports**. It is an owner-only report with a CSV export and no delivery schedule.
- Pin rer 0.2.200 and refresh the Base agent door. The new installer-grants table adds schema only. Satchel leaves installer grants disabled.
- Includes the work already on main since 0.1.2. See RELEASE.json for the full migration list.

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
