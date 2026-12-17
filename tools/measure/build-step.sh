#!/bin/sh
# One timed `cargo build --release --bin $1` inside the build-memory image. Peak memory is the
# step's cgroup memory.peak when the kernel offers it, and the highest memory.current sampled
# every 200 ms either way. Writes /report/<bin>.txt and copies the binary to /report/bin/.
set -eu
bin=$1
# BINS (space-separated) limits which binaries this image builds; unset builds every step's binary.
case " ${BINS:-$bin} " in *" $bin "*) ;; *) exit 0 ;; esac
[ -n "${CODEGEN_UNITS:-}" ] && export CARGO_PROFILE_RELEASE_CODEGEN_UNITS="$CODEGEN_UNITS"
[ -n "${STRIP:-}" ] && export CARGO_PROFILE_RELEASE_STRIP="$STRIP"
[ -n "${OPT_LEVEL:-}" ] && export CARGO_PROFILE_RELEASE_OPT_LEVEL="$OPT_LEVEL"
[ -n "${JOBS:-}" ] && export CARGO_BUILD_JOBS="$JOBS"
mkdir -p /report/bin
cg=/sys/fs/cgroup
( max=0; while :; do c=$(cat $cg/memory.current 2>/dev/null || echo 0); [ "$c" -gt "$max" ] && max=$c && echo $max > /tmp/sampled-max; sleep 0.2; done ) &
sampler=$!
# Every rustc process's resident memory (kB), crate and thread count, every 200 ms: the compiler's
# own peak without the file cache that memory.peak counts. Lines: <ns> <total kB> <crate>:<kB>:<threads> ...
( while :; do tot=0; line=""
    for p in /proc/[0-9]*; do
      [ "$(cat $p/comm 2>/dev/null)" = rustc ] || continue
      set -- $(awk '/^VmRSS/{r=$2} /^Threads/{t=$2} END{print r+0, t+0}' $p/status 2>/dev/null) ; [ "${1:-0}" -gt 0 ] || continue
      c=$(tr '\0' '\n' < $p/cmdline 2>/dev/null | awk 'f{print; exit} $0=="--crate-name"{f=1}')
      tot=$((tot + $1)); line="$line ${c:-?}:$1:$2"
    done
    echo "$(date +%s%N) $tot$line" >> "/report/rustc-$bin.log"; sleep 0.2; done ) &
rustc_sampler=$!
start=$(date +%s%N)
cargo build --locked --offline --release --manifest-path crates/b5-player/Cargo.toml --bin "$bin"
end=$(date +%s%N)
kill $sampler $rustc_sampler
cp "crates/b5-player/target/release/$bin" /report/bin/
{
  echo "bin $bin"
  echo "codegen_units ${CODEGEN_UNITS:-default} strip ${STRIP:-default} opt_level ${OPT_LEVEL:-default} jobs ${JOBS:-default}"
  echo "wall_ms $(( (end - start) / 1000000 ))"
  echo "cgroup_memory_peak_bytes $(cat $cg/memory.peak 2>/dev/null || echo unavailable)"
  echo "sampled_memory_current_max_bytes $(cat /tmp/sampled-max 2>/dev/null || echo 0)"
  echo "binary_bytes $(stat -c %s "crates/b5-player/target/release/$bin")"
  echo "cpus $(nproc)"
  # Highest summed rustc memory with the processes running then, and the highest single rustc.
  awk '$2>m{m=$2; at=$0} {for(i=3;i<=NF;i++){split($i,f,":"); if(f[2]>s){s=f[2]; sc=$i}}} END{sub(/^[0-9]+ /,"",at); print "rustc_total_peak_kb_and_processes " at; print "rustc_single_peak crate:kB:threads " sc}' "/report/rustc-$bin.log"
} > "/report/$bin.txt"
cat "/report/$bin.txt"
