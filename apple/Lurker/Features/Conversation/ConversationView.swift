import Foundation
import SwiftUI

// MARK: - ConversationView

struct ConversationView: View {

  // MARK: Internal

  var body: some View {
    if let buffer = model.selectedBuffer {
      VStack(spacing: 0) {
        ConversationHeader(buffer: buffer, network: model.selectedNetwork)
        Divider()
        SyncBanner()
        // macOS renders the timeline as a single AppKit NSTextView for correct
        // link hit-testing, hand cursor, and cross-row selection; iOS keeps the
        // SwiftUI implementation. See ai-docs/apple.md.
        #if os(macOS)
        MacTimelineContainer(buffer: buffer)
        #else
        // Identity per buffer resets TimelineView's @State (`following`) and
        // rebuilds its scroll container, so a switch lands at the bottom
        // following again (behaviors/timeline-scrolling.md).
        TimelineView(buffer: buffer)
          .id(buffer.id)
        #endif
        Divider()
        ComposerView(buffer: buffer)
      }
      .navigationTitle(
        buffer.kind == "status" ? "\(model.selectedNetwork?.name ?? "") Status" : buffer.name
      )
      #if os(macOS)
      // Hardware-keyboard ack. Key presses bubble from the focused view
      // (usually the composer) up through ancestors, so this fires with no
      // sheet on top; sheets own focus in their own hierarchy and keep
      // their Esc-to-dismiss behavior. `.ignored` when there is nothing to
      // ack preserves default Esc handling.
      .onKeyPress(.escape) {
        model.escapeToBottom(buffer.id)
        return .handled
      }
      #endif
    } else {
      ContentUnavailableView {
        Label("No Conversation Selected", systemImage: "bubble.left.and.bubble.right")
      } description: {
        Text(
          model.connectionState == .notConfigured
            ? "Choose a Lurker server to begin."
            : "Select a channel or conversation in the sidebar."
        )
      } actions: {
        if model.configuredURL == nil {
          Button("Set Up Connection") {
            model.showingConnectionEditor = true
          }
        }
      }
    }
  }

  // MARK: Private

  @Environment(AppModel.self) private var model

}

// MARK: - SyncBanner

/// Thin strip under the header while the displayed state may lag the backend
/// (focus ping in flight, reconnecting, offline). Appearance is debounced so
/// a fast focus ping doesn't flash the banner; hiding is immediate.
private struct SyncBanner: View {

  // MARK: Internal

  var body: some View {
    Group {
      if visible {
        VStack(spacing: 2) {
          HStack(spacing: 6) {
            ProgressView()
              .controlSize(.small)
            Text(text)
              .font(.callout)
              .foregroundStyle(.secondary)
          }
          if let error = model.connectionError, model.connectionState != .connected {
            Text(error)
              .font(.caption)
              .foregroundStyle(.secondary)
              .multilineTextAlignment(.center)
              .textSelection(.enabled)
              .padding(.horizontal, Theme.rowHorizontalInset)
          }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 5)
        .background(.bar)
        .overlay(alignment: .bottom) { Divider() }
        .transition(.move(edge: .top).combined(with: .opacity))
      }
    }
    .task(id: model.outOfSync) {
      if model.outOfSync {
        try? await Task.sleep(for: .milliseconds(300))
        guard !Task.isCancelled else { return }
        withAnimation(.easeOut(duration: 0.15)) { visible = true }
      } else {
        withAnimation(.easeOut(duration: 0.15)) { visible = false }
      }
    }
  }

  // MARK: Private

  @Environment(AppModel.self) private var model
  @State private var visible = false

  private var text: String {
    switch model.connectionState {
    // reconnecting(0) is the in-flight retry attempt, not a countdown.
    case .connected,
         .connecting,
         .notConfigured,
         .reconnecting(0): "Syncing…"
    case .reconnecting,
         .offline: model.connectionState.label
    }
  }

}

// MARK: - ConversationHeader

private struct ConversationHeader: View {

  // MARK: Internal

