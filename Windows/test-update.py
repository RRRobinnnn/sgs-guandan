"""Updater regression tests. No private keys, token-bearing environment, or network fixtures."""
import ctypes as c
from dataclasses import replace
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import updater as u


def rejected(function, *args):
    try:
        function(*args)
    except u.UpdateError:
        return
    raise AssertionError("accepted unsafe input")


def rules(data, release):
    for value in ("", "1.0", "01.2.3", "1.0.0-beta", "3.2.1\n", "9.10.1000000", "2.0.３"):
        rejected(u.version, value)
    assert u.version("1.10.0") > u.version("1.9.99")
    for rogue in ["http://github.com/RRRobinnnn/sgs-guandan/releases/download/v2.0.0/x.exe",
                  "https://github.com/someone/other/releases/", "https://github.com@invalid.test/x",
                  "https://release-assets.githubusercontent.com.invalid.test/x", "file:///not-an-update"]:
        rejected(u.check_url, rogue)
    for valid in (u.FEED, release.url, "https://release-assets.githubusercontent.com/github-production-release-asset/1?x"):
        u.check_url(valid)
    with tempfile.TemporaryDirectory() as folder:
        target = Path(folder) / "new.exe"
        for bad in (data[:128], data+b"x", b"xx"+data[2:]):
            with patch.object(u, "remote", return_value=io.BytesIO(bad)), patch.object(u, "preflight") as check:
                rejected(u.download, target, release, lambda n: None)
                check.assert_not_called()
                target.unlink()
        with patch.object(u, "remote") as network:
            for value in (u.VERSION, "0.0.1"):
                rejected(u.download, target, replace(release, number=value), lambda n: None)
            network.assert_not_called()
    print("PASS version, host, downgrade, truncated, oversized and altered payload rejection")


def pending(base, target, release):
    folder = tempfile.TemporaryDirectory(dir=base)
    item = u.Prepared(release, target, hashlib.sha256(target.read_bytes()).hexdigest(), folder)
    return item


def rollback(base, data, release):
    target = base / "原版 app.exe"
    old = b"unchanged old executable fixture"
    target.write_bytes(old)
    item = pending(base, target, release)
    try:
        item.candidate.write_bytes(data)
        starts = []
        def fail_first(path):
            starts.append(hashlib.sha256(path.read_bytes()).hexdigest())
            if len(starts) == 1:
                raise OSError("fixture: unable to start")
        with patch.object(u, "restart", side_effect=fail_first):
            rejected(u.install, item)
        assert target.read_bytes() == old and starts == [release.digest, item.old_hash]
        item.candidate.write_bytes(b"changed after preflight")
        with patch.object(u, "restart") as launch:
            rejected(u.install, item)
            launch.assert_not_called()
        assert target.read_bytes() == old
        item.candidate.write_bytes(data)
        target.write_bytes(b"someone replaced the destination")
        rejected(u.install, item)
        assert target.read_bytes() == b"someone replaced the destination"
    finally:
        item.cancel()
    print("PASS injected startup failure: original restored and restarted, source and target substitution rejected")


def stop_panel(child):
    ui = c.WinDLL("user32")
    find = u.api(ui, "FindWindowW", u.P, u.S, u.S)
    control = u.api(ui, "GetDlgItem", u.P, u.P, c.c_int)
    post = u.api(ui, "PostMessageW", c.c_int, u.P, u.U, c.c_size_t, c.c_ssize_t)
    owner = u.api(ui, "GetWindow", u.P, u.P, u.U)
    title = "SGS 掼蛋积分板"
    window = find("SGS.Guandan.Windows.Panel", title)
    assert window and control(window, 104)
    assert post(window, 0x111, 103, 0)
    for _ in range(140):
        popup = find("#32770", title)
        if popup and owner(popup, 4) == window:
            if control(popup, 6):
                assert post(popup, 0x111, 6, 0)
                break
            for action in (1, 2):
                if control(popup, action):
                    post(popup, 0x111, action, control(popup, action))
                    break
        time.sleep(.1)
    assert child.wait(timeout=15) == 0


