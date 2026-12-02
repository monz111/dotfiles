// スペースのペインの並び（分割の向き・数・サイズ）をフォルダごとに覚え、同じフォルダの新しいスペースが開いたら組み直す。
// cmd-p（repo-launcher）でリポジトリを開き直したとき、前と同じペインの並びに戻すため。
// 記録：herdr-core がタブのペインの木を書く docs.json を2秒ごとに読み、各スペースの1つ目のタブの木を、スペースの folder を鍵に保存する。
// 復帰：前の読み取りになかったスペースが、ペイン1つだけで現れ、その folder の木が保存されていれば、pane.split で同じ形に分けてから layout.resize でサイズを戻す。
// 中身は戻さない。足したペインは、分けたペインと同じ場所で始まるシェルになる。
// レイアウトの高さ0のブロックに置いて常駐させる。

import { View, div } from "gpui-kit";
import { panes, spaces, run, home, appHome } from "herdr";
import * as fs from "fs/promises";

// shortcut: herdr-core の内部ファイルを読む。タブのペインの木を返すAPIができたら置き換える
const DOCS = `${home()}/.local/state/herdr-core/default/docs.json`;
const SAVED = `${appHome()}/data/pane-memory/layouts.json`;
const TICK = 2000;

// 子が1つだけの row/column は、その子に置き換える。置き場所のサイズと id は外側のものを使う（親の中で並んでいるのは外側のため）
export const normalize = (n) => {
  if (n.type === "block") return { type: "block", id: n.id, size: n.size ?? null };
  if (n.children.length === 1) return { ...normalize(n.children[0]), id: n.id, size: n.size ?? null };
  return { type: n.type, id: n.id, size: n.size ?? null, children: n.children.map(normalize) };
};

// id を外した、保存する形
const strip = (n) => (n.type === "block" ? { type: "block", size: n.size } : { type: n.type, size: n.size, children: n.children.map(strip) });

const sameShape = (a, b) =>
  a.type === b.type && (a.type === "block" || (a.children.length === b.children.length && a.children.every((c, i) => sameShape(c, b.children[i]))));

// a（保存した木）と b（組み直した木）を同じ位置どうしで対にする
const pairs = (a, b, out = []) => {
  out.push([a, b]);
  if (a.type !== "block") a.children.forEach((c, i) => pairs(c, b.children[i], out));
  return out;
};

const readJson = async (path) => JSON.parse(await fs.readFile(path, "utf8").catch(() => "null"));

export default class PaneMemory extends View {
  init(_props, cx) {
    cx.spawn(async (cx) => {
      this.saved = (await readJson(SAVED)) ?? {};
      let seen = null; // 前の読み取りにあったスペースの id。null は起動直後（今あるスペースは組み直さない）
      for (;; await cx.sleep(TICK)) {
        const docs = await readJson(DOCS);
        const list = docs?.["herdr-app"]?.value?.spaces;
        if (!Array.isArray(list)) continue;
        const local = new Set(spaces().filter((s) => s.machine == null).map((s) => s.id));
        let changed = false;
        for (const sp of list) {
          if (!local.has(sp.id) || !sp.folder || !sp.tabs?.[0]?.root) continue;
          const tree = normalize(sp.tabs[0].root);
          const want = this.saved[sp.folder];
          if (seen && !seen.has(sp.id) && tree.type === "block" && want && want.type !== "block") {
            await this.restore(cx, sp.tabs[0].id, tree.id, want);
            continue; // 組み直した木は次の読み取りで覚える
          }
          const s = JSON.stringify(strip(tree));
          if (JSON.stringify(this.saved[sp.folder]) !== s) {
            this.saved[sp.folder] = JSON.parse(s);
            changed = true;
          }
        }
        seen = new Set(list.map((s) => s.id));
        if (changed) {
          await fs.mkdir(SAVED.replace(/\/[^/]+$/, ""), { recursive: true });
          await fs.writeFile(SAVED, JSON.stringify(this.saved, null, 2));
        }
      }
    });
  }

  // tab のペイン pane を、保存した木 want の形に分けて、サイズを戻す
  async restore(cx, tab, pane, want) {
    const split = async (from, direction) => {
      const before = new Set(panes().filter((p) => p.tab === tab).map((p) => p.pane));
      run("pane.split", { pane: from, direction });
      for (let i = 0; i < 50; i++) {
        const made = panes().find((p) => p.tab === tab && !before.has(p.pane));
        if (made) return made.pane;
        await cx.sleep(20);
      }
      return null;
    };
    // 同じ向きに続けて分けると、herdr は同じ row/column に兄弟を足す。先にこの段の兄弟を全部作ってから、それぞれの中を分ける
    const build = async (node, at) => {
      if (node.type === "block") return true;
      const at_ = [at];
      for (let i = 1; i < node.children.length; i++) {
        const next = await split(at_[i - 1], node.type === "row" ? "right" : "down");
        if (!next) return false;
        at_.push(next);
      }
      for (let i = 0; i < node.children.length; i++) if (!(await build(node.children[i], at_[i]))) return false;
      return true;
    };
    if (!(await build(want, pane))) return;
    // 新しい row/column の id は docs.json にしか出ないので、形がそろうまで待ってから読む
    for (let i = 0; i < 25; i++) {
      await cx.sleep(100);
      const root = (await readJson(DOCS))?.["herdr-app"]?.value?.spaces?.flatMap((s) => s.tabs ?? []).find((t) => t.id === tab)?.root;
      if (!root) continue;
      const live = normalize(root);
      if (!sameShape(want, live)) continue;
      // 一番外は親がないのでサイズを持たない。保存した木にサイズがない所は、分けたときに付いた 0.5 を既定の 1 に戻す
      for (const [w, l] of pairs(want, live).slice(1)) run("layout.resize", { id: l.id, ...(w.size ?? { weight: 1 }) });
      return;
    }
  }

  render() {
    return div();
  }
}