  let buffer: Buffer
  let network: Network?

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      VStack(alignment: .leading, spacing: 3) {
        HStack(spacing: 6) {
          Text(buffer.kind == "status" ? network?.name ?? "Status" : buffer.name)
            .font(.title3)
          if buffer.kind == "channel", !buffer.joined {
            Text("ARCHIVED")
              .font(.caption.weight(.bold))
              .foregroundStyle(.secondary)
              .padding(.horizontal, Theme.badgeHorizontalPadding)
              .padding(.vertical, 2)
              .background(.quaternary, in: .rect(cornerRadius: 3))
          }
        }
        Text(subtitle)
          .font(.body)
          .foregroundStyle(.secondary)
          .lineLimit(1)
          .truncationMode(.tail)
          .textSelection(.enabled)
      }
      Spacer()
    }
    .padding(.horizontal, Theme.rowHorizontalInset)
    .padding(.vertical, 9)
    .background(.bar)
  }

  // MARK: Private

  private var subtitle: String {
    if buffer.kind == "status" {
      return [network?.host, network?.status].compactMap(\.self).joined(separator: " • ")
    }
    return buffer.topic?.isEmpty == false ? buffer.topic! : network?.name ?? ""
  }

}

// MARK: - TimelineView

private struct TimelineView: View {

  // MARK: Internal

  let buffer: Buffer

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(spacing: 0) {
          if model.historyLoading.contains(buffer.id) {
            ProgressView()
              .controlSize(.small)
              .padding(10)
          }
          ForEach(items) { item in
            Group {
              switch item {
              case .day(let id, let title):
                DaySeparator(title: title).id(id)

              case .unread(let id):
                UnreadSeparator().id(id)

              case .message(let message):
                MessageRow(message: message, buffer: buffer, font: timelineFont).id(message.id)
                  .onAppear {
                    if message.id == model.selectedMessages.first?.id {
                      model.loadOlderHistory()
                    }
                  }

              case .presence(let id, let messages):
                // A collapsed presence group can be the oldest item in the
                // buffer; without this the load-older trigger never fires.
                PresenceSummary(messages: messages, font: timelineFont).id(id)
                  .onAppear {
                    if messages.first?.id == model.selectedMessages.first?.id {
                      model.loadOlderHistory()
                    }
                  }
              }
            }
            // Any pixel of the latest row (preview included) in the viewport.
            .onGeometryChange(for: Bool.self) { proxy in
              guard let viewport = proxy.bounds(of: .scrollView) else { return false }
              return CGRect(origin: .zero, size: proxy.size).intersects(viewport)
            } action: { visible in
              if item.id == items.last?.id {
                latestRowVisible = visible
              }
            }
          }
        }
        .padding(.vertical, 5)
        Color.clear.frame(height: 0).id(Self.bottomID)
      }
      .safeAreaInset(edge: .top, spacing: 0) {
        // `unread > 0` fallback: keeps the ack affordance available when the
        // server predates `marker_id` (version skew) — without it there is no
        // way to clear the badge at all.
        if buffer.markerID != nil || buffer.unread > 0 {
          UnreadBar(buffer: buffer)
        }
      }
      // behaviors/timeline-scrolling.md: one `following` value, recomputed
      // only when a user scroll settles; content and viewport changes (appends,
      // previews, unread bar, keyboard) act on it. Snaps are not animated.
      .defaultScrollAnchor(.bottom, for: .initialOffset)
      .defaultScrollAnchor(following ? .bottom : .top, for: .sizeChanges)
      .onScrollPhaseChange { old, new in
        if new == .idle, old == .interacting || old == .decelerating {
          following = latestRowVisible
        }
      }
      .onChange(of: items.last?.id) {
        latestRowVisible = following
        if following {
          proxy.scrollTo(Self.bottomID, anchor: .bottom)
        }
      }
      // Esc / unread-bar ack and send.
      .onChange(of: model.scrollToBottomRequest) {
        following = true
        latestRowVisible = true
        proxy.scrollTo(Self.bottomID, anchor: .bottom)
      }
      // After an older page is prepended the viewport would otherwise stay at
      // the top of the grown content, re-triggering the load in a runaway
      // loop. Pin the previously-first message back to the top edge (web does
      // the same with a scrollHeight delta).
      // An anchor is only ever set for the selected buffer, so one addressed
      // elsewhere is stale: drop it without scrolling rather than leaving it to
      // block further load-older calls.
      .onChange(of: model.historyAnchor) { _, anchor in
        guard let anchor else { return }
        // Following wins: the bottom size-change anchor keeps it pinned.
        if anchor.bufferID == buffer.id, !following {
          proxy.scrollTo(anchor.messageID, anchor: .top)
        }
        model.historyAnchor = nil
      }
      // Teardown before the anchor was consumed (e.g. iOS compact popping back
      // to the sidebar) would otherwise leave it set forever, and load-older is
      // gated on it being nil.
      .onDisappear {
        if model.historyAnchor?.bufferID == buffer.id {
          model.historyAnchor = nil
        }
      }
    }
    .background(Color.lurkerTimelineBackground)
  }

  // MARK: Private

  private static let bottomID = "timeline-bottom"

  #if os(iOS)
  @Environment(\.horizontalSizeClass) private var horizontalSizeClass
  #endif

  @Environment(AppModel.self) private var model
  // Reset per buffer by `.id(buffer.id)` at the call site.
  @State private var following = true
  @State private var latestRowVisible = true

  private var timelineFont: Font {
    #if os(iOS)
    if horizontalSizeClass == .compact {
      return Theme.Fonts.compactTimeline
    }
    #endif
    return Theme.Fonts.message
  }

  private var items: [TimelineItem] {
    timelineItems(model.selectedMessages, buffer: buffer)
  }

}

