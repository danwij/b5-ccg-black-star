"""Train a relative action ranker from completed paired continuations, not game-wide labels."""
import argparse
import hashlib
import json
import math
import platform
import re
import runpy
from pathlib import Path

import numpy as np
import xgboost as xgb

helpers = runpy.run_path(str(Path(__file__).with_name("fit-computer-player.py")))


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def load_pairs(directory):
    directory = Path(directory)
    run, summary, pairs, features = [read(directory / file) for file in ["run.json", "summary.json", "pairs.json", "features.json"]]
    if summary["status"] != "complete" or pairs["schema"] != "b5.paired-training.v1" or summary["sourceHash"] != pairs["sourceHash"] or pairs["sourceHash"] != run["sourceHash"]:
        raise ValueError("Fit only completed paired experiments with matching provenance")
    if pairs["config"] != run["config"] or run["configHash"] != hashlib.sha256(json.dumps(run["config"], separators=(",", ":")).encode()).hexdigest():
        raise ValueError("Paired experiment configuration changed")
    all_seeds = [seed for key in ["trainSeeds", "validationSeeds", "heldOutSeeds"] for seed in run["config"][key]]
    if len(set(all_seeds)) != len(all_seeds):
        raise ValueError("Paired seed groups overlap")
    positions = {position["key"]: position for position in summary["positions"]}
    results = [result for result in summary["results"] if "position" in result]
    rows = {"train": [], "validation": []}
    for row in pairs["rows"]:
        position = read(positions[row["key"]]["path"])
        if row["candidates"] != position["candidates"] or row["seed"] != position["seed"] or row["split"] != position["split"] or row["split"] not in rows:
            raise ValueError("Paired feature/position binding changed")
        expected_seeds = run["config"]["trainSeeds" if row["split"] == "train" else "validationSeeds"]
        if row["seed"] not in expected_seeds or position["observation"]["turn"] > 4:
            raise ValueError("Unsupported training position")
        values = [[], []]
        relevant = [r for r in results if r["position"] == row["key"]]
        if len(relevant) != 2 * run["config"]["samples"]:
            raise ValueError("Missing paired continuation")
        for sample_seed in {r["sampleSeed"] for r in relevant}:
            branches = sorted([r for r in relevant if r["sampleSeed"] == sample_seed], key=lambda r: r["branch"])
            if len(branches) != 2 or [r["branch"] for r in branches] != [0, 1] or branches[0]["rootHash"] != branches[1]["rootHash"]:
                raise ValueError("Action pair did not start from identical sampled state")
            for result in branches:
                if result["status"] != "finished" or result["rejected"] or result["profile"]["status"] != "complete" or result["value"] is None:
                    raise ValueError("Unfinished/faulted/unprofiled continuation cannot be a training label")
                if read(Path(result["directory"]).parent / "result.json") != result:
                    raise ValueError("Stored continuation result changed")
                values[result["branch"]].append(result["value"])
        calculated = [sum(v) / len(v) for v in values]
        if calculated != row["values"]:
            raise ValueError("Paired label does not match completed continuations")
        if len(row["candidates"]) != 2 or any(len(c["features"]) != len(features["features"]) or not all(math.isfinite(v) for v in c["features"]) for c in row["candidates"]):
            raise ValueError("Invalid paired features")
        rows[row["split"]].append(row)
    return run, features, rows


def guard_late_turns(trees, features):
    turn, rank = features.index("turn"), features.index("rank")
    # Outside the certified training scope choose the baseline's first action.
    # Encoding the guard in portable trees keeps old runtime inference compatible.
    baseline = {"feature": rank, "threshold": 0.5, "comparison": "le", "missingLeft": True, "left": {"value": 0}, "right": {"value": -1}}
    return [{"feature": turn, "threshold": 4, "comparison": "le", "missingLeft": True, "left": tree, "right": baseline if index == 0 else {"value": 0}} for index, tree in enumerate(trees)]


