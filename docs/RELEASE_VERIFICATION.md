# Release verification

Use the current working production versions as the baseline. Record candidate commits, backend image digests, configuration, and mobile versions. This document records required checks, not evidence that they have passed.

## Scope and deployment order

Deploy Core’s per-phone verification limits and NLP’s authenticated stop-sharing endpoint before the corresponding mobile release. Deploy the admin portal independently after its quality checks. These changes use existing database tables; no schema migration is added. Preserve event, venture/SCI, consent, and provider authentication behaviour.

## Acceptance checks

- Anywhere: publish a WANT, legacy OFFER, and multiple offerings; stop from one account and confirm a second account cannot discover those intents. Retry the same stop key after restarting sharing and confirm the later session remains active. Event and venture intents must remain unchanged.
- Worker race: stop during embedding and confirm a worker cannot make expired intents discoverable again.
- Recovery: stop during matching, interrupt the connection, retry repeatedly, and allow a slow request to exhaust the search budget. Late results must not restore sharing or matches after stop. A failed stop must remain retryable.
- Phone verification: consume one phone’s send allowance; a different phone and the first phone’s code-check allowance must remain independent. Equivalent phone formatting shares one allowance. Limits are per API replica, with an additional wider connection-level backstop; provider-side limits still apply.
- Network: verify the tab and destination name, SCI explanation, existing contact navigation, large text, and accessibility labels.
- Admin: keep live-session and moderation pages open while another administrator changes records. Verify periodic refresh, manual refresh, overdue transitions, company scoping, and permissions. Recording a completed action closes a case without suspending a profile; profile enforcement uses its own reason-confirmed action.

## Known product boundaries

Ask Ol-ga is a labelled shortcut preview. Private contact notes, next steps, and seen-update state are device-local. Google contact import needs production-specific OAuth configuration. Paid bookings and table reservations are separate scope. Do not advertise these as completed server-backed features.

## CI commands

Run from each repository in CI or an explicitly authorized verification environment:

- Core: `dotnet test Olga.Core.slnx --configuration Release`.
- NLP: `dotnet test Olga.Nlp.sln --configuration Release`.
- Mobile: `npm test -- --runInBand`, `npm run lint`, and `npx tsc --noEmit`.
- Portal: `npm run lint`, `npm run typecheck`, and `npm test`.

PostgreSQL-dependent tests require `OLGA_TEST_POSTGRES` pointing to a disposable PostgreSQL 17 database with the intended schema and migration set. In-memory tests do not validate SQL permissions, triggers, transactions, or deployed services. Complete device and staging checks before rollout. No local runtime checks were performed as part of this change.

## Focused UX checks

Use the local Go Live and Commit reference videos for visual comparison. Verify that the ring remains the main action and the visibility guide stays secondary. Check Event Live, Anywhere and Bluetooth Nearby separately and together; closing the app must not imply that Anywhere has stopped. Verify that check-in copy follows the event policy.

Check searching, delayed, failed and completed-empty searches, including a refresh with previous results. Relevance labels describe ranking, not probability. Confirm that server-provided reasons are available on match rows and profiles. On iOS and Android, check large text, reduced motion, VoiceOver/TalkBack order, separate profile/Commit actions and reachable stop controls. These device checks have not been run locally.
