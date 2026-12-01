# Adapt Satchel to your organization

Start with [Clone and run](../README.md#clone-and-run). Use a fresh checkout or a
separate Git worktree to try a configuration against an empty local database.
The [Atlas Robotics example](../examples/atlas-robotics/README.md) has a complete
sample brand, a firm settings file and a walkthrough from intake to CSV export.

## Set the installation brand

Copy the example's `branding.json` to your own profile and set these values.

| Field | Where it appears |
| --- | --- |
| `name` | Installed Lobby, sign-in and owner setup, staff workspace, client portal and browser titles. Up to 80 characters. |
| `primaryColor` | Accent for the installed Lobby and primary actions. Use a six-digit hex colour. The command chooses readable button text. |
| `purpose` | The optional sentence on the Lobby after owner setup. Include `{deployment}` where the application name belongs. |
| `workspaceLabel` | The optional label next to the staff workspace name. Up to 80 characters. |

From the checkout root, stop a running app and apply the profile.

```sh
rer dev --stop
node scripts/brand.mjs path/to/branding.json
rer dev
```

The command updates `src/branding.json` and the accent tokens in
`public/rer-theme.css`. Both files are public source. In a checkout without an
applied profile, RER's setup fields `APP_NAME` and `PRIMARY_COLOR` can set the
name and accent. Once you apply a profile, it takes precedence over saved setup
answers. Apply another profile to change it. Keep your profile and its generated
changes in your own checkout. The Satchel run site has its own editorial copy.

## Configure a category and intake rule

In **Firm → Practice areas**, the principal can enter the categories used when
opening matters. Use a stable 2–6 character code and a descriptive name. Where
you already have settings, add an area to the current form and save it. A
`satchel-firm-settings/1` file imported through **Firm → Import a firm settings
file** replaces the full firm settings, including offices and practice areas.
Use **Download firm settings** to start from an existing installation.

In **Firm → Matter numbering**, a pattern containing `{practice}` requires a
practice area on each new matter. Set the starting sequence and padding, then
save the pattern. Inspect [Matter numbers](matters.md#matter-numbers) for the
tokens and when a change takes effect. People still review a fresh conflict
search and confirm authority before opening a matter.

On **Matters**, choose the area in **Open reviewed matter**. The **Matter
register** shows and filters by both code and name, and **Search the firm**
matches both. For a CSV, use **Reports → Report practice**, apply the filter and
choose **Export Case status**. The CSV carries the stable code in `practiceCode`.
The read and export doors respect the viewer's matter access.

For additional attributes on an individual matter, use versioned **Matter
types** and the **Matter fields** panel after opening. The workspace search
matches stored custom fields. The standard Case status CSV includes the practice
code. Choose a practice area for a category you need at intake and in that CSV.

Satchel's firm and office contact fields require US phone numbers and addresses.
You can set an IANA timezone such as `Europe/Berlin` for day-to-day work. Billing
and reviewed financial records use USD. The Atlas pilot uses a US deployments
office for the legal records it manages in this workspace.
