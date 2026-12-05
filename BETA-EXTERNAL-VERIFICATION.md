# SKY Studio beta: external verification checklist

This checklist separates actions the code can verify from actions that require access to the provider account. Do not place secret keys in source files, screenshots, tickets, or chat.

## 1. Email verification and password recovery

The backend uses Resend for verification and password-reset messages.

Set these server-side environment variables in the WebDev project configuration:

- `RESEND_API_KEY`: a Resend API key with permission to send mail.
- `RESEND_FROM_EMAIL`: a sender address on a domain you control, for example `SKY Studio <no-reply@your-domain.example>`.
- `SKY_EMAIL_VERIFICATION_REQUIRED=true`: recommended for beta. With this enabled, signup and password-reset email delivery failures are surfaced instead of silently falling back to local verification.

Your actions:

1. Create or use a Resend account.
2. Verify the sending domain, or use Resend's permitted testing sender for a limited test.
3. Add the variables to the deployed project's server-side secrets.
4. Create a test account with a real inbox and click the verification link.
5. Request a password reset, click the link once, and confirm that a second click fails.
6. Check Resend delivery logs and spam handling.

The app's `/api/readiness` endpoint reports whether the API key is configured. It does not claim that an email was delivered; only the inbox and provider logs can prove that.

## 2. Stripe checkout, subscriptions, donations, and webhooks

Use Stripe test mode first. Do not use live keys until the complete test-mode flow succeeds.

Set these server-side environment variables:

- `STRIPE_SECRET_KEY`: Stripe test secret key while testing.
- `STRIPE_WEBHOOK_SECRET`: signing secret for the deployed webhook endpoint.
- The configured Stripe price IDs used by SKY Studio's product configuration, if the project environment uses explicit price IDs.

Your actions:

1. Create or select the Wisp, Nebula, and Supernova recurring products and the coin packs in Stripe test mode.
2. Configure the donation checkout path as an adjustable one-time payment, with a minimum of $1 enforced by the app.
3. Register the deployed webhook URL: `/api/stripe/webhook`.
4. Subscribe the endpoint to the checkout-completed, invoice/subscription, payment-failed, and subscription-deleted events expected by the server.
5. Copy the endpoint signing secret into `STRIPE_WEBHOOK_SECRET`.
6. Test one successful subscription, one cancelled subscription, one coin purchase, and one donation using Stripe test cards.
7. Confirm the user's plan, coin balance, donor badge, and purchase history update only after a verified webhook.
8. Confirm a duplicate webhook does not duplicate coins or entitlements.

The readiness endpoint reports whether Stripe is configured, but it deliberately does not perform a charge or mutate billing state. Stripe Dashboard event delivery and the test transactions are the proof.

## 3. Database backup and restore drill

The status page correctly distinguishes documented backup readiness from a completed restore drill. The code cannot verify a provider backup unless the deployment/database provider exposes backup and restore access.

Your actions with the database provider:

1. Confirm automated backups are enabled and record the retention period.
2. Create a disposable restore target or isolated database instance.
3. Record a small, non-sensitive fixture: one test account, one article, one notification, and one partnership request.
4. Restore the latest backup into the isolated target.
5. Verify schema/migration compatibility and that all four fixture records are present.
6. Verify that secrets and production credentials were not copied into the test target.
7. Record the backup timestamp, restore timestamp, result, and any recovery-time estimate.
8. Repeat after a schema migration or before public launch.

Do not restore over the live database as a first drill. A restore drill is complete only when the isolated restore is readable and the application can connect to it without data loss or migration errors.

## 4. What can be checked without you

The project can automatically check configuration presence, schema consistency, API behavior, rate limits, authentication boundaries, and non-destructive endpoint concurrency. It cannot create provider accounts, verify a sender domain, read an inbox, confirm Stripe Dashboard events, or prove a database restore without your provider access.

## 5. Suggested beta gate

Before inviting testers, require:

- One verified email signup and one verified password reset.
- One successful Stripe test-mode entitlement update and one duplicate-webhook test.
- One documented isolated restore drill.
- `/api/readiness` showing required configuration, with the status-page restore note retained until the drill is actually complete.
