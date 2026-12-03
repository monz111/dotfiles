// ペインの不透明度を変える小さな設定ウィンドウ（keys.json の "mod.open:look-settings" で開く）。
// herdr の Settings 画面はアプリに組み込みで項目を足せないため、mod で作る。
// 不透明度 = 表示中のレイアウトの colors.background と、ペイン枠の #rrggbb[aa] の背景の alpha。
// layout.set で書き込む。表示中のレイアウトのファイルに保存され、すぐ反映される。

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, SliderState, Slider, SliderTrack, SliderIndicator, SliderThumb } from "gpui-base";
import { theme, props, closeOverlay, layout, run, shared, notify } from "herdr";

// リンクにした mod のフォルダの画像は表示されないことがあるため、実フォルダに写したものを指す（ln.sh）
const ICON = "look-settings-icons/droplet.svg";
const HEX = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i;
const alphaOf = (c) => { const m = HEX.exec(c || ""); return m ? (m[2] ? parseInt(m[2], 16) : 255) : null; };
const withAlpha = (c, a) => { const m = HEX.exec(c || ""); return m ? `#${m[1]}${a.toString(16).padStart(2, "0")}` : c; };
const tint = (c, aa) => { const m = HEX.exec(c || ""); return m ? `#${m[1]}${aa}` : c; };
const STEP = 5;

// ペイン枠（content.pane）を持つノードをたどる
function eachPane(node, fn) {
  if (!node || typeof node !== "object") return;
  if (node.content?.pane) fn(node.content.pane);
  (node.children || []).forEach((c) => eachPane(c, fn));
}

export default class LookSettings extends View {
  init(_props, cx) {
    const bg = layout()?.colors?.background ?? theme().background;
    this.opacity = SliderState.new({ min: 0, max: 100, value: Math.round(((alphaOf(bg) ?? 255) / 255) * 100) });
    this.opacity.on("change", (_v, cx) => cx.notify());
    this.opacity.on("release", () => this.save());
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  save() {
    try {
      const tree = JSON.parse(JSON.stringify(layout()));
      const a = Math.round((this.opacity.value() / 100) * 255);
      tree.colors = { ...(tree.colors || {}), background: withAlpha(tree.colors?.background ?? theme().background, a) };
      eachPane(tree, (p) => { if (HEX.test(p.background || "")) p.background = withAlpha(p.background, a); });
      run("layout.set", { layout: tree });
    } catch (e) {
      notify({ title: "Look Settings", body: String(e), level: "error" });
    }
  }

  nudge(by) {
    this.opacity.set_value(Math.max(0, Math.min(100, this.opacity.value() + by)));
    this.save();
  }

  render() {
    const t = theme();
    const st = this.opacity;
    const kbd = (k) => div().px(5).h(16).flex().items_center().rounded(4).bg(tint(t.foreground, "10")).text_size(10).text_color(t.muted).child(k);
    const slider = h_flex().w_full().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(
      Slider.new(st).w_full().child(
        SliderTrack.new(st).flex().items_center().h(20).w_full().cursor_pointer().child(
          SliderIndicator.new(st).relative().w_full().h(4).rounded(2).bg(tint(t.foreground, "14"))
            .range_style((fill) => fill.rounded(2).bg(t.accent))
            .child(SliderThumb.new(st).id("opacity-thumb").size(12).rounded(2).ml(-6).mt(-4)
              .bg(t.foreground).border_2().border_color(t.accent).shadow_md()))));
    return v_flex().id("look-settings").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(props().overlay);
        else if (e.key === "left") this.nudge(-STEP);
        else if (e.key === "right") this.nudge(STEP);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .size_full().px(16).py(14).gap(12).rounded(14)
      .bg(tint(t.popover, "ff")).border_1().border_color(tint(t.foreground, "14")).shadow_lg()
      .text_color(t.foreground)
      .child(h_flex().items_center().gap(10)
        .child(h_flex().size(30).flex_none().rounded(8).items_center().justify_center().bg(tint(t.accent, "26"))
          .child(svg(ICON).size(16).text_color(t.accent)))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().text_size(13).font_semibold().child("ペインの不透明度"))
          .child(div().text_size(11).text_color(t.dim).truncate().child(String(shared("layout") ?? ""))))
        .child(h_flex().items_end().gap(1)
          .child(div().text_size(22).font_semibold().child(String(st.value())))
          .child(div().text_size(12).text_color(t.muted).mb(3).child("%"))))
      .child(slider)
      .child(h_flex().items_center().gap(6).text_size(10).text_color(t.dim)
        .child(kbd("←")).child(kbd("→")).child(div().child(`${STEP}%ずつ`))
        .child(div().flex_1())
        .child(kbd("Esc")).child(div().child("閉じる")));
  }
}
