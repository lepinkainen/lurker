# Native Apple client (macOS + iOS)

The native client is a SwiftUI application in `apple/` whose single app target builds for both macOS 26 and iOS 26 from the same sources. It is a first-party Lurker frontend: IRC connections and durable history remain owned by the Go backend.

## Product scope

The app is intended to be useful as the everyday desktop client (with the same sources also serving iPhone and iPad):

- one native main window using `NavigationSplitView`
- networks and buffers in the source sidebar
- message history and live updates in the content area
- optional channel-member inspector
- unread and mention counts, persisted read state, pinned buffers, and archived channels
- common slash commands: `/me`, `/join`, `/part`, `/query`, `/msg`, `/nick`, `/whois`, `/away`, `/back`, and `/topic`
- channel moderation: `/mode`, `/op`, `/deop`, `/voice`, `/devoice`, `/kick`, `/kickban`, `/ban`, `/unban`, and `/banlist` slash commands, plus Op/Voice/Kick actions in the member-list context menu (Op/Voice toggle to Deop/Devoice based on the member's current prefix)
- link previews and presence-event display settings
- mention notifications and an app-icon badge count (Dock tile on macOS, notification badge on iOS)
- native menus and keyboard shortcuts on macOS, including the Command-K channel switcher
- full-text history search (`HistorySearchView.swift`): Navigate → Search History… (Command-Shift-F) or the toolbar magnifier on macOS opens a sheet shaped like the channel switcher; on iPhone the conversation toolbar pushes a Search screen (`.searchable` + segmented scope), on iPad it is a sheet. Scope defaults to the active buffer and toggles to All Channels (rows then show `network · #buffer`). Hits come from `GET /api/search` (debounced 250 ms, 50 per page, older pages via `before=` when the last row appears) with query terms highlighted client-side. Return (macOS) or tapping a row (iOS) shows the hit in context via `GET /api/buffers/{id}/history?around=`; Escape collapses the context, then closes the sheet. Opening the hit in its channel is not implemented yet. Fixture/test transports inherit empty default implementations of `searchMessages`/`fetchContext`.
- image attachment: composer paperclip (macOS `.fileImporter` / iOS `PhotosPicker`) plus cross-platform drag&drop, gated on `canSend`. On macOS, paste a copied image or screenshot into the composer with Command-V or Edit → Paste. Pasting uploads one image at a time and is disabled while an upload is in progress. The image uploads to `POST /api/upload` and the returned URL is inserted into the draft, ready to send. HEIC, clipboard TIFF, and other non-web formats are converted to JPEG client-side (ImageIO, EXIF orientation baked into pixels); JPEG/PNG/GIF pass through untouched. Requires the `files.user-selected.read-only` sandbox entitlement for the macOS picker (drag&drop and clipboard image data do not).

Network administration and theme selection remain web-only for now.

## Project and identity

- Xcode project: `apple/Lurker.xcodeproj`
- application sources: `apple/Lurker/`
- unit tests: `apple/LurkerTests/`
- UI smoke tests: `apple/LurkerUITests/`
- bundle identifier: `xyz.endymion.lurker`
- deployment targets: macOS 26 and iOS 26 (`SDKROOT = auto`, `SUPPORTED_PLATFORMS = "iphoneos iphonesimulator macosx"`, `TARGETED_DEVICE_FAMILY = "1,2"`)
- language mode: Swift 6 with complete concurrency checking

The UI follows the web client's information hierarchy, not its CSS. It uses system appearance, materials, controls, typography, split views, settings, menus, notifications, and accessibility behavior so it remains a native application on each platform.

### Source organization

Xcode synchronizes `Lurker/`, `LurkerTests/`, and `LurkerUITests/` with their respective targets. Add or move Swift files on disk within the appropriate folder. Xcode discovers them automatically. `Info.plist` is excluded from automatic resource copying because the build processes it separately. The shared `web/src/emoji-map.json` lives outside these folders and needs an explicit resource reference.

Within `apple/Lurker/`:

- `App/` contains the entry point and root view. `App/State/` holds `AppModel` and its runtime extensions.
- `Features/` groups code by Sidebar, Conversation, Timeline, Composer, Search, and Settings. Keep feature-specific models, helpers, and platform adapters alongside their views.
- `Networking/` contains the API client, endpoint policy, and wire models. `Services/` contains system integrations such as notifications.
- `Shared/` holds components and platform utilities used by several features. `Fixtures/` holds preview state and the UI test transport.

Key responsibilities:

- `AppModel.swift` owns observable state, initialization, selection, and composer/history actions. Extensions in `AppModel+Connection.swift`, `AppModel+Events.swift`, `AppModel+Sidebar.swift`, and `AppModel+Fixtures.swift` hold connection handling, server-event application, sidebar ordering/navigation, and preview fixtures. Stored properties stay in the core class; helpers shared across files have internal access.
- `ConversationView.swift` composes the conversation and derives timeline items. `ComposerView.swift`, `MessageRow.swift`, and `TimelineSeparators.swift` contain the corresponding views; `TimelineFormatting.swift` holds shared formatting helpers.
- `HistorySearchModel.swift` owns observable search results, pagination, and inline context requests. `HistorySearchView.swift` supplies query/scope input and platform-specific presentation.
- `MacComposerTextField.swift` wraps a macOS `NSTextField` with its own field editor to intercept image Paste, including menu validation. Text paste and Undo remain AppKit operations; history, autocomplete, submission, and draft state stay in `ComposerView`/`AppModel`. The composer takes focus at launch (`onAppear` plus a window-attach hook in the field); iOS never autofocuses. iOS retains the SwiftUI text field. `Clipboard` in `Platform.swift` selects the original GIF/PNG/JPEG representation ahead of clipboard TIFF alternatives.
- `TimelineTextView.swift` owns the macOS container, representable, and coordinator. `TimelineNSViews.swift` contains the native text/scroll/accessibility views; `TimelineDiff.swift`, `TimelineBlockRendering.swift`, `TimelineAvatarImages.swift`, and `PreviewTextAttachment.swift` hold diffing, attributed rows, bitmap caching, and preview attachments.

## Cross-platform structure

SwiftUI sources are shared; platform differences are isolated:

- `Platform.swift` holds the shim layer: semantic `Color` helpers (`.lurkerTimelineBackground`, `.lurkerSeparator`, `.lurkerControlBackground`, `.lurkerLink`) resolving to `NSColor` on macOS / `UIColor` on iOS, and `Clipboard` wrapping clipboard writes and macOS image reads. Keep color/clipboard `#if os(...)` branching confined to this file so shared views stay platform-agnostic; do not reintroduce unguarded AppKit or UIKit usage in shared views. The macOS composer (`MacComposerTextField.swift`) and timeline (`TimelineTextView.swift` and its native support files listed above) use AppKit by design and are wholly `#if os(macOS)`.
- `LurkerApp.swift` splits scenes: macOS keeps `Window` + `Settings` scene + menu-bar `LurkerCommands`; iOS uses a `WindowGroup`, and settings is an in-app sheet (`AppModel.showingSettings`) because iOS has no `Settings` scene.
- `RootView.swift` picks the layout: `NavigationSplitView` on macOS and iPad regular width; on iPhone (compact width) a `NavigationStack` where selecting a buffer pushes the conversation (`AppModel.compactConversationVisible`, set in `selectBuffer` so the channel switcher and notification taps also push). Compact width puts the connection-status and channel-switcher buttons in the sidebar navigation bar and the Members toggle on the conversation screen; the members list presents as a sheet there, and the inspector default is hidden on iOS.
- The members-inspector visibility binding routes through `setInspectorVisible` so interactive dismissal persists to `UserDefaults`.
- macOS-only signing settings (`CODE_SIGN_ENTITLEMENTS`, `ENABLE_APP_SANDBOX`, `ENABLE_HARDENED_RUNTIME`) are scoped `[sdk=macosx*]` in the project so iOS builds do not inherit the macOS sandbox entitlements.
- `Info.plist` carries the iOS keys (`UILaunchScreen`, all four `UISupportedInterfaceOrientations` — required for iPad multitasking validation) alongside the macOS ones; `NSLocalNetworkUsageDescription` is what iOS needs to reach the bouncer over the local network / Tailnet.
- Test targets (`LurkerTests`, `LurkerUITests`) build for macOS only (mac `TEST_HOST`).

Known iOS follow-ups: real background push needs APNs plus server support (today notifications are local, foreground-only, because iOS suspends the WebSocket in the background), and small-screen polish such as swipe-between-buffers.

## Theme

`Theme.swift` centralizes the app's type scale and a handful of recurring layout metrics (row insets, sidebar child indent, badge padding). `Theme.Fonts` tokens are named for role, not appearance (`nick`, `message`, `timestamp`, `badge`, `sectionHeader`, `smallIcon`), since several resolve to the same underlying `Font` value but mark distinct call sites (e.g. `nick` and `message` are both `.body.monospaced()` today but are free to diverge later). Scale always comes from semantic text styles (`.caption`…`.title3`), never a hardcoded point size; emphasis is weight, de-emphasis is color (`.secondary`/`.tertiary`). New UI should reach for a `Theme` token instead of a literal font or padding value; add a new token only once a value is genuinely reused for the same role (roughly: the third occurrence), not for a one-off.

Hover-revealed affordances (macOS only) follow an opacity-fade rule, never insert-on-hover: the control stays in the view tree at a fixed size and only its opacity changes with `.onHover`, so the row never re-lays-out or jitters. `NetworkHeaderRow`'s overflow menu (`SidebarView.swift`) is the current example — visible only while the row is hovered on macOS, always visible on iOS (there is no hover there, so the `#if os(macOS)` opacity/`.onHover` pair is skipped entirely).

## Connection and trust model

The client accepts one base endpoint and uses the backend's existing REST and WebSocket APIs without server changes. It validates `/whoami` before saving a server and also checks `/api/tailscale-status` on every connect: anything but `local`/`tailscale` fails the attempt with `LurkerAPIError.untrustedPath`, whose message names the `remote_ip` the backend saw (typically a NAT hop such as a Docker bridge gateway rewriting the source address). `AppModel.connectionError` keeps the last failure's reason through the retry countdown; the sync banner shows it under "Retrying in Ns" and the toolbar status tooltip repeats it, until a connect succeeds.

Only plain HTTP endpoints in the following locations are accepted:

- `localhost`, loopback IPv4, or IPv6 loopback
- Tailscale's `100.64.0.0/10` address range
- a single-label MagicDNS hostname
- a hostname ending in `.ts.net`

Credentials, paths, queries, and fragments are rejected. App Transport Security permits HTTP because the deployment model is a trusted private network; `EndpointPolicy` applies the narrower application-level destination restriction. The app is sandboxed with outbound network access only. It does not add authentication and must not be pointed at a publicly exposed Lurker service.

## Hydration and live events

`AppModel` opens the WebSocket stream and `LurkerAPI` performs the hello handshake (`ai-docs/websocket-protocol.md`): the server answers with a `state` snapshot, or with a replay of every event after the transport's cursor when it still holds them. `LurkerAPI.lastSeq` is that cursor; it drops frames at or below it and advances on each applied frame, so the model applies events directly in server order with no hydration queue and no separate state fetch to race the stream.

The model:

- treats server UUIDs as stable identifiers
- deduplicates messages by ID
- maintains network, buffer, message, and member dictionaries
- reconnects the stream with backoff
- requests older history when the user reaches the top
- sends read markers through the existing WebSocket command
- stores only client-local preferences and the selected endpoint in `UserDefaults`

## Development

### Async request ownership

The main-actor model can still receive obsolete results after an `await`.
`AppModel.stop()` increments a connection generation and cancels the connection
loop and focus ping. The loop checks cancellation and that generation before
applying identity, snapshots, events, or reconnect state. The ping uses the same
checks before disconnecting or clearing its status. Treat `URLError.cancelled`
as canceled work when the owning task or session is obsolete; checking only
`CancellationError` misses URLSession's error path.

A failed send restores text only to its initiating buffer. If the user has
switched channels, recovery updates the original stored draft without replacing
newer text or ending input-history browsing. The failure also appears in a
window-level notice naming the destination and server, with Copy Message for
failed sends. Non-message commands use the same notice after a buffer switch.
Notices queue until dismissed so concurrent failures do not replace each other.
Completions from a replaced connection retain failed text in that notice instead
of restoring it into the new session's drafts. Recovery and notices are in-memory.

SwiftUI owns first-page search and inline-context tasks through `.task(id:)`.
`HistorySearchModel` owns pagination tasks and cancels them when a new search
starts or the view disappears. Search and context generations reject late
successes, errors, and cleanup from obsolete requests. The page-loading flag is
reserved before scheduling a page task, preventing duplicate loads from repeated
row appearances. The macOS inline context also checks the expanded message ID
before publishing a result.

A new search invalidates obsolete requests immediately but keeps the expanded
context visible through the debounce. Without a transport, search preserves the
previous results and context and displays Search unavailable, rather than claiming
zero matches. Pagination stays disabled until a search can run again.

`ConcurrencyRegressionTests.swift` holds transport responses with continuations,
changes the active buffer, query, or session, then releases the old response.
It covers both late success and URLSession cancellation errors without sleeps.
The search model's injected debounce lets tests bypass the production 250 ms
delay. Existing first-page cancellation behavior remains covered by a passing
control case.

### Build and checks

Build and open the app:

```bash
task build-apple
open build/DerivedData/Build/Products/Debug/Lurker.app
```

For iOS, open `apple/Lurker.xcodeproj` in Xcode, pick the **Lurker** scheme with an iPhone/iPad Simulator destination, and build (a free Apple ID team is fine for the simulator). Point Settings at your bouncer URL — localhost for the simulator, your Tailnet MagicDNS name on a real device.

The app icon PNGs in `apple/Lurker/Assets.xcassets/AppIcon.appiconset/` are committed and used as-is by the build. They are generated from `web/public/favicon.svg` — see
[Icons come from one SVG](frontend.md#icons-come-from-one-svg). No build task renders icons: after
editing the SVG, run `task icons` (or `task apple-icon` for this set only) and commit the updated
images with it. The tasks run `rsvg-convert` and ImageMagick
through mise; `mise install` provides both.

Run checks:

```bash
task lint-apple
task test-apple
task test-apple-ui
```

To run just the paste regression, use
`task test-apple-ui TEST_FILTER=LurkerUITests/LurkerUITests/testComposerPastesImagesAndText`.

For UI flows that need a real incoming IRC message, use
`task test-apple-ui-live TEST_FILTER=testLiveIRCIncomingMessageScrollsAtBottom`.
This starts a disposable Ergo container, `cmd/irctestclient`, and a temporary
Lurker backend, seeds the selected channel through IRC as `bob`, and launches
the client against that backend. Docker is required. Additional live-message
UI tests can share this runner and send a plain-text message body to
`POST http://127.0.0.1:16668/message`; fixture-transport UI tests continue to use
`task test-apple-ui`. See [testing-and-build.md](testing-and-build.md#live-irc-verification)
for readiness, delivery, and cleanup details.

Swift formatting follows the [Airbnb Swift style guide](https://github.com/airbnb/swift), enforced deterministically by SwiftFormat (`brew install swiftformat`) with the config vendored at `apple/airbnb.swiftformat`. `task lint-apple` checks (CI runs this); `task format-apple` rewrites sources in place — run it instead of hand-fixing style complaints. Notable rules: 2-space indent, un-indented `#if` bodies, member ordering with `// MARK:` sections (`organizeDeclarations`), `@Test` display names derived from function names, `try #require(...)` instead of force unwraps in tests, 130-column hard wrap (upstream recommends 100 but does not enforce it). Formatter version is pinned: `--minversion` in the config and a pinned release download in the CI apple job (bump both together); CI prints `swiftformat --version` and `swift --version` so a rule-output mismatch is diagnosable at a glance.

The UI test launches with `-ui-testing`, which replaces network access with deterministic in-process fixture data and suppresses notification authorization prompts.
It signs the local test runner ad hoc and requires Xcode to have UI automation permission in System Settings.

## macOS timeline architecture (NSTextView)

On macOS the message timeline is a single AppKit `NSTextView` using TextKit 2 (`TimelineTextView.swift`, wholly `#if os(macOS)`); iOS keeps the SwiftUI `TimelineView` (ScrollView + LazyVStack) in `ConversationView.swift`. The rewrite exists because SwiftUI `Text` link hit-testing is unreliable in wrapped multi-link messages (clicks opened the wrong URL), a per-range hand cursor is impossible over selectable SwiftUI text, and `.textSelection(.enabled)` cannot select across rows. The text view gives exact link targets, the pointing-hand cursor (`linkTextAttributes`), and cross-row copy natively — the previously documented twin-`Text` cursor workaround is obsolete and was deleted with this section's predecessor.

Structure:

- `MacTimelineContainer` (SwiftUI) pins the `UnreadBar` via `safeAreaInset` and floats the history-loading spinner; `TimelineTextView` is the `NSViewRepresentable` (`NSScrollView` + `TimelineNSTextView(usingTextLayoutManager: true)`).
- **TextKit 2 rule: never touch `textView.layoutManager`** — reading it silently downgrades to TextKit 1. Use `textLayoutManager`/`textContentStorage` only.
- Timeline derivation (`timelineItems` in `ConversationView.swift` — day separators, unread separator, presence grouping) is shared between the iOS view and the macOS coordinator. A collapsed presence run is first split by `splitNipouts`: each quit/part immediately followed by a join from the same nick becomes its own two-message `.presence` group labelled `↔ nick nipped out` (`presenceSummaryText`), the rest stays one summary group. Mirrors the web rule (`groupPresenceRun`). Presence summaries use the message font size on both platforms.
- `TimelineCoordinator` keeps a rendered-block table (one block per `TimelineItem`) and applies minimal storage edits from the pure `TimelineDiff`: identical id lists → in-place block replacement (preview arrival, netsplit tag, presence-run growth); strict-suffix id lists → append; anything else (buffer switch, history prepend, settings change) → full rebuild.
- Block builders end every block with `\n`; the coordinator strips the last one so TextKit 2 shows no trailing empty line, and restores it on append. See `apple-pitfalls.md` ("TextKit 2 leaves a blank row").
- Each message is one paragraph: `\t` + timestamp (right tab stop at the 42pt gutter) + `\t` + nick + body, `headIndent` aligning wrapped lines under the nick column. Custom attributes: `.lurkerMessageID` (context-menu lookup), `.lurkerCopyExclude` (rows dropped from Copy).
- Scrolling: the follow/backlog contract (what counts as "at the bottom", when to snap, Esc behavior) is specified in `behaviors/timeline-scrolling.md`; this bullet covers mechanics only. `TimelineCoordinator.followsBottom` is the one follow value. The clip-view bounds observer recomputes it (latest block's first fragment top < viewport bottom) only for origin changes outside `applyingGeometryChange`; programmatic scrolls, `TimelineNSTextView.setFrameSize` (height changes, including AppKit's origin clamp when the document shrinks) and `TimelineScrollView.tile()` (viewport resizes such as the unread-bar inset) run inside it. Explicit go-to-bottom actions bump `AppModel.scrollToBottomRequest` (`ackRead`, `sendComposer`); `sync` sees the bump, sets following and snaps. Repinning has one implementation, `scrollToBottom()` (full layout, then the clip view's exact bottom, never animated). `sync` calls it through `settle`, synchronously, after its storage edits. Height changes TextKit/AppKit report from inside their own layout (`setFrameSize` height change, `tile()` viewport height change, `viewDidEndLiveResize`) go through `scheduleRepin()`, which defers to the next main-actor turn and coalesces. Width-only frame changes are ignored, and during live resize the repin skips full-document layout. While reading backlog, `settle` re-anchors the top visible row after rebuilds and block replacements (`topRowAnchor`). Older-history loads trigger from the clip-view bounds notification (viewport near the top edge). The `historyAnchor` restore pins the previously-first visible message back to the top after a prepend unless following, which is the same contract as the SwiftUI path. iOS keeps the same model in `ConversationView`'s `TimelineView`: `@State following`, recomputed from the last row's `onGeometryChange` visibility when `onScrollPhaseChange` settles from `.interacting`/`.decelerating`; `.defaultScrollAnchor(following ? .bottom : .top, for: .sizeChanges)` handles content and viewport changes, and appends and `scrollToBottomRequest` snap to a zero-height bottom sentinel without animation.
- Copy is sanitized (`TimelineNSTextView.copy`): `.lurkerCopyExclude` runs and attachment placeholders are dropped, the tab gutter flattens to spaces, so pasted lines read `HH:MM nick body` — cross-row selection includes timestamps and nicks.
- Context menu (Copy Message / Copy Nickname / Mute / Unmute) maps the click's character index to its message via the block table; nick tooltips use the `.toolTip` attribute.
- Esc-to-ack works when the text view is first responder via `cancelOperation`, mirroring `ConversationView`'s `.onKeyPress(.escape)`. Per `behaviors/timeline-scrolling.md`, Esc and unread-bar activation also snap to the bottom: both go through `AppModel.ackRead`, which bumps `scrollToBottomRequest`.
- Accessibility: each message is one AX row (`AXStaticText`, label "sender, time, content" — the SwiftUI timeline's combined-label contract) exposed through `TimelineAXHostView`, a transparent sibling overlay of the scroll view. Two constraints discovered the hard way: NSTextView's legacy accessibility machinery ignores a subclass's modern `accessibilityChildren()` override (hence the separate host view), and the coordinator must hold strong references to the row elements — AX clients resolve them after the children query returns, so unretained elements deallocate and get silently pruned.
- Rich content: nick avatars are 14×14 `NSTextAttachment` images (CoreGraphics identicon / 🤖 text for bots / rounded server avatar swapped in by `kickAvatarLoads` once `ImageCache` resolves it — rows re-render via block replacement). Bot/avatar state lives in `AppModel`, not in `TimelineItem`, so the item diff can't see it change: each rendered block stores an `avatarKey` (bot / cached image URL / identicon) and `refreshStaleAvatarRows` re-renders mismatched rows on every sync — including a `.none` diff — covering member-list/metadata events that land after the rows rendered. System rows get a tinted SF Symbol attachment; preview cards and inline images are the **shared SwiftUI `PreviewCard`/`InlineImageView`** hosted through `NSTextAttachmentViewProvider` + `NSHostingView` in their own copy-excluded paragraphs (a late `.preview` event is a plain block replacement; an inline image growing from placeholder invalidates layout through `PreviewAttachmentResizeRelay`; the resulting height change repins through `setFrameSize` while following). Full-row mention highlight and the separator hairline rules draw in `LurkerLayoutFragment` (delegate-supplied for paragraphs tagged `.lurkerRowHighlight`/`.lurkerSeparatorRule`).
- Presence groups expand in place: the summary line carries a `lurker-presence://<first-member-uuid>` link (hand cursor + activation for free); `clickedOnLink` toggles the id in the coordinator's `expandedPresenceGroups` (survives rebuilds, unlike the iOS DisclosureGroup's @State; cleared on buffer switch) and `timelineItems(_:buffer:expandedGroups:)` emits the member rows after the `▾` summary. Expanding a **terminal** group is a pure suffix append where the summary item compares equal, so `clickedOnLink` re-renders the toggled summary block explicitly — the diff alone would leave the arrow at `▸`. `linkTextAttributes` sets only the cursor so link styling stays per-run (blue message links, secondary presence toggle).

UI-test technique for cursor feedback (`testPointerBecomesHandOverInlineLink`): link runs are not separate accessibility elements, so the test sweeps `coordinate(withNormalizedOffset:)` hover stops across the timeline and compares `NSCursor.currentSystem?.image.tiffRepresentation` against `NSCursor.pointingHand`.

## Signed distribution

The manual update format is a Developer ID-signed, notarized Apple silicon DMG. First store notary credentials in the keychain:

```bash
xcrun notarytool store-credentials lurker-notary
```

Then package:

```bash
export LURKER_DEVELOPER_ID='Developer ID Application: Example (TEAMID)'
export LURKER_NOTARY_PROFILE='lurker-notary'
task package-apple
```

The task performs a clean Release build, signs the app with hardened runtime and its sandbox entitlements, creates and signs a DMG, submits it to Apple's notary service, and staples the ticket. Output is written to `build/Lurker-<version>.dmg`. Updates are installed manually by replacing the application.
