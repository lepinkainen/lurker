import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Buffer, type Message, type Network, state } from "../src/app-state";
import {
  type MessagesDom,
  onBufferUpdate,
  onHistoryResult,
  onMessage,
  renderActiveView,
  renderHeader,
} from "../src/messages";
import { resetAppState } from "../src/reset";

function buf(overrides: Partial<Buffer> & { id: string }): Buffer {
  return {
    network_id: "1",
    name: "#chan",
    kind: "channel",
    joined: true,
    unread: 0,
    mentions: 0,
    last_seen_id: "0",
    ...overrides,
  };
}

function net(id: string, name = `n${id}`): Network {
  return { id, name, host: `${name}.example`, status: "connected" };
}

function dom(): MessagesDom {
  const messagesEl = document.createElement("section");
  const statusViewEl = document.createElement("section");
  statusViewEl.hidden = true;
  const bufferNameEl = document.createElement("div");
  const bufferTopicEl = document.createElement("div");
  const bufferOptionsBtnEl = document.createElement("button");
  const inputEl = document.createElement("input");
  return { messagesEl, statusViewEl, bufferNameEl, bufferTopicEl, bufferOptionsBtnEl, inputEl };
}

const deps = {
  renderPromptNick: vi.fn(),
  iconEl: () => document.createElementNS("http://www.w3.org/2000/svg", "svg") as SVGSVGElement,
  stick: {
    isPinned: vi.fn(() => true),
    snap: vi.fn(),
    watch: vi.fn(),
  },
  ackBufferRead: vi.fn(),
};

describe("renderHeader", () => {
  beforeEach(() => {
    resetAppState();
    deps.renderPromptNick.mockClear();
  });

  it("renders channel name with hash prefix", () => {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", name: "#lurker", topic: "welcome" }));
    state.networks.set("1", net("1", "libera"));
    const d = dom();
    renderHeader(d, deps);
    expect(d.bufferNameEl.querySelector(".hash")?.textContent).toBe("#");
    expect(d.bufferNameEl.textContent).toBe("#lurker");
    expect(d.bufferTopicEl.querySelector(".topictext")?.textContent).toBe("welcome");
    expect(deps.renderPromptNick).toHaveBeenCalled();
  });

  it("renders status header with network info", () => {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", kind: "status", name: "(status)" }));
    state.networks.set("1", net("1", "libera"));
    const d = dom();
    renderHeader(d, deps);
    expect(d.bufferNameEl.textContent).toBe("libera (status)");
    expect(d.bufferTopicEl.querySelector(".topictext")?.textContent).toContain("libera.example");
  });

  it("shows the buffer options gear for channels and queries, hides it for status", () => {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", kind: "channel", name: "#x" }));
    const d = dom();
    renderHeader(d, deps);
    expect(d.bufferOptionsBtnEl.hidden).toBe(false);

    state.activeId = "2";
    state.buffers.set("2", buf({ id: "2", kind: "query", name: "alice" }));
    renderHeader(d, deps);
    expect(d.bufferOptionsBtnEl.hidden).toBe(false);

    state.activeId = "3";
    state.buffers.set("3", buf({ id: "3", kind: "status", name: "(status)" }));
    renderHeader(d, deps);
    expect(d.bufferOptionsBtnEl.hidden).toBe(true);
  });

  it("falls back to 'No topic set' when topic missing", () => {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", name: "#x", topic: "" }));
    state.networks.set("1", net("1"));
    const d = dom();
    renderHeader(d, deps);
    expect(d.bufferTopicEl.querySelector(".topictext")?.textContent).toBe("No topic set");
  });

  it("shows topic setter only when a topic is set", () => {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", name: "#x", topic: "hello", topic_set_by: "alice" }));
    state.networks.set("1", net("1"));
    const d = dom();
    renderHeader(d, deps);
    expect(d.bufferTopicEl.querySelector(".topicsetter")?.textContent).toBe("— alice");

    // Cleared topic: "No topic set — alice" would be nonsense.
    state.buffers.set("1", buf({ id: "1", name: "#x", topic: "", topic_set_by: "alice" }));
    renderHeader(d, deps);
    expect(d.bufferTopicEl.querySelector(".topicsetter")).toBeNull();
  });
});

