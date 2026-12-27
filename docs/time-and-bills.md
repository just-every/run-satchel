# Time and bills

Open **Time & bills** and check **Current matter**. Everyone assigned to the matter can record work; the principal or a lawyer prepares, approves and exports bills.

## Check a week and correct minutes

1. Choose **Time** in **Time & bills**. Set **Week of**. If you have time recorded, open **Your week by matter**. The week covers all matters on your timesheet, even when **Current matter** names just one. Each matter shows its own available, reserved, unposted and posted nonbillable time. Rejected drafts do not count.
2. For a new draft, check **Current matter**, select a day, enter the work and minutes, and choose **Add to timesheet**. For an existing draft, match the matter number, day, description and minutes. Change **Time spent (min)** to a whole number from 1 to 1,440 and choose **Save draft**. Before posting that day or week, save the new duration or restore the saved number to undo the edit.
3. Check the worked minutes. A corrected row shows its original length when the source is available. **Post day** covers every remaining draft on that day across matters. **Submit week** covers the week. Posted time is final. Only available posted work can be selected for a new draft.

## Preview hours and review a return

To compare matters without selecting anything, switch **Current matter** on **Time** and read **Available time across all dates**. Open **Unbilled entries** to see individual rows. This total includes work recorded outside your timesheet. A draft preview narrows it to the chosen period.

- In **Prebill runs**, expand **Prepare a prebill run**, set **Period starts** and **Period ends**, and check a matter. Open **Preview hours**. Uncheck work to leave it for later. Check another matter to compare its own selection. The preview counts worked minutes, even when a rounded quantity differs.
- To revise a preview, change the source checkboxes and reopen **Preview hours**. Closing the panel or switching matters keeps your choices on this page. New or changed time stays unchecked during review. A page reload discards unsaved choices. You can stop here without preparing anything.
- For an existing run, open its title and find **Returned for revision**. Its time stays reserved. Open **Preview hours** and uncheck **Keep** on the matching row. This also checks **Exclude this source and release its reservation** in the line review below. Compare **Available now** with **Available after revision**. Closing and reopening the preview keeps the proposed exclusion. Check **Keep** again to undo. A revision must retain at least one source. For a local preview, stop before **Save reviewed prebill lines**. Nothing has been released.
- After a saved revision, reopen the run. **Released from this draft and available** distinguishes released time from other available work. A row already reserved elsewhere is unavailable. Older entries without a traceable first duration show just their recorded minutes.

## Record work

1. Under **Record work**, choose **Time** or **Disbursement** in **Entry type**.
2. Enter the **Date** and **Description**.
3. For time, enter whole **Minutes** and **Hourly rate (USD cents)**. For a disbursement, enter **Amount (USD cents)**.
4. Choose **Record entry** and check **Unbilled work**.

Amounts and rates use whole USD cents: a $250 hourly rate is `25000`; a $42.50 disbursement is `4250`. A 90-minute entry at `25000` produces $375.00. Time charges round to the nearest cent, with half cents rounded up.

## Draft time from matter activity

In **Weekly timesheet**, choose a week, turn on **Activity suggestions**, then choose **Check for activity**. The queue is private to your account. It includes available email originals and document versions you saved, plus elapsed, uncancelled appointments you organized or were invited to. Quarantined uploads remain outside the queue. An email filing suggests five minutes, a document save suggests 15 minutes and an appointment uses its scheduled duration.

Open the source, check the estimated start and duration, and edit the work description and billability. Merge overlapping suggestions for the same matter and day, or adjust their times. Use **Discard suggestion** to exclude an item. Checking again keeps decisions for unchanged sources. If an unposted appointment moves after acceptance, reject the stale draft and check again to review the new time.

Use **Accept to timesheet** to add the reviewed suggestion as a draft. **Post day** or **Submit week** records it for billing. You can turn off suggestions at any time and continue reviewing drafts you already accepted.

## Review and export a bill

1. Check every entry in **Unbilled work**. Enter **Bill title** and **Bill date**.
2. Choose **Prepare bill from all unbilled work**. This includes all entries currently shown as unbilled and reserves them for that bill.
3. Under **Reviewed bill packages**, inspect the draft's exact lines, date and total.
4. Enter a **Review note**, then choose **Approve exact bill**.
5. Choose **Download reviewed CSV**. Keep the file with your accounting records.

Preparing a bill accepts between 1 and 100 source entries. A source entry belongs to only one live original bill. To discard a draft, expand **Discard draft**, give a **Reason**, and choose **Void draft**; its sources return to unbilled work.

The downloaded CSV preserves the approved package. Downloading it again retains the same reviewed contents. If another person changes a bill while you review it, reload and review the current revision before deciding.

## Correct an exported amount

1. On the exported package, expand **Prepare a correction**.
2. Choose **Source line**. Enter **Correct total for this source (USD cents)**, a **Reason** and **Date**.
3. Choose **Prepare correction for review**.
4. Inspect the correction package, enter its **Review note**, choose **Approve exact bill**, then **Download reviewed CSV**.

Enter the desired total for the source, not the adjustment. Changing a $375.00 source to $350.00 means entering `35000`; the correction is −$25.00. The original export stays unchanged. For another correction, use the latest reviewed correction after exporting it.
