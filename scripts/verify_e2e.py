"""
00012 春日影滑动变阻器 - 真实浏览器（Chromium）全量验收脚本
覆盖正式开发计划第 6 章 01–10 项：
- 01: 首次播放、暂停恢复、五轨同步、MV 静音且无音轨、主总线 RMS/峰值无削波
- 02: 逐个拖动与全队叠加（±0.5, ±12, ±24），FFT 实测 P6 副歌定速变调频谱迁移与播放速度 1.00x
- 03: 全队 +12 / 高松灯 -12 抵消例及正负反转（声音/位置/樱花/表情）
- 04: 五人七档边界 0, ±0.99, ±1, ±5.99, ±6, ±11.99, ±12, ±24 及 35 张图片完整性
- 05: 副歌 1 (81.45s)、副歌 2 (211.95s)、中段拖动、尾音定格末帧与自然结束不循环
- 06: 01:20–01:25 拖动，01:35 点上一步回放 5 秒并按末值继续
- 07: 双指重叠（主唱 01:20–01:23 + 全队 01:22–01:25）合并为 5 秒记录
- 08: 回放至 01:22 接管另一轨至 01:24 松手，再点上一步仅回放新录 2 秒
- 09: 电脑端 (1440x900)、手机竖屏模拟 (390x844)、手机横屏模拟 (844x390) 截图与布局/边缘拖放校验
- 10: 连续播放与快速拖动稳定、?simulateFail=p6 失败提示与重试恢复
同时将 全队五色樱花滑钮.svg 栅格化为高清 512x512 透明底 PNG。
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:4173/"
PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent
DESIGN_DIR = PROJECT_ROOT / "春日影变阻器设计+设定"
OUT_DIR = DESIGN_DIR / "验收交付"
AVATAR_DIR = DESIGN_DIR / "正式头像素材"
OUT_DIR.mkdir(parents=True, exist_ok=True)
AVATAR_DIR.mkdir(parents=True, exist_ok=True)


def export_team_sakura_png(browser) -> None:
    svg_path = AVATAR_DIR / "全队五色樱花滑钮.svg"
    if not svg_path.exists():
        return
    ctx = browser.new_context(viewport={"width": 512, "height": 512}, device_scale_factor=1)
    page = ctx.new_page()
    svg_text = svg_path.read_text(encoding="utf-8")
    page.set_content(
        f"""<!doctype html><html><head><style>
        html,body{{margin:0;padding:0;background:transparent;width:512px;height:512px;overflow:hidden;}}
        svg{{width:512px;height:512px;display:block;}}
        </style></head><body>{svg_text}</body></html>"""
    )
    out_png = AVATAR_DIR / "全队五色樱花滑钮.png"
    page.screenshot(path=str(out_png), omit_background=True)
    ctx.close()
    print(f"[PNG导出] {out_png}")


def wait_for_ready(page, timeout_s=60):
    t0 = time.time()
    while time.time() - t0 < timeout_s:
        st = page.evaluate("() => window.__HARUHIKAGE_DEBUG__?.getState()?.loadStatus")
        if st == "ready":
            return True
        if st == "error":
            return False
        time.sleep(0.25)
    raise TimeoutError("等待五轨加载超时")


def sample_metrics(page, samples=12, interval=0.12):
    vals = []
    for _ in range(samples):
        m = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState().audioMetrics")
        if m["rms"] > 0.002:
            vals.append(m)
        time.sleep(interval)
    if not vals:
        return {"rms": 0, "peak": 0, "peakFrequencyHz": 0, "spectralCentroidHz": 0}
    return {
        "count": len(vals),
        "rms": sum(v["rms"] for v in vals) / len(vals),
        "peak": max(v["peak"] for v in vals),
        "peakFrequencyHz": sum(v["peakFrequencyHz"] for v in vals) / len(vals),
        "spectralCentroidHz": sum(v["spectralCentroidHz"] for v in vals) / len(vals),
        "workletLatencySec": vals[0].get("workletLatencySec", 0),
        "outputLatencySec": vals[0].get("outputLatencySec", 0),
        "sampleRate": vals[0].get("sampleRate", 0),
    }


def run_audio_only_smoke():
    """快速验证五轨实时变调引擎在真实 Chromium 下可运行"""
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=["--autoplay-policy=no-user-gesture-required", "--disable-gpu-sandbox"],
        )
        export_team_sakura_png(browser)
        ctx = browser.new_context(viewport={"width": 1440, "height": 900})
        page = ctx.new_page()
        console_errors = []
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: console_errors.append(str(e)))

        page.goto(URL, wait_until="domcontentloaded")
        time.sleep(0.8)
        page.click(".play-btn")
        ok = wait_for_ready(page, timeout_s=60)
        assert ok, f"五轨加载失败! errors={console_errors}"
        time.sleep(1.0)

        st0 = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        print("INITIAL PLAY STATE:", json.dumps({
            "loadStatus": st0["loadStatus"],
            "isPlaying": st0["isPlaying"],
            "audioTime": round(st0["audioTime"], 3),
            "duration": round(st0["duration"], 3),
            "mvTime": round(st0["mvTime"], 3),
            "mvSyncDeltaSec": round(st0["mvSyncDeltaSec"], 4),
            "mvMuted": st0["mvMuted"],
            "ctxState": st0["audioMetrics"]["contextState"],
            "sampleRate": st0["audioMetrics"]["sampleRate"],
            "workletLatencySec": round(st0["audioMetrics"]["workletLatencySec"], 4),
        }, ensure_ascii=False))

        # 跳到副歌 1 (81.45s -> 人声清晰段 83.0s)，独奏 P6 测不同半音下频谱迁移与播放速度
        page.evaluate("() => { window.__HARUHIKAGE_DEBUG__.seek(83.0); window.__HARUHIKAGE_DEBUG__.setDebugTrackGains({tomori:1,soyo:0,taki:0,mutsumi:0,sakiko:0}); }")
        time.sleep(0.4)
        results = {}
        for label, s_val in [("0", 0), ("+12", 12), ("-12", -12), ("+24", 24)]:
            if label == "+24":
                page.evaluate("() => window.__HARUHIKAGE_DEBUG__.setSliders({tomori:12, team:12})")
            else:
                page.evaluate(f"() => window.__HARUHIKAGE_DEBUG__.setSliders({{tomori:{s_val}, team:0}})")
            page.evaluate("() => window.__HARUHIKAGE_DEBUG__.seek(83.0)")
            t_wall0 = time.time()
            t_aud0 = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState().audioTime")
            time.sleep(0.45)
            m = sample_metrics(page, samples=10, interval=0.10)
            t_aud1 = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState().audioTime")
            t_wall1 = time.time()
            speed = (t_aud1 - t_aud0) / max(0.01, t_wall1 - t_wall0)
            results[label] = {**m, "measuredSpeed": round(speed, 3)}
            print(f"P6 SOLO [{label}]: centroid={m['spectralCentroidHz']:.1f}Hz peakFreq={m['peakFrequencyHz']:.1f}Hz rms={m['rms']:.4f} speed={speed:.3f}x")

        # 恢复全部五轨
        page.evaluate("() => { window.__HARUHIKAGE_DEBUG__.setDebugTrackGains({tomori:1,soyo:1,taki:1,mutsumi:1,sakiko:1}); window.__HARUHIKAGE_DEBUG__.setSliders({tomori:0,soyo:0,taki:0,mutsumi:0,sakiko:0,team:0}); }")
        print("CONSOLE ERRORS:", console_errors)
        browser.close()


def run_full_acceptance():
    report = {"cases": {}, "consoleErrors": [], "pageErrors": [], "timestamp": time.strftime("%Y-%m-%d %H:%M:%S")}

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=["--autoplay-policy=no-user-gesture-required", "--disable-gpu-sandbox"],
        )
        export_team_sakura_png(browser)

        # ---- Desktop context (1440 x 900) ----
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        page = ctx.new_page()
        page.on("console", lambda m: report["consoleErrors"].append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: report["pageErrors"].append(str(e)))

        page.goto(URL, wait_until="domcontentloaded")
        time.sleep(1.2)

        # 确认初始上一步禁用
        undo_disabled_init = page.locator(".undo-btn").is_disabled()

        # 01: 首次播放与暂停恢复
        page.click(".play-btn")
        assert wait_for_ready(page, 60), "加载失败"
        time.sleep(1.2)
        s1 = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        m1 = sample_metrics(page, samples=10, interval=0.1)
        page.click(".play-btn")
        time.sleep(0.35)
        s1_paused = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        t_paused = s1_paused["audioTime"]
        time.sleep(0.4)
        t_paused2 = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState().audioTime")
        page.click(".play-btn")
        time.sleep(0.6)
        s1_resumed = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        has_audio_track_in_mv = page.evaluate(
            """() => {
                const v = document.querySelector('video');
                if (!v) return false;
                if (typeof v.mozHasAudio === 'boolean') return v.mozHasAudio;
                if (v.webkitAudioDecodedByteCount > 0) return true;
                return false;
            }"""
        )
        report["cases"]["01"] = {
            "pass": bool(
                s1["isPlaying"]
                and s1["mvMuted"]
                and not has_audio_track_in_mv
                and m1["rms"] > 0.005
                and m1["peak"] <= 1.05
                and abs(t_paused2 - t_paused) < 0.02
                and s1_resumed["audioTime"] > t_paused + 0.3
                and undo_disabled_init
            ),
            "undoDisabledInitially": undo_disabled_init,
            "contextState": m1.get("sampleRate"),
            "workletLatencySec": round(m1.get("workletLatencySec", 0), 4),
            "outputLatencySec": round(m1.get("outputLatencySec", 0), 4),
            "rms": round(m1["rms"], 4),
            "peak": round(m1["peak"], 4),
            "mvMuted": s1["mvMuted"],
            "mvHasAudioDecoded": has_audio_track_in_mv,
            "pausedAt": round(t_paused, 3),
            "resumedAt": round(s1_resumed["audioTime"], 3),
            "duration": round(s1["duration"], 3),
        }

        # 02: 单人拖动 + 全队叠加（真实指针拖动 + FFT 实测 + 原速校验）
        # 先测真实鼠标拖动高松灯滑块（向上 -> 正半音，中线吸附，松手保持）
        page.evaluate("() => window.__HARUHIKAGE_DEBUG__.setSliders({tomori:0,soyo:0,taki:0,mutsumi:0,sakiko:0,team:0})")
        track_box = page.locator('[data-slider-id="tomori"] .vertical-track').bounding_box()
        assert track_box
        cx = track_box["x"] + track_box["width"] / 2
        cy_mid = track_box["y"] + track_box["height"] / 2
        cy_top = track_box["y"]
        page.mouse.move(cx, cy_mid)
        page.mouse.down()
        page.mouse.move(cx, cy_top, steps=8)
        page.mouse.up()
        after_drag_up = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState().sliders")

        # 拖回中线附近（测试 ±0.25 吸附）
        cy_near_zero = cy_mid - track_box["height"] * (0.15 / 24)
        page.mouse.move(cx, cy_top)
        page.mouse.down()
        page.mouse.move(cx, cy_near_zero, steps=6)
        page.mouse.up()
        after_snap = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState().sliders.tomori")

        # P6 独奏 FFT 定速变调实测（副歌 1: 83.0s）
        page.evaluate("() => window.__HARUHIKAGE_DEBUG__.setDebugTrackGains({tomori:1,soyo:0,taki:0,mutsumi:0,sakiko:0})")
        fft_res = {}
        for key, (pv, gv) in [("0", (0, 0)), ("+0.5", (0.5, 0)), ("+12", (12, 0)), ("-12", (-12, 0)), ("+24", (12, 12)), ("-24", (-12, -12))]:
            page.evaluate(f"() => {{ window.__HARUHIKAGE_DEBUG__.setSliders({{tomori:{pv}, team:{gv}}}); window.__HARUHIKAGE_DEBUG__.seek(83.0); }}")
            w0 = time.time()
            a0 = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState().audioTime")
            time.sleep(0.42)
            m = sample_metrics(page, samples=10, interval=0.09)
            a1 = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState().audioTime")
            w1 = time.time()
            fft_res[key] = {
                "centroidHz": round(m["spectralCentroidHz"], 1),
                "peakHz": round(m["peakFrequencyHz"], 1),
                "rms": round(m["rms"], 4),
                "speedRatio": round((a1 - a0) / max(0.01, w1 - w0), 3),
            }
        page.evaluate("() => window.__HARUHIKAGE_DEBUG__.setDebugTrackGains({tomori:1,soyo:1,taki:1,mutsumi:1,sakiko:1})")
        report["cases"]["02"] = {
            "pass": bool(
                after_drag_up["tomori"] >= 11.8
                and after_drag_up["soyo"] == 0
                and after_snap == 0
                and fft_res["+12"]["centroidHz"] > fft_res["0"]["centroidHz"] * 1.25
                and fft_res["-12"]["centroidHz"] < fft_res["0"]["centroidHz"] * 0.8
                and 0.90 <= fft_res["+24"]["speedRatio"] <= 1.12
                and 0.90 <= fft_res["-24"]["speedRatio"] <= 1.12
            ),
            "dragTomoriToTop": round(after_drag_up["tomori"], 3),
            "othersUnchanged": all(after_drag_up[k] == 0 for k in ["soyo", "taki", "mutsumi", "sakiko", "team"]),
            "centerSnapValue": after_snap,
            "p6FftAndSpeed": fft_res,
        }

        # 03: 关键抵消例（全队 +12、高松灯 -12，再正负反转）
        page.evaluate("() => window.__HARUHIKAGE_DEBUG__.setSliders({tomori:-12,soyo:0,taki:0,mutsumi:0,sakiko:0,team:12})")
        time.sleep(0.15)
        c_pos = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        page.evaluate("() => window.__HARUHIKAGE_DEBUG__.setSliders({tomori:12,soyo:0,taki:0,mutsumi:0,sakiko:0,team:-12})")
        time.sleep(0.15)
        c_neg = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        report["cases"]["03"] = {
            "pass": bool(
                c_pos["effectiveSemitones"]["tomori"] == 0
                and c_pos["expressions"]["tomori"] == "normal"
                and c_pos["blooms"]["tomori"] == 1
                and all(c_pos["effectiveSemitones"][k] == 12 and c_pos["expressions"][k] == "up3" and c_pos["blooms"][k] == 0 for k in ["soyo", "taki", "mutsumi", "sakiko"])
                and c_neg["effectiveSemitones"]["tomori"] == 0
                and c_neg["expressions"]["tomori"] == "normal"
                and c_neg["blooms"]["tomori"] == 1
                and all(c_neg["effectiveSemitones"][k] == -12 and c_neg["expressions"][k] == "down3" and c_neg["blooms"][k] == 0 for k in ["soyo", "taki", "mutsumi", "sakiko"])
            ),
            "posCase": {"eff": c_pos["effectiveSemitones"], "expr": c_pos["expressions"], "blooms": c_pos["blooms"]},
            "negCase": {"eff": c_neg["effectiveSemitones"], "expr": c_neg["expressions"], "blooms": c_neg["blooms"]},
        }

        # 04: 五位成员全部七档阈值 + 35 张图完整性校验
        test_vals = [
            (0, 0, "normal"),
            (0.99, 0, "normal"),
            (-0.99, 0, "normal"),
            (1, 0, "up1"),
            (-1, 0, "down1"),
            (5.99, 0, "up1"),
            (-5.99, 0, "down1"),
            (6, 0, "up2"),
            (-6, 0, "down2"),
            (11.99, 0, "up2"),
            (-11.99, 0, "down2"),
            (12, 0, "up3"),
            (-12, 0, "down3"),
            (12, 12, "up3"),
            (-12, -12, "down3"),
        ]
        members = ["tomori", "soyo", "taki", "mutsumi", "sakiko"]
        expr_mismatches = []
        loaded_images = set()
        for mid in members:
            for pv, gv, expected in test_vals:
                page.evaluate(f"() => window.__HARUHIKAGE_DEBUG__.setSliders({{tomori:0,soyo:0,taki:0,mutsumi:0,sakiko:0,{mid}:{pv},team:{gv}}})")
                time.sleep(0.03)
                info = page.evaluate(
                    f"""() => {{
                        const st = window.__HARUHIKAGE_DEBUG__.getState();
                        const img = document.querySelector('img[data-member="{mid}"]');
                        return {{
                            expr: st.expressions["{mid}"],
                            src: img ? img.getAttribute('src') : '',
                            complete: img ? img.complete : false,
                            natW: img ? img.naturalWidth : 0,
                        }};
                    }}"""
                )
                if info["expr"] != expected or not info["complete"] or info["natW"] <= 0:
                    expr_mismatches.append({"member": mid, "pv": pv, "gv": gv, "expected": expected, "got": info})
                else:
                    loaded_images.add(info["src"])
        # 恢复合理展示态方便后续步骤
        page.evaluate("() => window.__HARUHIKAGE_DEBUG__.setSliders({tomori:0,soyo:0,taki:0,mutsumi:0,sakiko:0,team:0})")
        report["cases"]["04"] = {
            "pass": len(expr_mismatches) == 0 and len(loaded_images) == 35,
            "uniqueLoadedAvatars": len(loaded_images),
            "mismatches": expr_mismatches,
        }

        # 05: 副歌 1、副歌 2、中段拖动、开头/末段同步与尾音定格不循环
        sync_samples = {}
        # 开头
        page.evaluate("() => window.__HARUHIKAGE_DEBUG__.seek(2.0)")
        time.sleep(0.9)
        sync_samples["intro_2s"] = page.evaluate("() => { const s = window.__HARUHIKAGE_DEBUG__.getState(); return {a:+s.audioTime.toFixed(3), m:+s.mvTime.toFixed(3), deltaMs:+(s.mvSyncDeltaSec*1000).toFixed(1), frame:s.mvHasFrame}; }")
        # 点击副歌 1 按钮
        page.click('[data-chorus-id="chorus1"]')
        time.sleep(0.9)
        sync_samples["chorus1"] = page.evaluate("() => { const s = window.__HARUHIKAGE_DEBUG__.getState(); return {a:+s.audioTime.toFixed(3), m:+s.mvTime.toFixed(3), deltaMs:+(s.mvSyncDeltaSec*1000).toFixed(1), frame:s.mvHasFrame}; }")
        # 点击副歌 2 按钮
        page.click('[data-chorus-id="chorus2"]')
        time.sleep(0.9)
        sync_samples["chorus2"] = page.evaluate("() => { const s = window.__HARUHIKAGE_DEBUG__.getState(); return {a:+s.audioTime.toFixed(3), m:+s.mvTime.toFixed(3), deltaMs:+(s.mvSyncDeltaSec*1000).toFixed(1), frame:s.mvHasFrame}; }")
        # 跳至末段 255.0s 验证视频定格与播至结尾停止不循环
        page.evaluate("() => window.__HARUHIKAGE_DEBUG__.seek(255.2)")
        time.sleep(1.3)
        tail_hold = page.evaluate("() => { const s = window.__HARUHIKAGE_DEBUG__.getState(); return {a:+s.audioTime.toFixed(3), m:+s.mvTime.toFixed(3), hold:s.mvHoldingLastFrame, playing:s.isPlaying}; }")
        time.sleep(1.8)
        after_end = page.evaluate("() => { const s = window.__HARUHIKAGE_DEBUG__.getState(); return {a:+s.audioTime.toFixed(3), playing:s.isPlaying, dur:+s.duration.toFixed(3)}; }")
        sync_ok = all(abs(sync_samples[k]["deltaMs"]) < 150 for k in ["intro_2s", "chorus1", "chorus2"])
        report["cases"]["05"] = {
            "pass": bool(
                sync_ok
                and 81.2 <= sync_samples["chorus1"]["a"] <= 84.5
                and 211.7 <= sync_samples["chorus2"]["a"] <= 215.0
                and tail_hold["hold"]
                and (not after_end["playing"])
                and after_end["a"] >= after_end["dur"] - 0.1
            ),
            "syncSamples": sync_samples,
            "tailHold": tail_hold,
            "afterEnd": after_end,
        }

        # 06: 01:20-01:25 拖动，01:35 点上一步回放 5 秒并按末值继续
        page.click(".play-btn")  # 结束后再播应从头开始并保留滑块
        time.sleep(0.5)
        page.evaluate("() => { window.__HARUHIKAGE_DEBUG__.setSliders({tomori:0,soyo:0,taki:0,mutsumi:0,sakiko:0,team:2}); window.__HARUHIKAGE_DEBUG__.seek(80.0); }")
        time.sleep(0.2)
        page.evaluate("""() => {
            const d = window.__HARUHIKAGE_DEBUG__;
            d.dispatchPointerGesture('down', 10, 'tomori', 0, 80.0);
            d.dispatchPointerGesture('move', 10, 'tomori', 6, 82.5);
            d.dispatchPointerGesture('up', 10, 'tomori', 12, 85.0);
            d.seek(95.0);
        }""")
        time.sleep(0.2)
        page.click(".undo-btn")
        time.sleep(0.15)
        r6_start = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        time.sleep(2.4)
        r6_mid = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        time.sleep(3.1)
        r6_end = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        report["cases"]["06"] = {
            "pass": bool(
                79.8 <= r6_start["audioTime"] <= 81.2
                and r6_start["isReplaying"]
                and 2.0 <= r6_mid["sliders"]["tomori"] <= 11.0
                and (not r6_end["isReplaying"])
                and abs(r6_end["sliders"]["tomori"] - 12) < 0.05
                and r6_end["isPlaying"]
                and r6_end["audioTime"] >= 85.0
            ),
            "startAudioTime": round(r6_start["audioTime"], 3),
            "midTomori": round(r6_mid["sliders"]["tomori"], 3),
            "midAudioTime": round(r6_mid["audioTime"], 3),
            "endTomori": round(r6_end["sliders"]["tomori"], 3),
            "endReplaying": r6_end["isReplaying"],
            "endPlaying": r6_end["isPlaying"],
            "endAudioTime": round(r6_end["audioTime"], 3),
        }

        # 07: 双指重叠（主唱 01:20-01:23 + 全队 01:22-01:25）
        page.evaluate("""() => {
            const d = window.__HARUHIKAGE_DEBUG__;
            d.setSliders({tomori:0,soyo:0,taki:0,mutsumi:0,sakiko:0,team:0});
            d.seek(80.0);
            d.dispatchPointerGesture('down', 101, 'tomori', 0, 80.0);
            d.dispatchPointerGesture('move', 101, 'tomori', 8, 82.0);
            d.dispatchPointerGesture('down', 102, 'team', 0, 82.0);
            d.dispatchPointerGesture('up', 101, 'tomori', 12, 83.0);
            d.dispatchPointerGesture('move', 102, 'team', -6, 84.0);
            d.dispatchPointerGesture('up', 102, 'team', -12, 85.0);
        }""")
        sum7 = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState().lastActionSummary")
        page.click(".undo-btn")
        time.sleep(0.8)
        r7_early = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState().sliders")
        time.sleep(2.7)  # ~83.5s：主唱已松手停在 12，全队正在下降
        r7_late = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        time.sleep(2.1)
        r7_end = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        report["cases"]["07"] = {
            "pass": bool(
                sum7["duration"] == 5.0
                and set(sum7["trackIds"]) == {"tomori", "team"}
                and abs(r7_early["team"]) < 0.05
                and r7_early["tomori"] > 0
                and abs(r7_late["sliders"]["tomori"] - 12) < 0.05
                and r7_late["sliders"]["team"] < -0.5
                and abs(r7_end["sliders"]["team"] - (-12)) < 0.05
                and not r7_end["isReplaying"]
            ),
            "summary": sum7,
            "early": {k: round(v, 2) for k, v in r7_early.items()},
            "late": {"tomori": round(r7_late["sliders"]["tomori"], 2), "team": round(r7_late["sliders"]["team"], 2), "tomoriExpr": r7_late["expressions"]["tomori"]},
            "end": {"tomori": round(r7_end["sliders"]["tomori"], 2), "team": round(r7_end["sliders"]["team"], 2)},
        }

        # 08: 回放至 01:22 改拖另一轨（若叶睦），01:24 松手，再点上一步只回放新录 2 秒
        page.evaluate("""() => {
            const d = window.__HARUHIKAGE_DEBUG__;
            d.setSliders({tomori:0,soyo:0,taki:0,mutsumi:0,sakiko:0,team:0});
            d.dispatchPointerGesture('down', 201, 'tomori', 0, 80.0);
            d.dispatchPointerGesture('up', 201, 'tomori', 10, 85.0);
        }""")
        page.click(".undo-btn")
        time.sleep(2.0)  # ~82s
        page.evaluate("""() => {
            const d = window.__HARUHIKAGE_DEBUG__;
            d.dispatchPointerGesture('down', 202, 'mutsumi', 0, 82.0);
            d.dispatchPointerGesture('move', 202, 'mutsumi', -4, 83.0);
            d.dispatchPointerGesture('up', 202, 'mutsumi', -8, 84.0);
        }""")
        sum8 = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        page.click(".undo-btn")
        time.sleep(0.15)
        r8_start = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState().audioTime")
        report["cases"]["08"] = {
            "pass": bool(
                not sum8["isReplaying"]
                and sum8["isPlaying"]
                and abs(sum8["lastActionSummary"]["duration"] - 2.0) < 0.05
                and sum8["lastActionSummary"]["trackIds"] == ["mutsumi"]
                and 81.8 <= r8_start <= 83.2
            ),
            "afterTakeover": sum8["lastActionSummary"],
            "replayStartedAt": round(r8_start, 3),
            "stillPlaying": sum8["isPlaying"],
        }

        # 09: 电脑端截图 + 手机竖屏模拟 + 手机横屏模拟 + 边缘拖放无误滚动
        page.evaluate("() => { const d = window.__HARUHIKAGE_DEBUG__; d.pause(); d.seek(71.2); d.setSliders({tomori:6,soyo:-3,taki:0,mutsumi:4,sakiko:-6,team:2}); }")
        time.sleep(0.6)
        desktop_overflow = page.evaluate("() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight })")
        page.screenshot(path=str(OUT_DIR / "截图-电脑端.png"), full_page=False)

        # 切换到手机竖屏模拟 (390 x 844) 并确认状态保留
        page.set_viewport_size({"width": 390, "height": 844})
        time.sleep(0.5)
        port_state = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        port_overflow = page.evaluate("() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight })")
        # 拖到屏幕底部外松手验证不卡死且值钳位为 -12
        tb = page.locator('[data-slider-id="soyo"] .vertical-track').bounding_box()
        page.mouse.move(tb["x"] + tb["width"] / 2, tb["y"] + tb["height"] / 2)
        page.mouse.down()
        page.mouse.move(tb["x"] + tb["width"] / 2, tb["y"] + tb["height"] + 60, steps=6)
        page.mouse.up()
        soyo_edge = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState().sliders.soyo")
        # 还原 -3 截图保持视觉清晰
        page.evaluate("() => window.__HARUHIKAGE_DEBUG__.setSliders({soyo:-3})")
        time.sleep(0.25)
        page.screenshot(path=str(OUT_DIR / "截图-手机竖屏.png"), full_page=False)

        # 切换到手机横屏模拟 (844 x 390)
        page.set_viewport_size({"width": 844, "height": 390})
        time.sleep(0.5)
        land_state = page.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        land_overflow = page.evaluate("() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight })")
        page.screenshot(path=str(OUT_DIR / "截图-手机横屏.png"), full_page=False)

        report["cases"]["09"] = {
            "pass": bool(
                desktop_overflow["sw"] <= desktop_overflow["cw"]
                and desktop_overflow["sh"] <= desktop_overflow["ch"]
                and port_overflow["sw"] <= port_overflow["cw"]
                and land_overflow["sw"] <= land_overflow["cw"]
                and abs(port_state["sliders"]["tomori"] - 6) < 0.01
                and abs(land_state["sliders"]["team"] - 2) < 0.01
                and soyo_edge == -12
            ),
            "desktopOverflow": desktop_overflow,
            "portraitOverflow": port_overflow,
            "landscapeOverflow": land_overflow,
            "soyoEdgeClamp": soyo_edge,
            "preservedAcrossRotate": {
                "portraitTomori": port_state["sliders"]["tomori"],
                "landscapeTeam": land_state["sliders"]["team"],
                "landscapeAudioTime": round(land_state["audioTime"], 2),
            },
            "note": "此为桌面 Chromium 视口模拟测试；真实物理手机触控与内存峰值未验证",
        }
        ctx.close()

        # 10: 快速来回拖动与加载失败重试（独立干净上下文）
        ctx10 = browser.new_context(viewport={"width": 1280, "height": 720})
        p10 = ctx10.new_page()
        p10.goto(URL + "?simulateFail=p6", wait_until="domcontentloaded")
        time.sleep(0.5)
        p10.click(".play-btn")
        time.sleep(1.5)
        fail_alert = p10.locator(".load-overlay.is-error").is_visible()
        fail_text = p10.locator(".load-sub").inner_text() if fail_alert else ""
        # 点击重试
        p10.click(".retry-btn")
        recovered = wait_for_ready(p10, 60)
        time.sleep(0.8)
        # 快速反复拖动进度与滑块压力测试（5 秒内高频操作）
        t0 = time.time()
        for idx in range(10):
            target = 20 + (idx % 5) * 35
            pv = -12 + (idx % 7) * 4
            p10.evaluate(f"() => {{ const d = window.__HARUHIKAGE_DEBUG__; d.seek({target}); d.setSliders({{tomori:{pv}, team:{-pv/2}}}); }}")
            time.sleep(0.12)
        time.sleep(1.2)
        st10_a = p10.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        time.sleep(2.0)
        st10_b = p10.evaluate("() => window.__HARUHIKAGE_DEBUG__.getState()")
        drift10 = abs((st10_b["audioTime"] - st10_a["audioTime"]) - 2.0)
        report["cases"]["10"] = {
            "pass": bool(fail_alert and recovered and st10_b["isPlaying"] and drift10 < 0.25 and abs(st10_b["mvSyncDeltaSec"]) < 0.15),
            "failureOverlayShown": fail_alert,
            "failureText": fail_text,
            "recoveredAfterRetry": recovered,
            "rapidSeekClockDrift2s": round(drift10, 3),
            "mvSyncDeltaAfterStressMs": round(st10_b["mvSyncDeltaSec"] * 1000, 1),
        }
        ctx10.close()
        browser.close()

    out_json = OUT_DIR / "e2e_results.json"
    out_json.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    print(f"\nSaved E2E report to {out_json}")


if __name__ == "__main__":
    if "--smoke" in sys.argv:
        run_audio_only_smoke()
    else:
        run_full_acceptance()