describe("renderActiveView", () => {
  beforeEach(() => resetAppState());

  it("toggles status vs message panes by buffer kind", () => {
    state.activeId = "1";
    state.networks.set("1", net("1"));
    state.buffers.set("1", buf({ id: "1", kind: "status" }));
    const d = dom();
    renderActiveView(d, deps);
    expect(d.statusViewEl.hidden).toBe(false);
    expect(d.messagesEl.hidden).toBe(true);

    state.buffers.set("1", buf({ id: "1", kind: "channel", name: "#x" }));
    renderActiveView(d, deps);
    expect(d.statusViewEl.hidden).toBe(true);
    expect(d.messagesEl.hidden).toBe(false);
  });

  it("renders day separator and message rows", () => {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", name: "#x" }));
    state.me.nick = "you";
    const ts = "2024-05-01T10:00:00Z";
    const messages: Message[] = [
      { id: "1", buffer_id: "1", sender: "alice", content: "hi", kind: "message", display_kind: "message", ts },
      {
        id: "2",
        buffer_id: "1",
        sender: "alice",
        content: "you around?",
        kind: "message",
        display_kind: "message",
        mentions_me: true,
        ts,
      },
    ];
    state.messages.set("1", messages);
    const d = dom();
    renderActiveView(d, deps);
    expect(d.messagesEl.querySelectorAll(".msg").length).toBe(2);
    expect(d.messagesEl.querySelector(".daysep")).not.toBeNull();
    expect(d.messagesEl.querySelector(".msg.mention")).not.toBeNull();
  });

  it("styles server-flagged highlight rows like mentions", () => {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", name: "#x" }));
    state.me.nick = "you";
    state.messages.set("1", [
      {
        id: "1",
        buffer_id: "1",
        sender: "alice",
        content: "deploy done",
        kind: "message",
        display_kind: "message",
        highlight: true,
        ts: "2024-05-01T10:00:00Z",
      },
    ]);
    const d = dom();
    renderActiveView(d, deps);
    expect(d.messagesEl.querySelector(".msg.mention")).not.toBeNull();
  });

  it("inserts divider above the message whose id equals buffer.marker_id", () => {
    state.activeId = "1";
    state.buffers.set(
      "1",
      buf({ id: "1", name: "#x", last_seen_id: "5", marker_id: "6", marker_ts: "2024-05-01T10:01:00Z", unread: 1 }),
    );
    state.messages.set("1", [
      { id: "4", buffer_id: "1", sender: "a", content: "old", ts: "2024-05-01T10:00:00Z" },
      { id: "6", buffer_id: "1", sender: "a", content: "new", ts: "2024-05-01T10:01:00Z" },
    ]);
    const d = dom();
    renderActiveView(d, deps);
    const divider = d.messagesEl.querySelector(".unreadbar");
    expect(divider).not.toBeNull();
    // Divider sits directly above the marker message row.
    expect(divider?.nextElementSibling?.getAttribute("data-id")).toBe("6");
  });

  it("does not insert divider when the buffer has no marker_id", () => {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", name: "#x", last_seen_id: "5" }));
    state.messages.set("1", [{ id: "6", buffer_id: "1", sender: "a", content: "new", ts: "2024-05-01T10:01:00Z" }]);
    const d = dom();
    renderActiveView(d, deps);
    expect(d.messagesEl.querySelector(".unreadbar")).toBeNull();
    expect(d.messagesEl.querySelector(".unread-banner")).toBeNull();
  });

  it("does not insert divider when the marker message is not in the loaded list", () => {
    state.activeId = "1";
    state.buffers.set(
      "1",
      buf({ id: "1", name: "#x", last_seen_id: "1", marker_id: "2", marker_ts: "2024-05-01T09:00:00Z", unread: 500 }),
    );
    state.messages.set("1", [{ id: "6", buffer_id: "1", sender: "a", content: "new", ts: "2024-05-01T10:01:00Z" }]);
    const d = dom();
    renderActiveView(d, deps);
    expect(d.messagesEl.querySelector(".unreadbar")).toBeNull();
  });

  it("collapses consecutive presence events when enabled", () => {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", name: "#x", show_presence_events: true, collapse_presence_events: true }));
    state.messages.set("1", [
      { id: "1", buffer_id: "1", sender: "a", kind: "join", ts: "2024-05-01T10:00:00Z" },
      { id: "2", buffer_id: "1", sender: "b", kind: "part", ts: "2024-05-01T10:01:00Z" },
      { id: "3", buffer_id: "1", sender: "c", kind: "quit", ts: "2024-05-01T10:02:00Z" },
      { id: "4", buffer_id: "1", sender: "d", kind: "nick", ts: "2024-05-01T10:03:00Z" },
    ]);
    const d = dom();
    renderActiveView(d, deps);
    const summary = d.messagesEl.querySelector<HTMLElement>(".presence-summary");
    expect(summary?.dataset.presenceCount).toBe("4");
    expect(summary?.textContent).toContain("4 presence events");
    expect(summary?.textContent).toContain("1 join");
    expect(summary?.textContent).toContain("1 nick change");
    expect(d.messagesEl.querySelectorAll(".msg").length).toBe(1);
  });

  it("breaks collapsed presence groups around normal messages", () => {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", name: "#x", show_presence_events: true, collapse_presence_events: true }));
    state.messages.set("1", [
      { id: "1", buffer_id: "1", sender: "a", kind: "join", ts: "2024-05-01T10:00:00Z" },
      { id: "2", buffer_id: "1", sender: "b", kind: "part", ts: "2024-05-01T10:01:00Z" },
      { id: "3", buffer_id: "1", sender: "alice", content: "hi", kind: "message", ts: "2024-05-01T10:02:00Z" },
      { id: "4", buffer_id: "1", sender: "c", kind: "join", ts: "2024-05-01T10:03:00Z" },
      { id: "5", buffer_id: "1", sender: "d", kind: "quit", ts: "2024-05-01T10:04:00Z" },
    ]);
    const d = dom();
    renderActiveView(d, deps);
    expect(
      [...d.messagesEl.querySelectorAll<HTMLElement>(".msg")].map((row) => row.dataset.presenceCount || "msg"),
    ).toEqual(["2", "msg", "2"]);
  });

  it("renders individual presence events when collapse is disabled", () => {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", name: "#x", show_presence_events: true, collapse_presence_events: false }));
    state.messages.set("1", [
      { id: "1", buffer_id: "1", sender: "a", kind: "join", display_kind: "sys", ts: "2024-05-01T10:00:00Z" },
      { id: "2", buffer_id: "1", sender: "b", kind: "part", display_kind: "sys", ts: "2024-05-01T10:01:00Z" },
    ]);
    const d = dom();
    renderActiveView(d, deps);
    expect(d.messagesEl.querySelector(".presence-summary")).toBeNull();
    expect(d.messagesEl.querySelectorAll(".msg.sys").length).toBe(2);
  });

  it("hides presence events when show presence is disabled", () => {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", name: "#x", show_presence_events: false, collapse_presence_events: true }));
    state.messages.set("1", [
      { id: "1", buffer_id: "1", sender: "a", kind: "join", ts: "2024-05-01T10:00:00Z" },
      { id: "3", buffer_id: "1", sender: "ChanServ", content: "+o a", kind: "mode", ts: "2024-05-01T10:00:01Z" },
      { id: "2", buffer_id: "1", sender: "alice", content: "hi", kind: "message", ts: "2024-05-01T10:01:00Z" },
    ]);
    const d = dom();
    renderActiveView(d, deps);
    expect(d.messagesEl.querySelector(".presence-summary")).toBeNull();
    expect(d.messagesEl.querySelectorAll(".msg").length).toBe(1);
    expect(d.messagesEl.querySelector(".msg")?.textContent).toContain("hi");
  });

  it("expands collapsed presence events on click", () => {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", name: "#x", show_presence_events: true, collapse_presence_events: true }));
    state.messages.set("1", [
      { id: "1", buffer_id: "1", sender: "a", kind: "join", ts: "2024-05-01T10:00:00Z" },
      { id: "2", buffer_id: "1", sender: "b", kind: "part", ts: "2024-05-01T10:01:00Z" },
    ]);
    const d = dom();
    renderActiveView(d, deps);
    d.messagesEl.querySelector<HTMLElement>(".presence-summary")?.click();
    expect(d.messagesEl.querySelector<HTMLElement>(".presence-summary")?.dataset.expanded).toBe("true");
    expect(d.messagesEl.querySelectorAll(".presence-expanded").length).toBe(2);

    d.messagesEl
      .querySelector<HTMLElement>(".presence-summary")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(d.messagesEl.querySelector<HTMLElement>(".presence-summary")?.dataset.expanded).toBe("false");
    expect(d.messagesEl.querySelectorAll(".presence-expanded").length).toBe(0);
  });
});

