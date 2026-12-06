"""The remaining-work map of a `selfplay --discover` run.

  python discovery-report.py <games.jsonl> <out.md> [--src crates/b5-kernel/src] [--title text]
"""
import collections, json, pathlib, statistics, sys

args = sys.argv[1:]
games_path, out_path = args[0], args[1]
src = pathlib.Path(args[args.index("--src") + 1] if "--src" in args else "crates/b5-kernel/src")
title = args[args.index("--title") + 1] if "--title" in args else games_path
games = [json.loads(line) for line in open(games_path)]
files = {p: p.read_text(encoding="utf-8", errors="replace") for p in src.rglob("*.rs")}

def where(guard):
    for needle in dict.fromkeys([guard, guard.split(":")[0].strip()]):
        hits = sorted(str(p.relative_to(src)).replace("\\", "/") for p, text in files.items() if f'"{needle}' in text)
        if hits:
            return ", ".join(hits[:3])
    return "(not found by name)"

n = len(games)
reasons = collections.Counter(g["endReason"] for g in games)
table = {}
for g in games:
    for guard, info in g.get("discovery", {}).items():
        row = table.setdefault(guard, {"games": 0, "hits": 0, "kinds": set(), "turn": None, "turns": []})
        row["games"] += 1; row["hits"] += info["hits"]; row["kinds"].update(info["kinds"])
        if isinstance(info["firstTurn"], (int, float)):
            row["turns"].append(info["firstTurn"])
stuck = collections.Counter(g["detail"] for g in games if g["endReason"] == "stuck")
decisions = [g["decisions"] for g in games]
lines = [f"# Self-play discovery: {title}", "",
    f"- games: {n}; normal end (finished): {reasons.get('finished', 0)}; stuck: {reasons.get('stuck', 0)}; other: { {k: v for k, v in reasons.items() if k not in ('finished', 'stuck')} }",
    f"- decisions per game: mean {statistics.mean(decisions):.1f}, median {statistics.median(decisions):.1f}, max {max(decisions)}",
    f"- **distinct guards found: {len(table)}**", "",
    "Kinds: view = hit while listing a card's options (the card is left out); apply = hit when the chosen action ran (taken back, option left out); search = hit inside the planner's search (branch pruned).", "",
    "## Guards, by games hit", "", "| games | hits | first turn | kinds | guard | Rust file |", "|---:|---:|---:|---|---|---|"]
for guard, row in sorted(table.items(), key=lambda kv: (-kv[1]["games"], -kv[1]["hits"], kv[0])):
    first = min(row["turns"]) if row["turns"] else "-"
    lines.append(f"| {row['games']} | {row['hits']} | {first} | {','.join(sorted(row['kinds']))} | {guard} | {where(guard)} |")
lines += ["", "## Games that ended stuck, by last guard", "", "| games | guard |", "|---:|---|"]
lines += [f"| {c} | {guard} |" for guard, c in stuck.most_common()]
pathlib.Path(out_path).write_text("\n".join(lines) + "\n", encoding="utf-8")
print("\n".join(lines[:9]))