def fit(directory, output, prefix):
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,58}", prefix):
        raise ValueError("Use a short lowercase model ID")
    run, features, rows = load_pairs(directory)
    output = Path(output)
    output.mkdir(parents=True, exist_ok=False)
    decisive = {split: [row for row in values if row["values"][0] != row["values"][1]] for split, values in rows.items()}
    report = {"positions": {s: len(v) for s, v in rows.items()}, "decisivePositions": {s: len(v) for s, v in decisive.items()},
              "secondBetter": {s: sum(r["values"][1] > r["values"][0] for r in v) for s, v in rows.items()},
              "interpretation": "Paired means use a small finite sample of hypothetical hidden states. These labels are estimates, not certified best moves or match-strength evidence."}
    requested = {"train": run["config"].get("trainPositions", len(rows["train"])), "validation": run["config"].get("validationPositions", len(rows["validation"]))}
    report["requestedPositions"] = requested
    if any(len(rows[split]) < requested[split] * 0.8 for split in rows):
        report["status"] = "insufficient-completion"
        (output / "fit-report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(report))
        return 2
    if len(decisive["train"]) < 4 or len(decisive["validation"]) < 2:
        report["status"] = "insufficient-signal"
        (output / "fit-report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(report))
        return 2
    x = np.array([c["features"] for row in decisive["train"] for c in row["candidates"]], dtype=np.float32)
    y = np.array([int(value == max(row["values"])) for row in decisive["train"] for value in row["values"]])
    qid = np.repeat(np.arange(len(decisive["train"])), 2)
    parameters = dict(objective="rank:pairwise", base_score=0.0, n_estimators=64, max_depth=3, learning_rate=0.05,
                      min_child_weight=1, reg_lambda=10, tree_method="hist", n_jobs=1, random_state=1)
    estimator = xgb.XGBRanker(**parameters)
    estimator.fit(x, y, qid=qid)
    trees = [helpers["xgb_tree"](json.loads(tree)) for tree in estimator.get_booster().get_dump(dump_format="json")]
    model = {"schema": "b5.action-model.v1", "featureSchema": features["schema"], "features": features["features"], "algorithm": "xgboost", "transform": "identity", "bias": 0,
             "trees": guard_late_turns(trees, features["features"])}
    vx = np.array([c["features"] for row in rows["validation"] for c in row["candidates"]], dtype=np.float32)
    predictions = estimator.predict(vx)
    parity = [{"features": values.tolist(), "prediction": float(prediction)} for values, prediction in zip(vx, predictions)]
    error = max(abs(helpers["predict_export"](model, row["features"]) - row["prediction"]) for row in parity)
    if error > 2e-6:
        raise ValueError("Portable ranker differs from native XGBoost")
    improvement = []
    correct, baseline_correct = 0, 0
    for index, row in enumerate(rows["validation"]):
        selected = int(predictions[2 * index + 1] > predictions[2 * index])
        improvement.append(row["values"][selected] - row["values"][0])
        if row["values"][0] != row["values"][1]:
            correct += row["values"][selected] == max(row["values"])
            baseline_correct += row["values"][0] == max(row["values"])
    report.update(status="fitted", validationPairAccuracy=correct / len(decisive["validation"]), baselinePairAccuracy=baseline_correct / len(decisive["validation"]),
                  validationMeanEstimatedGain=sum(improvement) / len(improvement), exportMaxAbsoluteError=error)
    player = {"schema": "b5.computer-player.v1", "id": f"{prefix}-xgboost", "title": f"{prefix} · paired XGBoost", "description": "Experimental paired-continuation ranker for early actions. Difficulty is uncalibrated.",
              "policy": "learned-action-v1", "calibration": "experimental", "model": model,
              "provenance": {"baseline": "heuristic-0.65.0", "sourceHash": run["sourceHash"], "frozenManifestHash": run["frozenManifestHash"],
                             "fitSeeds": run["config"]["trainSeeds"] + run["config"]["validationSeeds"], "labelSource": "paired-sampled-continuations", "samplesPerAction": run["config"]["samples"],
                             "maxTrainingTurn": 4, "publicDeckPriors": True, "parameters": parameters, "python": platform.python_version(), "xgboost": xgb.__version__, "numpy": np.__version__,
                             "dataHash": hashlib.sha256((Path(directory) / "pairs.json").read_bytes()).hexdigest(), "fitScriptHash": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(), **report}}
    encoded = json.dumps(player, indent=2, allow_nan=False) + "\n"
    (output / f"{player['id']}.json").write_bytes(encoded.encode())
    (output / f"{player['id']}.parity.json").write_text(json.dumps(parity), encoding="utf-8")
    (output / "fit-report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report))
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("experiment")
    parser.add_argument("output")
    parser.add_argument("--id", required=True)
    args = parser.parse_args()
    raise SystemExit(fit(args.experiment, args.output, args.id))
