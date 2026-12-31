# Frontend architecture

Frontend lives in `web/` and is intentionally simple.

Current characteristics:

- Vite + TypeScript
- mostly single-file app logic in `web/src/main.ts`
- local UI state in memory plus some localStorage-backed layout preferences
- server is source of truth for networks, buffers, messages, and read state

## Source-of-truth rules

Server-backed state:

- networks (including `disabled` flag)
- network ordering via `sort_order`
- buffers
- buffer settings (`show_embeds`, `show_presence_events`, `collapse_presence_events`, `pinned`)
- messages
- read state
- member lists

Client-only persisted layout state:

- collapsed sections
- sidebar visibility
- members drawer state

Important invariants:

- network ordering is no longer a frontend-only preference; it is shared persistent state stored in the control DB
- active channels honor the backend's manual `(sort_order, name)` ordering; `buffer_reorder` broadcasts update that order live, while queries and archived buffers remain alphabetical
- `pinned` and `pin_order` are stored server-side in `buffer_settings` so they follow the user across browsers/devices; the Pinned section sorts `(pin_order, name)` and pinned channels stay listed under their network group as well
- sidebar drag-and-drop (`src/sidebar-dnd.ts`) covers two independent drags, tracked in separate `state.drag` (networks) / `state.pinDrag` (pinned rows) slots so neither highlights the other's targets. Both share one implementation (`attachReorderDragHandlers` / `endDropZone`), draw a 2px accent insertion bar on the hovered target, and use strict insert-before semantics plus an always-present end-of-list strip (`.sb-net-end` / `.sb-pin-end`) so the last slot is reachable — the bar is therefore always where the dragged item lands. Networks POST the ordered id list to `/api/networks/reorder` and apply `sort_order` optimistically; pinned drops POST the full ordered id list to `/api/buffers/pinned/reorder`, applies `pin_order` optimistically, and rolls back if the request fails (e.g. 404 against a backend predating the endpoint). The server's `pinned_reorder` broadcast then confirms or corrects the order
- other buffer settings (`show_embeds`, `show_presence_events`, `collapse_presence_events`) are also server-persisted
- "presence rows" are the kinds in `PRESENCE_KINDS` (`messages.ts`), which includes `mode`; kicks and topic changes are not presence and always show
- with `collapse_presence_events` on, a run of presence rows is split by `groupPresenceRun` (`messages.ts`) into: server-annotated netsplit groups (`message.netsplit`), client-derived **nipout** pairs (a quit/part *immediately* followed by a join from the same nick → one `↔ nick nipped out` row at the quit's position, click expands to both rows), and plain runs (`N presence events: …` summary). Any event at all between the quit and the join breaks the pair (otherwise an unannotated netsplit becomes a wall of nipouts); no time window
- per-buffer options (pin, embeds, presence, archive, delete) are edited via the topicbar gear button (`#buffer-options-btn`, hidden for status buffers), which opens a small `nf-dialog` for the active buffer (`sidebar.ts` `openBufferOptions`); sidebar rows carry no inline controls

## Settings view

`settings-dialog.ts` `openSettingsView()` renders an IRCCloud-style in-pane
settings surface: an opaque overlay covering `#main` (sidebar stays
interactive; covered `#main` children get `inert`; the member pane is hidden
via inline `style.display` so unlayered `mobile.css` can't override it). Left
nav + content pane; categories come from a `SETTINGS_CATEGORIES` registry
(`{id, label, build}`) — currently General (highlight words, server info),
Appearance (theme picker), Media library (inline media browser from
`media-browser.ts` `buildMediaBrowser`), Config file sync (auto-fetched
side-by-side diff + save). Panels are built once per open and cached
(`replaceChildren` swap) so tab switches don't refetch or duplicate listeners;
teardown callbacks registered via `SettingsViewHandle.onClose` run at close.
Toggled by the sidebar footer gear; closes via Close button or capture-phase
`Esc` (which backs off while a real `<dialog>` is stacked on top). On ≤640px
the nav becomes a horizontal tab strip (`mobile.css`).

## Image attachment

- `src/input-upload.ts` handles composer image attach: a paperclip button (`uploadButtonEl` → hidden `<input type=file>`), drag&drop onto the input form, and paste. `uploadFile` POSTs `multipart/form-data` (field `file`) to `/api/upload`; the returned `url` is inserted at the caret via `insertTextAtCursor`, ready to send as a normal message.
- Paste is bound on `document`, not on the composer input: iOS Safari does not reliably deliver an image paste to a plain `<input type=text>`, and the photo is often pasted while focus sits elsewhere. Composer pastes bubble to the same listener, so there is exactly one handler and no double upload. `clipboardImage` takes the first `image/*` from `clipboardData.files`, falling back to `clipboardData.items` (Safari can leave `files` empty). Pastes into any other text field, pastes while the composer is disabled, and pastes that also carry non-empty `text/plain` (rich text drags images along; copying an image off a web page attaches its source URL) are left alone as ordinary text pastes.
- `uploadFilename` synthesizes `pasted-<ts>.<ext>` when the clipboard file has no name (Safari) — the server rejects an empty multipart filename.
- The file input's `accept` lists the stored image types explicitly rather than `image/*`, which makes iOS Safari transcode HEIC photos to JPEG on pick; the backend has no HEIC decoder.
- The button is disabled and the form gets a `.uploading` class during the request; drag hover toggles `.upload-dragover`. Progress and failures also show in a `.upload-note` above the composer (errors clear after 8s) — an upload has no other visible result until the URL lands, and on a phone the console is out of reach. Server-side optimization/validation and the URL shape are documented in [rest-api.md](rest-api.md#post-apiupload).

## Icons come from one SVG

`web/public/favicon.svg` is the single source of truth for every app icon in the repo. Nothing
else is drawn by hand, and no raster is a source for another raster.

`scripts/gen-icons.sh` renders it with `rsvg-convert` and ImageMagick, both pinned in `mise.toml`
(`mise install` provides them; the tasks call them through `mise exec`). After editing the SVG,
run `task icons` and commit the updated raster images alongside it:

| Task | Produces | Runs from |
|---|---|---|
| `icons-web` | `web/public/` PWA icons (192, 512, maskable, apple-touch) | Explicitly, or through `task icons` |
| `icons-desktop` | `desktop/icons/` Tauri set incl. `.ico` | Explicitly, or through `task icons` |
| `apple-icon` | `apple/…/AppIcon.appiconset/` | Explicitly, or through `task icons` (macOS only) |

`task icons` is the only entry point that renders. Every build (web, Docker, desktop, Apple, CI)
uses the committed rasters and needs no `rsvg-convert` or ImageMagick. Nothing checks that the
rasters match the SVG: keeping them in sync is the committer's job. The desktop `.icns` is
maintained separately; see the comment in `scripts/gen-icons.sh`.

Two of the outputs are not plain renders, because they cannot be transparent: the maskable icon is
cropped to an arbitrary shape by the launcher, and iOS composites the home screen icon onto white.
Both put the artwork on an opaque `#0f1923` (the eye-shape fill), inset to leave the safe-zone
padding the maskable spec wants — 384px of a 512px canvas, and 148 of 180 for apple-touch.

Regenerating is not byte-stable across machines: rsvg/libpng versions change the encoding, so a
diff after a re-run does not by itself mean the artwork changed. Timestamp chunks are stripped so
a re-run on the same machine leaves the tree clean.

The one exception is `desktop/icons/icon.icns`, which is committed but **not** generated.
ImageMagick's ICNS writer emits different bytes on every run, so regenerating it would dirty the
worktree on every build. It is only read when bundling Tauri for macOS, which this repo does not do
— macOS has the native Swift client — so it is left alone; regenerate it by hand with
`cargo tauri icon` if that ever changes.

## Hydration model

On load and on every reconnect (`connection.ts`), everything comes over the socket (see `websocket-protocol.md`, "Stream protocol"):

1. open the WebSocket; on `open` send `hello {since: state.lastSeq}` (0 on first load)
2. the server answers with a replay of the missed events, or with one `state` frame: `applyStateSnapshot` replaces networks, buffers (settings and server-derived read state verbatim: `unread`, `mentions`, `marker_id`, `marker_ts` — see `behaviors/new-messages-marker.md`), messages and members, and prunes anything missing from it (deleted while offline)
3. every sequenced frame runs through one gate in the socket's message handler: `seq` at or below `state.lastSeq` is dropped, otherwise it is applied and becomes the new cursor. The `state` frame is gated the same way
4. apply incoming events incrementally (including `buffer_settings` for live settings sync)
5. restore sidebar visibility from localStorage

`/api/update-status` and `/api/tailscale-status` are fetched separately on open; they are not part of the stream. There is no event queue, snapshot boundary or stale-echo guard in the client — stream order makes them unnecessary (`formal/ClientSync.tla`).

Buffer settings are mutated via `PATCH /api/buffers/{id}/settings` and the server publishes a `buffer_settings` hub event so all open clients stay in sync.

See [websocket-protocol.md](websocket-protocol.md) for the `state` frame and incremental events.

## Rendering model

WebSocket events route through one named view helper per event in `app-core.ts` `handleWSMessage`. The view helper lives on the object returned by `createAppView` (`web/src/app-view.ts`) and owns DOM dispatch and scroll preservation. `mark_read` is sent only on explicit user ack (Esc / unread-bar click via `ackBufferRead` in `read-tracker.ts`), never as an event follow-up. State mutators stay in `messages.ts` / `channel-list.ts` and are called only from inside the view helper.

| Event | View helper | DOM strategy |
| --- | --- | --- |
| `message` | `view.appendMessage(msg)` | full rerender of active buffer (drives day separators, presence collapse, unread bar) |
| `history_result` | `view.prependHistory(msg)` | full rerender of active buffer with scroll-offset preservation |
| `preview` | `view.patchPreview(msg)` | targeted DOM patch on the matching row; no rerender |
| `buffer_update` / `buffer_settings` | `view.updateBuffer(msg, { rerenderActive })` | header + sidebar refresh; full rerender on settings change and on updates to the active buffer (remote ack must clear its divider + unread bar live) |
| `member_list` | `view.setMembers(bufferId, members)` | header + member pane rerender when buffer is active |
| `channel_list` | `view.renderChannelList()` | full rerender; `renderActiveView` dispatches to the channel-list panel branch when `state.channelList?.done` is set |

`renderActiveView` is the single entry point for full rerenders. It picks one of three branches by state: status pane, channel-list panel, or message list. The channel-list panel is not a special case in `app-core.ts` — it lives inside `renderActiveView` like any other active-buffer view.

The only DOM patch path is `patchPreview`. New strategies must either add a named view helper or fall through `renderActiveView`; do not call `messagesEl` mutations from `app-core.ts`.

## Theming

UI themes are YAML files loaded by the backend and applied client-side via CSS
custom properties. See [theming.md](theming.md) for the model and how to add one.

Nick avatars (the small identicon square next to a nick) are a deterministic,
client-agnostic algorithm — see [nick-identicon.md](nick-identicon.md) for the
spec every conforming client must reproduce exactly. `nickAvatar` in
`web/src/nick.ts` is the single render choke point, with precedence bot glyph →
metadata avatar → identicon. IRCv3 metadata avatars override the identicon: a
per-`(network, nick)` registry in `web/src/nick-colors.ts` (mirroring the bot
registry — `registerAvatar` / `hasAvatarFor` / `avatarUrlFor`, resolved against
the active buffer's network) remembers which nicks have an avatar, fed by
`has_avatar` on member-list snapshots and the `avatar` WS event
(`web/src/ws-router.ts`). When known, `nickAvatar` renders an `<img>` pointed at
the backend proxy `/api/avatar` with an `error` handler that swaps back to the
identicon on any load failure.

## Interaction specs

- [keyboard-shortcuts.md](keyboard-shortcuts.md) defines the v1 keyboard shortcut set and channel switcher behavior.
- [behaviors/history-search.md](behaviors/history-search.md) defines the history search overlay (`web/src/history-search.ts`): scope toggle, result rows, in-place context expansion, paging.
