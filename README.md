# Epilogue

Company-controlled Cloudflare Worker and Supabase intake application.

## Deployments

- Production: https://epilogue.trycompound.com
- Alternate production URL: https://epilogue.sam-6f3.workers.dev
- Staging: https://epilogue-staging.sam-6f3.workers.dev
- Operator inbox: append `/admin` to either origin.
- Custom domain connected December 5, 2026. DNS is managed by Cloudflare; registration remains at GoDaddy.

GitHub `main` is connected to the production Worker. Cloudflare installs dependencies and runs `npx wrangler deploy` from the repository root; Wrangler bundles the TypeScript and uploads public assets. No separate framework build is required. Before pushing application changes, run `npm ci` and `npm test`. Deploy staging with `npx wrangler deploy --env staging` and run `npm run test:live` before production.

## Ownership and architecture

The application has no ChatGPT Sites runtime, authentication, D1, or deployment dependency. Public forms call same-origin Worker endpoints. Workers call the Supabase `epilogue-cloudflare` Edge Function using an encrypted server secret. That function authenticates the credential digest and selects a fixed production or staging table; clients cannot choose tables. The Supabase service-role credential stays inside Supabase.

Production and staging have separate Workers, credentials, rate-limit namespaces, submission tables, and notification queues in the same Supabase project. This is logical data isolation, not an independent database or independent failure domain. Do not use staging for real investor information.

The browser receives a private high-entropy capability link. Only its hash is stored. The results page fetches authoritative qualification results; changing URL text cannot change the saved result. The API does not expose addresses or other submitted details through this link. Retries reuse the same ID and token.

## Administrator access

Cloudflare Access application `Epilogue operator` protects `/admin` and `/api/submissions` on both Worker hostnames. Policy `Epilogue owner only` permits only `sam@trycompound.com`. The Worker independently checks the signed JWT issuer, audience, expiration, algorithm, and email. Forged identity headers are rejected. HTTP-only cookies are enabled. Public investor forms require no login.

The custom domain’s `/admin` and `/api/submissions` paths are protected by the same Access application, alongside the existing production and staging paths. Never configure public bypass for the administrator endpoints. Do not enable Worker-wide login on the public intake Worker.

## Secrets

`EPILOGUE_BRIDGE_SECRET` is configured separately in each Cloudflare environment. Never put it in Wrangler vars, Git, browser code, or public logs. Rotating it requires updating its digest in the Edge Function and deploying that function before changing the Worker secret; allow both old and new digests during a live rotation. The old Sites deployment has an independent bridge credential/function.

## Database

Supabase project: `naytmpjcvbbqgkapxuou`. Production tables: `epilogue_submissions`, `epilogue_email_outbox`. Staging tables have `epilogue_staging_` prefixes. RLS is enabled and anon/authenticated table privileges are revoked. Application writes and notification queue inserts are atomic through database triggers.

The project was paused and restored during migration. Confirm a plan/operational policy that meets availability requirements before relying on continuous service. A code rollback does not roll back database migrations.

The migration in this repository adds staging tables and the atomic details notification trigger to the existing production schema. It is not a fresh-database baseline. The earlier production schema is retained in `supabase/reference/initial-schema.sql` for recovery review; do not rerun it on the current project.

## Notifications: sender implemented, authorization pending

