#!/bin/sh
# One timed `cargo build --release --bin $1` inside the build-memory image. Peak memory is the
# step's cgroup memory.peak when the kernel offers it, and the highest memory.current sampled
# every 200 ms either way. Writes /report/<bin>.txt and copies the binary to /report/bin/.
set -eu
bin=$1
[ -n "${CODEGEN_UNITS:-}" ] && export CARGO_PROFILE_RELEASE_CODEGEN_UNITS="$CODEGEN_UNITS"
[ -n "${STRIP:-}" ] && export CARGO_PROFILE_RELEASE_STRIP="$STRIP"
[ -n "${OPT_LEVEL:-}" ] && export CARGO_PROFILE_RELEASE_OPT_LEVEL="$OPT_LEVEL"
[ -n "${JOBS:-}" ] && export CARGO_BUILD_JOBS="$JOBS"
mkdir -p /report/bin
cg=/sys/fs/cgroup
( max=0; while :; do c=$(cat $cg/memory.current 2>/dev/null || echo 0); [ "$c" -gt "$max" ] && max=$c && echo $max > /tmp/sampled-max; sleep 0.2; done ) &
sampler=$!
start=$(date +%s%N)
cargo build --locked --offline --release --manifest-path crates/b5-kernel/Cargo.toml --bin "$bin"
end=$(date +%s%N)
kill $sampler
cp "crates/b5-kernel/target/release/$bin" /report/bin/
{
  echo "bin $bin"
  echo "codegen_units ${CODEGEN_UNITS:-default} strip ${STRIP:-default} opt_level ${OPT_LEVEL:-default} jobs ${JOBS:-default}"
  echo "wall_ms $(( (end - start) / 1000000 ))"
  echo "cgroup_memory_peak_bytes $(cat $cg/memory.peak 2>/dev/null || echo unavailable)"
  echo "sampled_memory_current_max_bytes $(cat /tmp/sampled-max 2>/dev/null || echo 0)"
  echo "binary_bytes $(stat -c %s "crates/b5-kernel/target/release/$bin")"
  echo "cpus $(nproc)"
} > "/report/$bin.txt"
cat "/report/$bin.txt"
