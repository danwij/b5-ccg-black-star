"""Rank the stops of a self-play run (selfplay.exe output) and name the Rust file each lives in.

  python rank.py <games.jsonl> <out.md> [--src crates/b5-kernel/src] [--title text]
"""
import collections, json, pathlib, re, statistics, sys

args = sys.argv[1:]
games_path, out_path = args[0], args[1]
src = pathlib.Path(args[args.index("--src") + 1] if "--src" in args else "crates/b5-kernel/src")
title = args[args.index("--title") + 1] if "--title" in args else games_path
games = [json.loads(line) for line in open(games_path)]
files = {p: p.read_text(encoding="utf-8", errors="replace") for p in src.rglob("*.rs")}

def where(guard):
    """Files whose source holds the guard's text: the whole name, else the part before ':'."""
    for needle in dict.fromkeys([guard, guard.split(":")[0].strip()]):
        hits = sorted(str(p.relative_to(src)).replace("\\", "/") for p, text in files.items() if f'"{needle}' in text)
        if hits:
            return ", ".join(hits[:3])
    return "(not found by name)"

def stop(game):
    return game["detail"] if game["endReason"] == "unsupported" else f'{game["endReason"]}: {game["detail"]}'.rstrip(": ")

n = len(games)
finished = sum(g["endReason"] == "finished" for g in games)
decisions = [g["decisions"] for g in games]
stopped = [g["decisions"] for g in games if g["endReason"] != "finished"]
reasons = collections.Counter(g["endReason"] for g in games)
stops = collections.Counter(stop(g) for g in games if g["endReason"] != "finished")
search = collections.Counter(); hits = collections.Counter()
for g in games:
    for name, count in g["searchGuards"].items():
        search[name] += 1; hits[name] += count
wall = sum(g["wallMs"] for g in games) / 1000
lines = [f"# Self-play stops: {title}", "",
    f"- games: {n}; normal end (finished): {finished} ({100 * finished / n:.1f}%)",
    f"- decisions before a stop: mean {statistics.mean(stopped) if stopped else 0:.1f}, median {statistics.median(stopped) if stopped else 0:.1f}"
    f" (all games: mean {statistics.mean(decisions):.1f}, median {statistics.median(decisions):.1f}, max {max(decisions)})",
    f"- end reasons: {dict(reasons)}", f"- wall {wall:.0f} s single-threaded, {n / wall:.2f} games/s", "",
    "## Stops, by games hit", "", "| games | stop | Rust file |", "|---:|---|---|"]
for name, count in stops.most_common():
    lines.append(f"| {count} | {name} | {where(name.split(': ', 1)[-1] if name.split(':')[0] in ('rejected', 'error') else name)} |")
lines += ["", "## Search-only guards (prune a planner branch; the game goes on)", "", "| games | hits | guard | Rust file |", "|---:|---:|---|---|"]
for name, count in search.most_common():
    lines.append(f"| {count} | {hits[name]} | {name} | {where(name)} |")
pathlib.Path(out_path).write_text("\n".join(lines) + "\n", encoding="utf-8")
print("\n".join(lines[:12]))
