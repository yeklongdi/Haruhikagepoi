"""
处理 35 张 Q 版角色头像素材：
1. 读取 scratch/avatars_raw/<member>_<expr>.png
2. 对每个角色，计算 normal 基准的非白主体包围盒和中心，统一按该基准对齐其余 6 档表情，避免切图跳动
3. 输出 512x512 RGBA 正圆高清源图（圈内纯白底、圈外透明、抗锯齿成员色外圈）至 春日影变阻器设计+设定/正式头像素材/
4. 输出 192x192 Web 运行时 PNG 至 web/public/assets/avatars/<member>/<expr>.png
5. 生成 5 行 x 7 列「角色表情总览-5x7.png」（含中文表头与 36px 小滑钮尺寸预览列）
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

SCRIPT_DIR = Path(__file__).resolve().parent
WEB_ROOT = SCRIPT_DIR.parent
PROJECT_ROOT = WEB_ROOT.parent.parent
DESIGN_OUT = PROJECT_ROOT / "春日影变阻器设计+设定" / "正式头像素材"
WEB_OUT = WEB_ROOT / "public" / "assets" / "avatars"

RAW_DIR = Path(
    r"C:\Users\keefe\.gemini\antigravity\brain\90be5d4d-51de-48bd-b4c0-1b8a87e783c9\scratch\avatars_raw"
)

MEMBERS = [
    ("tomori", "高松灯 · 人声", "#307899"),
    ("soyo", "长崎爽世 · 贝斯", "#946423"),
    ("taki", "椎名立希 · 鼓", "#AE517C"),
    ("mutsumi", "若叶睦 · 吉他", "#377C6D"),
    ("sakiko", "丰川祥子 · 键盘", "#57599C"),
]

EXPRS = [
    ("down3", "降三档\n(≤ -12)"),
    ("down2", "降二档\n(-12 ~ -6)"),
    ("down1", "降一档\n(-6 ~ -1)"),
    ("normal", "正常\n(|s| < 1)"),
    ("up1", "升一档\n(1 ~ 6)"),
    ("up2", "升二档\n(6 ~ 12)"),
    ("up3", "升三档\n(≥ +12)"),
]


def hex_to_rgba(h: str, a: int = 255) -> tuple[int, int, int, int]:
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        r"C:\Windows\Fonts\msyhbd.ttc" if bold else r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\simhei.ttf",
        r"C:\Windows\Fonts\NotoSansSC-Regular.otf",
    ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                continue
    return ImageFont.load_default()


def to_rgb_on_white(im: Image.Image) -> Image.Image:
    """兼容透明底 RGBA/LA/带透明通道的 P 图，统一合成到纯白底再转 RGB"""
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        rgba = im.convert("RGBA")
        bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        return Image.alpha_composite(bg, rgba).convert("RGB")
    return im.convert("RGB")


def find_head_bbox(im: Image.Image, white_thresh: int = 242) -> tuple[int, int, int, int]:
    """寻找非纯白像素包围盒，忽略边缘极小噪点"""
    rgb = to_rgb_on_white(im)
    w, h = rgb.size
    px = rgb.load()
    min_x, min_y, max_x, max_y = w, h, 0, 0
    # 逐行统计非白像素数
    row_counts = [0] * h
    col_counts = [0] * w
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            if r < white_thresh or g < white_thresh or b < white_thresh:
                row_counts[y] += 1
                col_counts[x] += 1

    min_pixels = max(4, int(w * 0.008))
    ys = [y for y, c in enumerate(row_counts) if c >= min_pixels]
    xs = [x for x, c in enumerate(col_counts) if c >= min_pixels]
    if not xs or not ys:
        return (int(w * 0.1), int(h * 0.1), int(w * 0.9), int(h * 0.9))
    min_x, max_x = xs[0], xs[-1]
    min_y, max_y = ys[0], ys[-1]
    return (min_x, min_y, max_x, max_y)


def make_circular_avatar(
    src_path: Path,
    ref_bbox: tuple[int, int, int, int],
    ref_size: tuple[int, int],
    ring_hex: str,
    size: int = 512,
    use_own_bbox: bool = False,
) -> Image.Image:
    im = to_rgb_on_white(Image.open(src_path))
    if im.size != ref_size:
        im = im.resize(ref_size, Image.Resampling.LANCZOS)
    # 以高分辨率 2x 超采样绘制抗锯齿正圆与外圈
    hi = size * 2
    canvas = Image.new("RGBA", (hi, hi), (255, 255, 255, 255))

    bx0, by0, bx1, by1 = find_head_bbox(im) if use_own_bbox else ref_bbox
    bw = max(1, bx1 - bx0)
    bh = max(1, by1 - by0)
    cx = (bx0 + bx1) / 2.0
    cy = (by0 + by1) / 2.0

    # 让头部最大边占据圆形内部约 79%，并略微下移 1.5% 给顶部留呼吸感
    target_span = hi * 0.79
    scale = target_span / max(bw, bh)
    new_w = max(1, round(im.width * scale))
    new_h = max(1, round(im.height * scale))
    resized = im.resize((new_w, new_h), Image.Resampling.LANCZOS)

    paste_x = round(hi / 2.0 - cx * scale)
    paste_y = round(hi * 0.505 - cy * scale)
    canvas.paste(resized, (paste_x, paste_y))

    # 圆形透明蒙版
    pad = round(hi * 0.015)
    mask = Image.new("L", (hi, hi), 0)
    mdraw = ImageDraw.Draw(mask)
    mdraw.ellipse((pad, pad, hi - pad, hi - pad), fill=255)

    out = Image.new("RGBA", (hi, hi), (0, 0, 0, 0))
    out.paste(canvas, (0, 0), mask)

    # 绘制抗锯齿专属色外圈（参考对照图：清晰但不过粗，内留细白边）
    ring_w = round(hi * 0.036)
    rdraw = ImageDraw.Draw(out)
    rdraw.ellipse(
        (pad + ring_w // 2, pad + ring_w // 2, hi - pad - ring_w // 2, hi - pad - ring_w // 2),
        outline=hex_to_rgba(ring_hex),
        width=ring_w,
    )

    return out.resize((size, size), Image.Resampling.LANCZOS)


def process_single_member(member_id: str, label: str, color_hex: str) -> list[Image.Image] | None:
    normal_path = RAW_DIR / f"{member_id}_normal.png"
    if not normal_path.exists():
        print(f"[跳过] 未找到 {normal_path}")
        return None

    normal_im = to_rgb_on_white(Image.open(normal_path))
    ref_bbox = find_head_bbox(normal_im)
    print(f"[{member_id}] normal ref_bbox = {ref_bbox} (img={normal_im.size})")

    DESIGN_OUT.mkdir(parents=True, exist_ok=True)
    member_web_dir = WEB_OUT / member_id
    member_web_dir.mkdir(parents=True, exist_ok=True)

    results: list[Image.Image] = []
    for expr_key, _ in EXPRS:
        src = RAW_DIR / f"{member_id}_{expr_key}.png"
        if not src.exists():
            print(f"  [缺少] {src}")
            results.append(Image.new("RGBA", (512, 512), (245, 232, 238, 255)))
            continue
        # 先统一到 normal 尺寸再比较偏移，兼容 1024 与 1254 等混合源图
        src_im = to_rgb_on_white(Image.open(src))
        if src_im.size != normal_im.size:
            src_im = src_im.resize(normal_im.size, Image.Resampling.LANCZOS)
        own_bbox = find_head_bbox(src_im)
        own_cx = (own_bbox[0] + own_bbox[2]) / 2
        ref_cx = (ref_bbox[0] + ref_bbox[2]) / 2
        own_cy = (own_bbox[1] + own_bbox[3]) / 2
        ref_cy = (ref_bbox[1] + ref_bbox[3]) / 2
        drift = max(abs(own_cx - ref_cx), abs(own_cy - ref_cy)) / normal_im.width
        scale_drift = max(
            abs((own_bbox[2] - own_bbox[0]) - (ref_bbox[2] - ref_bbox[0])) / max(1, ref_bbox[2] - ref_bbox[0]),
            abs((own_bbox[3] - own_bbox[1]) - (ref_bbox[3] - ref_bbox[1])) / max(1, ref_bbox[3] - ref_bbox[1]),
        )
        # 飞溅汗滴/泪珠会让包围盒略宽（5%~8%），只要中心偏移小就锁定 normal 框避免头像忽大忽小
        use_own = drift > 0.045 or scale_drift > 0.10
        if use_own:
            print(f"  [对齐修正] {member_id}_{expr_key}: 偏移={drift:.3f} 缩放差={scale_drift:.3f}，采用自身框对齐")

        avatar_512 = make_circular_avatar(src, ref_bbox, normal_im.size, color_hex, size=512, use_own_bbox=use_own)
        avatar_512.save(DESIGN_OUT / f"{member_id}_{expr_key}.png", "PNG")

        avatar_192 = avatar_512.resize((192, 192), Image.Resampling.LANCZOS)
        avatar_192.save(member_web_dir / f"{expr_key}.png", "PNG")
        results.append(avatar_512)

    return results


def build_overview(rows_data: list[tuple[str, str, str, list[Image.Image]]], out_path: Path) -> None:
    cell = 180
    gap = 14
    header_h = 84
    label_w = 210
    preview_w = 180
    title_h = 86

    total_w = label_w + len(EXPRS) * (cell + gap) + preview_w + 48
    total_h = title_h + header_h + len(rows_data) * (cell + gap) + 40

    sheet = Image.new("RGBA", (total_w, total_h), (255, 250, 248, 255))
    draw = ImageDraw.Draw(sheet)

    font_title = load_font(34, bold=True)
    font_sub = load_font(18)
    font_hdr = load_font(19, bold=True)
    font_hdr_sm = load_font(14)
    font_row = load_font(22, bold=True)
    font_row_sub = load_font(15)

    draw.text((34, 24), "春日影滑动变阻器 · 五位成员七档表情总览（共 35 张）", fill=(74, 52, 64, 255), font=font_title)

    # 表头粉底条
    draw.rounded_rectangle((24, title_h, total_w - 24, title_h + header_h - 10), radius=14, fill=(252, 236, 241, 255))
    draw.text((48, title_h + 24), "成员 / 乐器色", fill=(104, 72, 86, 255), font=font_hdr)

    for j, (_, expr_label) in enumerate(EXPRS):
        lines = expr_label.split("\n")
        cx = label_w + j * (cell + gap) + cell // 2
        tw0 = draw.textlength(lines[0], font=font_hdr)
        draw.text((cx - tw0 / 2, title_h + 14), lines[0], fill=(74, 52, 64, 255), font=font_hdr)
        tw1 = draw.textlength(lines[1], font=font_hdr_sm)
        draw.text((cx - tw1 / 2, title_h + 42), lines[1], fill=(138, 111, 123, 255), font=font_hdr_sm)

    px0 = label_w + len(EXPRS) * (cell + gap) + 12
    pt = "36 px 滑钮预览"
    ptw = draw.textlength(pt, font=font_hdr)
    draw.text((px0 + preview_w // 2 - ptw / 2, title_h + 24), pt, fill=(104, 72, 86, 255), font=font_hdr)

    for i, (_mid, label, color_hex, imgs) in enumerate(rows_data):
        ry = title_h + header_h + i * (cell + gap)
        if i > 0:
            draw.line((28, ry - gap // 2, total_w - 28, ry - gap // 2), fill=(240, 227, 232, 255), width=2)

        parts = label.split(" · ")
        draw.text((44, ry + 56), parts[0], fill=hex_to_rgba(color_hex), font=font_row)
        draw.text((44, ry + 90), f"{parts[1]}  {color_hex}", fill=(138, 111, 123, 255), font=font_row_sub)

        for j, im512 in enumerate(imgs):
            thumb = im512.resize((cell - 10, cell - 10), Image.Resampling.LANCZOS)
            tx = label_w + j * (cell + gap) + 5
            ty = ry + 5
            sheet.alpha_composite(thumb, (tx, ty))

        # 36px 小滑钮预览（降二、正常、升二）
        pcenter_x = px0 + preview_w // 2
        track_top = ry + 24
        track_bot = ry + cell - 24
        offsets = [-52, 0, 52]
        pick_indices = [1, 3, 5]  # down2, normal, up2
        ys = [track_bot - 16, (track_top + track_bot) // 2, track_top + 16]
        for ox, idx, py in zip(offsets, pick_indices, ys):
            tx = pcenter_x + ox
            draw.rounded_rectangle((tx - 3, track_top, tx + 3, track_bot), radius=3, fill=(234, 221, 226, 255))
            sm = imgs[idx].resize((36, 36), Image.Resampling.LANCZOS)
            sheet.alpha_composite(sm, (tx - 18, py - 18))

    sheet.convert("RGB").save(out_path, "PNG")
    print(f"[总览图已生成] {out_path} ({sheet.size})")


def build_single_strip(member_id: str, label: str, color_hex: str, imgs: list[Image.Image], out_path: Path) -> None:
    build_overview([(member_id, label, color_hex, imgs)], out_path)


def main() -> None:
    only_member = sys.argv[1] if len(sys.argv) > 1 else None
    if only_member:
        for mid, label, color_hex in MEMBERS:
            if mid == only_member:
                imgs = process_single_member(mid, label, color_hex)
                if imgs:
                    strip_path = RAW_DIR / f"preview_{mid}_1x7.png"
                    build_single_strip(mid, label, color_hex, imgs, strip_path)
                return
        print(f"未知成员: {only_member}")
        return

    rows: list[tuple[str, str, str, list[Image.Image]]] = []
    for mid, label, color_hex in MEMBERS:
        imgs = process_single_member(mid, label, color_hex)
        if imgs:
            rows.append((mid, label, color_hex, imgs))

    if len(rows) == 5:
        build_overview(rows, DESIGN_OUT / "角色表情总览-5x7.png")
    else:
        print(f"当前已处理 {len(rows)}/5 位成员，暂不生成最终 5x7 总览")


if __name__ == "__main__":
    main()
