#!/usr/bin/env python3
"""Summarize validated per-seat bot game results; descriptive statistics only.

One JSON object per line. Required string fields: match_id, agent_id,
rules_manifest, content_manifest, deck_id, opponent_group, seed_group.
Required integer fields: seat, decisions, illegal_decisions, fallbacks.
Required result: win, loss, draw, timeout, or aborted.
Required decision_ms: list of finite nonnegative latency samples.
Use Python 3.10+. Never include private game state or shuffle seeds.
"""
import argparse
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import sys

STRINGS = ('match_id', 'agent_id', 'rules_manifest', 'content_manifest',
           'deck_id', 'opponent_group', 'seed_group')
INTS = ('seat', 'decisions', 'illegal_decisions', 'fallbacks')
FIELDS = set(STRINGS + INTS + ('result', 'decision_ms'))
RESULTS = {'win', 'loss', 'draw', 'timeout', 'aborted'}


def percentile(values, fraction):
    if not values:
        return None
    ordered = sorted(values)
    return ordered[max(0, math.ceil(len(ordered) * fraction) - 1)]


def load(path):
    records, seen = [], set()
    with path.open(encoding='utf-8') as source:
        for number, line in enumerate(source, 1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
                if not isinstance(row, dict) or set(row) != FIELDS:
                    raise ValueError('missing or unexpected fields')
                for key in STRINGS:
                    if not isinstance(row[key], str) or not 1 <= len(row[key]) <= 512:
                        raise ValueError(f'invalid {key}')
                for key in INTS:
                    if type(row[key]) is not int or row[key] < 0:
                        raise ValueError(f'invalid {key}')
                if row['result'] not in RESULTS:
                    raise ValueError('invalid result')
                if row['illegal_decisions'] > row['decisions'] or row['fallbacks'] > row['decisions']:
                    raise ValueError('illegal/fallback count exceeds decisions')
                samples = row['decision_ms']
                if not isinstance(samples, list) or len(samples) > row['decisions']:
                    raise ValueError('invalid decision_ms sample count')
                if any(type(v) not in (int, float) or not math.isfinite(v) or v < 0 for v in samples):
                    raise ValueError('invalid latency sample')
                identity = (row['match_id'], row['agent_id'], row['seat'])
                if identity in seen:
                    raise ValueError('duplicate match/agent/seat record')
                seen.add(identity)
                records.append(row)
            except (ValueError, TypeError) as exc:
                raise ValueError(f'line {number}: {exc}') from exc
    if not records:
        raise ValueError('no records')
    return records


def summarize(records):
    groups = defaultdict(list)
    group_fields = ('agent_id', 'rules_manifest', 'content_manifest', 'deck_id', 'opponent_group')
    for row in records:
        groups[tuple(row[key] for key in group_fields)].append(row)
    output = []
    for key, rows in sorted(groups.items()):
        counts = Counter(row['result'] for row in rows)
        complete = sum(counts[r] for r in ('win', 'loss', 'draw'))
        decisions = sum(row['decisions'] for row in rows)
        illegal = sum(row['illegal_decisions'] for row in rows)
        fallback = sum(row['fallbacks'] for row in rows)
        samples = [v for row in rows for v in row['decision_ms']]
        result = dict(zip(group_fields, key))
        result.update({
            'games': len(rows), 'completed': complete,
            'outcomes': {r: counts[r] for r in sorted(RESULTS)},
            'completion_rate': complete / len(rows),
            'win_rate_completed': counts['win'] / complete if complete else None,
            'draw_rate_completed': counts['draw'] / complete if complete else None,
            'decisions': decisions, 'illegal_decisions': illegal,
            'illegal_decision_rate': illegal / decisions if decisions else None,
            'fallbacks': fallback, 'fallback_rate': fallback / decisions if decisions else None,
            'latency_samples': len(samples),
            'decision_ms': {'p50': percentile(samples, .50), 'p95': percentile(samples, .95),
                            'p99': percentile(samples, .99)},
            'seat_counts': dict(sorted(Counter(str(r['seat']) for r in rows).items())),
            'seed_groups': len({r['seed_group'] for r in rows}),
        })
        output.append(result)
    return {'schema': 'b5-bot-summary-v1', 'groups': output,
            'limits': 'Descriptive only. No fairness test, confidence interval, paired inference, or strength certification. Fault outcomes remain separate.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('results', type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(summarize(load(args.results)), indent=2, allow_nan=False))
        return 0
    except (ValueError, OSError, UnicodeError) as exc:
        print(f'Invalid benchmark input: {exc}', file=sys.stderr)
        return 2


if __name__ == '__main__':
    sys.exit(main())
