#!/bin/sh
set -eu
cd "$(dirname "$0")"
root=${WORKBENCH_ROOT:-$(cd ../.. && pwd)}
python="$root/.venv/bin/python"
[ -x "$python" ] || python=python3
exec "$python" -u "$root/studio/creator/render.py" "$PWD"
