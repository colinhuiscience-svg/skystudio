# SKY Studio beta: provider-operated isolated restore drill

**Status: NOT PERFORMED / evidence not reviewed. `launchReady` remains false.** This document specifies recoverability evidence; it does not claim a backup exists, a restore succeeded or a recovery target was met. Automated checks are recorded in the beta QA report and are not provider restore proof.

The owner and authorized database/deployment provider operator perform this drill. The implementation/deployment agent handles the sprint's migrations, code tests, invite-hash provisioning and checkpoint; do not repeat those tasks or modify the shared live database for this drill.

## 1. Establish the recovery scope and authorization

- [ ] Confirm the actual database and deployment providers, region, responsible operator, recovery reviewer and incident owner. Support/moderation and incident channels remain UNCONFIRMED until the owner records them.
- [ ] Confirm the provider's actual backup schedule, most recent successful backup, retention, encryption/access controls, restore permissions and point-in-time recovery availability. Record unsupported features as unavailable, not assumed.
- [ ] Confirm whether object storage/uploads and other persistent dependencies need separate recovery, with their actual retention and recovery process. A database restore alone does not prove file recovery.
- [ ] Confirm protected recovery of configuration/secret references through the provider; do not export secret values into the restored database, logs, source, chat or public evidence. Independently revocable test credentials must replace production credentials in the drill.
- [ ] Agree and record the intended recovery-time and recovery-point objectives for the beta. These are owner/provider decisions, not an existing capacity or availability guarantee.
- [ ] Approve a disposable isolated restore target with access limited to the operator/reviewer. A restored backup may contain personal/private research data; apply production-equivalent protection or use a provider-supported sanitized copy for app examination. Record any sanitization that limits what the drill proves.

## 2. Capture a comparison manifest without live mutations

1. Choose known, non-sensitive records already included in the selected backup, or use a separately approved synthetic staging backup. **Do not create fixtures, consume invites, submit messages or publish articles in the shared live database for this drill.**
2. Read the expected schema/migration state and capture restricted counts/identifiers from the selected backup time, not from a later live database state. Do not publish research text, passwords/hashes, payment identifiers or invite hashes/codes in the evidence report.
3. Include representative available records: account identities, drafts, published articles, recoverable revisions, notes, highlights/underlines, saved paper metadata, feedback/review state, team membership/messages, notifications/reports and financial/coin transaction records. Record missing categories as not covered.
4. Include active and retired identity samples and consumed-invite tombstones if already present in the backup. The proof must show preserved bindings, not redeem an invite or recycle a consumed one. The expected 25-hash provisioning is deployment-agent work, not a restore-drill write.
5. Preserve the manifest in access-controlled owner records with backup time, sample rationale and redacted evidence reference. Do not include raw tokens or credentials. Account closure removes private work but retains shared/published contributions, teammate rows, invite tombstones and financial records; compare those semantics rather than expecting every closed-account record to disappear.

## 3. Restore only to an isolated disposable copy

1. In the provider's protected dashboard/process, restore the selected real backup or point-in-time snapshot to a new disposable target. Record the selected restore point and provider operation identifier privately. **Never restore over the shared live database.**
2. Verify the target is distinct from live storage/database resources and cannot write to production. Keep the restored app private, with isolated credentials and a non-public test origin. Never expose a database URL or credential in chat or frontend configuration.
3. Before starting any app copy, disable production outbound email, payments, payment webhooks, Qwen calls, notifications/integrations and scheduled jobs. Remove/revoke copied production credentials; do not rely on a “staging” label alone. Existing reset/verification tokens and sessions from the restored data must not be used to access live services or distributed in evidence.
4. Start the existing application copy against the isolated target under the authorized operator/deployment agent's control. Compare restored schema/migration metadata to the expected backup-time state read-only. A mismatch is a finding; do not automatically apply migrations, reseed invites or repair rows to hide it.
5. Confirm the isolated app's core health and its ability to read restored records with only approved synthetic/staging access. Readiness is expected to remain conservative with outbound providers disabled; an unavailable email/AI/payment check in this isolation is not evidence of a failed database restore or a verified provider.
6. Reconcile the manifest: drafts and revision linkage, source metadata and saved annotations/notes, published/shared contributions, pending/approved feedback and reward records, team membership/messages, consumed invite bindings/tombstones and financial records. Record all gaps, duplicates, ownership mismatches or loss; do not mark unexamined categories passed.
7. If write recovery must be demonstrated, use only the isolated synthetic/staging copy after explicit operator approval and proof it cannot reach live resources. Do not submit real account data, trigger mail/billing/AI, overwrite sampled records or consume a live invite. This step is optional and its absence must be recorded as a limitation.
8. Confirm the separate object-storage/file recovery scope if applicable. External literature/PDF hosts may be unavailable or change their content; restoring saved metadata does not back up third-party papers or prove their availability.

## 4. Record actual evidence and clean up

- [ ] Record backup/snapshot time, selected restore point, restore start/completion, app-readability time and UTC observation times.
- [ ] Record provider operation outcome, schema comparison, expected-versus-observed samples/counts and all missing/duplicate data. Keep private content out of the redacted summary.
- [ ] Calculate observed recovery duration and data-loss window from recorded timestamps; compare them to the approved objectives. Do not invent estimates or claim zero data loss without a reconciled scope.
- [ ] Record operator, reviewer, evidence reference, sanitization, uncovered categories, outbound-isolation proof and any corrective follow-up.
- [ ] Obtain operator and reviewer sign-off only after findings are reviewed. Provider configuration presence or a backup-enabled screenshot is insufficient.
- [ ] Securely delete the disposable app/database/storage copies when no longer needed, revoke drill credentials and record cleanup. Follow the provider's retention/deletion behavior; cleanup is not proof of erasure from provider backup history.
- [ ] Send the deployment agent only the redacted result and restricted evidence reference for the release record. Do not send secrets or ask the owner to rerun sprint code checks.

## Exit criteria

Recoverability can be marked reviewed only when the provider restore completes, the isolated application reads it, the expected schema/data sample reconciles, protection/outbound isolation is demonstrated, limitations are explicit and the operator/reviewer signs off. Missing storage coverage, incomplete samples or unresolved loss remain open findings. A corrected drill requires new evidence, not a rewritten PASS label.

This single drill does not certify ongoing backups, disaster recovery, privacy compliance, provider uptime or capacity. Reassess the provider recovery process after material schema/storage changes and before a separate public-release decision. App phase, website publication, live payment approval and `launchReady` are independent gates; this document does not authorize any of them.

## Evidence record—unfilled

| Field | Actual evidence |
| --- | --- |
| Outcome | NOT PERFORMED / NOT REVIEWED |
| Provider / operator / reviewer | UNCONFIRMED |
| Selected backup / restore point | NOT RECORDED |
| Backup time (UTC) | NOT RECORDED |
| Restore start / completion (UTC) | NOT RECORDED |
| Isolated app readable time (UTC) | NOT RECORDED |
| Target isolation and outbound protection | NOT VERIFIED |
| Schema and sampled data reconciliation | NOT VERIFIED |
| Observed recovery duration / loss window | NOT MEASURED |
| Object-storage scope and uncovered categories | UNCONFIRMED |
| Missing data / corrective follow-up | NOT RECORDED |
| Restricted evidence reference | NOT RECORDED |
| Operator / reviewer decision | NOT REVIEWED |
| Disposable-target cleanup | NOT PERFORMED |

No provider proof, passing test result or checkpoint identifier is asserted here.
