# SKY Studio beta setup guide

This guide takes you from the current unpublished checkpoint to a beta-ready deployment. Complete the steps in order. Keep the current code unpublished until the verification steps pass.

## Before you begin

You need access to:

- The SKY Studio Webdev project settings
- A Resend account
- A domain or sender address for email delivery
- A Stripe account, if payments will be enabled during beta
- The database provider used by the deployment
- A real email inbox for testing

Never paste API keys, webhook secrets, passwords, or database URLs into source files, screenshots, chat messages, or GitHub.

## What Manus can do versus what you must do

### Manus can do in the project

- Implement and test the frontend, server routes, database migrations, validation, access controls, bounded queries, and local smoke/load checks.
- Add or update server-side secret variable names and document the required values without seeing or exposing the values.
- Run the app’s type checks, unit tests, production build, migration check, local health checks, route checks, and safe bounded concurrency tests.
- Inspect Stripe webhook handling and idempotency in code, and prepare the exact test cases for Checkout, cancellation, refunds, donations, and duplicate events.
- Prepare the Qwen-only integration and report whether the server has explicit `QWEN_BASE_URL` and `QWEN_MODEL` configuration. A configured variable is not proof that the provider is reachable or that a model completed a request.
- Update this guide, legal drafts, release notes, and user-facing readiness messaging. These documents remain drafts until you or counsel approve them.

### You must do with the external providers

- Create or control the Resend account, verify the sender domain’s DNS records, add the server-side `RESEND_API_KEY` and `RESEND_FROM_EMAIL`, and send a real inbox test. Manus cannot claim delivery without a provider log and inbox evidence.
- Create and verify the Stripe business/account setup, create or confirm test-mode products and amounts, add test-mode secrets server-side, register the webhook URL, and run test-card purchases, cancellations, refunds, disputes, and duplicate-event checks. Manus cannot confirm Stripe behavior without your Stripe account and evidence.
- Confirm database-provider automated backups, retention, point-in-time recovery, and permissions. Perform an isolated restore into a disposable target; never restore over production. Manus cannot claim a provider backup was restored from app code alone.
- Provision a reachable Qwen-compatible endpoint and model, set `QWEN_BASE_URL` and `QWEN_MODEL` as server-side secrets, and run a real focus-validation and Concierge request. The preview currently reports Qwen as unavailable when those values are missing; there is no non-Qwen fallback.
- Keep all credentials in the provider/Webdev secret manager. Do not paste secrets into chat, frontend code, screenshots, GitHub, or this guide.

### Current preview interpretation

If `/api/readiness` reports `qwenEndpointConfigured: false`, the preview is behaving as designed: Concierge, focus validation, feedback review, and paper tutoring may be unavailable because no explicit Qwen endpoint is configured. This is a configuration gap, not permission to reintroduce Hugging Face or a different model.

---

## Step 1: Save the current project state

1. Open the SKY Studio project in Manus.
2. Confirm the latest local checkpoint is:

   ```text
   b29eb4f Filter blocked community content and document beta provider checks
   ```

3. Do not publish this checkpoint yet.
4. If the Webdev interface shows a pending local change, create or keep a checkpoint before configuring providers.

The current code has already passed:

- TypeScript checking
- 17 backend tests
- Production build
- Drizzle migration checking
- Health and feed smoke tests
- API stress testing

---

## Step 2: Configure Resend email delivery

SKY uses Resend for email verification and password recovery.

### 2.1 Create or open a Resend account

1. Open Resend.
2. Create an account or sign in.
3. Open the API keys section.
4. Create a sending API key.
5. Copy it once and store it in your password manager.

Do not put the key into GitHub or the frontend.

### 2.2 Verify your sender domain

For a proper beta deployment:

1. Open the Resend Domains section.
2. Add the domain you will use for SKY email.
3. Resend will show DNS records, normally including SPF and DKIM records.
4. Open your domain registrar or DNS provider.
5. Add the records exactly as Resend displays them.
6. Return to Resend and wait for verification.

Use an address such as:

```text
no-reply@your-domain.com
```

If you do not have a domain yet, use Resend's permitted testing sender only for initial testing. Do not treat that as a permanent beta email setup.

### 2.3 Add the server-side environment variables

In the Webdev project's server-side environment or secrets settings, add:

