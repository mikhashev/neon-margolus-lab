#!/usr/bin/env bash
# Builds a board design for the Tang Nano 20K with the open toolchain (ADR-004 D6).
# Usage: OSS_CAD_SUITE=/path/to/oss-cad-suite hardware/tang-nano-20k/build.sh <output-dir>
#   or:  TOP=nml_board_suite CHPARAM="$(node scripts/board-run.ts suite-params --rule hpp_gas)" hardware/tang-nano-20k/build.sh <output-dir>
#   or:  TOP=nml_board_scan CHPARAM="-set W 64 -set H 64 $(node scripts/board-run.ts suite-params)" hardware/tang-nano-20k/build.sh <output-dir>
# TOP defaults to nml_board_run; CHPARAM sets the top's parameters through Yosys `chparam`.
# Writes <TOP>.fs and the tool logs into <output-dir>; nothing is written into the repository.
set -euo pipefail
out="${1:?usage: build.sh <output-dir>}"
top="${TOP:-nml_board_run}"
chparam="${CHPARAM:-}"
# pwd -W gives a Windows path under Git Bash, which the Windows tools need.
here="$(cd "$(dirname "$0")" && (pwd -W 2>/dev/null || pwd))"
rtl="$here/../rtl"
suite="${OSS_CAD_SUITE:-}"
if [ -n "$suite" ]; then export PATH="$suite/bin:$suite/lib:$PATH"; fi
mkdir -p "$out"
cd "$out"
yosys -q -l yosys.log -p "read_verilog $rtl/margolus_torus.v $rtl/margolus_scan.v $rtl/$top.v; ${chparam:+chparam $chparam $top;} synth_gowin -top $top -json synth.json -family gw2a"
nextpnr-himbaechel --json synth.json --write pnr.json --freq 27 --device GW2AR-LV18QN88C8/I7 \
  --vopt family=GW2A-18C --vopt cst="$here/nml_board_run.cst" > nextpnr.log 2>&1
gowin_pack -d GW2A-18C -o "$top.fs" pnr.json > gowin_pack.log 2>&1
grep -E "Max frequency|LUT4|DFF|BSRAM|RAM16|IOB" nextpnr.log | tail -10
sha256sum "$top.fs"