Notifications are queued, not delivered. The staging Worker now contains a Gmail OAuth sender and a five-minute schedule. Delivery remains disabled until Google authorization is configured. It requires encrypted `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, and `GMAIL_REFRESH_TOKEN`, plus `GMAIL_DELIVERY_ENABLED=true` and an explicit ISO `GMAIL_START_AT` cutoff. Use the Gmail send scope and authorize `sam@trycompound.com`. No credentials belong in source, logs, or chat. Production has no delivery schedule.

Claims are atomic and restricted to staging queue entries newer than the cutoff. A successful send stores Gmail's message ID. Clear authorization/rate-limit rejections can retry up to five attempts. A timeout, uncertain response, or crashed delivery remains held for reconciliation because Gmail does not offer a send idempotency key. A stable Message-ID helps investigation but is not treated as deduplication. Existing synthetic queue entries must be reviewed before choosing the cutoff. Do not infer delivery from a pending outbox row.

## Verification

`npm test`: qualification checks and Worker request/security tests using a mocked database boundary.
`npm run test:live`: synthetic staging submissions through actual Cloudflare and Supabase, all three outcomes, idempotent retries, details, authorization, and wrong-origin rejection. Writes only to the staging hostname.

Cloudflare logs are enabled. Application error logs exclude investor payloads and private tokens. `/health` confirms the Worker is responding; it does not assert database or email availability.

## Rollback

Use `npx wrangler deployments list --env staging --json` (omit the environment for production) to identify a tested version, then `npx wrangler rollback VERSION --env staging --message 'reason'`. A rollback restores code/configuration for that version, not database data. Check required secrets and Access settings before choosing the target. Verify `/health` and a saved test result after rollback. Staging rollback was exercised during migration and the current version restored afterward.

## DNS configuration

Nameservers are `coco.ns.cloudflare.com` and `tosana.ns.cloudflare.com`. All 13 existing website and email records were compared with GoDaddy and preserved, including the SPF include record missed by the initial scan. Root, www, and _domainconnect remain DNS only. Epilogue uses a Worker Custom Domain, recorded in wrangler.jsonc; staging explicitly has no custom routes. HTTPS, public page, health endpoint, administrator sign-in redirects, existing Vercel website, Google MX records, and SPF include resolution were verified after activation. No email delivery test was performed; Gmail sender setup remains deferred.

## December 7 transaction-flow work (staging)

Branch `launch-transaction-flow` adds investor/outside-funding/share-existence/transfer-permission screening, a populated transaction preview, and private investment-document uploads. Company operating condition does not disqualify a position. Screening is not final purchase acceptance. The preview displays the supplied buyer identity, a $1 purchase price, and a $99 completion fee; it creates no agreement, signature, payment, or tax result.

Staging Worker version: `cd3baf41-18e7-46f6-8e0e-5923daf37dcd`. Supabase bridge version 4 is shared by both environments and retains the existing intake actions. The production customer-facing Worker has not been updated with this branch.

Uploads use `epilogue_documents` / `epilogue_staging_documents` metadata tables and private `epilogue-documents` / `epilogue-staging-documents` buckets. The submission capability is checked before issuing a two-hour, single-object upload URL. Storage paths contain generated identifiers, not user filenames. Clients cannot choose a bucket or overwrite a stored file. The application verifies stored size, declared media type, and a PDF/PNG/JPEG header before marking a file received. This is not malware scanning, ownership verification, or transfer approval. File bytes do not pass through Cloudflare or appear in application logs. Twenty files of up to 10 MB each are allowed per submission; this is a storage limit, not a limit on investment size or number of positions.

Operators retrieve files through the existing JWT-protected `/api/submissions` endpoint. The server issues 60-second attachment download URLs. Public downloads and public database reads are denied. Possession of the investor's private link permits listing filenames and adding documents; it does not permit downloading existing records or reading previously submitted addresses.

Verified December 7: 29 local test groups; 26 live intake/preview checks; 17 live upload checks; browser confirmation of the received-file list and an actual owner-authenticated download. Supabase advisors reported only informational findings: intentionally policy-free RLS tables deny browser roles, and unused email-queue indexes remain until the sender is enabled. No production investor data was used in tests.

Run `npm run test:live` followed by `node tests/uploads-live.mjs` for the full synthetic staging check. The first script writes private synthetic test references to `/tmp/epilogue-live-qa-links.json`; the second consumes them. Do not replace those references with real customer data.

## Remaining launch integrations

- Stripe live account: website correction submitted by the owner, in review; payments and payouts still paused when checked December 7. Live approval has not been reverified. The owner configured scoped test credentials in staging; hosted card setup and webhook delivery were verified December 8. This does not enable live fee collection.
- Mercury: no API token connected. A sandbox adapter exists, but direct Send Money requires a fixed, allowlisted outbound IP for production. Account eligibility, recipient onboarding, credential storage, payout verification, and failed/returned-payment handling remain. No bank money has moved.
- Signatures: SignWell is the working provider choice, pending account access. A test-only draft adapter exists. Final execution documents, a configured template, signature sending, verified completion events, and signed-PDF/audit-trail storage remain. No signature packet has been sent.
- Gmail: sender and queue handling are implemented for staging. Workspace authorization and an actual delivery test remain.
- Closing: the staging test harness accepts explicitly synthetic evidence only. Provider adapters cannot yet advance a real purchase. Verified ownership/transfer acceptance, required permissions, executed documents, consideration delivery, closing records, and customer delivery must be connected before real completion is enabled.


### Stripe test checkout implementation

Stripe SDK `23.2.0` is pinned with API version `2026-11-18.endive`. The deployment tool was upgraded to `4.171.1` to resolve the dependency advisories found during installation; the resulting dependency audit reported zero vulnerabilities.

The staging-only `/api/billing/setup` route prepares a hosted Checkout Session in `setup` mode, which saves a payment method without charging it. It requires the investor capability, explicit test-storage consent, a prequalified submission with saved transaction details, and the synthetic email `qa@example.com`. Real customer records are not accepted by this test integration. Production environments and live Stripe keys are rejected in code.

`/api/billing/status` verifies the saved session and SetupIntent against the submission, attempt, customer, mode, and successful setup status before recording readiness. `/api/stripe/webhook` uses the official SDK to verify the raw body, signature, and timestamp, then retrieves the authoritative session. Repeated confirmations are idempotent. Customer/session creation uses durable attempt IDs and Stripe idempotency keys. An interrupted attempt older than 23 hours requires reconciliation instead of silently creating another object. Expired, known checkout sessions can be replaced with a new attempt. Private submission tokens are retained in browser session storage for the return journey and are not sent to Stripe in return URLs or metadata.

`epilogue_billing_setups` and `epilogue_staging_billing_setups` are private, RLS-enabled tables. Their presence does not enable production billing. A saved card cannot mark a share sale complete. The staging-only completion fee is described below.

The owner configured `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` as encrypted staging Worker secrets, without revealing their values to the assistant. The test webhook listens to `checkout.session.completed` at `https://epilogue-staging.sam-6f3.workers.dev/api/stripe/webhook`. Keep both secrets in approved secret storage, never source files or chat.

