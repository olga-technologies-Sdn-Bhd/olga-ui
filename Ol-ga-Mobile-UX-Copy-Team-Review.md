# Ol-ga mobile vocabulary and UX update

**Branch** `arun-vocab`  
**Status** Local working-tree changes, ready for review and device QA.

This update clarifies what members can do and what happens next. It covers member-facing vocabulary, compact labels, a few layout adjustments, and screen-reader announcements. API calls, eligibility rules, request handling, permission flows, and navigation destinations are unchanged.

Keep Ol-ga’s product terms in member-facing copy: **Ask Ol-ga anything**, **Go Live**, **Commit**, and **Social Capital Index (SCI)**. Introduce each term with a plain explanation where members first encounter it. Use **Commit** for a request to meet at an event or nearby. Use **connection request** for a request to connect without a meeting plan.

## Changes and review checklist

### 1. Home, sign-in, and profile setup

- Home keeps **Ask Ol-ga anything** as the visible and screen-reader label. It opens the Ol-ga agent preview. The welcome message sets the context around the member’s Ol-ga network, events, and who they’d like to meet. The current preview points members to Go Live for matching. The microphone icon was removed from the Home entry because tapping it opens the preview.
- Sign-in starts with **Welcome to Ol-ga** and **Sign in or create an account**. Email, mobile-number, and verification-code prompts identify where the code goes. Duplicate progress labels were trimmed.
- Profile setup uses **Keep my current role** and **Keep my introduction** to identify the answer each button keeps.
- **Check** — Open the preview from Home. Walk through email and mobile sign-in on a short screen with the keyboard open. Verify that the code destination, next action, and any errors stay visible. Confirm both profile controls keep the displayed answers.
- **Code** — `HomeScreen.tsx`, `OlgaAgentScreen.tsx`, `SignUpScreen.tsx`, `ProfileSetupScreen.tsx`.

### 2. Go Live, matches, and filters

- The mode switch consistently uses **Event** and **Anywhere**. Its compact helper distinguishes matching at an event from matching beyond events.
- Results use **Matches**. An Anywhere card says **Send request** and shows **Request sent** after success. The screen explains that names are shared if the other member accepts.
- The empty state uses **No matches right now** and **Adjust filters**. The old **Notify me** button only changed its own label and never scheduled an alert.
- The filter screen uses **Match filters** and **Save filters**. The threshold explanation says members must meet the minimum when below-threshold requests are disabled.
- **Check** — Try both modes, then the no-match state. Confirm **Adjust filters** opens the existing screen and saved filters still apply. Send a general request. Check the announcement for one match and for several matches.
- **Code** — `GoLiveModeSwitch.tsx`, `GoLiveScreen.tsx`, `AnywhereView.tsx`, `AnywhereMatchesScreen.tsx`, `LiveMatchesScreen.tsx`, `EmptyRoomScreen.tsx`, `FiltersScreen.tsx`.

### 3. Chat, event meeting requests, and Nearby

- Chat keeps **Commits** as the tab name. Its introduction explains that Commits are requests to meet and that general connection requests also appear here.
- The event meeting form is titled **Commit** and explains that the member is proposing a time and place to meet. It uses **Send request** for the action, with the remaining quota beside the button.
- Nearby uses **Sending…** while delivery is pending, **Commit sent** after delivery, and **Connected** after acceptance. These labels read the existing states.
- **Check** — Send one general request, one event meeting request, and one Nearby request. Verify the displayed statuses before delivery, after delivery, and after acceptance. Check that the event time, place, and quota still work, and that a decline remains silent to the sender.
- **Code** — `ChatScreen.tsx`, `CommitsPanel.tsx`, `ChatsPanel.tsx`, `CommitScreen.tsx`, `NearbyCommitScreen.tsx`, `NearbyPeopleScreen.tsx`, `NearbyRequestScreen.tsx`, `NearbyContext.tsx`, `commitText.ts`.

### 4. Events, venue QR check-in, and event goal