const NEW_SINCE_RE = /^new since /u;

describe("unread bar (pinned)", () => {
  beforeEach(() => {
    resetAppState();
    deps.ackBufferRead.mockClear();
  });

  function seed(bufferOverrides: Partial<Buffer>, messages: Message[]) {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", name: "#x", ...bufferOverrides }));
    state.messages.set("1", messages);
    const d = dom();
    renderActiveView(d, deps);
    return d.messagesEl;
  }

  const msgs = (): Message[] => [
    { id: "4", buffer_id: "1", sender: "a", content: "old", ts: "2024-05-01T10:00:00Z" },
    { id: "6", buffer_id: "1", sender: "a", content: "new", ts: "2024-05-01T10:01:00Z" },
  ];

  it("renders the unread count when the marker message is loaded", () => {
    const el = seed({ last_seen_id: "5", marker_id: "6", marker_ts: "2024-05-01T10:01:00Z", unread: 12 }, msgs());
    const bar = el.querySelector<HTMLButtonElement>("button.unread-banner");
    expect(bar?.textContent).toBe("12 new messages");
  });

  it("uses singular form for one unread message", () => {
    const el = seed({ last_seen_id: "5", marker_id: "6", marker_ts: "2024-05-01T10:01:00Z", unread: 1 }, msgs());
    expect(el.querySelector(".unread-banner")?.textContent).toBe("1 new message");
  });

  it("falls back to 'new since' when the marker message is outside loaded history", () => {
    const el = seed({ last_seen_id: "1", marker_id: "2", marker_ts: "2024-05-01T09:00:00Z", unread: 500 }, [
      { id: "6", buffer_id: "1", sender: "a", content: "new", ts: "2024-05-01T10:01:00Z" },
    ]);
    // Exact date/time rendering is locale/timezone dependent; the prefix is
    // the contract.
    expect(el.querySelector(".unread-banner")?.textContent).toMatch(NEW_SINCE_RE);
  });

  it("falls back to 'new since' at the server count cap even when the marker is loaded", () => {
    const el = seed({ last_seen_id: "5", marker_id: "6", marker_ts: "2024-05-01T10:01:00Z", unread: 1000 }, msgs());
    expect(el.querySelector(".unread-banner")?.textContent).toMatch(NEW_SINCE_RE);
  });

  it("is hidden when the buffer has no marker", () => {
    const el = seed({ last_seen_id: "6" }, msgs());
    expect(el.querySelector(".unread-banner")).toBeNull();
  });

  it("is hidden when no messages are loaded (nothing to ack)", () => {
    const el = seed({ last_seen_id: "", marker_id: "2", marker_ts: "2024-05-01T09:00:00Z", unread: 3 }, []);
    expect(el.querySelector(".unread-banner")).toBeNull();
  });

  it("clicking the bar acks the buffer read", () => {
    const el = seed({ last_seen_id: "5", marker_id: "6", marker_ts: "2024-05-01T10:01:00Z", unread: 2 }, msgs());
    el.querySelector<HTMLButtonElement>(".unread-banner")?.click();
    expect(deps.ackBufferRead).toHaveBeenCalledWith("1");
  });
});

