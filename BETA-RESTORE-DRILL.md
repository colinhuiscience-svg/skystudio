# SKY Studio beta restore drill

This checklist documents the evidence required before beta deployment. It is not a claim that the drill has already passed.

## Preconditions

- [ ] Confirm the production database provider, region, retention window, point-in-time recovery settings, and named operator.
- [ ] Confirm object-storage or file-upload dependencies and their retention policy.
- [ ] Confirm the deployment provider's secret and environment-variable backup process.
- [ ] Confirm the support contact and incident owner.

## Drill

- [ ] Create a non-production restore target isolated from the live database.
- [ ] Restore the latest backup or point-in-time snapshot into that target.
- [ ] Run the schema migration status check and confirm the restored database includes the current migration set.
- [ ] Start SKY against the restored target with production secrets replaced by test credentials.
- [ ] Verify health, readiness, email configuration, authentication, password reset, article feed, draft restore, Markdown export, Stripe webhook signature rejection, and owner access.
- [ ] Compare a sample of expected users, articles, revisions, notifications, and beta feedback rows.
- [ ] Record restore start time, completion time, missing-data findings, and corrective actions.
- [ ] Obtain operator sign-off and link the evidence from the launch record.

## Exit criteria

The owner may mark the beta readiness item complete only after the restore target starts successfully, the sampled records reconcile, and the operator signs off. Until then, `/api/readiness` should be read as dependency/configuration readiness, not proof of recoverability.
