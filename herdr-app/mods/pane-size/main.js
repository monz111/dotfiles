// フォーカス中のペインのサイズを矢印キーで変える。keys.json から "pane-size.left" / "right" / "up" / "down" / "reset" を送る。
// tmux の resize-pane と同じく、ペインの境界を矢印の向きに動かす。左右なら右の境界、上下なら下の境界を動かし、
// 右端（下端）のペインだけは左（上）の境界を動かす。
// 境界は、タブのペインの木を内側からたどって、その向きに並んだ兄弟がいる最初の row（左右）/ column（上下）で決める。
// 境界の両側の2つだけサイズを変え、ほかの兄弟は動かさない（weight どうしなら2つの weight の和を保つ）。
// 今の大きさは、幅は各ペインの見出し（pane-cards）が shared("pane.widths") に書く px、高さはターミナルの行数（hc get の rows）に見出しなどの分（PANE_ROWS）を足して測る。
// 高さを測れない mod のペイン（Chat など）が絡むときは、weight どうしの境界だけ、2つの和の STEP_RATIO ずつ動かす。
// レイアウトの横に置いた browser-preview（タブのペインでないブロック）がキーボードを持っているときは、そのブロックの幅（px）を変える。
// レイアウトの高さ0のブロックに置いて常駐させる（nextCommand を受けるため）。

import { View, div } from "gpui-kit";
import { focused, panes, run, nextCommand, shared, layout, home, hc } from "herdr";
import * as fs from "fs/promises";

// shortcut: herdr-core の内部ファイルからタブのペインの木を読む。木を返すAPIができたら置き換える
const DOCS = `${home()}/.local/state/herdr-core/default/docs.json`;
const STEP = { x: 10, y: 1 }; // 1回に動かす量。幅は px、高さは行
// ペインの見出し・上下の余白・すき間を行に直した数。codee3 系のレイアウトと15pxの文字で、行数と weight の比から測ると約3.7行
// shortcut: 決め打ちの見積もり。レイアウトや文字の大きさを変えたら測り直す
const PANE_ROWS = 4;
const MIN = { x: 120, y: 2 + PANE_ROWS };
const STEP_RATIO = 0.04;
const FRESH = 1000; // 前に押してからこの ms の間は、測り直さずに書いた値を使う
const PREVIEW_STEP = 10;

const held = () => String(shared("mod.keyboard") ?? "");

// レイアウトの木から、mod を中身に持つ見えているブロックと、その親を探す
const findBlock = (node, mod, parent = null) => {
  if (!node || node.hidden) return null;
  if (node.content?.mod === mod) return { node, parent };
  for (const c of node.children ?? []) {
    const hit = findBlock(c, mod, node);
    if (hit) return hit;
  }
  return null;
};

// root から id のブロックまでの道。[{ node: 親, i: 道が通る子の位置 }] を外から順に
const pathTo = (node, id) => {
  if (node.id === id) return [];
  for (let i = 0; i < (node.children ?? []).length; i++) {
    const rest = pathTo(node.children[i], id);
    if (rest) return [{ node, i }, ...rest];
  }
  return null;
};

// 動かす境界の左（上）と右（下）の子。tmux の layout_resize_pane と同じく、その向きに分かれた一番内側の row/column で、
// 道の子とその次の子の境界。道の子が最後なら、1つ前の子との境界（子が1つだけの row/column は分かれていないので飛ばす）
export const border = (path, type) => {
  const hit = path.filter((s) => s.node.type === type && s.node.children.length > 1).at(-1);
  if (!hit) return null;
  const i = hit.i === hit.node.children.length - 1 ? hit.i - 1 : hit.i;
  return { a: hit.node.children[i], b: hit.node.children[i + 1] };
};

// 境界を d（a が広がる向きが正）動かしたあとの a と b のサイズ。ea / eb は今の大きさ（測れなければ null）。動かせなければ null
export const resized = (a, b, ea, eb, d, min) => {
  const sa = a.size ?? { weight: 1 };
  const sb = b.size ?? { weight: 1 };
  if (ea == null || eb == null) {
    if (sa.px != null || sb.px != null) return null;
    const total = sa.weight + sb.weight;
    const wa = sa.weight + Math.sign(d) * total * STEP_RATIO;
    if (wa <= total * 0.05 || wa >= total * 0.95) return null;
    return [{ weight: wa }, { weight: total - wa }];
  }
  if (d < 0 ? ea + d < min : eb - d < min) return null; // 縮む側だけ見る。小さくなりすぎたペインも広げては戻せるように
  if (sa.px == null && sb.px == null) {
    const total = sa.weight + sb.weight;
    // 今の weight に足す。測った大きさから目標を出すと、行数の反映が遅れたときに何度押しても同じ値になる
    const wa = sa.weight + (total * d) / (ea + eb);
    if (wa <= 0 || wa >= total) return null;
    return [{ weight: wa }, { weight: total - wa }];
  }
  // px の側は今の px を測った大きさの比で伸び縮みさせ、weight の側はそのまま（残りを受け持つ）
  return [sa.px != null ? { px: Math.round((sa.px * (ea + d)) / ea) } : sa, sb.px != null ? { px: Math.round((sb.px * (eb - d)) / eb) } : sb];
};

