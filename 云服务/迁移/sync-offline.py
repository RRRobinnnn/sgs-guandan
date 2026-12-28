"""Keep the standalone file's validators, scores and CSP in sync with the shipped app."""
from base64 import b64encode
from hashlib import sha256
from pathlib import Path
import argparse
import re

ROOT = Path(__file__).resolve().parents[2]
HTML = Path(__file__).with_name("离线核账.html")


def build(page):
    engine = (ROOT / "联机引擎/engine.mjs").read_text()
    validator = (ROOT / "云服务/snapshot.mjs").read_text().split("async function clubSnapshot")[0]
    scoring = (ROOT / "服务/static/unified-score.js").read_text()
    markers = [
        ("const hex =", "const sha ="), ("const object =", "const MAX_BODY"),
        ("class Refusal", "function reply"), ("function canonical(", "function matches("),
        ("function unsafeLabel", "function team("), ("function verifyRoster", "function position"),
        ("function calendar", "function current("), ("function unifiedSeats(", "function changeUnified("),
    ]
    blocks = [engine[engine.index(a):engine.index(b, engine.index(a))] for a, b in markers]
    chunks = "\n".join([*blocks, validator, scoring])
    if "</script" in chunks.lower():
        raise ValueError("内嵌源码中不能出现结束标签。")
    page = page[:page.index("const hex =")] + chunks + "\n" + page[page.index("// Read only."):]
    for tag in ("style", "script"):
        data = page.split(f"<{tag}>")[1].split(f"</{tag}>")[0]
        signature = b64encode(sha256(data.encode()).digest()).decode()
        page, n = re.subn(tag + r"-src 'sha256-[^']+'", f"{tag}-src 'sha256-{signature}'", page)
        if n != 1:
            raise ValueError("离线页安全策略不完整。")
    return page


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="更新离线核账页面中的规则及摘要")
    args = parser.parse_args()
    page = HTML.read_text()
    expected = build(page)
    if page != expected:
        if not args.write:
            raise SystemExit("离线验证规则已过期，请检查变更并使用 --write 同步。")
        HTML.write_text(expected)