def real_install(base, exe, release):
    target = base / "Windows 积分板.exe"
    shutil.copyfile(exe, target)
    # Distinguish the mapped original without altering its resources or its code.
    with target.open("ab") as f:
        f.write(b"old-fixture")
    env = {k: os.environ[k] for k in ("SystemRoot", "WINDIR", "PATH", "USERPROFILE",
                                      "PROGRAMFILES", "PROGRAMFILES(X86)") if k in os.environ}
    # Edge can keep its own profile locked after the score window has closed.
    # Leave that disposable profile to the hosted runner, apart from the installation fixture.
    profile = Path(tempfile.mkdtemp(prefix="SGS Edge ", dir=os.environ["RUNNER_TEMP"])).resolve()
    for name in ("TEMP", "TMP", "APPDATA", "LOCALAPPDATA"):
        (profile / name).mkdir()
        env[name] = str(profile / name)
    sys.path.insert(0, str(HERE.parent / "服务"))
    from league import experience
    demo = experience()
    demo["name"] = "升级前的积分册"
    book = profile / "LOCALAPPDATA" / "SGSGuandan" / "MVP" / "scorebook-v1.json"
    book.parent.mkdir(parents=True)
    original_book = json.dumps(dict(format=1, selected=demo["id"], terms=[demo], rev=17)).encode()
    book.write_bytes(original_book)
    with patch.dict(os.environ, env, clear=True):
        source = subprocess.Popen([str(target)], cwd=base, creationflags=4)  # CREATE_SUSPENDED
        calls, children = [], []
        original = u.restart
        def launch(path):
            children.append(original(path))
        try:
            assert source.poll() is None
            with patch.object(u, "remote", return_value=exe.open("rb")), patch.object(u, "current_image", return_value=target):
                item = u.prepare(release, calls.append)
            try:
                assert calls[-1] == 100 and calls == sorted(set(calls))
                with patch.object(u, "restart", side_effect=launch):
                    backup = u.install(item)
                assert source.poll() is None
                assert hashlib.sha256(backup.read_bytes()).hexdigest() == item.old_hash
                assert hashlib.sha256(target.read_bytes()).hexdigest() == release.digest
                assert len(children) == 1
                stop_panel(children[0])
                assert book.read_bytes() == original_book
                print("PASS pre-existing local scorebook preserved byte for byte")
                print("PASS mapped EXE renamed, verified update installed, native window acknowledged and closed")
            finally:
                item.cancel()
        finally:
            for child in [source, *children]:
                if child.poll() is None:
                    child.terminate()
                    child.wait(timeout=10)


def main():
    assert __debug__
    native = os.name == "nt"
    if native:
        exe, fixture, testkey, *feed = map(Path, sys.argv[1:])
        assert os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted" and os.environ.get("GITHUB_ACTIONS") == "true"
        u.KEY = HERE.parent / "更新" / "public-key.txt"
        if feed:
            official = u.parse(feed[0].read_bytes())
            assert official.number == u.VERSION
            with u.authenticated(exe, official):
                pass
            print("PASS release manifest signed by pinned key matches candidate bytes")
        raw = fixture.read_bytes()
        rejected(u.parse, raw)
        u.KEY = testkey
        release = u.parse(raw)
        assert release.number == u.VERSION
        for field in ("signature", "payload"):
            bad = json.loads(raw)
            bad[field] = ("A" if bad[field][0] != "A" else "B") + bad[field][1:]
            rejected(u.parse, json.dumps(bad).encode())
        print("PASS BCrypt P-256 fixture accepted, wrong key, tampered signature and message rejected")
        data = exe.read_bytes()
    else:
        data = b"MZ" + bytes(1024)
        release = u.Release(u.VERSION, "sample", len(data), hashlib.sha256(data).hexdigest())
    with patch.object(u, "VERSION", "1.0.9"), tempfile.TemporaryDirectory(prefix="SGS 版本 ") as folder:
        base = Path(folder)
        rules(data, release)
        rollback(base, data, release)
        if native:
            real_install(base, exe, release)
        else:
            print("Host-only run. Windows signing, lock, loaded image and UI still need a Windows runner.")


if __name__ == "__main__":
    main()