describe("author grouping", () => {
  beforeEach(() => resetAppState());

  function render(messages: Message[], bufferOverrides: Partial<Buffer> = {}) {
    state.activeId = "1";
    state.me.nick = "you";
    state.buffers.set("1", buf({ id: "1", name: "#x", ...bufferOverrides }));
    state.messages.set("1", messages);
    const d = dom();
    renderActiveView(d, deps);
    return d.messagesEl;
  }

  function contFlags(el: HTMLElement): boolean[] {
    return [...el.querySelectorAll<HTMLElement>(".msg.flat")].map((row) => row.classList.contains("cont"));
  }

  it("marks consecutive same-sender messages as continuation, first stays full", () => {
    const el = render([
      { id: "1", buffer_id: "1", sender: "alice", content: "one", kind: "message", ts: "2024-05-01T10:00:00Z" },
      { id: "2", buffer_id: "1", sender: "alice", content: "two", kind: "message", ts: "2024-05-01T10:01:00Z" },
      { id: "3", buffer_id: "1", sender: "alice", content: "three", kind: "message", ts: "2024-05-01T10:02:00Z" },
    ]);
    expect(contFlags(el)).toEqual([false, true, true]);
    // repeated nick is still in the DOM (hidden via CSS), so bodies stay aligned
    const contRow = el.querySelector<HTMLElement>(".msg.flat.cont");
    expect(contRow?.querySelector(".nick")).not.toBeNull();
  });

  it("starts a new group when the sender changes", () => {
    const el = render([
      { id: "1", buffer_id: "1", sender: "alice", content: "a1", kind: "message", ts: "2024-05-01T10:00:00Z" },
      { id: "2", buffer_id: "1", sender: "alice", content: "a2", kind: "message", ts: "2024-05-01T10:01:00Z" },
      { id: "3", buffer_id: "1", sender: "bob", content: "b1", kind: "message", ts: "2024-05-01T10:02:00Z" },
    ]);
    expect(contFlags(el)).toEqual([false, true, false]);
  });

  it("breaks the group after the grouping window lapses", () => {
    const el = render([
      { id: "1", buffer_id: "1", sender: "alice", content: "a1", kind: "message", ts: "2024-05-01T10:00:00Z" },
      { id: "2", buffer_id: "1", sender: "alice", content: "a2", kind: "message", ts: "2024-05-01T10:06:00Z" },
    ]);
    expect(contFlags(el)).toEqual([false, false]);
  });

  it("breaks the group across an interleaved system line", () => {
    const el = render(
      [
        { id: "1", buffer_id: "1", sender: "alice", content: "a1", kind: "message", ts: "2024-05-01T10:00:00Z" },
        { id: "2", buffer_id: "1", sender: "carol", kind: "join", display_kind: "sys", ts: "2024-05-01T10:01:00Z" },
        { id: "3", buffer_id: "1", sender: "alice", content: "a2", kind: "message", ts: "2024-05-01T10:02:00Z" },
      ],
      { show_presence_events: true, collapse_presence_events: false },
    );
    expect(contFlags(el)).toEqual([false, false]);
    expect(el.querySelector(".msg.sys")).not.toBeNull();
  });

  it("breaks the group across a day separator", () => {
    const el = render([
      { id: "1", buffer_id: "1", sender: "alice", content: "day one", kind: "message", ts: "2024-05-01T12:00:00Z" },
      { id: "2", buffer_id: "1", sender: "alice", content: "day two", kind: "message", ts: "2024-05-02T12:00:00Z" },
    ]);
    expect(el.querySelectorAll(".daysep").length).toBeGreaterThanOrEqual(2);
    expect(contFlags(el)).toEqual([false, false]);
  });
});

