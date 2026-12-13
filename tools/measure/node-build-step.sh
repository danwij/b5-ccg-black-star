#!/bin/sh
# One timed step of the server image's Node build (tools/measure/node-build-memory.Dockerfile).
# Peak memory is the summed resident memory of every process but this sampler, every 200 ms (the
# step's own processes: the cgroup's memory.peak also counts file cache), and memory.peak itself.
# usage: node-build-step.sh <name> <command...>; writes /report/<name>.txt
set -eu
name=$1; shift
mkdir -p /report
( max=0; while :; do tot=0
    for p in /proc/[0-9]*; do r=$(awk '/^VmRSS/{print $2}' $p/status 2>/dev/null || true); tot=$((tot + ${r:-0})); done
    if [ "$tot" -gt "$max" ]; then max=$tot; echo $max > /tmp/rss-max; fi; sleep 0.2; done ) &
sampler=$!
start=$(date +%s%N)
"$@"
end=$(date +%s%N)
kill $sampler 2>/dev/null || true
{
  echo "step $name"
  echo "wall_ms $(( (end - start) / 1000000 ))"
  echo "processes_rss_peak_kb $(cat /tmp/rss-max 2>/dev/null || echo 0)"
  echo "cgroup_memory_peak_bytes $(cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo unavailable)"
} > "/report/$name.txt"
cat "/report/$name.txt"
