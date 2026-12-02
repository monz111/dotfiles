// Clone of the shipped agents mod (Herdr 0.1.x) with Codee3-style card rows.
// Agents in grouped or priority views; parents take their most urgent sub-agent's place.
// A viewed done agent stays in Done until left.

import { View, div, image, svg } from "gpui-kit";
// Codee3-style glossy tile, measured from its screenshots: a 1px light rim on top, a
// smooth light-to-dark vertical gradient around the base color, a 1px dark rim at the
// bottom, slightly darker to the right. GPUI divs take only solid colors, so the
// gradient is painted 1px row by row. A layer's corner radius shrinks with its height,
// so the corner rows use tall rounded layers (bottom rows: anchored to the top, darkest
// first; top rows: anchored to the top row, ending where the middle starts), and the
// straight middle rows are plain strips laid over them.
function mix(hex, to, k) {
  const m = /^#([0-9a-f]{6})/i.exec(hex || "");
  if (!m) return hex;
  const n = parseInt(m[1], 16), t = to === "white" ? 255 : 0;
  return "#" + [16, 8, 0].map((s) => Math.round(((n >> s) & 255) * (1 - k) + t * k).toString(16).padStart(2, "0")).join("");
}
// The "Needs You" badge color: a tone deeper than Codee3's measured #df5f4d, by request.
const NEEDS = "#cf4630";
const gloss = (base, size, r) => {
  const c = (y) => {
    const f = y / (size - 1);
    return f < 0.5 ? mix(base, "white", 0.16 * (1 - 2 * f)) : mix(base, "black", 0.13 * (2 * f - 1));
  };
  const at = () => div().absolute().left(0).right(0);
  // Codee3's drop shadow: about 4px of soft darkening under the tile; the color layers cover the rest.
  const rows = [1, 2, 3, 4].map((d) => div().absolute().top(d).bottom(-d).left(d / 2).right(d / 2).rounded(r).bg("#00000009"));
  for (let y = size - 1; y >= size - r; y--) rows.push(at().top(0).h(y + 1).rounded(r).bg(c(y)));
  for (let y = 0; y < r; y++) rows.push(at().top(y).bottom(r).rounded(r).bg(c(y)));
  for (let y = r; y < size - r; y++) rows.push(at().top(y).h(1).bg(c(y)));
  const full = () => div().absolute().top(0).bottom(0).right(0).rounded(r);
  return [
    ...rows,
    ...Array.from({ length: 4 }, (_, k) => full().left(Math.round(size * (0.3 + 0.17 * k))).bg("#00000007")),
    full().left(0).border_t(1).border_color(mix(base, "white", 0.45)),
    full().left(0).border_b(1).border_color(mix(base, "black", 0.35) + "b0"),
  ];
};

// A wide glossy badge ("Needs You"). gloss() can't round it: its corner layers are shorter
// than 2r when size < 3r, and a layer's radius shrinks to half its height. Here one full-height
// layer draws the rounded outline, and 1px rows inset to the curve paint the gradient over it.
const pill = (base, size, r) => {
  const c = (y) => {
    const f = y / (size - 1);
    return f < 0.5 ? mix(base, "white", 0.16 * (1 - 2 * f)) : mix(base, "black", 0.13 * (2 * f - 1));
  };
  const inset = (y) => {
    const d = r - Math.min(y + 0.5, size - y - 0.5);
    return d > 0 ? Math.ceil(r - Math.sqrt(r * r - d * d)) : 0;
  };
  const full = () => div().absolute().top(0).bottom(0).left(0).right(0).rounded(r);
  return [
    full().bg(c(size / 2)),
    ...Array.from({ length: size }, (_, y) => div().absolute().top(y).h(1).left(inset(y)).right(inset(y)).bg(c(y))),
    full().border_t(1).border_color(mix(base, "white", 0.45)),
    full().border_b(1).border_color(mix(base, "black", 0.35) + "b0"),
  ];
};

