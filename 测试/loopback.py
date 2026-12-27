"""Emulate the two network roles on this Mac. This fixture cannot open a non-loopback address."""
from pathlib import Path
import sys

code = Path(sys.argv.pop(1)).resolve()
sys.path.insert(0,str(code))
import server

assert server.HERE == code
server.addresses = lambda: ["127.0.0.1"]
server.private = lambda ip: ip == "127.0.0.1"
sys.exit(server.main())
