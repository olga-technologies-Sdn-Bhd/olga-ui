# Ol-ga mobile UX refinement — mobile team review

**Branch** `codex/mobile-ux-refinement`  
**Base** `arun-vocab` at `fb51f8e`  
**Review status** The visual refinement is in the local working tree. The team needs the working-tree diff or a later commit before it can review these exact changes remotely.

The goal is a calm professional app that feels natural on iOS and Android. The design keeps Ol-ga’s product terms **Ask Ol-ga anything**, **Go Live**, **Commit**, and **Social Capital Index (SCI)**. A Commit is a request to meet. A connection request does not include a meeting plan.

## What changed and how to review it

| Area | Change | Mobile QA |
| --- | --- | --- |
| Color | Sunrise keeps warm ivory and coral. The filled action color changed from `#EC6A55` to `#B94335`. White text on the action fill improved from 3.11:1 to 5.36:1. Sunrise keeps the brighter Go Live gradient with dark text. Harbor’s gradient and destructive-action foregrounds across themes were also adjusted. | Review primary, secondary, disabled, destructive, selected, and live states in Sunrise, Harbor, and Midnight. Check text over photos and gradients on the device. Token contrast measurements do not measure rendered overlays. |
| Fonts and spacing | Inter stays. The shared scale is 26 for titles, 19 for sections, 16 for body, 14 for supporting copy, and 12 for captions. Standard screens use a 20-unit gutter and more room between blocks. Shared buttons, back controls, and several other actions use a 48-unit touch target. | Check default and large system text. Look for clipped titles, unreachable controls, and paired actions that would be better stacked. Check the last action in a sheet with the keyboard open. |
| Navigation | The four destinations stay **Home**, **Go Live**, **Events**, and **Chat**. The animated floating capsule was replaced with a quieter bottom bar that accounts for safe areas. Icons stay labeled. Chat retains its invitation announcement. | Check selected and inactive tabs, iOS safe areas, Android gesture and three-button navigation, and VoiceOver/TalkBack focus. Confirm the bar stays out of chat conversations, the agent screen, and the QR scanner. |
| Home and agent | Home removes the repeated greeting/date treatment, prompt carousel, and decorative SCI orb. The next-action card favors an active registered event, a Nearby Commit, or an invitation before offering **Find matches**. **Ask Ol-ga anything** remains visible as a preview with shortcuts to browse events or review a draft matching goal. | Check Home in each of those states. Try a long event name and large text. Confirm the agent’s goal draft can be reviewed and dismissed without saving. |
| Sign-in | Step-based headings and instructions replace the accumulating transcript. **Send code** and **Continue** are explicit actions. Existing sign-in providers, verification handlers, and legal links are retained. | Walk through email, mobile, and social sign-in. Check wrong and expired codes, resend, returning from provider sign-in, and switching sign-in methods. |
| Event details | Registration status and the next action are now below the event title. Required QR check-in comes first when scanning is available. Attendee information and goal editing sit below the next action. | Try unregistered, registered, checked-in, not-yet-open, and ended events, including events with optional and required check-in. Confirm each primary action leads where expected. |
| Go Live | Tap and press-and-hold both open the same confirmation with duration and visibility guidance. A clear **End Go Live** button replaces the visibility switch. | Check tap, cancel, confirm, hold, retry, and stop on both platforms. Either gesture should open the confirmation once. Cancelling should leave the member offline. Check online, offline/Nearby, and a required check-in event. |
| Chat, Commits, and SCI | Chats is listed first and opens by default when no invitation context is available at entry. The Commits tab shows its invitation count. Commit details and SCI use clearer hierarchy, and the SCI title gets its own line above the business selector. | Confirm invitations and deep links still open the expected context. Check incoming requests, meeting details, long business names, large text, and SCI loading and empty states. |
| Icons | Navigation keeps House, Radio, Ticket, and Message icons with text labels. The unavailable microphone was removed from the agent preview. A microphone remains where voice recording works. Selection checkmarks use the accent color, and decorative chat icons are quieter. | Check that Radio is understood as Go Live, Ticket as Events, and that every icon-only action has an understandable screen-reader label. Review active states and badges in all themes. |

## Review order

1. On a narrow iPhone and Android device, complete **Home → Event → QR check-in → Go Live → Commit** with a test account. After each transition, check that the screen makes the member’s state and next action clear.
2. Repeat Go Live activation and stop with VoiceOver or TalkBack, and with larger text. Check that confirmations are understandable and reachable.
3. Review sign-in, navigation, the agent preview, the chat composer, invitations, and SCI with large text and long names. Open bottom sheets with the keyboard visible.
4. Repeat the key visual states in Sunrise, Harbor, and Midnight. Capture screenshots where content clips, overlaps, is hard to read, or competes with the main action.

## Verification

### Core and database follow-up

| Area | Change | What to check |
| --- | --- | --- |
| Chat history | Core serves a conversation-scoped cursor over newest-first history. The app opens with 40 messages and offers **Load older messages**. New messages still use forward sync. The app falls back to forward history on older Core deployments. | Open a chat with more than 80 messages. Load older pages as new messages arrive. Check scroll position and message order on iOS and Android. Retry a failed page and verify deletion and reconnect behavior. When the app refreshes history after reconnect or deletion, it returns to the newest page and offers older history again. |
| Attachment recovery | The mobile outbox keeps photos, PDFs, and voice messages in encrypted device storage and preserves the original upload and message keys. Uploads resume when the conversation is reopened and can sync. Core checks that a reused upload key refers to the original bytes, including when the blob exists before the database record. | Interrupt the upload and separately interrupt the message send after upload. Force close, reopen the conversation, and confirm exactly one message arrives. Test cancelled and expired uploads, sign-out cleanup, and files near the 10 MB limit on both platforms. |
| Database vocabulary | The canonical questionnaire seed, full setup, and Dev update agree on 16 industry labels, 43 question prompts, and 11 option labels. Codes, option order, required fields, and saved answers keep their existing meaning. Core’s milestone push spells out **Social Capital Index**. | Apply `deploy/development/OLGA_Member_Vocabulary.sql` through the Dev migration identity. A fully seeded Dev database with original copy should report 16 sector rows and 47 question rows updated. A second run should report zero for both. Local copy edits are preserved and can lower the first-run counts. Check the Core questionnaire response and wrap the longest labels on a small screen when the questionnaire is surfaced in mobile. |

Use the Core branch `codex/chat-history-paging` and the database branch `codex/member-vocabulary` alongside the mobile branch. Example Dev command from the database repository in PowerShell using the team’s configured connection string:

```powershell
psql -X -v ON_ERROR_STOP=1 --dbname $env:OLGA_DEV_DATABASE_URL --file deploy/development/OLGA_Member_Vocabulary.sql
```

### CI and device review

`git diff --check` passed. Key color pairs were checked against the theme values. The questionnaire seed, full setup, and Dev update were compared statically. Core history uses the existing conversation and sequence index, so it can deploy ahead of mobile. The Dev vocabulary update is independent of chat pagination.

The architecture review also addressed late cache writes after sign-out, chat history loading after a quick exit and reopen, duplicate Go Live confirmations, and competing invitation links. Include these cases in device QA. Also check rapid switching between accounts, starting from a Core deployment without the history endpoint, and overlapping attachment retries.

App builds, tests, device checks, and database execution are pending.

```sh
npx --no-install tsc --noEmit
npm run lint
npm test -- --runInBand
```

```sh
dotnet test Olga.Core.slnx --configuration Release
```

When reporting a finding, include **platform and OS, device, theme, text size, screen and state, steps to reproduce, expected result, and a screenshot or short recording**.
