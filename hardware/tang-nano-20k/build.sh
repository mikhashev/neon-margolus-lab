#!/usr/bin/env bash
# Builds a board design for the Tang Nano 20K with the open toolchain (ADR-004 D6).
# Usage: OSS_CAD_SUITE=/path/to/oss-cad-suite hardware/tang-nano-20k/build.sh <output-dir>
#   or:  TOP=nml_board_suite CHPARAM="$(node scripts/board-run.ts suite-params --rule hpp_gas)" hardware/tang-nano-20k/build.sh <output-dir>
#   or:  TOP=nml_board_scan CHPARAM="-set W 64 -set H 64 $(node scripts/board-run.ts suite-params)" hardware/tang-nano-20k/build.sh <output-dir>
#   or:  TOP=nml_board_loopback CST=nml_board_receive.cst hardware/tang-nano-20k/build.sh <output-dir>
#   or:  TOP=nml_board_request CST=nml_board_receive.cst CHPARAM="-set W 64 -set H 64" hardware/tang-nano-20k/build.sh <output-dir>
#   or:  TOP=nml_board_audification CST=nml_board_audification.cst hardware/tang-nano-20k/build.sh <output-dir>
# TOP defaults to nml_board_run; CHPARAM sets the top's parameters through Yosys `chparam`; CST names
# the constraint file in this folder, nml_board_run.cst by default (no receive pin).
# Writes <TOP>.fs and the tool logs into <output-dir>; nothing is written into the repository.
set -euo pipefail
out="${1:?usage: build.sh <output-dir>}"
top="${TOP:-nml_board_run}"
chparam="${CHPARAM:-}"
cst="${CST:-nml_board_run.cst}"
# pwd -W gives a Windows path under Git Bash, which the Windows tools need.
here="$(cd "$(dirname "$0")" && (pwd -W 2>/dev/null || pwd))"
rtl="$here/../rtl"
suite="${OSS_CAD_SUITE:-}"
if [ -n "$suite" ]; then export PATH="$suite/bin:$suite/lib:$PATH"; fi
# The UART modules are read only for the tops that receive: the bitstream's hash depends on the
# files Yosys reads, so reading more for every top would change the hashes recorded for the others.
uart=""
case "$top" in nml_board_loopback|nml_board_request|nml_board_audification) uart="$rtl/uart_rx.v $rtl/uart_tx.v " ;; esac
mkdir -p "$out"
cd "$out"
yosys -q -l yosys.log -p "read_verilog $rtl/margolus_torus.v $rtl/margolus_scan.v $uart$rtl/$top.v; ${chparam:+chparam $chparam $top;} synth_gowin -top $top -json synth.json -family gw2a"
nextpnr-himbaechel --json synth.json --write pnr.json --freq 27 --device GW2AR-LV18QN88C8/I7 \
  --vopt family=GW2A-18C --vopt cst="$here/$cst" > nextpnr.log 2>&1
gowin_pack -d GW2A-18C -o "$top.fs" pnr.json > gowin_pack.log 2>&1
grep -E "Max frequency|LUT4|DFF|BSRAM|RAM16|IOB" nextpnr.log | tail -10
sha256sum "$top.fs"
