// cmd-w (keys.json "mod.open:close-guard") の代わりの pane.close。
// フォーカス中のペインが Claude Code なら、確認してから閉じる。それ以外はすぐ閉じる。
// claude-chat の Chat のペインも対象（閉じると agents-cards が裏の Claude Code を終わらせるため）。
// pane.close には確認のオプションがないため、mod を挟む。
// キーボードを mod（browser-preview など）が持っているときは、その mod を閉じるか確認する。
// その mod は shared("mod.keyboard") に「<mod>:<コピー>」を書いておき、shared("mod.close") に同じ値が来たら自分を閉じる。

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, focused, panes, terminals, theme, shared, setShared, appHome } from "herdr";
import * as fs from "fs/promises";

const tint = (color, alpha) => (/^#[0-9a-f]{6}$/i.test(color || "") ? color + alpha : color);
const HOME = /^\/Users\/[^/]+/;
// mod の画面のアイコン。herdr 同梱の workspace-chrome のもの（リンクにした mod のフォルダの画像は表示されないことがあるため）
const PANEL_ICON = "mods/workspace-chrome/panel-right.svg";

// Chat のペインは mod のペインで app などを持たないので、ラベルで結びついた Claude Code のターミナルの情報で補う（pane-cards の me() と同じ）
const asClaude = (p) => {
  if (p?.mod !== "claude-chat") return p?.app === "claude-code" ? p : null;
  const t = terminals().find((x) => x.state === "live" && x.labels?.["claude-chat.pane"] === p.pane);
  return t ? { ...p, program: t.program, title: t.title, cwd: t.cwd, status: t.status } : p;
};

export default class CloseGuard extends View {
  init(_props, cx) {
    const id = props()?.overlay;
    if (!id) return; // mod.open 以外（herdr-app check など）で読み込まれたときは何もしない
    const held = shared("mod.keyboard");
    if (typeof held === "string" && held) {
      // 見出しは mod.json の title。読めるまでは mod の名前
      const name = held.split(":")[0];
      this.modInfo = { key: held, title: name };
      cx.spawn(async (cx) => {
        const title = await fs.readFile(`${appHome()}/mods/${name}/mod.json`, "utf8").then((x) => JSON.parse(x).title).catch(() => null);
        if (title) { this.modInfo.title = title; cx.notify(); }
      });
      this.handle = cx.focus_handle();
      this.handle.focus();
      return;
    }
    const pane = focused()?.pane;
    this.info = asClaude(pane && panes().find((p) => p.pane === pane));
    if (!this.info) {
      closeOverlay(id);
      return run("pane.close", pane ? { pane } : {}); // pane がないのはレイアウトのターミナルブロックなど。もとの cmd-w と同じ動き
    }
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  // close という名前は herdr が overlay を閉じるときの後片付けフックとして cx 付きで呼ぶので使わない
  decide(yes) {
    closeOverlay(props().overlay);
    if (yes && this.modInfo) setShared("mod.close", this.modInfo.key);
    else if (yes) run("pane.close", { pane: this.info.pane });
  }

  // 見出し（タイル・題・小さな説明）、注意の帯、ボタンの並び。Claude Code と mod で同じ作り
  dialog(t, { tile, glyph, title, sub, tone, note }) {
    const button = (id, label, key, bg, fg, border, yes) => h_flex().id(id).h(34).px(14).gap(10).items_center().rounded(9)
      .bg(bg).border_1().border_color(border).text_color(fg).font_semibold().cursor_pointer()
      .hover((s) => s.opacity(0.85)).on_click(() => this.decide(yes)).child(label)
      .child(div().px(6).py(1).rounded(5).border_1().border_color(tint(fg, "40")).text_size(11).text_color(tint(fg, "b0")).child(key));
    return v_flex().id("close-guard").track_focus(this.handle)
      .on_key_down((e, cx) => {
        // Enter で閉じない: 入力中の Enter が確定に化けると、誤って閉じるのを防ぐという目的が崩れる
        if (e.key === "y") this.decide(true);
        else if (e.key === "escape" || e.key === "enter") this.decide(false);
        else return;
        cx.stop_propagation();
      })
      .size_full().p(20).gap(16).rounded(14).bg(t.popover).border_1().border_color(tint(t.foreground, "1a")).shadow_2xl().text_size(13)
      .child(h_flex().gap(14).items_center()
        .child(h_flex().size(44).flex_none().rounded(12).items_center().justify_center().bg(tile ?? t.raised).border_1().border_color(tint("#ffffff", "14")).child(glyph ?? div()))
        .child(v_flex().flex_1().min_w(0).gap(4)
          .child(div().text_size(15).font_semibold().text_color(t.foreground).child(title))
          .child(div().text_size(12).text_color(t.dim).truncate().child(sub ?? ""))))
      .child(h_flex().gap(8).items_center().px(12).py(8).rounded(9).bg(tint(tone, "1c"))
        .child(div().size(6).rounded(3).bg(tone))
        .child(div().text_size(12).text_color(t.muted).child(note)))
      .child(h_flex().justify_end().gap(8).text_size(12)
        .child(button("no", "やめる", "Esc / ↵", "#00000000", t.foreground, tint(t.foreground, "26"), false))
        .child(button("yes", "閉じる", "Y", t.ansi1, "#ffffff", t.ansi1, true)));
  }

  render() {
    const t = theme();
    if (this.modInfo) {
      const m = this.modInfo;
      return this.dialog(t, { glyph: svg(PANEL_ICON).size(20).text_color(t.muted), title: `${m.title} を閉じますか？`, sub: m.key.split(":")[0],
        tone: t.ansi1, note: "キーボードを持っている mod の画面を閉じます。" });
    }
    if (!this.info) return div();
    const p = this.info, prog = p.program;
    const working = p.status === "working";
    const glyph = !prog?.icon ? null : prog.tint ? svg(prog.icon).size(24).text_color(prog.color ?? "#ffffff") : image(prog.icon).size(24);
    const where = [(p.cwd ?? "").replace(HOME, "~"), p.branch].filter(Boolean).join("  ·  ");
    return this.dialog(t, { tile: prog?.tile, glyph, title: "Claude Code を閉じますか？", sub: where || p.title,
      tone: working ? t.ansi3 : t.ansi1, note: working ? "作業中です。閉じると止まり、会話も終わります。" : "閉じるとセッションが終わります。" });
  }
}