/// Derives the renderable timeline (day separators, unread separator, presence
/// grouping) from the visible message list. Shared by the iOS SwiftUI timeline
/// and the macOS NSTextView coordinator so the grouping rules stay
/// single-sourced. `expandedGroups` (macOS) lists collapsed presence runs the
/// user expanded in place: those emit their member rows after the summary. The
/// iOS DisclosureGroup manages its own expansion and passes nothing.
@MainActor
func timelineItems(
  _ messages: [Message],
  buffer: Buffer,
  expandedGroups: Set<UUID> = [],
) -> [TimelineItem] {
  var result = [TimelineItem]()
  var lastDay: String?
  var presence = [Message]()

  func emitGroup(_ group: [Message]) {
    guard group.count > 1 else {
      result.append(contentsOf: group.map(TimelineItem.message))
      return
    }
    result.append(.presence(group[0].id, group))
    if expandedGroups.contains(group[0].id) {
      result.append(contentsOf: group.map(TimelineItem.message))
    }
  }

  func flushPresence() {
    guard !presence.isEmpty else { return }
    if buffer.collapsePresenceEvents, presence.count > 1 {
      splitNipouts(presence).forEach(emitGroup)
    } else {
      result.append(contentsOf: presence.map(TimelineItem.message))
    }
    presence.removeAll(keepingCapacity: true)
  }

  for message in messages {
    let day = dayKey(message.ts)
    if day != lastDay {
      flushPresence()
      result.append(.day("day-\(day)", displayDay(message.ts)))
      lastDay = day
    }
    if buffer.markerID == message.id {
      flushPresence()
      result.append(.unread("unread-\(message.id.uuidString)"))
    }
    if isPresence(message) {
      presence.append(message)
    } else {
      flushPresence()
      result.append(.message(message))
    }
  }
  flushPresence()
  return result
}

/// Splits a collapsed presence run into groups: a quit/part immediately
/// followed by a join from the same nick becomes its own two-message group
/// ("nipped out"); everything else stays in plain groups in order. Strictly
/// adjacent — any event in between breaks the pair, otherwise an unannotated
/// netsplit renders as a wall of nipouts.
func splitNipouts(_ run: [Message]) -> [[Message]] {
  var out = [[Message]]()
  var plain = [Message]()
  var i = 0
  while i < run.count {
    let m = run[i]
    if
      i + 1 < run.count, m.kind == "quit" || m.kind == "part",
      run[i + 1].kind == "join", run[i + 1].sender == m.sender
    {
      if !plain.isEmpty {
        out.append(plain)
      }
      plain = []
      out.append([m, run[i + 1]])
      i += 2
      continue
    }
    plain.append(m)
    i += 1
  }
  if !plain.isEmpty {
    out.append(plain)
  }
  return out
}

/// True when `messages` is a nipout pair from `splitNipouts`.
func isNipout(_ messages: [Message]) -> Bool {
  messages.count == 2 && (messages[0].kind == "quit" || messages[0].kind == "part")
    && messages[1].kind == "join" && messages[0].sender == messages[1].sender
}

// MARK: - TimelineItem

enum TimelineItem: Identifiable, Equatable {
  case day(String, String)
  case unread(String)
  case message(Message)
  case presence(UUID, [Message])

  var id: String {
    switch self {
    case .day(let id, _),
         .unread(let id): id
    case .message(let message): message.id.uuidString
    case .presence(let id, _): "presence-\(id.uuidString)"
    }
  }
}

#if DEBUG
#Preview {
  ConversationView()
    .environment(AppModel.preview())
    .tint(.mint)
    #if os(macOS)
    .frame(width: 700, height: 600)
    #endif
}
#endif
