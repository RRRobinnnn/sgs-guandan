"""The Mac window and the scorekeeper speak via two inherited pipes. No TCP for single-user mode."""
from pathlib import Path
import argparse
import base64
import fcntl
import json
import os
import sys
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
from league import Problem, check, excel
from server import Hub, addresses
import archives


def perform(hub, command):
    check(isinstance(command, dict), "无效请求。")
    url = urlsplit(command.get("path", ""))
    params = {k:v[0] for k,v in parse_qs(url.query).items()}
    body, secret = command.get("body"), command.get("secret")
    book = hub.book
    if url.path == "read":
        reply=book.view(params.get("term"),secret,params.get("after"))
    elif url.path=="write":
        tid=book.act(body,secret)
        reply=book.view(tid,secret)
    else:
        check(secret is None,"请在 Mac 主窗口操作。",403)
        if url.path.startswith("archive/"):
            result=archives.perform(book,url.path[8:],body or {})
            if url.path=="archive/recover":
                result["lan"]=hub.lan_base()
            return result
        if url.path=="invite":
            key=book.link(params.get("term"),params.get("desk"))
            return dict(key=key,lan=hub.lan_base(),ips=addresses())
        if url.path=="change-code":
            check(isinstance(body, dict),"请重新获取本桌链接。")
            return dict(key=book.renew_link(body))
        if url.path=="network":
            hub.set_lan(body.get("ip"))
            return dict(lan=hub.lan_base())
        if url.path=="export":
            with book.lock:
                term=book.term(params.get("term"))
            return dict(base64=base64.b64encode(excel(term)).decode("ascii"))
        raise Problem("此操作不可用。",404)
    if secret is None:
        hub.decorate(reply, tid if url.path == "write" else params.get("term"))
    return reply


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir",type=Path,required=True)
    parser.add_argument("--blank", action="store_true", help="Start a new scorebook without demo games")
    args=parser.parse_args()
    directory=args.data_dir
    os.umask(0o077)
    directory.mkdir(mode=0o700,parents=True,exist_ok=True)
    with (directory/".running").open("a") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 9
        hub=Hub(directory,None,demo=not args.blank)
        try:
            for raw in sys.stdin.buffer:
                try:
                    data=perform(hub,json.loads(raw.decode("utf-8")))
                    response=dict(ok=True,data=data)
                except Problem as e:
                    response=dict(ok=False,status=e.status,error=str(e))
                except (ValueError,TypeError,KeyError,RecursionError):
                    response=dict(ok=False,status=400,error="数据格式无法识别，请重新打开此项。")
                except OSError:
                    response=dict(ok=False,status=503,error="Mac 没有完成读写，请检查文件夹权限或空间。")
                except Exception:
                    response=dict(ok=False,status=500,error="请先核对已保存的牌局，再重试。")
                sys.stdout.buffer.write((json.dumps(response,ensure_ascii=False,allow_nan=False,separators=(",",":"))+"\n").encode("utf-8"))
                sys.stdout.buffer.flush()
        finally:
            hub.close()
    return 0


if __name__=="__main__":
    sys.exit(main())
