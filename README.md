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

## Notifications: unfinished integration

Notifications are queued, not delivered. Google Workspace Gmail OAuth credentials and a sending worker still need to be configured and tested. Do not infer delivery from a pending outbox row. Existing production rows are earlier synthetic QA records; review these before activating any queue consumer. Staging events must never be consumed by the production sender.

## Verification

`npm test`: qualification checks and Worker request/security tests using a mocked database boundary.
`npm run test:live`: synthetic staging submissions through actual Cloudflare and Supabase, all three outcomes, idempotent retries, details, authorization, and wrong-origin rejection. Writes only to the staging hostname.

Cloudflare logs are enabled. Application error logs exclude investor payloads and private tokens. `/health` confirms the Worker is responding; it does not assert database or email availability.

## Rollback

Use `npx wrangler deployments list --env staging --json` (omit the environment for production) to identify a tested version, then `npx wrangler rollback VERSION --env staging --message 'reason'`. A rollback restores code/configuration for that version, not database data. Check required secrets and Access settings before choosing the target. Verify `/health` and a saved test result after rollback. Staging rollback was exercised during migration and the current version restored afterward.

## DNS configuration

Nameservers are `coco.ns.cloudflare.com` and `tosana.ns.cloudflare.com`. All 13 existing website and email records were compared with GoDaddy and preserved, including the SPF include record missed by the initial scan. Root, www, and _domainconnect remain DNS only. Epilogue uses a Worker Custom Domain, recorded in wrangler.jsonc; staging explicitly has no custom routes. HTTPS, public page, health endpoint, administrator sign-in redirects, existing Vercel website, Google MX records, and SPF include resolution were verified after activation. No email delivery test was performed; Gmail sender setup remains deferred.
