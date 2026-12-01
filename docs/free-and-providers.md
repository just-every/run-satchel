# Free software and provider charges

Satchel is free and open source under the MIT license. There is no Satchel license fee, subscription, paywall, seat charge or matter limit, and the app never asks for a payment, plan or license key. You run it on your own computer or server, including your own Cloudflare account. [Get started](getting-started.md) shows the run command.

"100% free" describes Satchel software. Providers you connect bill your firm directly under their own terms: payment providers such as LawPay and Stripe, e-signature providers such as DocuSign and Inkwell, accounting providers such as QuickBooks Online and Xero, and your hosting, mail, SMS, court-rule and filing providers. Satchel adds no charge, markup or resale fee to any of them.

## Before you connect a provider

The principal opens **Team & safety**, then **Provider charges**. Each provider is listed with the statement that it bills the firm directly and that Satchel's charge is none. For a provider, enter the address of the provider's own terms page, tick that you inspected them, and choose **Record provider review**. The review is recorded with your name and the time in the action audit.

Satchel connects a provider only after that review. Until the principal records it, the connection is refused and the message names the provider. Later provider features, including payments, e-signature, accounting and SMS follow-up, use the same check.

## Two-signer engagement letters with Inkwell

Give Satchel's runtime the HTTPS origin of your self-hosted Inkwell installation in `INKWELL_ORIGIN` and store the scoped Inkwell credential in the runtime secret `INKWELL_API_KEY`. In Inkwell, bind the credential to a sender for the firm with `envelopes:send`, `envelopes:read` and `artifacts:read`. Enable the Inkwell API send policy for this sender and configure Inkwell's signer mail. Inkwell applies its own internal approval policy if configured. The Satchel principal records the Inkwell provider review before any send or status check.

In **Matters**, run a conflict search for the lead's client and adverse party, include the payer in the additional names, and record counsel's disposition. Resolve any custodian referrals and record any required waivers. In the lead's **Engagement letter** panel, enter the client and payer email addresses, the attorney and paralegal rates in USD cents, and the scope and terms. Download the exact PDF, review it, and approve the send. Inkwell requests the client's signature first and the payer's signature second. Use **Check Inkwell signatures** to refresh the status, including a decline or expiry. If a send has no confirmed outcome, find the Satchel agreement reference in Inkwell and reconcile by envelope ID.

Once both signers have signed, Satchel checks Inkwell's fingerprints for the signed PDF and certificate. **Open engaged matter** requires a current conflict review and files both originals under the matter's **Documents** in the same operation. If the original review became stale, run a fresh search for all the same names and carry forward the restrictions approved before sending. Record the dispositions and select the new search before opening. If Inkwell extended an expired envelope, check its status again before preparing a replacement. When merging duplicates, keep the lead with the engagement letter. Each PDF is limited to 1 MiB.
