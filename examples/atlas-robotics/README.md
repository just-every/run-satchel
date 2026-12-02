# Atlas Robotics deployment contracts

Atlas Robotics is a fictional 120-person Berlin company that supplies autonomous
pallet-moving robots to warehouse operators. Its contracts team wants one place
for US deployment agreements, site acceptance evidence and contractual deadlines.
For this pilot the team's reports use Berlin time and its fictional Boston office
provides the US contact details required by Satchel.

## Start the branded workspace

Use a fresh checkout or a separate Git worktree for the example. Run the
following commands from its root with `rer` on PATH.

```sh
node scripts/brand.mjs examples/atlas-robotics/branding.json
rer dev
```

The branding command writes the checkout's public branding and theme. Open the
local app, complete **Finish setup**, and check the Lobby, sign-in page and
workspace. The workspace heading should say **Atlas Robotics** with the label
**Deployment contracts workspace** and use indigo for primary actions.

## Set up contract intake

1. As the principal, open **Firm → Import a firm settings file**. Import
   [firm-settings.json](firm-settings.json) and confirm **Robot deployment agreements**
   appears under **Practice areas**.
2. In **Firm → Matter numbering**, set **Matter number pattern** to
   `{practice}/{year}/{sequence}`, **Starting sequence number** to `1` and
   **Sequence digits** to `5`. Leave **Separate sequence for each client**
   unchecked, then choose **Save number pattern**. New openings require a
   practice area and receive a shared sequence number.
3. Open **Matters** and run a conflict search using **Elbe Parcel Logistics**
   as the client and **North Quay Integrators** as the adverse party. Review
   the results and record the conclusion. Enter **Memphis pilot rollout** as
   the title and select **RBT · Robot deployment agreements**. Confirm that
   you are authorized and choose **Open reviewed matter**. The first opening
   in 2026 is numbered `RBT/2026/00001`.
4. In the **Matter register**, enter `Robot deployment agreements` in
   **Find a matter**. The rollout entry shows the category. Enter
   `Robot deployment agreements` in **Search the firm** to find the same
   matter in the workspace search.
5. Open **Reports**, select **Robot deployment agreements** in **Report
   practice**, choose **Apply report filters**, then **Export Case status**.
   The rollout row includes the matter number and `RBT` in `practiceCode`.

Satchel's principal or lawyers still review conflicts before each opening.
See the [adaptation guide](../../docs/adapting-satchel.md) for the reusable
settings and their limits.