- **Register**, **Scan QR code**, and **Go Live** identify distinct actions. When check-in is required, the existing event state explains that it affects whether the member appears in matches. The copy no longer directs everyone to a badge desk.
- The scanner uses the fixed heading **Check in** and asks members to scan the venue’s Ol-ga check-in QR code. Success confirms attendance. Go Live availability appears separately on the event screen. The event list uses factual empty states for upcoming registration and past events.
- The event goal editor shows **Applies to all events** before **Save changes**. This reflects the existing shared goal.
- **Check** — Review an event that requires check-in and one that does not. Try the QR flow during the open window and scan a wrong code. Check a long event name. Confirm the goal scope is visible before saving and that the existing save behavior is intact.
- **Code** — `EventsScreen.tsx`, `EventDetailScreen.tsx`, `CheckInScanScreen.tsx`, `GoLiveScreen.tsx`.

### 5. Your network, SCI, and goals

- **Social Capital Index (SCI)** is Ol-ga’s product term. It appears in full on Home and on the network summary. Use **SCI** after the first mention. **Qualifying connections** labels the count. The explanation says SCI counts connections with a match score of at least 30%. Potential contacts are a separate concept.
- Filters keep **Network**, **Waitlist**, and **Repository**. The band explanations spell out the score ranges and account for unscored contacts in Repository.
- The form uses **Your goals**, **What you offer**, **What you’re looking for**, **Preview details**, and **Save changes**. The preview shows the details Ol-ga will use for matching.
- **Check** — Compare a qualifying connection, a potential contact, a low-scoring contact, and an unscored contact. Check filter counts and screen-reader announcements. Verify the goal preview and save states with large system text.
- **Code** — `SciScreen.tsx`, `SciPeopleScreen.tsx`, `SciBandBar.tsx`, `SciHeroRing.tsx`, `OfferWantScreen.tsx`.

### 6. Invitations

- **Create links**, **Share link**, and **New link** describe separate actions. A prepared link reads **Link ready**. Creating a replacement cancels the old link.
- Contact names can wrap to two lines. Screen-reader actions identify whose link is being shared or replaced.
- **Check** — Create a link, cancel the platform share sheet, and then share again. Confirm link creation alone does not claim delivery. Check an expired invitation and a replacement link. Try long names beside the action and overflow menu.
- **Code** — `InviteScreen.tsx`, `invitations.ts`, `Button.tsx`.

### 7. Account, layout, and accessibility

- Account uses **Sign out**, **Find me by phone number**, and **Find me by email**. The deletion-request failure message describes an uncertain outcome without displaying an HTTP status.
- Shared bottom-sheet rows can grow for wrapped text, and the sheet body can scroll. Buttons expose their role, disabled state, and loading state to assistive technology.
- The visible tab still says **Chat**. The parent tab announces the invitation count when the badge is present.
- **Check** — On iOS and Android, open action sheets with large text and the keyboard up. Verify the last action and cancel/back behavior are reachable. With VoiceOver and TalkBack, check button states and Chat with zero, one, and multiple invitations. Use a disposable test account for end-to-end deletion.
- **Code** — `ProfileScreen.tsx`, `DiscoveryScreen.tsx`, `DeleteAccountScreen.tsx`, `BottomSheet.tsx`, `Button.tsx`, `MainTabs.tsx`, `GlassTabBar.tsx`.

## Outside this pass

- Go Live still uses its existing press-and-hold activation. An alternative activation is a separate interaction change.
- The scanner’s camera-permission recovery is unchanged. Returning from Settings after enabling Camera still needs separate QA and follow-up.
- Government-ID onboarding, deletion timelines, contact privacy defaults, and notification privacy policy remain separate product decisions.
- Match explanations and intent preview text supplied by services still depend on the service output. Live payloads were unavailable for this static pass.

## Review the full sentences

- Read the onboarding and agent dialogue, Go Live and filter instructions, meeting privacy explanations, SCI onboarding and contact details, and invitation confirmations. Check whether each explains the member’s next step in context.
- Check the venue scanner’s success message, sign-in and match errors, Nearby chat guidance, and the iOS camera and microphone prompts. Verify the message describes the actual state and points to an available action.
- Read the hidden-preview notification and test screen-reader labels and status announcements. This pass changes the wording of the hidden-preview fallback. The notification preview policy itself is unchanged.

## Verification and feedback

Static inspection and `git diff --check` passed. No app, build, or tests were run locally.

In CI, run:

```sh
npm run lint
npm test -- --runInBand
```

For device QA, prioritize a narrow iPhone and a narrow Android device, default and large system text, long event and contact names, and the largest text settings with bottom sheets and the keyboard open. For any issue, share the **screen**, **device and OS**, **text size**, **steps to reproduce**, **expected result**, and a **screenshot** if available.