```text
RESEND_API_KEY=<your Resend API key>
RESEND_FROM_EMAIL=SKY Studio <no-reply@your-domain.com>
SKY_EMAIL_VERIFICATION_REQUIRED=true
```

Replace the values, but keep the variable names unchanged.

The `SKY_EMAIL_VERIFICATION_REQUIRED=true` setting is recommended for beta because signup and password recovery should fail visibly if email delivery is unavailable. This avoids silently creating accounts that cannot verify their email address.

### 2.4 Test signup verification

After the variables are saved:

1. Start or restart the preview.
2. Open the SKY Studio authentication page.
3. Use a real test inbox that you control.
4. Sign up with a beta invite code.
5. Confirm that the UI says a verification email was sent.
6. Open the email.
7. Click the verification link.
8. Confirm that the account can log in after verification.
9. Check the Resend email log for a successful delivery.
10. Check the spam folder if the message does not appear immediately.

### 2.5 Test password recovery

1. Log out.
2. Open Forgot password.
3. Request a reset for the test account.
4. Open the reset email.
5. Set a new password.
6. Log in with the new password.
7. Try to use the same reset link again.
8. Confirm that the second use is rejected.
9. Confirm that previously issued sessions no longer work after the password reset.

Do not continue to payment testing until this works.

---

## Step 3: Configure Stripe test mode

Only do this if you want subscriptions, coin purchases, or donations active during beta.

### 3.1 Create the Stripe test-mode setup

1. Open Stripe Dashboard.
2. Turn on Test mode.
3. Do not use live-mode keys for beta testing.
4. Confirm that the SKY products and prices match the current application values:

| Product | Price | Type |
|---|---:|---|
| Wisp | USD $3/month | Subscription |
| Nebula | USD $8/month | Subscription |
| Supernova | USD $18/month | Subscription |
| 10 coins | USD $2 | One-time |
| 30 coins | USD $5 | One-time |
| 75 coins | USD $10 | One-time |
| Donation | Minimum USD $1 | One-time |

The current server creates Checkout price data dynamically, so matching product names and amounts are important even if separate Stripe price IDs are not used.

### 3.2 Add Stripe server secrets

In the Webdev project's server-side environment settings, add:

```text
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
```

Use the test-mode secret key. Do not use a key beginning with `sk_live_` during beta testing.

### 3.3 Configure the webhook

1. In Stripe Test mode, open Developers and Webhooks.
2. Add an endpoint using the deployed SKY URL:

   ```text
   https://<your-SKY-domain>/api/stripe/webhook
   ```

3. Subscribe to at least these events:

   ```text
   checkout.session.completed
   invoice.paid
   customer.subscription.deleted
   ```

4. Copy the endpoint signing secret beginning with `whsec_`.
5. Save it as `STRIPE_WEBHOOK_SECRET` in the Webdev project.
6. Restart or redeploy the preview so the server receives the new secret.

### 3.4 Test a coin purchase

1. Create or use a verified beta account.
2. Open the Coin shop.
3. Select a coin pack.
4. Use a Stripe test card, such as:

   ```text
   4242 4242 4242 4242
   ```

5. Use any future expiration date, any three-digit CVC, and a test ZIP code.
6. Complete Checkout.
7. Return to SKY Studio.
8. Confirm the purchase appears in purchase history.
9. Confirm the coin balance increases only after the webhook is processed.
10. Send or replay the same webhook event again.
11. Confirm that the coins are not added twice.

### 3.5 Test each subscription

Repeat the following for Wisp, Nebula, and Supernova:

1. Open Cloud plans.
2. Start the subscription in Stripe test mode.
3. Return to SKY Studio.
4. Confirm the plan name updates.
5. Confirm the monthly coins are correct.
6. Confirm AI credits are correct:
   - Wisp: 0
   - Nebula: 100
   - Supernova: 300
7. Confirm the appropriate plan badge appears.
8. In Stripe test mode, cancel the subscription.
9. Send or wait for the subscription-deleted webhook.
10. Confirm the account loses premium access after the cancellation event is processed.

### 3.6 Test donation

1. Open the Coin shop.
2. Enter an amount of at least `$1`.
3. Complete the donation in Stripe test mode.
4. Confirm the donation appears in purchase history.
5. Confirm no coins or plan benefits are added.
6. Confirm the donor heart badge is added to the account.