describe("onMessage", () => {
  beforeEach(() => resetAppState());

  // In production every message arrives with server-computed semantic flags
  // (irc.ComputeMessageSemantics): display_kind plus is_self/mentions_me/
  // counts_as_unread. The client trusts these verbatim, so fixtures must carry
  // them. line() models a plain channel message: counts as unread by default.
  const line = (o: Partial<Message> & { id: string; buffer_id: string }): Message => ({
    sender: "a",
    content: "hi",
    kind: "message",
    counts_as_unread: true,
    ...o,
  });

  it("appends to buffer and bumps unread/mentions on inactive buffer", () => {
    state.activeId = "99";
    state.me.nick = "you";
    state.buffers.set("1", buf({ id: "1" }));
    const handlers = { renderActiveView: vi.fn(), renderSidebar: vi.fn() };
    onMessage(
      line({ id: "10", buffer_id: "1", sender: "alice", content: "hey you here?", mentions_me: true }),
      handlers,
    );
    const stored = state.messages.get("1");
    expect(stored?.length).toBe(1);
    expect(state.buffers.get("1")?.unread).toBe(1);
    expect(state.buffers.get("1")?.mentions).toBe(1);
    expect(handlers.renderSidebar).toHaveBeenCalled();
    expect(handlers.renderActiveView).not.toHaveBeenCalled();
  });

  it("muted sender: badges the mention but never counts unread or places the marker", () => {
    state.activeId = "99";
    state.buffers.set("1", buf({ id: "1" }));
    const handlers = { renderActiveView: vi.fn(), renderSidebar: vi.fn() };
    onMessage(line({ id: "10", buffer_id: "1", sender: "bot", muted: true }), handlers);
    onMessage(line({ id: "11", buffer_id: "1", sender: "bot", muted: true, mentions_me: true }), handlers);
    const b = state.buffers.get("1");
    expect(b?.unread ?? 0).toBe(0);
    expect(b?.mentions).toBe(1);
    expect(b?.marker_id).toBeUndefined();
    expect(state.messages.get("1")?.length).toBe(2);
  });

  it("bumps mentions for highlight-only message on inactive buffer", () => {
    state.activeId = "99";
    state.me.nick = "you";
    state.buffers.set("1", buf({ id: "1" }));
    const handlers = { renderActiveView: vi.fn(), renderSidebar: vi.fn() };
    // Server matched a custom highlight pattern; mentions_me stays false.
    onMessage(line({ id: "10", buffer_id: "1", sender: "alice", content: "deploy done", highlight: true }), handlers);
    expect(state.buffers.get("1")?.unread).toBe(1);
    expect(state.buffers.get("1")?.mentions).toBe(1);
  });

  it("bumps unread and places the marker on the active buffer too (no watching suppression)", () => {
    state.activeId = "1";
    state.buffers.set("1", buf({ id: "1", last_seen_id: "05" }));
    const handlers = { renderActiveView: vi.fn(), renderSidebar: vi.fn() };
    onMessage(line({ id: "10", buffer_id: "1", ts: "2024-05-01T10:00:00Z" }), handlers);
    const b = state.buffers.get("1");
    expect(b?.unread).toBe(1);
    expect(b?.marker_id).toBe("10");
    expect(b?.marker_ts).toBe("2024-05-01T10:00:00Z");
    expect(handlers.renderActiveView).toHaveBeenCalled();
  });

  it("never bumps counters or anchors the marker for self-authored messages", () => {
    state.activeId = "99";
    state.buffers.set("1", buf({ id: "1", last_seen_id: "05" }));
    const handlers = { renderActiveView: vi.fn(), renderSidebar: vi.fn() };
    onMessage(line({ id: "10", buffer_id: "1", is_self: true, mentions_me: true }), handlers);
    const b = state.buffers.get("1");
    expect(b?.unread).toBe(0);
    expect(b?.mentions).toBe(0);
    expect(b?.marker_id).toBeUndefined();
  });

  it.each(["join", "part", "quit", "nick", "mode", "kick", "connected", "disconnected", "error"])(
    "does not bump unread or mentions for %s on inactive buffer",
    (kind) => {
      state.activeId = "99";
      state.me.nick = "you";
      state.buffers.set("1", buf({ id: "1", show_presence_events: true }));
      const handlers = { renderActiveView: vi.fn(), renderSidebar: vi.fn() };
      // Server marks presence/system kinds not-unread; mentions only count on
      // unread-eligible messages, so neither counter moves even though the body
      // contains the nick.
      onMessage(
        {
          id: "100",
          buffer_id: "1",
          sender: "alice",
          content: `mentions you in ${kind}`,
          kind,
          counts_as_unread: false,
          mentions_me: true,
        },
        handlers,
      );
      expect(state.buffers.get("1")?.unread).toBe(0);
      expect(state.buffers.get("1")?.mentions).toBe(0);
    },
  );

  it("sets marker on inactive buffer when last_seen_id exists", () => {
    state.activeId = "99";
    state.buffers.set("1", buf({ id: "1", last_seen_id: "01" }));
    const handlers = { renderActiveView: vi.fn(), renderSidebar: vi.fn() };
    onMessage(line({ id: "10", buffer_id: "1" }), handlers);
    expect(state.buffers.get("1")?.marker_id).toBe("10");
  });

  it("sets marker on never-visited buffer (empty channel becomes non-empty)", () => {
    state.activeId = "99";
    state.buffers.set("1", buf({ id: "1", last_seen_id: "" }));
    const handlers = { renderActiveView: vi.fn(), renderSidebar: vi.fn() };
    onMessage(line({ id: "10", buffer_id: "1" }), handlers);
    expect(state.buffers.get("1")?.marker_id).toBe("10");
    expect(state.buffers.get("1")?.unread).toBe(1);
  });

  it("does not re-bump for a replayed message at or below last_seen_id", () => {
    state.activeId = "99";
    state.buffers.set("1", buf({ id: "1", last_seen_id: "10" }));
    const handlers = { renderActiveView: vi.fn(), renderSidebar: vi.fn() };
    onMessage(line({ id: "09", buffer_id: "1" }), handlers);
    expect(state.buffers.get("1")?.unread).toBe(0);
    expect(state.buffers.get("1")?.marker_id).toBeUndefined();
  });

  it("marker sticks to the first unread arrival", () => {
    state.activeId = "99";
    state.buffers.set("1", buf({ id: "1", last_seen_id: "01" }));
    const handlers = { renderActiveView: vi.fn(), renderSidebar: vi.fn() };
    onMessage(line({ id: "10", buffer_id: "1", content: "first", ts: "2024-05-01T10:00:00Z" }), handlers);
    onMessage(line({ id: "11", buffer_id: "1", content: "second", ts: "2024-05-01T10:01:00Z" }), handlers);
    expect(state.buffers.get("1")?.marker_id).toBe("10");
    expect(state.buffers.get("1")?.marker_ts).toBe("2024-05-01T10:00:00Z");
    expect(state.buffers.get("1")?.unread).toBe(2);
  });

  it("dedupes by id and keeps sorted", () => {
    state.activeId = "99";
    state.buffers.set("1", buf({ id: "1" }));
    const handlers = { renderActiveView: vi.fn(), renderSidebar: vi.fn() };
    onMessage(line({ id: "2", buffer_id: "1", content: "two" }), handlers);
    onMessage(line({ id: "1", buffer_id: "1", content: "one" }), handlers);
    onMessage(line({ id: "2", buffer_id: "1", content: "two-dup" }), handlers);
    const stored = state.messages.get("1") || [];
    expect(stored.map((m) => m.id)).toEqual(["1", "2"]);
    expect(stored[1].content).toBe("two-dup");
    // Re-delivered "2" must not double-count.
    expect(state.buffers.get("1")?.unread).toBe(2);
  });
});

