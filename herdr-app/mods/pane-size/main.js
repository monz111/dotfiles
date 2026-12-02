// フォーカス中のペインの幅を左右キーで変える。keys.json から "pane-size.left" / "pane-size.right" / "pane-size.reset" を送る。
// tmux と同じく、ペインの右の境界を矢印の向きに動かす。右端のペインだけは左の境界を動かす。
// 同じ行のペインを pane.go で端までたどって集め、境界の右側の1つだけを weight のまま残し、ほかは px に固定する。
// 境界の左側のペインを今の幅±STEP にすると、その差を右側の1つだけが受け持つので、境界が1本だけ動く
// （weight のペインが必ず1つ残るので、全部が px になって右にすき間ができることはない）。
// 今の幅は、各ペインの見出し（pane-cards）が shared("pane.widths") に書く。weight は読めないため。
// レイアウトの横に置いた browser-preview（タブのペインでないブロック）がキーボードを持っているときは、そのブロックの幅（px）を変える。
// レイアウトの高さ0のブロックに置いて常駐させる（nextCommand を受けるため）。

import { View, div } from "gpui-kit";
import { focused, panes, run, nextCommand, shared, layout } from "herdr";

const STEP = 10;
const MIN = 120;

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

export default class PaneSize extends View {
  init(_props, cx) {
    // shortcut: 入れ子の分割では、左右の隣を pane.go で探すだけなので、上下に並んだペインの幅は思った通りに変わらないことがある。ペインの木をAPIで読めるようになったら置き換える
    this.previewPx = new Map(); // preview のブロックの今の幅
    this.fixed = new Map(); // このmodが px にしたペインの幅と時刻。見出しが幅を書き直す前に次のキーが来たときに使う
    this.rows = new Map(); // ペインごとに、たどった行と、そのときのタブのペインの並び。並びが同じ間は pane.go でたどり直さない（フォーカスの枠がちらつくため）
    cx.spawn(async (cx) => {
      for (;;) {
        const c = String(await nextCommand());
        if (c !== "left" && c !== "right" && c !== "reset") continue;
        if (this.resizePreview(c)) continue;
        const f = focused();
        if (!f?.pane) continue; // レイアウトのターミナルブロックなど、タブのペインでないときは何もしない
        const all = panes();
        const live = new Set(all.map((p) => p.pane));
        for (const m of [this.fixed, this.rows]) for (const k of m.keys()) if (!live.has(k)) m.delete(k); // 閉じたペインの分を捨てる
        const tab = all.filter((p) => p.tab === f.tab).map((p) => p.pane);
        if (c === "reset") {
          for (const p of tab) {
            this.fixed.delete(p); // 覚えた幅のままだと、直後のキーで元の幅に戻ってしまう
            run("layout.resize", { id: p, weight: 1 });
          }
          await this.settle(cx, tab); // 見出しが新しい幅を書くまで次のキーを待たせる。古い幅を読むと元に戻ってしまう
          continue;
        }
        const shape = tab.join(",");
        let row = this.rows.get(f.pane)?.shape === shape ? this.rows.get(f.pane).row : null;
        if (!row) {
          row = await this.row(cx, f.pane);
          for (const p of row) this.rows.set(p, { shape, row }); // 同じ行のペインはどれから押しても同じ行
        }
        if (row.length < 2) continue;
        // 右に隣があれば右の境界、なければ（右端）左の境界を動かす。b は境界の右側のペインの位置
        const i = row.indexOf(f.pane);
        const b = i < row.length - 1 ? i + 1 : i;
        const widths = row.map((p) => this.widthOf(p));
        if (widths.some((w) => !w)) continue; // 見出しが幅をまだ書いていない
        const d = c === "right" ? STEP : -STEP;
        if (widths[b - 1] + d < MIN || widths[b] - d < MIN) continue; // どちらかが狭くなりすぎるときは動かさない
        widths[b - 1] += d;
        row.forEach((p, k) => {
          if (k === b) return;
          this.fixed.set(p, { w: widths[k], at: Date.now() });
          run("layout.resize", { id: p, px: widths[k] });
        });
        run("layout.resize", { id: row[b], weight: 1 });
      }
    });
  }

  // panes の幅（shared("pane.widths")）が 200ms 変わらなくなるまで待つ。最大 1.5 秒
  async settle(cx, panes) {
    const snap = () => JSON.stringify(panes.map((p) => shared("pane.widths")?.[p]));
    let last = snap(), still = 0;
    for (let i = 0; i < 30 && still < 4; i++) {
      await cx.sleep(50);
      const now = snap();
      still = now === last ? still + 1 : 0;
      last = now;
    }
  }

  widthOf(pane) {
    const mine = this.fixed.get(pane);
    if (mine && Date.now() - mine.at < 1500) return mine.w;
    return shared("pane.widths")?.[pane];
  }

  // pane と同じ行のペインを左から順に。位置のAPIがないので、pane.go で左端までたどってから右端まで1回でたどり、最後に元のペインへ戻す
  async row(cx, pane) {
    const before = held();
    const focus = async (to) => {
      run("pane.focus", { pane: to });
      // 戻り切る前に次へ進むと、別のペインからたどってしまう
      for (let i = 0; i < 20 && (focused()?.pane !== to || held() !== before); i++) await cx.sleep(10);
    };
    // start から direction へ端までたどり、通ったペインを順に返す。最後は端のペインにいる
    const walk = async (start, direction) => {
      const found = [];
      for (let at = start; found.length < 16; ) {
        run("pane.go", { direction });
        // 動けたかは少し遅れて反映されることがある。変わるまで最大 50ms 待つ
        for (let i = 0; i < 5 && focused()?.pane === at && held() === before; i++) await cx.sleep(10);
        const now = focused()?.pane;
        // 横の preview など、ペインでない mod にキーボードが移ったら、そこが壁。端のペインに戻しておく
        if (held() !== before) { await focus(at); break; }
        if (!now || now === at || now === start || found.includes(now)) break;
        found.push(now);
        at = now;
      }
      return found;
    };
    const leftmost = (await walk(pane, "left")).at(-1) ?? pane;
    const row = [leftmost, ...(await walk(leftmost, "right"))];
    await focus(pane);
    return row.includes(pane) ? row : [pane]; // 入れ子で別の道を通ったときは、行が分からないので何もしない
  }

  // browser-preview のブロックがキーボードを持っていれば、その幅を変えて true を返す
  resizePreview(c) {
    if (!held().startsWith("browser-preview:")) return false;
    // タブのペインとして開いた preview なら、ペインとして扱う
    if (panes().find((p) => p.pane === focused()?.pane)?.mod === "browser-preview") return false;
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
      want = now + (grow ? STEP : -STEP);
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
