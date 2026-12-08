# Ol-ga mobile review | 7–8 December 2026

For the iOS and Android team. This handoff covers the two mobile commits and the local UI refresh, including the two fixes from the follow-up review. The goal is a calmer interface with a clear next action and readable content across Sunrise, Harbor, and Midnight.

## What to review

- **7 December · `fb51f8e`** — Member-facing copy, terminology, accessibility labels, and small layout updates.
- **8 December · `54d4516`** — Shared visual system, navigation, main-screen redesigns, and mobile reliability changes.
- **8 December · local diff** — Final visual polish and scroll fixes for profile setup and QR results. These source edits are in the local `codex/mobile-ux-refinement` working tree. A build from commit `54d4516` alone excludes them. Include the local changes in the candidate before reviewing it.

The baseline is `96f7bf5`. Use `git diff 96f7bf5 HEAD` for the committed work and `git diff HEAD` for the local follow-up. The original handoffs contain additional context for the [copy pass](Ol-ga-Mobile-UX-Copy-Team-Review.md) and the [first refinement pass](OLGA-Mobile-UX-Refinement-Team-Review.md).

## Member experience changes

| Area | What changed across the two days |
| --- | --- |
| Startup, themes, and shared controls | Splash is a brief wordmark and fade. Inter uses a shared 26/19/16/14/12 type scale. Standard screens use a 20-unit gutter, shared buttons and several other controls use 48-unit touch targets, and shared buttons use the medium corner radius. Sunrise uses a deeper coral for filled actions. Harbor’s Go Live gradient and destructive-action foregrounds were adjusted. Sheets can scroll and option rows can grow when copy wraps. |
| Navigation and Home | The labeled bottom bar replaces the animated floating capsule. Content clearance uses the bottom safe area, and the bar stays hidden in a conversation, agent preview, and scanner. Home has a softer photo fade without the repeated greeting, date treatment, prompt carousel, or decorative SCI orb. The emphasized next action prioritizes a live registered event, an incoming Nearby Commit, or an invitation before offering **Find matches**. SCI is quieter, and update rows can grow for long text. |
| Ask Ol-ga, sign-in, and introduction | **Ask Ol-ga anything** opens a labeled preview with event and matching-goal suggestions. The preview has a quieter background. Sign-in uses step headings, visible field labels, explicit **Send code** and **Continue** buttons, and clearer verification instructions. Profile setup labels **Your role** and **About you**, keeps the existing-answer options, and scrolls the transcript and controls together so the keyboard leaves a path to **Continue**, **Save introduction**, and the **Keep** actions. |
| Events and QR check-in | Registration, QR check-in, and Go Live are distinct. The next action sits under the event name, and required check-in is prioritized when scanning is available. Attendees and the shared event goal sit farther down. Upcoming and Past empty states are clearer. Check-in success confirms attendance, and long success or error content scrolls with **Done**, **Close**, and **Scan again** reachable. |
| Go Live, filters, and matching | **Event** and **Anywhere** use consistent labels. Tap and hold open the same confirmation with duration and visibility guidance. Live status and **End Go Live** sit directly below the radar in both modes. Match and Nearby screens have clearer titles and more readable supporting text. Filters explain the minimum score and use **Save filters**. **Adjust filters** replaces the old no-match action. **Send request** and **Request sent** describe general connections. |
| Chat, Commits, and meetups | Chats opens first by default when there is no invitation entry context. The Commits tab carries the invitation count. A **Commit** is a request to meet, while a **connection request** has no meeting plan. Event and Nearby requests use clearer status and action labels. Meetup shows time before place. Chat has a quieter background, larger timestamps, clearer unread previews, full request notes, and destructive styling for final Delete and Block confirmations. |
| Network, business, and invitations | The Social Capital Index spells out the qualifying-connection rule and separates potential contacts from the SCI count. Network, Waitlist, and Repository filter labels and counts remain visible. Goal preview is labeled **Draft for review** before saving. The network removes a duplicate invite entry where another is present. Invitations distinguish **Create links**, **Share link**, and **New link**. Names and statuses have their own line above the actions, with clearer selection targets and acceptance states. |
| Account, permissions, and accessibility | Account details, discovery, blocked members, public-facing preview, and deletion copy are easier to scan. Final deletion retains warning emphasis. iOS camera and microphone prompts describe their uses, and hidden notification previews say **New message. Preview hidden.** Shared action, tab, and invitation labels give screen readers more context. |

## Mobile reliability changes in the candidate

- **Chat history and sending** — Chat opens the newest 40 messages and can request older pages using an opaque cursor. Forward sync still brings in new messages. There is a fallback for older Core deployments. Text and attachment outboxes recover pending sends across reopen and preserve original send or upload keys. The attachment outbox covers photos, PDFs, and voice messages. Sign-out clears member-scoped pending data.
- **API, events, and cache** — The client distinguishes cancellation, timeout, offline errors, and malformed responses, and accepts both forms of `Retry-After`. Superseded event loads are cancelled. The event list identifies saved offline data, registration retries reuse the same key when appropriate, and a successful QR scan updates event state before refreshing. Cache writes are scoped to the member session so late responses after sign-out are discarded.
- **Links and refresh** — Event and invite links wait for navigation readiness. Newer incoming links are protected from older launch or completion callbacks. Invitation refresh avoids overlapping and stale updates, and focused polling avoids overlapping calls. The commit added or expanded API response, link, and outbox tests.
- **Companion changes** — For the Dev Core chat-history and attachment checks and the separate database vocabulary rollout, see [the original integration notes](OLGA-Mobile-UX-Refinement-Team-Review.md#core-and-database-follow-up). Confirm the backend version in the test environment when reporting history or upload behavior.

## Release review checklist

- [ ] **Short-screen checks.** On a narrow iPhone and Android phone, turn on large text. Open the keyboard during profile setup and reach **Continue**, **Save introduction**, and both **Keep** actions. Verify save failure and retry. Run QR check-in with a long event name and a recoverable error. Reach **Scan again** and **Close**, then confirm **Done** returns to the updated event.
- [ ] **Main journey.** Walk through sign-in → Home → register → QR check-in → Go Live → Commit → Chat. Include optional and required QR check-in, a wrong or expired code, no matches, both activation gestures, cancel, and stop. Try an Anywhere connection and a Nearby Commit, and verify that their states read correctly.
- [ ] **Chat and recovery.** Load older history in a conversation with over 80 messages while new messages arrive. Interrupt a text send, an upload, and an attachment send after upload. Reopen and verify each delivers once. Check retries, sign-out, account switching, and the older-Core fallback.
- [ ] **Links, invitations, and settings.** Open event and invitation links from a cold start and while signed in, then try two links in quick succession. Verify share cancellation and replacement links, SCI counts and draft saving, theme switching, discovery, and account deletion with a disposable test account.
- [ ] **Visual and accessibility sign-off.** Check Sunrise, Harbor, and Midnight with default and large text. Use VoiceOver and TalkBack for selected states, invitation counts, loading and disabled controls, icon-only actions, and bottom sheets. Check long names, photo contrast, Android gesture and three-button navigation, and whether the last action clears the bottom bar.

Static source review and `git diff --check` passed. Type checking, lint, tests, builds, and device validation remain pending. Run the following against the complete candidate in CI before release.

```sh
npx --no-install tsc --noEmit
npm run lint
npm test -- --runInBand
```

When reporting an issue, include the candidate commit or build, device and OS, theme, text size, screen and state, steps, expected behavior, and a screenshot or short recording.
