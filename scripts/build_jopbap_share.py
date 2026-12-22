#!/usr/bin/env python3
"""조팝AI 공유용(모자이크) 버전 만들기.

원본 jopbap/index.html 을 고친 뒤 다시 돌리면 jopbap/share/ 가 새로 만들어진다.
  python3 scripts/build_jopbap_share.py
화면에서만 흐리는 방식이 아니라 글자는 바꾸고 그림 · 영상은 가린 파일을 따로 만든다.
share/index.html 은 직접 고치지 않는다.
"""
import re
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent / "jopbap"
OUT = ROOT / "share"
A = OUT / "assets"
A.mkdir(parents=True, exist_ok=True)

# 글자: (원본, 공유용). 원본에서 못 찾으면 멈춘다.
TEXT = [
    ("신한은행 Tech혁신Unit 개발 AX Cell 김지원프로", "김지원"),
    ("룰루랄라에서 연성소 남아있는 거 찾기", "사내 예약 사이트에서 빈자리 찾기"),
    ("룰루랄라 들어가서 연성소 남아있는 거 있는지 찾아봐", "사내 예약 사이트 들어가서 빈자리 있는지 찾아봐"),
    ("신한에듀 수강", "사내 교육 수강"),
    ("신한에듀 들어가서", "사내 교육 사이트 들어가서"),
    ("은행 입장에서 볼 대목", "눈여겨볼 대목"),
    ("택가이 데스크탑", "사내 AI 데스크탑"),
    ("택가이 데스크톱", "사내 AI 데스크톱"),
    ("택가이코드", "사내 코딩 도구"),
]
# 그림: 이름 -> (새 이름, 가릴 네모들). None 이면 전체 모자이크. 네모는 가로 1000 기준 좌표.
IMAGES = {
    "assets/tgc_desktop.png": ("inhouse-desktop.jpg", None),
    "assets/tgc_cli.png": ("inhouse-cli.jpg", None),
    "assets/tgc_vscode.png": ("inhouse-editor.jpg", None),
    "assets/claude_terminal.png": ("claude-terminal.jpg", [(170, 70, 415, 100), (40, 203, 445, 232)]),
    "assets/openclaw_tui.png": ("openclaw-tui.jpg", [(270, 248, 500, 282), (290, 330, 632, 362)]),
    "assets/openclaw_webui.png": ("openclaw-webui.jpg", [(6, 138, 106, 160), (298, 205, 398, 227)]),
    "posters/claude-remotion.jpg": ("claude-remotion.jpg", [(790, 520, 980, 552)]),
    "posters/claude-hyperframes.jpg": ("claude-hyperframes.jpg", [(790, 520, 980, 552)]),
}
VIDEOS = ["claude-remotion", "claude-hyperframes"]  # 오른쪽 아래 부서명
BANNED = re.compile(r"신한|shinhan|택가이|techai|tgc_|혁신unit|ax cell|룰루랄라|연성소|/sbti\d", re.I)


def mosaic(im, cells):
    small = im.filter(ImageFilter.GaussianBlur(im.width / cells / 2)).resize(
        (cells, max(1, round(cells * im.height / im.width))), Image.BOX)
    return small.resize(im.size, Image.NEAREST)


s = (ROOT / "index.html").read_text()
for old, new in TEXT:
    if old not in s:
        sys.exit(f"원본에서 못 찾음: {old}")
    s = s.replace(old, new)

for src, (name, boxes) in IMAGES.items():
    im = Image.open(ROOT / src).convert("RGB")
    if im.width > 1920:
        im = im.resize((1920, round(1920 * im.height / im.width)), Image.LANCZOS)
    if boxes is None:
        im = mosaic(im, 40)
    else:
        k = im.width / 1000
        for b in boxes:
            box = tuple(round(v * k) for v in b)
            part = im.crop(box)
            im.paste(mosaic(part, max(3, round((b[2] - b[0]) / 16))), box)
    im.save(A / name, quality=88)
    if f"/jopbap/{src}" not in s:
        sys.exit(f"원본에서 못 찾음: {src}")
    s = s.replace(f"/jopbap/{src}", f"/jopbap/share/assets/{name}")
    s = s.replace(f'data-photo-input="{Path(src).name}"', f'data-photo-input="{name}"')

for v in VIDEOS:
    dst = A / f"{v}.mp4"
    src = ROOT / "media" / f"{v}.mp4"
    if not dst.exists() or dst.stat().st_mtime < src.stat().st_mtime:
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(src), "-filter_complex",
                        "[0:v]crop=380:64:1510:996,scale=12:2:flags=area,scale=380:64:flags=neighbor[m];[0:v][m]overlay=1510:996",
                        "-c:v", "libx264", "-crf", "23", "-preset", "fast", "-pix_fmt", "yuv420p",
                        "-c:a", "copy", "-movflags", "+faststart", str(dst)], check=True)
    s = s.replace(f"/jopbap/media/{v}.mp4", f"/jopbap/share/assets/{v}.mp4")

# 사내 내용이 있는 옛 덱(SBTI 1~3) 링크, 원본 링크, 공유용 버튼은 뺀다
s = re.sub(r'<a [^>]*href="[^"]*/sbti\d"[^>]*>.*?</a>', "", s)
s = re.sub(r'<a id="share-mode".*?</a>', "", s)
s = re.sub(r"  document\.getElementById\('share-mode'\).*\n", "", s)
s = re.sub(r'<p><a href="발표_원문_기준본\.txt".*?</p>', "", s)
s = s.replace("<head>", '<head><meta name="robots" content="noindex">', 1)

left = sorted({m.group(0) for m in BANNED.finditer(s)})
if left:
    sys.exit(f"아직 남은 말: {left}")
(OUT / "index.html").write_text(s)
print("만듦:", OUT / "index.html", f"({s.count('class=' + chr(34) + 'slide ')}장)")