describe("onBufferUpdate", () => {
  beforeEach(() => resetAppState());

  it("applies topic/joined/last_seen and triggers handlers", () => {
    state.buffers.set("1", buf({ id: "1", topic: "old", joined: false, last_seen_id: "0" }));
    const handlers = { renderHeader: vi.fn(), renderSidebar: vi.fn() };
    onBufferUpdate({ id: "1", topic: "new topic", joined: true, last_seen_id: "42" }, handlers);
    const b = state.buffers.get("1");
    expect(b?.topic).toBe("new topic");
    expect(b?.joined).toBe(true);
    expect(b?.last_seen_id).toBe("42");
    expect(handlers.renderHeader).toHaveBeenCalled();
    expect(handlers.renderSidebar).toHaveBeenCalled();
  });

  it("applies server-authoritative unread/mentions when present", () => {
    state.buffers.set("1", buf({ id: "1", unread: 9, mentions: 3 }));
    const handlers = { renderHeader: vi.fn(), renderSidebar: vi.fn() };
    onBufferUpdate({ id: "1", last_seen_id: "42", unread: 0, mentions: 0 }, handlers);
    const b = state.buffers.get("1");
    expect(b?.unread).toBe(0);
    expect(b?.mentions).toBe(0);
  });

  it("applies a set marker_id/marker_ts from the mark_read variant", () => {
    state.buffers.set("1", buf({ id: "1", last_seen_id: "05" }));
    const handlers = { renderHeader: vi.fn(), renderSidebar: vi.fn() };
    onBufferUpdate(
      { id: "1", last_seen_id: "05", marker_id: "10", marker_ts: "2024-05-01T10:00:00Z", unread: 3, mentions: 1 },
      handlers,
    );
    const b = state.buffers.get("1");
    expect(b?.marker_id).toBe("10");
    expect(b?.marker_ts).toBe("2024-05-01T10:00:00Z");
    expect(b?.unread).toBe(3);
    expect(b?.mentions).toBe(1);
  });

  it("clears the marker when marker_id is null (remote ack)", () => {
    state.buffers.set(
      "1",
      buf({ id: "1", last_seen_id: "05", marker_id: "10", marker_ts: "2024-05-01T10:00:00Z", unread: 3, mentions: 1 }),
    );
    const handlers = { renderHeader: vi.fn(), renderSidebar: vi.fn() };
    onBufferUpdate({ id: "1", last_seen_id: "12", marker_id: null, unread: 0, mentions: 0 }, handlers);
    const b = state.buffers.get("1");
    expect(b?.marker_id).toBeUndefined();
    expect(b?.marker_ts).toBeUndefined();
    expect(b?.last_seen_id).toBe("12");
    expect(b?.unread).toBe(0);
    expect(b?.mentions).toBe(0);
  });

  it("preserves the marker when the marker_id key is absent (topic/joined variant)", () => {
    state.buffers.set(
      "1",
      buf({ id: "1", last_seen_id: "05", marker_id: "10", marker_ts: "2024-05-01T10:00:00Z", unread: 3 }),
    );
    const handlers = { renderHeader: vi.fn(), renderSidebar: vi.fn() };
    onBufferUpdate({ id: "1", topic: "new topic", joined: true }, handlers);
    const b = state.buffers.get("1");
    expect(b?.marker_id).toBe("10");
    expect(b?.marker_ts).toBe("2024-05-01T10:00:00Z");
    expect(b?.unread).toBe(3);
  });

  it("preserves existing counts when buffer_update omits them", () => {
    state.buffers.set("1", buf({ id: "1", unread: 4, mentions: 1 }));
    const handlers = { renderHeader: vi.fn(), renderSidebar: vi.fn() };
    onBufferUpdate({ id: "1", topic: "x" }, handlers);
    const b = state.buffers.get("1");
    expect(b?.unread).toBe(4);
    expect(b?.mentions).toBe(1);
  });

  it("ignores unknown buffer", () => {
    const handlers = { renderHeader: vi.fn(), renderSidebar: vi.fn() };
    onBufferUpdate({ id: "999", topic: "x" }, handlers);
    expect(handlers.renderHeader).not.toHaveBeenCalled();
  });
});