export default class PaneSize extends View {
  init(_props, cx) {
    this.previewPx = new Map(); // preview のブロックの今の幅
    // 続けて押したときは、測り直さず、書いたサイズと見積もりを使う。docs.json と行数の反映を待つと1回ごとに遅れ、押し続けた分が離したあとも動き続けるため
    this.wrote = new Map(); // ノードの id → { size, at }。このmodが書いたサイズ（docs.json に出る前の分）
    this.measured = new Map(); // "a|b|axis" → { ea, eb, at }。境界の両側の大きさの見積もり
    cx.spawn(async (cx) => {
      for (;;) {
        const c = String(await nextCommand());
        if (!["left", "right", "up", "down", "reset"].includes(c)) continue;
        if (this.resizePreview(c)) continue;
        const f = focused();
        if (!f?.pane) continue; // レイアウトのターミナルブロックなど、タブのペインでないときは何もしない
        const root = await this.tree(f.tab);
        if (!root) continue;
        if (c === "reset") {
          this.wrote.clear();
          this.measured.clear();
          const all = [];
          const walk = (n) => (n.children ?? []).forEach((k) => { all.push(k.id); walk(k); });
          walk(root);
          for (const id of all) run("layout.resize", { id, weight: 1 });
          continue;
        }
        const path = pathTo(root, f.pane);
        if (!path) continue;
        const axis = c === "left" || c === "right" ? "x" : "y";
        const forward = c === "right" || c === "down";
        const hit = border(path, axis === "x" ? "row" : "column");
        if (!hit) continue;
        const key = `${hit.a.id}|${hit.b.id}|${axis}`;
        const m = this.measured.get(key);
        const [ea, eb] = m && Date.now() - m.at < FRESH ? [m.ea, m.eb] : await Promise.all([this.extent(hit.a, axis), this.extent(hit.b, axis)]);
        const d = forward ? STEP[axis] : -STEP[axis];
        const next = resized(hit.a, hit.b, ea, eb, d, MIN[axis]);
        if (!next) continue;
        const at = Date.now();
        run("layout.resize", { id: hit.a.id, ...next[0] });
        run("layout.resize", { id: hit.b.id, ...next[1] });
        this.wrote.set(hit.a.id, { size: next[0], at });
        this.wrote.set(hit.b.id, { size: next[1], at });
        if (ea != null && eb != null) this.measured.set(key, { ea: ea + d, eb: eb - d, at });
      }
    });
  }

  // tab のペインの木。少し前にこのmodが書いたサイズは、docs.json がまだ古くても書いた方を使う
  async tree(tab) {
    const docs = JSON.parse(await fs.readFile(DOCS, "utf8").catch(() => "null"));
    const root = docs?.["herdr-app"]?.value?.spaces?.flatMap((s) => s.tabs ?? []).find((t) => t.id === tab)?.root ?? null;
    const now = Date.now();
    const fix = (n) => {
      const w = this.wrote.get(n.id);
      if (w && now - w.at < FRESH) n.size = w.size;
      (n.children ?? []).forEach(fix);
    };
    if (root) fix(root);
    return root;
  }

  // ノードの axis 方向の大きさ。幅は px、高さは行。並ぶ向きなら子の和、交わる向きなら測れた子の最大。測れなければ null
  async extent(node, axis) {
    if (node.type === "block") {
      if (axis === "x") return shared("pane.widths")?.[node.id] ?? null;
      const t = node.content?.terminal;
      if (!t) return null;
      const r = await hc(["get", t, "--json"]).catch(() => null);
      // ペインの高さは行の分と見出し・余白の分からなる。行数だけで比を取ると小さいペインほど縮みすぎる
      try { const rows = JSON.parse(r?.stdout ?? "").rows; return rows == null ? null : rows + PANE_ROWS; } catch { return null; }
    }
    const parts = await Promise.all((node.children ?? []).map((k) => this.extent(k, axis)));
    if ((node.type === "row") === (axis === "x")) return parts.some((p) => p == null) ? null : parts.reduce((s, p) => s + p, 0);
    const known = parts.filter((p) => p != null);
    return known.length ? Math.max(...known) : null;
  }

  // browser-preview のブロックがキーボードを持っていれば、その幅を変えて true を返す
  resizePreview(c) {
    if (!held().startsWith("browser-preview:")) return false;
    // タブのペインとして開いた preview なら、ペインとして扱う
    if (panes().find((p) => p.pane === focused()?.pane)?.mod === "browser-preview") return false;
    if (c === "up" || c === "down") return true; // 横に置いたブロックなので高さは変えない
    const hit = findBlock(layout(), "browser-preview");
    const node = hit?.node;
    const base = node?.size?.px;
    if (!node?.id || !base) return false;
    let want = base;
    if (c !== "reset") {
      // ペインと同じく、親の行で右に兄弟があれば右の境界を、なければ左の境界を動かす
      const kids = (hit.parent?.children ?? []).filter((k) => !k.hidden);
      const right = kids.indexOf(node) < kids.length - 1;
      const grow = right ? c === "right" : c === "left";
      const now = this.previewPx.get(node.id) ?? base;
      want = now + (grow ? PREVIEW_STEP : -PREVIEW_STEP);
    }
    const next = Math.min(node.max ?? 1600, Math.max(node.min ?? 200, want));
    this.previewPx.set(node.id, next);
    run("layout.resize", { id: node.id, px: next });
    return true;
  }

  render() {
    return div();
  }
}
