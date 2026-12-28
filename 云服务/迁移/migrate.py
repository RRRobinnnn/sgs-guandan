"""Generate an isolated Workers project. There is deliberately no remote command."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import uuid


ROOT = Path(__file__).resolve().parents[2]
OLD = "https://sgs-guandan-league.vastolive25.chatgpt.site"
DOWNLOAD = "https://github.com/RRRobinnnn/sgs-guandan/releases/latest"
FEED = DOWNLOAD.removesuffix("/latest")
PUBLIC = {
    "": "package.json",
    "更新": "public-key.txt",
    "服务": "local.py server.py archives.py league.py workbook.py unified.py",
    "联机引擎": "engine.mjs schema.sql",
    "云服务": "package-site.mjs snapshot.mjs archived.mjs advisor.mjs advisor.sql worker.mjs cutaway.web.mp4",
    "启动器": ("main.swift Board.swift LocalService.swift AI.swift CredentialStore.swift "
            "UpdateCore.swift UpdateTransfer.swift Updates.swift InstallUpdate.swift "
            "Analysis.swift ServiceCheck.swift icon.swift build.sh package.py runtime.py dmg.sh"),
    "Windows": "build.py dashboard.py panel.py smoke.py updater.py sgs.ico launcher.c test-windows.ps1",
}
PRIVATE = re.compile(rb"SGS-OWNER-[A-Za-z0-9_-]{20,}|sgs[ev]-[a-f0-9]{32}|sk[-_][A-Za-z0-9_-]{20,}|"
                     rb"gh[pousr]_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{20,}|/Users/[^/\[\r\n]+/|"
                     rb"-----BEGIN [A-Z ]*PRIVATE KEY-----|#(?:join|admin|table)=[A-Za-z0-9_-]{16,}|"
                     rb"[A-Za-z]:\\Users\\[^\\\r\n]+\\")


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def save(path, contents, executable=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    data = contents.encode() if isinstance(contents, str) else contents
    with path.open("xb") as f:
        f.write(data)
        os.fchmod(f.fileno(), 0o700 if executable else 0o600)


def substitute(data, old, new):
    require(old in data, "源码格式有变化，无法安全替换站点或凭证位置。")
    return data.replace(old, new)


def copy_public(root, dest, origin, tag, env):
    # Never walk the original directory. In particular, no old deployment or D1 state.
    def copy(folder, name):
        src = root / folder / name
        require(src.resolve() == src and src.is_file(), "缺少普通源码或资源文件 " + name)
        data = src.read_bytes()
        require(not PRIVATE.search(data), "源码中存在疑似私人配置，请核查 " + name)
        if name in ("cloud.js", "live.js", "Board.swift", "server.py", "smoke.py"):
            text = data.decode()
            if name != "live.js":
                text = substitute(text, OLD, origin)
            if name == "Board.swift":
                text = substitute(text, 'openat(app, "Online",', 'openat(app, "Online-' + tag + '",')
                text = substitute(text, DOWNLOAD, origin)
            if name == "cloud.js":
                for key in ("sgs/online-session/1", "sgs/online-pending/1", "sgs/signer"):
                    text = substitute(text, key, key + "/" + tag)
                text = substitute(text, '<a class="clubGet" href="' + DOWNLOAD +
                                  '" target="_blank" rel="noopener noreferrer">下载桌面版</a>',
                                  "<span>社团联赛</span>")
            if name == "live.js":
                text = substitute(text, DOWNLOAD, origin)
                text = text.replace("扫码下载积分板", "扫码进入联赛").replace("下载公开版本", "打开联赛首页")
            data = text.encode()
        # An independently hosted league must not auto-install a build that switches
        # its desktop back to the original league. Only modify the generated copy.
        if name in ("UpdateCore.swift", "updater.py"):
            data = substitute(data, FEED.encode(), b"https://disabled.invalid/releases")
        if name == "main.swift":
            data = substitute(data, b"updates.start()", b"// Manual distribution for this independent league.")
            data = substitute(data, b"updates.addMenuItems(to: app)", b"")
        if name == "panel.py":
            text = substitute(data.decode(), "启动时检查更新", "由社团分发更新")
            text = substitute(text, "refresh(False)", "enable(check, 0)")
            text = substitute(text, "refresh(True)", "return 0")
            data = text.encode()
        require(OLD.encode() not in data and FEED.encode() not in data, "存在未迁移的旧站点链接 " + name)
        save(dest / folder / name, data, name.endswith(".sh"))

    for folder, names in PUBLIC.items():
        for name in names.split():
            copy(folder, name)
    files = subprocess.check_output([
        sys.executable, "-I", "-B", "-c",
        'import sys;sys.path.insert(0,".");import server;print(*sorted(server.FILES),sep=chr(10))'
    ], cwd=dest / "服务", env=env, text=True).splitlines()
    require({"index.html", "cloud.js", "live.js", "cutaway.mp4", "unified.js", "unified-score.js",
             "unified.css"} <= set(files), "客户端资源不完整。")
    for name in files:
        require(re.fullmatch(r"[a-zA-Z0-9_-]+\.(js|html|css|svg|jpg|png|webp)|NOTICE\.txt|cutaway\.mp4", name),
                "静态资源清单含未批准的路径或类型。")
        copy("服务/static", name)
    return files


def assets(site, files):
    # Externalize embedded media only. Keep the common Worker in charge of MIME, CSP and Range.
    path = site / "worker/index.js"
    before, sep, rest = path.read_text().partition("\nconst files=")
    require(sep and rest.startswith("{"), "打包器未生成站点资源清单。")
    items, end = json.JSONDecoder().raw_decode(rest)
    require(set(items) <= set(files), "站点包含未授权资源。")
    count = 0
    for name, (mime, payload, encoded) in items.items():
        if encoded:
            require(mime in {"image/webp", "video/mp4"}, "发现未知媒体格式。")
            save(site / "public" / name, base64.b64decode(payload, validate=True))
            items[name] = [mime, name, 1]
            count += 1
    after = substitute(
        rest[end:],
        "const data=encoded?(Uint8Array.fromBase64?Uint8Array.fromBase64(body):Uint8Array.from(atob(body),c=>c.charCodeAt(0))):body;",
        """const asset=encoded?await env.ASSETS.fetch(new URL('/'+body,url.origin).href):null;
   if(encoded && asset.status!==200)return new Response('Missing resource',{status:404});
   const data=encoded?new Uint8Array(await asset.arrayBuffer()):body;""")
    worker = before + sep + json.dumps(items, ensure_ascii=False, separators=(",", ":")) + after
    require("connect-src 'self'" in worker and OLD not in worker and not PRIVATE.search(worker.encode()),
            "网页安全策略或资源检查失败。")
    path.write_text(worker)
    return count


def build(args):
    root, tools = args.source.resolve(strict=True), args.tools.resolve(strict=True)
    wrangler = tools / "node_modules/.bin/wrangler"
    for name, version in [("wrangler", "4.177.0"), ("sharp", "0.34.5")]:
        manifest = tools / "node_modules" / name / "package.json"
        require(manifest.is_file() and json.loads(manifest.read_bytes())["version"] == version,
                "请按说明在独立工具目录安装 " + name + "@" + version + "。")
    if args.stage:
        require(args.origin and args.database_id and args.private_parent,
                "准备上线副本需提供 --origin、--database-id 和 --private-parent。")
        origin, dbid = args.origin, str(uuid.UUID(args.database_id))
        require(uuid.UUID(dbid).int != 0, "请提供新建 D1 的 UUID。")
        parent = args.private_parent.resolve(strict=True)
    else:
        require(not any([args.origin, args.database_id, args.private_parent]), "本机演练无需指定线上参数。")
        parent = Path("/tmp").resolve()
        origin, dbid = "https://sgs-local.migration.invalid", str(uuid.uuid4())
    require(parent.is_dir() and not any(p == root or (p / ".git").exists() for p in [parent, *parent.parents]),
            "请把副本放在项目和 Git 仓库之外的独立目录。")
    name = origin.split(".")[0].removeprefix("https://")
    label = "[a-z][a-z0-9-]{0,45}[a-z0-9]"
    if args.stage:
        require(re.fullmatch(r"https://" + label + r"\." + label + r"\.workers\.dev", origin),
                "请使用 https://站点名.账号子域名.workers.dev 格式，字母小写，末尾不加斜杠。")
    tag = hashlib.sha256(origin.encode()).hexdigest()[:12]
    work = Path(subprocess.check_output(["mktemp", "-d", str(parent / "sgs-migrate.XXXXXXXX")],
                                        text=True).strip())
    print("独立目录", work, flush=True)
    save(work / ".gitignore", "*\n")
    src, site = work / "source", work / "site"
    env = {k: os.environ[k] for k in ("HOME", "PATH", "home", "CODEX_HOME") if k in os.environ}
    env.update(CI="1", NO_COLOR="1", WRANGLER_SEND_METRICS="false", WRANGLER_NO_SKILLS_UPDATE_PROMPTS="true",
               XDG_CONFIG_HOME=str(work / "config"), XDG_CACHE_HOME=str(work / "cache"),
               WRANGLER_LOG_PATH=str(work / "logs"), CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV="false",
               NODE_PATH=str(tools / "node_modules"), PYTHON=sys.executable, LANG="en_US.UTF-8")
    files = copy_public(root, src, origin, tag, env)
    subprocess.run(["node", "云服务/package-site.mjs", site], cwd=src, env=env, check=True)
    count = assets(site, files)
    config = {
        "name": name, "main": "worker/index.js", "compatibility_date": "2026-09-01",
        "workers_dev": True, "preview_urls": False, "observability": {"enabled": False},
        "assets": {"directory": "./public", "binding": "ASSETS", "run_worker_first": True},
        "d1_databases": [{"binding": "DB", "database_name": name + "-db", "database_id": dbid,
                          "migrations_dir": "drizzle"}],
    }
    save(site / "wrangler.json", json.dumps(config, indent=2) + "\n")
    print(f"桌面资源 {len(files)} 个，独立媒体 {count} 个。Mac 身份目录 Online-{tag}。")
    subprocess.run([wrangler, "deploy", "--dry-run", "--outdir", work / "bundle"],
                   cwd=site, env=env, check=True, timeout=90)
    owner = "SGS-OWNER-" + secrets.token_hex(32)
    digest = hashlib.sha256(owner.encode()).hexdigest()
    if args.stage:
        save(work / "private/owner.access", owner)
        save(work / "private/worker-secrets.json", json.dumps({"SGS_OWNER_HASH": digest}))
        print("已生成新管理员凭证，文件权限 0600。尚未登录、建云端库或发布。")
    else:
        # Never persist the plaintext test owner. This local digest cannot authenticate on another site.
        save(site / ".dev.vars", "SGS_OWNER_HASH=" + digest + "\n")
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from rehearsal import exercise
        exercise(wrangler, work, env, owner, origin)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tools", type=Path, required=True, help="安装 Wrangler 和 sharp 的独立 npm 前缀")
    parser.add_argument("--source", type=Path, default=ROOT, help="含服务和云服务的开发目录")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true", help="本机模拟迁移和重启，默认执行")
    mode.add_argument("--stage", action="store_true", help="只生成独立待部署副本和新凭证")
    parser.add_argument("--origin")
    parser.add_argument("--database-id")
    parser.add_argument("--private-parent", type=Path)
    try:
        build(parser.parse_args())
    except (RuntimeError, ValueError, OSError, subprocess.SubprocessError) as exc:
        sys.exit("未完成迁移准备。 " + str(exc))