import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, nextCommand } from "herdr";
// Display only: the first letter upper-cased, the stored name unchanged.
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const telling = live && live !== prog && !/^[~/]|^[A-Za-z]:\\/.test(live) && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
// claude-chat's Chat pane shows a Claude Code terminal it took out of its pane (terminal.park), so the
// terminal has no tab and isn't in agents(). claude-chat labels it with its Chat pane; list it as that pane.
const CHAT_PANE = "claude-chat.pane";
function chatAgents(all, ps) {
  const chats = new Map(ps.filter((p) => p.mod === "claude-chat").map((p) => [p.pane, p]));
  return all.filter((t) => t.state === "live" && chats.has(t.labels?.[CHAT_PANE]) && !ps.some((p) => p.terminal === t.address)).map((t) => {
    const p = chats.get(t.labels[CHAT_PANE]);
    const sp = spaces().find((s) => s.tabs.some((x) => x.id === p.tab));
    const tab = sp?.tabs.find((x) => x.id === p.tab);
    return { address: t.address, pane: p.pane, space: sp?.id, space_name: sp?.name ?? "", tab: p.tab, tab_index: tab?.index, tab_name: tab?.name ?? "",
      status: t.status, app: "claude-code", program: t.program, title: t.title, seq: 0, pinned: Boolean(t.labels?.["herdr.pinned"]), focused: p.focused, chat: true };
  });
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const TILES = ["#3b82f6", "#22c55e", "#f97316", "#a855f7", "#14b8a6", "#ec4899", "#eab308"];
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class Agents extends View {
  init(_props, cx) {
    if (props()?.sortMenu) return;
    this.folded = new Set();
    // Closing a Chat pane (its ×, or its tab) ends the Claude Code behind it. claude-chat's own close() can't
    // tell a closed pane from Herdr quitting, so this watches: a Chat pane seen this session, now gone, while
    // its terminal still has no pane. Screen gives the terminal a pane before closing the Chat pane.
    // A Chat pane can drop out of panes() for a moment while it's still open, so only gone 3 checks in a row counts.
    this.seenChats = new Map();  // pane → checks in a row it's been missing
    cx.timer.every(1000, () => this.reapChats());
    // Each agent's last state and when it changed (ms), kept across restarts.
    this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]");
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    cx.timer.every(30000, (cx) => cx.notify());
    // keys.json's "agents-cards.next|prev". Herdr's agent.next/prev skip Chat panes (their terminal is parked,
    // so it's not in agents()), so this walks the list as shown and focuses each row's pane like a click does.
    // "agents-cards.left|right" is pane.go that wraps to the far side at the edge (ctrl-h/l).
    cx.spawn(async (cx) => {
      for (;;) {
        const c = String(await nextCommand());
        if (c === "left" || c === "right") await this.goWrap(cx, c); else this.step(c);
      }
    });
  }

  // Herdr's pane.go has no wrap and panes() has no geometry, so at the edge this walks back the other way to the end.
  // A focusable mod holding the keyboard (browser-preview, docked at the far right) leaves focused().pane on the pane
  // it came from, so a step onto it shows only in shared("mod.keyboard"). It lets go of that on its next sync (up to
  // 400 ms), too late to see a step off it: from it, left is one step, and right wraps from its neighbour to the far left.
  async goWrap(cx, dir) {
    if (!focused()?.pane) return;
    const at = () => `${focused()?.pane}|${shared("mod.keyboard") ?? ""}`;
    // The mod claims the keyboard after its "focus" command comes round, so a no-move is only trusted after 90 ms.
    const go = async (d) => {
      const p = at(); run("pane.go", { direction: d });
      for (let i = 0; i < 3; i++) { await cx.sleep(30); if (at() !== p) return true; }
      return false;
    };
    if (shared("mod.keyboard")) {
      run("pane.go", { direction: "left" });
      if (dir === "left") return;
      await cx.sleep(30);
      for (let i = 0; i < 20 && await go("left"); i++);
      return;
    }
    if (await go(dir)) return;
    for (let i = 0; i < 20 && await go(dir === "left" ? "right" : "left"); i++);
  }

  step(c) {
    const d = { next: 1, prev: -1 }[c], list = this.order ?? [];
    if (!d || !list.length) return;
    const f = focused();
    const i = list.findIndex((a) => f?.pane ? a.pane === f.pane : a.address === (f?.agent ?? f?.terminal));
    const a = list[i < 0 ? (d > 0 ? 0 : list.length - 1) : (i + d + list.length) % list.length];
    run("pane.focus", { pane: a.pane });
  }

  reapChats() {
    const ps = panes();
    if (!ps.length) return;
    for (const t of terminals()) {
      const pane = t.labels?.[CHAT_PANE];
      if (!pane || t.state !== "live" || ps.some((p) => p.terminal === t.address)) continue;
      if (ps.some((p) => p.pane === pane && p.mod === "claude-chat")) { this.seenChats.set(pane, 0); continue; }
      if (!this.seenChats.has(pane)) continue;
      const misses = this.seenChats.get(pane) + 1;
      if (misses < 3) { this.seenChats.set(pane, misses); continue; }
      this.seenChats.delete(pane);
      run("terminal.kill", { terminal: t.address });
    }
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  // Looking at a done agent makes it idle; it stays with Done until you leave
  // it rather than drop away under you. Any other change moves it at once.
  hold(list) {
    const cur = list.find((a) => a.focused);
    const same = cur && cur.address === this.held?.address;
    // Arriving, or any change but done turning idle, sets what it was.
    if (!same || cur.status !== "idle") this.held = cur ? { address: cur.address, rank: RANK[cur.status] ?? 0 } : null;
  }

  rank(a) {
    const sawDone = a.address === this.held?.address && this.held.rank === RANK.done && a.status === "idle";
    return sawDone ? RANK.done : RANK[a.status] ?? 0;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = []) {
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(all, k.address, [...lead, last ? "" : "│"]),
      ];
    });
  }

  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.peek(k.address))
      .children(s.lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status: st }, compact));
  }

  // compact: a ! for blocked where a header already says "Needs you".
  status(t, a, compact = false) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked" && compact) return div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") return h_flex().flex_none().relative().h(16).px(6).rounded(7).items_center().children(pill(NEEDS, 16, 7)).child(div().text_size(10).font_semibold().text_color("#ffffff").child("Needs You"));
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : t.dim + "00");
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    const collapsed = narrow();
    const sort = sortOf();
    const all = terminals();
    // Chat agents go in with their space (grouped view expects a space's agents next to each other).
    const order = spaces().map((s) => s.id);
    let list = [...agents(), ...chatAgents(all, panes())].sort((x, y) => order.indexOf(x.space) - order.indexOf(y.space));
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    this.migratePins(all);
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(list, now);
    this.hold(list);
    const byPriority = sort.id === "priority";
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...this.tree(all, a.address).map((s) => RANK[kidStatus(s.t, this.listed)] ?? 0))]));
    const rankOf = (a) => urgency.get(a.address);
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);
    list = [...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));
    this.order = list;

    const withKids = (a, i) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const r = row(a, i, subs);
      if (this.folded.has(a.address)) return [r];
      return [r, ...subs.map((s) => this.subRow(t, s, shown, byPriority))];
    };

    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.folded.add(a.address) : this.folded.delete(a.address);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const leads = leadPanes(panes());
    const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const tabLabels = new Map([...tabs].map(([id, tab]) => [id, title(tab, leads.get(id))]));
    // A Chat pane's terminal has no pane, so it can't be its tab's lead: it reads its own title instead.
    const labels = new Map(list.map(a => [a.address, (a.chat && tabs.has(a.tab) ? title(tabs.get(a.tab), a) : tabLabels.get(a.tab)) ?? (a.title || a.program?.name || "")]));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    const row = (a, i, subs = []) => {
      const pic = icon(a.program, 16, t.foreground);
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(26)
          .px(8)
          .flex_none()
          .items_center()
          .gap(4)
          .hover((s) => s.bg(t.hover))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true)));
      }
      const when = this.since(a);
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      const full = byPriority || isPinned;
      const name = full ? a.space_name || label(a) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      // Codee3-style card: a colored tile with the status as a corner badge, and two lines.
      const tint = shared("space.tileBg")?.[a.space] ?? TILES[[...(a.space_name || name || "")].reduce((h, c) => h + c.codePointAt(0), 0) % TILES.length];
      const sub = [when ? duration(now - when) : null, full ? more : a.space_name].filter(Boolean).join(" · ");
      return h_flex()
        .id(`ag-${a.address}`)
        .px(8)
        .h(46)
        .mb(2)
        .flex_none()
        .rounded(10)
        .items_center()
        .gap(10)
        .border(1)
        .border_color(a.focused ? t.input : "#00000000")
        .when(a.focused, (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .child(div().id(`agent-fold-${a.address}`).relative().flex_none()
          .when(subs.length > 0, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
            cx.notify();
          }))
          .child(div().size(30).rounded(9).relative().children(gloss(tint, 30, 9)).flex().items_center().justify_center()
            .text_size(12).font_bold().text_color("#ffffff")
            .child(pic ? icon(a.program, 16, "#ffffff") : [...(name || "?")].slice(0, 2).join("")))
          // The status badge: a mark on a disc in the row's own color (measured on screen). Literal
          // colors: theme colors turn see-through with window_opacity, letting the tile show through.
          // Working spins; idle is a ring; done, blocked and the rest are dots in their color.
          .child(h_flex().absolute().right(-4).bottom(-4).size(15).rounded(8).bg(a.focused ? "#26335a" : "#0e1321").items_center().justify_center()
            .child(a.status === "working" ? svg("mods/workspace-chrome/spinner.svg").size(11).text_color(t.working).spin(900)
              : a.status === "idle" ? div().size(9).rounded(5).border(1.5).border_color(t.idle ?? t.dim)
              : div().size(9).rounded(5).bg(t[a.status] ?? t.dim))))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().truncate().text_size(14).line_height("17px").font_semibold().text_color(idle ? t.muted : t.foreground).child(cap(name)))
          .child(div().truncate().text_size(12).line_height("15px").text_color("#8892a9").child(sub)))
        .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .when(this.hovered === a.address, el => el.child(pin))
        .when(a.status === "blocked", el => el.child(this.status(t, a)));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
    for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byPriority ? SECTION[r] : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(30)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(11)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .child(div().truncate().text_color(t[g.status] ?? t.dim).child(g.label))
        .when(byPriority || !open, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };
    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);

    return v_flex()
      .size_full()
      .min_h(0)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(41)
            .pt(14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Agents"))
            .child(
              div()
                .id("ag-sort")
                .text_size(11)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "agents-cards", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }))
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            ),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(div().px(12).text_size(12).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always").children(rows))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(13)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}
