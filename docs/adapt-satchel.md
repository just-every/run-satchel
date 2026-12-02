# Adapt Satchel for a company

Start from [a working local checkout](../README.md#clone-and-run). Work on a
branch and use synthetic records while you check the adaptation. Keep the seed's
package, project, Cloudflare Worker and D1 identities.

## Brand the installed app

Edit `src/branding.json`. The `name` appears on the installed Lobby, sign-in,
setup, workspace and client portal. `primaryColor` is a six-digit hex colour for
the primary controls. The optional `purpose` is the Lobby sentence and must
include `{deployment}` where the installation's name belongs. Set
`workspaceLabel` to name the workspace in its header. The app uses its standard
copy for omitted entries. Setup's `APP_NAME` and `PRIMARY_COLOR` answers update
those two values and preserve the other entries.

An intake form has its own versioned title, business name, logo and consent.
Create and publish it under **Matters → Intake forms**, then check its public
link in a signed-out browser. The optional `inquiryIntro`, `inquirySummaryLabel`
and `inquiryReceipt` change the shared public intake copy for this checkout.

## Choose how to classify records

Use **Firm → Practice areas** for a single category attached when a reviewed
matter opens. Give each choice a stable code of two to six letters or digits.
The matter register displays the name and finds either the name or code.
Workspace search matches the same category on matters the viewer can access.
Under **Reports**, use the practice filter and export **Case status** rows.
Each CSV row keeps its exact category in `practiceCode`. An optional
`practiceAreaLabel` in `src/branding.json` renames the category picker on the
matter-opening, intake and lead forms.

Use **Matters → Matter type and fields** for several typed fields tied to a
type version. Create a type for a configured practice area, then select it on
the opened matter and save its values. Workspace search can match those
values for viewers who can read the field profile. The matter register and
Case status CSV use the practice category.

Firm settings require a US address and phone number and use USD billing.
For an empty local prototype outside that scope, the Brightpath example shows
how a fixture can populate the same native practice categories. Those choices
are included in the full firm archive along with the records that use them.

## Change what happens when a record opens

An agent can draft a checklist for a staff member to review. As an owner or
lawyer, open **Matters → Workflows → New workflow**, choose **On matter opening
(proposed for review)** and enter a version note. For a task, enter one line
as `key | task | title | days after approval | priority`. Priorities are
`low`, `normal`, `high` and `urgent`. Open a fresh matter, preview the
proposed run and approve selected steps. Verify that those steps appear in
**Tasks**. A workflow can also start manually or on a configured stage
transition.

See the [Brightpath Physio example](../examples/brightpath-physio/README.md)
for the brand file, category fixture, workflow payload and walkthrough.
Stop the app with `rer dev --stop` before [development checks](../README.md#development).
