// workspace-chrome（herdr同梱）のfooterを複製。Settingsはアイコンだけにし、Add machineは外した。
import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, run, updates, exec, appHome, watchFolder, layout, spaces, agents, props } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

const hasMod = (node, mod) => node?.content?.mod === mod || (node?.children ?? []).some(c => hasMod(c, mod));

export default class SidebarFooter extends View {
  // mods/ の中のシンボリックリンクの mod は、herdr がリンクの先の保存に気づかず読み込み直さない。
  // リンクの先を見張り、保存されたらリンク自体の時刻を変えて（touch -h）読み込み直させる。どのレイアウトにもあるこの mod で受け持つ。
  // herdr が書き出す型定義（.d.ts・jsconfig.json）と隠しファイルは除く（書き出しのたびに読み込み直すと止まらない）。
  // cx.notify() は、読み込み直したあとに古い版の見張りを終わらせるため（古い版は次に cx を使ったところで止まる）。
  // shortcut: 見張るリンクは起動時と、この mod を読み込み直したときに数える。リンクを足したら、この mod を保存し直す
  init(_props, cx) {
    cx.spawn(async (cx) => {
      const r = await exec("sh", ["-c", 'for l in "$1"/*; do [ -L "$l" ] && [ -d "$l" ] && printf "%s\t%s\n" "$l" "$(cd "$l" && pwd -P)"; done; true', "sh", `${appHome()}/mods`]).catch(() => null);
      for (const line of (r?.stdout ?? "").split("\n").filter(Boolean)) {
        const [link, dir] = line.split("\t");
        cx.spawn(async (cx) => {
          for (;;) {
            const paths = await watchFolder(dir);
            cx.notify();
            if (paths.some((p) => p === dir || !/(\.d\.ts|jsconfig\.json)$|\/\./.test(p))) await exec("touch", ["-h", link]).catch(() => {});
          }
        });
      }
    });
  }

  render() {
    const t = theme();
    const ready = div().size(5).rounded_full().bg(t.accent).absolute().top(2).right(2);
    // レイアウトがこのブロックに色（"colors": {"chrome": …}）を付けたらそれで塗る。modのtheme()にはブロックの色が入らないため。
    const bar = find(layout(), "sidebar-footer")?.colors?.chrome ?? t.chrome;
    const narrow = (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;
    return h_flex().size_full().bg(bar).border_t(1).border_color(t.border).px(8).items_center()
      .child(h_flex().id("settings").relative().size(22).justify_center().items_center().rounded(5).tooltip("Settings")
        .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .on_click(() => run("app.settings")).child(svg("mods/workspace-chrome/settings.svg").size(13))
        .when(Boolean(updates().app.ready), el => el.child(ready)))
      // status-barにあったマシンとエージェント数をここへ移した（ブランチ名はペインのヘッダーに出す）。サイドバーを細く畳んだときは出さない。
      // workspace-statusを置いたレイアウトでは同じ表示が下に出るので重ねない。
      .when(!narrow && !hasMod(layout(), "workspace-status"), el => el.child(this.status(t)));
  }

  status(t) {
    const space = spaces().find(s => s.active);
    const list = agents();
    const needs = list.filter(a => a.status === "blocked").length;
    const label = (icon, text) => h_flex().gap(5).flex_none().items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(12)).child(text);
    return h_flex().flex_1().min_w(0).overflow_hidden().ml(8).gap(10).items_center().text_size(11.8).text_color(t.muted)
      // レイアウトのpropsでhide_machineが付いていれば、マシン名（This computer）を出さない。
      .when(!props()?.hide_machine, el => el.child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer")))
      // エージェント数は右端に寄せる。
      .child(h_flex().ml_auto().gap(5).flex_none().items_center().child(div().size(6).rounded(3).bg(t.dim)).child(`${list.length} agents`)
        .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`· ${needs} needs you`))));
  }
}
