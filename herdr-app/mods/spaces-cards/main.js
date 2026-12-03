// Copy of spaces-tiles with Codee3-style rows: bigger tiles, no own background (the sidebar gradient shows).
// Workspace spaces: repo-launcher tiles (emoji, color), else stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. Under a space's name, the repo
// its first terminal is in now: branch, ahead/behind, changed files. Under each space, its agents (moved here from
// agents-cards): one line each with age and state, sub-agents under them. Click to switch, right-click for its menu, drag to reorder.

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

import { v_flex, h_flex } from "gpui-base";
import { spaces, machines, panes, agents, terminals, focused, setAgentOrder, nextCommand, run, openOverlay, exec, hc, theme, shared, setShared, watchFolder, window, layout } from "herdr";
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

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const rowHeight = ({ tree }) => (tree ? 30 : 32);
// スペースの行のタイルの大きさ（Cmd+P と同じつやのある角丸の四角）
const TILE = 24;
// タイルの中心の x（行の px(8) ＋ タイルの幅の半分 − 線の太さの半分）。配下のタブをつなぐ縦線をここに引く
const STEM = 8 + TILE / 2 - 0.75;
const RAIL_CELL = 32;

// The tile that repo-launcher (Cmd+P) keeps for a repository: { emoji, color }.
// Its keys are the repository path, lower case except on Linux (repo-launcher's pathKey).
// `folders`: where the space is now and where it was made, for a plain folder
// (no git) that repo-launcher lists; the first one with a tile wins.
function launcherTile(g, ...folders) {
  let paths = folders.filter(Boolean).map((f) => f.replace(/\/+$/, ""));
  if (g?.repo) {
    const [on, gitDir] = JSON.parse(g.repo);
    if (on || !gitDir.endsWith("/.git")) return {};
    paths = [gitDir.slice(0, -5)];
  }
  const s = shared("repo-launcher.settings") ?? {};
  for (const path of paths) {
    const key = window()?.platform === "linux" ? path : path.toLowerCase();
    if (s.emojis?.[key] || s.tileColors?.[key] || s.iconColors?.[key]) {
      return { emoji: s.emojis?.[key] || "", color: s.tileColors?.[key] || null, ink: s.iconColors?.[key] || null };
    }
  }
  return {};
}

// Lightness 0-100 of `#rrggbb`, so a letter on a light tile can be dark.
function lightness(hex) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex || "");
  if (!m) return 0;
  const v = m.slice(1).map((x) => parseInt(x, 16) / 255);
  return ((Math.max(...v) + Math.min(...v)) / 2) * 100;
}
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

