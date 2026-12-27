#!/bin/bash
set -eu
exec /usr/bin/python3 -I -B "$(dirname "$0")/package.py" "$@"