describe("onHistoryResult", () => {
  beforeEach(() => {
    resetAppState();
  });

  function historyDeps() {
    return { renderActiveView: vi.fn(), renderSidebar: vi.fn() };
  }

  function msg(id: string, content: string, extra: Partial<Message> = {}): Message {
    return { id, buffer_id: "1", sender: "a", content, ts: "2024-05-01T10:00:00Z", ...extra };
  }

  it("merges backfilled rows into the middle of the timeline", () => {
    state.buffers.set("1", buf({ id: "1", last_seen_id: "9" }));
    // Gap between 2 and 8 — a chathistory backfill refetch returns the
    // full recent window including the recovered rows 4 and 5.
    state.messages.set("1", [msg("2", "before gap"), msg("8", "after gap")]);
    onHistoryResult(
      {
        buffer_id: "1",
        messages: [msg("2", "before gap"), msg("4", "gap a"), msg("5", "gap b"), msg("8", "after gap")],
      },
      historyDeps(),
      document.createElement("section"),
    );
    expect((state.messages.get("1") || []).map((m) => m.id)).toEqual(["2", "4", "5", "8"]);
  });

  it("counts recovered unread messages and anchors the marker", () => {
    state.buffers.set("1", buf({ id: "1", last_seen_id: "3" }));
    state.messages.set("1", [msg("2", "seen"), msg("8", "live")]);
    const deps = historyDeps();
    onHistoryResult(
      {
        buffer_id: "1",
        messages: [
          msg("4", "gap a", { counts_as_unread: true }),
          msg("5", "gap b", { counts_as_unread: true, mentions_me: true }),
        ],
      },
      deps,
      document.createElement("section"),
    );
    const b = state.buffers.get("1");
    expect(b?.unread).toBe(2);
    expect(b?.mentions).toBe(1);
    expect(b?.marker_id).toBe("4");
    expect(deps.renderSidebar).toHaveBeenCalled();
  });

  it("does not mark history exhausted on an all-known refetch", () => {
    state.buffers.set("1", buf({ id: "1" }));
    state.messages.set("1", [msg("2", "known")]);
    onHistoryResult(
      { buffer_id: "1", messages: [msg("2", "known")] },
      historyDeps(),
      document.createElement("section"),
    );
    expect(state.historyExhausted.has("1")).toBe(false);
  });

  it("marks history exhausted only for a scroll-up request", () => {
    state.buffers.set("1", buf({ id: "1" }));
    state.messages.set("1", [msg("2", "known")]);
    state.loadingHistory.add("1");
    onHistoryResult({ buffer_id: "1", messages: [] }, historyDeps(), document.createElement("section"));
    expect(state.historyExhausted.has("1")).toBe(true);
  });
});