// 選択中のスペースの背景：テーマのアクセント色（青）を不透明度15%で。selected・raised は暗く、透ける背景に埋もれるため
const picked = (c) => (/^#[0-9a-f]{6}/i.test(c ?? "") ? c.slice(0, 7) + "26" : c);
// 選択中のタブ・AI の印：行の左端の細いアクセント色の線。背景で塗ると、スペースの塊の中に角丸の段差ができて凸凹に見えるため
const mark = (t) => div().absolute().left(4).top(6).bottom(6).w(2).rounded(1).bg(t.accent);
// スペースからその配下のタブ・AI へ下りる縦線
const stem = (t) => div().absolute().left(STEM).top(0).bottom(0).w(1.5).bg(t.dim);
// タブの行の枝：縦線からタブの印へ横に出す（├─）。最後のタブは角の丸い └ で縦線を止める（行の高さ 24px の真ん中）
const branch = (t, last) => last
  ? [div().absolute().left(STEM).top(0).h(12.75).w(9).border_l(1.5).border_b(1.5).rounded_bl(5).border_color(t.dim)]
  : [stem(t), div().absolute().left(STEM).top(11.25).h(1.5).w(9).bg(t.dim)];

// ---- Agents under their space (from agents-cards) ----

// claude-chat's Chat pane shows a Claude Code terminal it took out of its pane (terminal.park), so the
// terminal has no tab and isn't in agents(). claude-chat labels it with its Chat pane; list it as that pane.
const CHAT_PANE = "claude-chat.pane";
function chatAgents(all, ps) {
  const chats = new Map(ps.filter((p) => p.mod === "claude-chat").map((p) => [p.pane, p]));
  return all.filter((t) => t.state === "live" && chats.has(t.labels?.[CHAT_PANE]) && !ps.some((p) => p.terminal === t.address)).map((t) => {
    const p = chats.get(t.labels[CHAT_PANE]);
    const sp = spaces().find((s) => s.tabs.some((x) => x.id === p.tab));
    return { address: t.address, pane: p.pane, space: sp?.id, tab: p.tab, status: t.status, program: t.program, title: t.title, focused: p.focused, chat: true };
  });
}
// An agent that has quit back to its shell keeps its last report in core (e.g. mole stuck at working): drop it.
const SHELLS = /^-?(zsh|bash|fish|sh|dash|ksh|tcsh|nu|pwsh)$/;
// A sub-agent without a pane isn't in agents(): its raw word, error counting as blocked. Never done: its parent's done is the news.
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
// A tab someone named, else the agent's own title when it says more than the program's name, else the program.
function agentName(a, tab) {
  const prog = a.program?.name;
  if (tab?.named && !/^\d+$/.test(tab.name)) return tab.name;
  const live = clean(a.title);
  const telling = live && live !== prog && !/^[~/]|^[A-Za-z]:\\/.test(live) && !live.includes("@") && live.toLowerCase() !== a.program?.key;
  return telling ? live : prog || live || a.address;
}

// The "Needs You" badge: a tone deeper than Codee3's measured #df5f4d. gloss() can't round a wide badge (its corner
// layers are shorter than 2r when size < 3r), so one full-height layer draws the outline and 1px rows paint the gradient.
const NEEDS = "#cf4630";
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

// The age in a 5-row dot font, drawn cell by cell: no pixel font ships with macOS. Rows top to bottom.
const GLYPHS = {
  0: ["111", "101", "101", "101", "111"], 1: ["010", "110", "010", "010", "111"], 2: ["111", "001", "111", "100", "111"],
  3: ["111", "001", "111", "001", "111"], 4: ["101", "101", "111", "001", "001"], 5: ["111", "100", "111", "001", "111"],
  6: ["111", "100", "111", "101", "111"], 7: ["111", "001", "001", "001", "001"], 8: ["111", "101", "111", "101", "111"],
  9: ["111", "101", "111", "001", "111"], m: ["00000", "00000", "11110", "10101", "10101"],
  h: ["100", "100", "111", "101", "101"], d: ["001", "001", "111", "101", "111"],
};
// DOT: the grid pitch; PIX: each dot, smaller than the pitch so the digits read light, like an LED panel.
const DOT = 2, PIX = 1;
function dots(text, color) {
  return h_flex().flex_none().gap(DOT).children([...text].map((ch) => {
    const g = GLYPHS[ch] ?? [];
    return div().relative().w(DOT * (g[0]?.length ?? 3)).h(DOT * 5).flex_none()
      .children(g.flatMap((row, y) => [...row].flatMap((on, x) => on === "1"
        ? [div().absolute().left(x * DOT).top(y * DOT).size(PIX).bg(color)] : [])));
  }));
}
function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}
// The agent's icon from the app's program table: a one-color glyph or a picture.
function agentIcon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}
// Working spins; blocked is the "Needs You" badge; idle is a ring; done is a dot.
function agentStatus(t, status) {
  if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
  if (status === "blocked") return h_flex().flex_none().relative().h(16).px(6).rounded(7).items_center().children(pill(NEEDS, 16, 7)).child(div().text_size(10).font_semibold().text_color("#ffffff").child("Needs You"));
  if (status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
  return div().size(7).mx(3).flex_none().rounded(4).bg(status === "done" ? (t.done ?? t.dim) : t.dim + "00");
}

export default class Spaces extends View {
  init(_props, cx) {
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Set(); // local repos' git folders
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.machines = [];
    this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
    for (const state of Object.values(this.reconnecting)) state.busy = false;
    this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]"));
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // `git status` walks the whole tree, on another machine a process there:
    // only when its answer could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
    // Agents: each one's last state and when it changed (ms), kept across restarts; ages tick every 30 s.
    this.changed = JSON.parse(localStorage.getItem("agents.changed") ?? "{}");
    cx.timer.every(30000, (cx) => cx.notify());
    // Closing a Chat pane (its ×, or its tab) ends the Claude Code behind it. claude-chat's own close() can't
    // tell a closed pane from Herdr quitting, so this watches: a Chat pane seen this session, now gone, while
    // its terminal still has no pane. Screen gives the terminal a pane before closing the Chat pane.
    // A Chat pane can drop out of panes() for a moment while it's still open, so only gone 3 checks in a row counts.
    this.seenChats = new Map();  // pane → checks in a row it's been missing
    cx.timer.every(1000, () => this.reapChats());
    // keys.json's "spaces-cards.next|prev". Herdr's agent.next/prev skip Chat panes (their terminal is parked,
    // so it's not in agents()), so this walks the agents as shown and focuses each one's pane like a click does.
    // "spaces-cards.left|right" is pane.go that wraps to the far side at the edge (ctrl-h/l).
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
    const d = { next: 1, prev: -1 }[c], list = this.agentOrder ?? [];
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

  // Every space's agents, in pane order: space id -> agents. Stamps state changes (done and idle count as one:
  // looking at a finished agent turns done into idle, and looking isn't the agent doing anything).
  agentsBySpace(all, ps) {
    const fg = new Map(all.map((t) => [t.address, t.foreground?.name]));
    const list = [...agents().filter((a) => !SHELLS.test(fg.get(a.address) ?? "")), ...chatAgents(all, ps)];
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const now = Date.now();
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (dirty) {
      // Gone and old: the list alone is empty right after a start.
      for (const [k, c] of Object.entries(this.changed)) if (!this.listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
      localStorage.setItem("agents.changed", JSON.stringify(this.changed));
    }
    const by = new Map();
    for (const a of list) by.set(a.space, [...(by.get(a.space) ?? []), a]);
    return by;
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = []) {
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [{ t: k, lines: [...lead, last ? "└" : "├"] }, ...this.tree(all, k.address, [...lead, last ? "" : "│"])];
    });
  }

  // One agent under its space: icon, name, age (dots), state. Its icon sits under the space tile's center.
  // line：タブの下に並べるときの枝（"├" か "└"）。タブの文字の下から AI のアイコンへ L 字の線を引き、どのタブの AI かを示す。
  // フォーカス中はその線をアクセント色にする（左端の線の代わり）
  // through：このタブの後ろにも同じスペースのタブがあり、スペースからの縦線がこの行を通る
  agentRow(a, tab, t, indent = 15, line = null, through = false) {
    const when = this.changed[a.address]?.at;
    return h_flex()
      .id(`ag-${a.address}`)
      .pl(indent)
      .pr(8)
      .h(24)
      .flex_none()
      .rounded(7)
      .items_center()
      .gap(7)
      .relative()
      .when(through, (el) => el.child(stem(t)))
      .when(Boolean(line), (el) => {
        const c = a.focused ? t.accent : t.input;
        return el
          .when(line === "├", (el) => el.child(div().absolute().left(36.25).top(0).bottom(0).w(1.5).bg(c)))
          .child(div().absolute().left(36.25).top(-4).h(16).w(10).border_l(1.5).border_b(1.5).rounded_bl(5).border_color(c));
      })
      .when(a.focused && !line, (el) => el.child(mark(t)))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); run("pane.focus", { pane: a.pane }); })
      .child(div().size(14).flex_none().flex().items_center().justify_center().child(agentIcon(a.program, 14, t.foreground) ?? div().size(6).rounded(3).bg(t.dim)))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(a.focused ? t.foreground : t.muted).child(cap(agentName(a, tab))))
      .when(Boolean(when), (el) => el.child(dots(duration(Date.now() - when), t.muted)))
      .child(h_flex().flex_none().items_center().child(agentStatus(t, a.status)));
  }

  subRow(k, lines, t, indent = 22, through = false) {
    const pic = agentIcon(k.program, 12, t.foreground);
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(indent)
      .pr(8)
      .h(22)
      .flex_none()
      .rounded(7)
      .items_center()
      .text_size(12)
      .relative()
      .when(through, (el) => el.child(stem(t)))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); run("terminal.peek", { terminal: k.address }); })
      .children(lines.map((l) => div().self_start().mt(-4).w(9).h(15).mr(4).flex_none()
        .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), (el) => el.child(div().mr(6).child(pic)))
      .child(div().flex_1().truncate().text_color(t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(agentStatus(t, kidStatus(k, this.listed)));
  }

  // A space's tabs in tab order, each with its agents; agents whose tab isn't listed go last.
  tabGroups(w) {
    const list = this.bySpace.get(w.id) ?? [];
    const tabs = w.tabs ?? [];
    const groups = tabs.map((c) => ({ tab: c, agents: list.filter((a) => a.tab === c.id) }));
    const rest = list.filter((a) => !tabs.some((c) => c.id === a.tab));
    return rest.length ? [...groups, { tab: null, agents: rest }] : groups;
  }

  // One tab under its space (the tab bar no longer shows them): click to show it, right-click for its menu.
  // スペースのアイコンから下りる縦線の右に、タブの形のアイコンと名前を並べ、スペースの配下だと分かるようにする。
  // last：スペースの最後のタブ（縦線をこの行の真ん中で止める）。アイコンは AI の L 字の線と同じアクセント色
  tabRow(w, c, t, last) {
    const lead = panes().find((p) => p.tab === c.id);
    const name = c.named ? c.name : lead?.program?.name ?? "Terminal";
    const on = w.active && c.active;
    return h_flex()
      .id(`tab-${c.id}`)
      .pl(31)
      .pr(8)
      .h(24)
      .flex_none()
      .rounded(7)
      .items_center()
      .gap(7)
      .text_size(12.5)
      .text_color(on ? t.foreground : t.muted)
      .relative()
      .children(branch(t, last))
      .when(on, (el) => el.bg(picked(t.accent)))
      .child(svg("spaces-cards-icons/tab-window.svg").size(13).flex_none().text_color(on || !/^#[0-9a-f]{6}/i.test(t.accent) ? t.accent : t.accent.slice(0, 7) + "99"))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); if (e.click_count === 2) run("tab.rename", { id: c.id }); })
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (!w.active) run("space.select", { id: w.id });
        run("tab.select", { id: c.id });
      })
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: w.id } } }); })
      .child(div().flex_1().min_w(0).truncate().child(c.zoomed ? `${name} Z` : name));
  }

  // A space's tabs, each followed by its agents and their sub-agents, one step further in.
  agentRows(r, t) {
    const { w } = r;
    const groups = this.tabGroups(w);
    const lastTab = groups.findLastIndex((g) => g.tab);
    return groups.flatMap(({ tab, agents }, n) => {
      const through = n < lastTab;
      return [
        ...(tab ? [this.tabRow(w, tab, t, n === lastTab)] : []),
        ...agents.flatMap((a, i) => [
          this.agentRow(a, tab, t, 51, tab ? (i === agents.length - 1 ? "└" : "├") : null, through),
          ...this.tree(this.all, a.address).map((s) => this.subRow(s.t, s.lines, t, 58, through)),
        ]),
      ];
    });
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        for (const key of keys) await this.check(key, cx);
      }
      const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, repo]) => repo));
      for (const repo of this.watching) if (!used.has(repo)) this.watching.delete(repo);
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // No optional locks: a status that touched the index would wake the watch again.
      // Writes nothing under .git (index lock, fsmonitor cookie): watch() would wake on it.
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], { cwd, on });
      if (r.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.stderr)) this.unsure.add(key);
        this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
      const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on });
      const repo = common.stdout.trim();
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const info = { name, branch: null, ahead: 0, behind: 0, added: 0, modified: 0, deleted: 0, untracked: 0, repo: JSON.stringify([on, repo]), linked: repo !== `${top.stdout.trim()}/.git` };
      for (const line of r.stdout.split("\n")) {
        // Changed files: "1 XY …" / "2 XY …" (renamed), "u XY …" (conflict), "? path" (untracked).
        if (/^[12u] /.test(line)) {
          const xy = line.slice(2, 4);
          if (xy.includes("D")) info.deleted++;
          else if (xy[0] === "A") info.added++;
          else info.modified++;
        } else if (line.startsWith("? ")) info.untracked++;
        else if (line.startsWith("# branch.head ")) info.branch = line.slice(14);
        else if (line.startsWith("# branch.ab ")) {
          const [a, b] = line.slice(12).split(" ");
          info.ahead = Math.abs(parseInt(a, 10)) || 0;
          info.behind = Math.abs(parseInt(b, 10)) || 0;
        }
      }
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    this.watching.add(repo);
    cx.spawn(async (cx) => {
      try {
        while (this.watching.has(repo)) {
          await watchFolder(repo);
          const mine = JSON.stringify([null, repo]);
          if (this.watching.has(repo)) this.refreshGit(Object.keys(this.git).filter((k) => this.git[k]?.repo === mine), cx);
        }
      } catch { this.watching.delete(repo); }
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, at: place(w, ps), g: this.git[where(w, ps)] ?? null }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed) {
    const rows = this.ordered();
    // Herdr's agent order (its own agent.next/prev, the status bar) follows the list as shown: spaces in order.
    this.agentOrder = rows.flatMap((r) => this.tabGroups(r.w).flatMap((g) => g.agents));
    setAgentOrder(this.agentOrder.map((a) => a.address));
    const draw = (r) => (collapsed ? this.compact(r, t) : v_flex().flex_none().rounded(8)
      .when(r.w.active, (el) => el.bg(picked(t.accent))).child(this.row(r, t)).children(this.agentRows(r, t)));
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) return loading(null) && !rows.length ? [loadingRow(null)] : rows.map(draw);
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) return [head];
      const cell = collapsed ? railCell : (el) => el;
      return [cell(head), ...(folded ? [] : mine.length ? mine.map(draw) : [loading(m) ? loadingRow(m) : cell(empty)])];
    });
  }

  // Right of the name: branch icon, "herdr \u21912 \u21931", then changed files by kind. The repo goes when
  // the name already says it.
  gitTail(g, tree, name, t) {
    const repo = tree || g.name.toLowerCase() === name.toLowerCase() ? "" : g.name;
    const count = (n, sign, color) => (el) => el.when(n > 0, (el) => el.child(div().flex_none().text_color(color).child(`${sign}${n}`)));
    // Changed files: an icon in place of the sign.
    const files = (n, icon, color) => (el) => el.when(n > 0, (el) => el.child(h_flex().flex_none().gap(2).items_center().text_color(color)
      .child(svg(`spaces-cards-icons/sign-${icon}.svg`).size(12).flex_none()).child(String(n))));
    // ブランチ名は出さずアイコンだけ（名前はペインのヘッダーに出す）
    return h_flex()
      .min_w(0)
      .gap(5)
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .line_height("14px")
      // 負の余白（mr(-2)）を付けると、この行の幅が数字の分だけ狭く計算され、変更数が右の余白にはみ出す
      .child(svg("mods/workspace-chrome/branch.svg").size(11).flex_none())
      .when(Boolean(repo), (el) => el.child(div().min_w(0).truncate().child(repo)))
      .map(count(g.ahead, "\u2191", t.ansi2))
      .map(count(g.behind, "\u2193", t.ansi1))
      .map(files(g.modified, "modified", t.ansi3))
      .map(files(g.added, "added", t.ansi2))
      .map(files(g.deleted, "deleted", t.ansi1))
      .map(files(g.untracked, "untracked", t.dim));
  }

  // スペースの色：Cmd+P（repo-launcher）で決めたタイルの色、無ければ自動で振った色
  tint({ w, at, g }, t) {
    const color = (shared("space.colors") ?? {})[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    const tile = launcherTile(g, at, w.folder);
    return { tile, bg: tile.color ?? fill };
  }

  row({ w, i, at, g, tree }, t) {
    const on = w.active;
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(rowHeight({ tree }))
      .flex_none()
      .justify_center()
      .rounded(8)
      // 選択中は背景を塗らない：スペースとタブ・AI をまとめた塊（grouped の draw）を塗る
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces().find(s => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        } else if (from === w.id) run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .when(Boolean(tree), el => el.pl(22).child(svg("mods/workspace-chrome/branch.svg").size(13).text_color(t.dim)))
          .when(!tree, el => {
            const { tile, bg } = this.tint({ w, at, g }, t);
            // Publish each space's tile color so pane-cards paints its tiles the same.
            const shown = shared("space.tileBg") ?? {};
            if (shown[w.id] !== bg) setShared("space.tileBg", { ...shown, [w.id]: bg });
            // スペースの色のつやのあるタイルに、線のアイコン（Cmd+P の絵文字があればそれ）
            const fg = tile.ink ?? (lightness(bg) > 70 ? "#1a1a1a" : "#ffffff");
            return el.child(h_flex().size(TILE).flex_none().rounded(7).relative().children(gloss(bg, TILE, 7)).items_center().justify_center()
              .child(tile.emoji?.endsWith(".svg") ? svg(tile.emoji).size(15).text_color(fg)
                : tile.emoji ? div().ml(2).mt(1).text_size(14).child(tile.emoji)
                : svg("spaces-cards-icons/repo-folder-thin.svg").size(15).text_color(fg)));
          })
          .child(div().flex_initial().min_w(48).truncate().text_size(13.5).font_medium().text_color(t.foreground).child(cap(w.name)))
          .when(Boolean(g), (el) => el.child(h_flex().flex_1().min_w(0).justify_end().child(this.gitTail(g, tree, w.name, t))))
          .when(!g, (el) => el.child(div().flex_1())),
      );
  }

  compact({ w, i }, t) {
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(picked(t.accent)))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("space.select", { id: w.id }))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().absolute().right(5).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  render() {
    const t = theme();
    const collapsed = narrow();
    this.all = terminals();
    this.bySpace = this.agentsBySpace(this.all, panes());

    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    return v_flex().size_full().min_h(0).text_size(13)
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, el => el.pl(0).pr(0).justify_center())
        .when(!collapsed, el => el.child("Spaces"))
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always")
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; cx.notify(); })
        .children(this.grouped(t, collapsed)));
  }
}
