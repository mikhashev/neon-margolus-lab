#!/usr/bin/env bash
# Builds hardware/rtl/nml_board_run.v for the Tang Nano 20K with the open toolchain (ADR-004 D6).
# Usage: OSS_CAD_SUITE=/path/to/oss-cad-suite hardware/tang-nano-20k/build.sh <output-dir>
# Writes nml_board_run.fs and the tool logs into <output-dir>; nothing is written into the repository.
set -euo pipefail
out="${1:?usage: build.sh <output-dir>}"
# pwd -W gives a Windows path under Git Bash, which the Windows tools need.
here="$(cd "$(dirname "$0")" && (pwd -W 2>/dev/null || pwd))"
rtl="$here/../rtl"
suite="${OSS_CAD_SUITE:-}"
if [ -n "$suite" ]; then export PATH="$suite/bin:$suite/lib:$PATH"; fi
mkdir -p "$out"
cd "$out"
yosys -q -l yosys.log -p "read_verilog $rtl/margolus_torus.v $rtl/nml_board_run.v; synth_gowin -top nml_board_run -json synth.json -family gw2a"
nextpnr-himbaechel --json synth.json --write pnr.json --freq 27 --device GW2AR-LV18QN88C8/I7 \
  --vopt family=GW2A-18C --vopt cst="$here/nml_board_run.cst" > nextpnr.log 2>&1
gowin_pack -d GW2A-18C -o nml_board_run.fs pnr.json > gowin_pack.log 2>&1
grep -E "Max frequency|LUT4|DFF|IOB" nextpnr.log | tail -8
sha256sum nml_board_run.fs