If payments are not needed during beta, leave Stripe unconfigured. The rest of the platform can still be tested.

---

## Step 4: Perform the database backup and restore drill

This is required before claiming that backups are verified.

### 4.1 Confirm backup settings

In the database provider dashboard:

1. Confirm automated backups are enabled.
2. Record the retention period.
3. Record the most recent successful backup time.
4. Confirm who can perform a restore.
5. Confirm whether point-in-time recovery is available.

Take screenshots or export the provider's backup status for your own records, but redact database names, URLs, and credentials before sharing anything.

### 4.2 Create a test fixture

In the live beta environment, create only non-sensitive test data:

1. A test user account.
2. One test article.
3. One notification.
4. One partnership request.
5. One draft with an autosave.

Record the identifiers or titles so you can verify them after restoration.

### 4.3 Restore into an isolated target

1. Create a separate disposable database or restore target.
2. Restore the latest backup into that target.
3. Do not restore over the live database.
4. Point a temporary local or staging copy of SKY Studio at the restored database.
5. Run:

   ```text
   pnpm drizzle-kit check
   pnpm check
   pnpm test
   ```

6. Start the temporary server.
7. Open the restored account.
8. Confirm the test article, notification, partnership request, and draft are present.
9. Confirm the application can read and write to the restored target.
10. Destroy or securely erase the disposable target when finished.

### 4.4 Record the result

Record:

- Backup timestamp
- Restore start time
- Restore completion time
- Whether all fixture records were present
- Whether migrations passed
- Whether the application started successfully
- Any data loss or manual repair required

Only after this succeeds should the restore-drill item be marked complete.

---

## Step 5: Check the public readiness page

Open:

```text
/status
```

Confirm:

- Database configuration is shown correctly.
- Email configuration is shown correctly.
- Stripe configuration is shown correctly if enabled.
- The restore-drill note remains visible until you have completed the real drill.

The page is intentionally conservative. A configured database is not the same as a verified backup.

---

## Step 6: Run the final beta acceptance test

Use a fresh test account and complete this sequence:

1. Sign up with a beta invite code.
2. Verify the email.
3. Complete onboarding and set a custom focus.
4. Confirm the initial coin grant.
5. Validate that an obviously meaningless focus is rejected.
6. Save a draft.
7. Reload and restore the draft.
8. Publish an article and confirm one coin is consumed.
9. Open the article from another test account.
10. Submit constructive feedback.
11. Confirm approved feedback receives the configured reward.
12. Send a partnership request.
13. Accept it from the second account.
14. Open the team page.
15. Confirm shared Concierge access is locked for Free and available only for eligible plans.
16. Block the other user.
17. Confirm that their articles disappear from the feed and their feedback disappears from article detail.
18. Report an article.
19. Confirm the report is visible to an authorized moderator.
20. Export an article as Markdown.
21. Export profile data.
22. Revoke other sessions.
23. Request a password reset.
24. Delete the test account only after entering the exact phrase:

   ```text
   DELETE MY ACCOUNT
   ```

25. Confirm the session is cleared and the account can no longer log in.

---

## Step 7: Decide whether to publish

Publish only when all applicable items are green:

- Email verification works in a real inbox.
- Password reset works and reset links are one-time use.
- Stripe test payments and webhooks work, if payments are enabled.
- Duplicate Stripe events do not duplicate entitlements.
- The isolated restore drill succeeds.
- `/status` reports the expected configuration.
- The final beta acceptance test passes.

If Stripe is not ready, disable or postpone payment testing rather than using live keys prematurely.

If the restore drill is not ready, you may still run a private preview, but do not describe backups as verified and do not invite a broad beta group yet.

---

## What you must do versus what Manus can do

### You must do

- Create or access Resend.
- Verify the email sender domain.
- Add provider secrets to the server-side project settings.
- Open a real inbox and click verification/reset links.
- Create and test Stripe Dashboard webhook configuration.
- Run the database provider's isolated restore drill.
- Decide when the deployment is ready to publish.

### Manus can do

- Modify the backend and frontend.
- Run tests, builds, migration checks, and stress tests.
- Verify API response behavior.
- Add or adjust readiness checks.
- Review logs after you configure providers.
- Prepare a checkpoint without publishing it.

Never send provider secrets in chat. If a provider test fails, share only the redacted error message, HTTP status, timestamp, and the affected flow.