### December 8 provider-connected verification

Verified on staging deployment `6e294ba8-6cfd-4e00-a495-e9b7c8e2b009`:

- Corrected Checkout Session creation to use `allowed_payment_method_types`, as required by API version `2026-11-18.endive`. All 29 local test groups passed before deployment. Stripe rejected the first attempt before creating a session. After inspecting that failed request, its synthetic staging attempt ID was reset once while retaining the existing customer; this reconciliation is not an automatic retry policy.
- The owner completed the hosted synthetic card setup. The return page displayed that the card was saved without charging a payment or completing a share sale.
- [Stripe event delivery](https://dashboard.stripe.com/acct_1SC2HaBwn1yYAPUy/test/workbench/webhooks/we_1UkBn8Bwn1yYAPUyuoFdIF1v/events): event `evt_1UkUezBwn1yYAPUyAlkxJGL7` returned HTTP 200 with `received: true` at 3:06:51 PM EST. The payload reported `livemode: false`, `mode: setup`, `status: complete`, `payment_intent: null`, and `payment_status: no_payment_required`.
- Supabase stored one ready setup for synthetic submission `9ff570ec-a781-4798-b2ae-e77b7832a753`, with the expected customer, session, SetupIntent, and payment-method identifiers. Its original `confirmed_at` is `2026-12-08T20:06:51.612Z`.
- Manually resent the same Stripe event at 3:08:26 PM EST. It again returned HTTP 200. A browser retry returned “Your test card is already saved.” The database identifiers and original confirmation timestamp remained unchanged.
- `node tests/billing-live.mjs` passed 11 deployed checks: readiness, six concurrent completed-setup retries, missing-consent rejection, incorrect-capability rejection, cross-origin rejection, and forged-webhook rejection. A final database query confirmed one unchanged setup. This script requires the existing synthetic QA reference file and a completed hosted setup; it never reads Stripe credentials or submits card details.

These checks cover saved-card setup and confirmation. They do not test a $99 charge, a $1 payout, signature delivery, transfer validity, or completed share purchase. Live billing remains disabled.

### December 8 completion fee and closing integrations

Current staging Worker: `24d66f09-ce93-4378-9e63-b419506ddda5`. Shared Supabase bridge: version 6. The production Worker remains on its earlier release.

The owner-only staging inbox now exposes a synthetic closing sequence for `qa@example.com` submissions with a saved card. Preparation freezes the submitted transaction details. The database requires four ordered, unique evidence events: review, both signatures completed, $1 consideration settled, and transfer completed. These test events simulate the closing; they do not prove an actual transaction. The final test event triggers a $99 Stripe test charge. Public requests and forged administrator sessions cannot invoke these actions.

The fee table permits one fixed $99 USD fee per closing/submission. Collection creates an unconfirmed Stripe PaymentIntent, validates it, and persists its identifier before confirming it off-session. Retries reuse that same intent and stable idempotency keys. Lost confirmations are reconciled against Stripe. A lost creation older than 23 hours requires reconciliation. Declined, authentication-required, processing, or canceled intents are recorded without creating another charge. A successful fee and its original timestamp cannot be overwritten by a later stale event.

The handler supports `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.processing`, `payment_intent.requires_action`, and `payment_intent.canceled`. These events still need to be added to the existing Stripe test webhook destination; it currently subscribes only to `checkout.session.completed`. Incoming events must pass signature verification and match the persisted fee, customer, payment method, amount, currency, environment, and closing. The handler re-reads Stripe's object rather than accepting a callback's status alone.

Verification completed:

- 46 local tests passed, including early-charge rejection, repeated/lost-response handling, decline/authentication states, provider identity matching, signature-draft isolation, payout idempotency payloads, notification retries, and administrator authentication.
- `tests/closing-database.sql` passed against Supabase inside a rolled-back transaction: early/out-of-order close rejection, frozen details, role privileges, duplicate events/fees, immutable PaymentIntent, and sticky successful state.
- `tests/notifications-database.sql` passed inside a rolled-back transaction: single claim, attempt matching, and immutable sent state.
- 26 deployed intake/preview/security checks passed after the latest shared bridge deployment.
- Supabase security, performance, and health checks completed with no warning-or-critical issues.

Not yet verified: an actual $99 Stripe test charge or its payment webhook. The saved synthetic card remains ready, with no closing or fee row. The signed-in Chrome window was unavailable during this test attempt. Reopen it to run the prepared owner-only sequence, inspect Stripe's response, replay the event, and verify one unchanged fee and original paid timestamp in Supabase. Never mark this test passed from mocked results alone.

`src/closing-providers.mjs` contains adapters, not a complete provider workflow. SignWell creation uses `test_mode: true` and `draft: true`, so it cannot send invitations. It requires `SIGNWELL_API_KEY` and a template with Seller/Buyer placeholders and the named API fields in `signatureDraftPayload`. Creation is not automatically retried when the result is uncertain. A subsequent send must explicitly retain test mode, per SignWell's API. Mercury requests use only `api-sandbox.mercury.com`, a fixed $1 ACH amount, and a persisted attempt ID as the idempotency key. They require `MERCURY_SANDBOX_TOKEN`, sandbox account/recipient IDs, and durable workflow wiring before use. A bank's `sent` status alone cannot complete a share transfer or trigger the fee.

### Release work beyond integrations

1. Finalize executable purchase/assignment documents and the exact transfer acceptance policy, including required consent and the beneficial-ownership route's limits. Existing review documents are drafts; public templates do not establish that a particular sale is valid.
2. Connect provider events to the frozen closing record and archive signed documents, evidence, payout confirmation, and closing receipt. Replace synthetic evidence with verified production evidence before enabling live fees.
3. Implement customer recovery for expired/declined signatures, failed or returned payouts, and card authentication or decline after a completed purchase. A failed service-fee charge must not silently undo an already completed purchase.
4. Finalize customer fee authorization, terms/privacy, completion wording, status updates, and downloadable closing records. Review tax claims against what the completed transaction and evidence actually support.
5. Configure production credentials after account approval; establish stuck-job alerts, reconciliation/refund procedures, retention, and a tested backup/restore path. Run the complete customer journey and failure cases before promoting this branch to production.

Provider references: [Stripe PaymentIntents](https://docs.stripe.com/api/payment_intents/create), [off-session payment setup](https://docs.stripe.com/payments/save-and-reuse), [SignWell template drafts](https://developers.signwell.com/reference/createdocumentfromtemplate), [SignWell send](https://developers.signwell.com/reference/senddocument), [Mercury sandbox](https://docs.mercury.com/docs/using-mercury-sandbox), [Mercury sending requirements](https://docs.mercury.com/docs/send-money), and [Gmail delivery](https://developers.google.com/workspace/gmail/api/guides/sending).
