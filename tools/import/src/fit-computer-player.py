"""Fit portable action evaluators. Only completed training/validation matches enter fitting.

Run with the repository's training venv. No Python process is needed during gameplay.
"""
import argparse
import hashlib
import json
import math
import platform
import re
from pathlib import Path

import numpy as np
import sklearn
import xgboost as xgb
from sklearn.tree import DecisionTreeRegressor


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def dataset(directory):
    directory = Path(directory)
    if digest((directory / "run.json").read_bytes()) != (directory / "run.sha256").read_text(encoding="utf-8"):
        raise ValueError("Run configuration changed")
    run = read_json(directory / "run.json")
    if run.get("mode") != "collect":
        raise ValueError("Fit only from a collection run, never held-out evaluation")
    seeds = [run["config"][key] for key in ["trainSeeds", "validationSeeds", "heldOutSeeds"]]
    flattened = [seed for group in seeds for seed in group]
    if len(set(flattened)) != len(flattened):
        raise ValueError("Seed groups overlap")
    summary = read_json(directory / "summary.json")
    if summary["sourceHash"] != run["sourceHash"]:
        raise ValueError("Mixed source provenance")
    if summary["evaluated"] != summary["planned"]:
        raise ValueError("Collection is incomplete; resume it before fitting")
    if summary["finished"] / summary["planned"] < run["config"].get("minimumCompletion", 0.9):
        raise ValueError("Too few completed matches; investigate limits/timeouts before fitting")
    features = read_json(directory / "features.json")
    rows = {"train": [], "validation": []}
    files = []
    for game in summary["games"]:
        if game["status"] != "finished" or game.get("label") is None or game.get("rejected", 0):
            continue
        if game["provenance"]["sourceHash"] != run["sourceHash"]:
            raise ValueError("Match source provenance differs from collection")
        path = Path(game["attempt"]) / (game["job"]["key"] + ".jsonl")
        data = path.read_bytes()
        if digest(data) != game["dataHash"]:
            raise ValueError(f"Training data changed: {path}")
        files.append({"match": game["job"]["key"], "sha256": digest(data)})
        for line in data.decode("utf-8").splitlines():
            row = json.loads(line)
            if row["split"] not in rows or row["featureSchema"] != features["schema"] or row["match"] != game["job"]["key"]:
                raise ValueError("Incompatible or mixed training row")
            if row["split"] != game["job"]["split"] or row["seed"] != game["job"]["spec"]["seed"] or row["seat"] != game["job"]["subject"] or row["label"] != game["label"]:
                raise ValueError("Training row does not match its completed game")
            spec = game["job"]["spec"]
            if "decks" in spec:
                count = len(spec["decks"])
                if row.get("playerCount", count) != count or row.get("decks", spec["decks"]) != spec["decks"] or row.get("rotation", spec["rotation"]) != spec["rotation"] or row["seat"] not in [f"seat-{i + 1}" for i in range(count)]:
                    raise ValueError("Training table context does not match its completed game")
                # Legacy rows have no table metadata; their verified job still identifies the table.
                row["playerCount"] = count
            if len(row["features"]) != len(features["features"]) or not all(math.isfinite(v) for v in row["features"]):
                raise ValueError("Invalid training features")
            if row["seed"] not in run["config"]["trainSeeds" if row["split"] == "train" else "validationSeeds"] or not 0 <= row["label"] <= 1 or not 0 < row["propensity"] <= 1:
                raise ValueError("Invalid training split, label or propensity")
            rows[row["split"]].append(row)
    for split in rows:
        if len({row["match"] for row in rows[split]}) < 2:
            raise ValueError(f"Need at least two completed matches with eligible decisions in {split}")
    if len({row["label"] for row in rows["train"]}) < 2:
        raise ValueError("Training outcomes have no variation; collect more diverse matches")
    return run, features, rows, files


def arrays(rows):
    counts = {}
    for row in rows:
        counts[row["match"]] = counts.get(row["match"], 0) + 1
    # Each game has equal total influence; a long game is not hundreds of independent outcomes.
    weights = np.array([len(rows) / len(counts) / counts[row["match"]] for row in rows])
    return np.array([row["features"] for row in rows], dtype=np.float32), np.array([row["label"] for row in rows]), weights


def xgb_tree(node):
    if "leaf" in node:
        return {"value": node["leaf"]}
    children = {child["nodeid"]: child for child in node["children"]}
    return {"feature": int(node["split"].removeprefix("f")), "threshold": float(np.float32(node["split_condition"])), "comparison": "lt",
            "missingLeft": node["missing"] == node["yes"], "left": xgb_tree(children[node["yes"]]), "right": xgb_tree(children[node["no"]])}


def sklearn_tree(tree, index=0):
    if tree.children_left[index] == -1:
        return {"value": float(tree.value[index][0][0])}
    return {"feature": int(tree.feature[index]), "threshold": float(tree.threshold[index]), "comparison": "le", "missingLeft": True,
            "left": sklearn_tree(tree, tree.children_left[index]), "right": sklearn_tree(tree, tree.children_right[index])}


def predict_export(model, features):
    total = model["bias"]
    for node in model["trees"]:
        while "value" not in node:
            value = float(np.float32(features[node["feature"]]))
            left = value < node["threshold"] if node["comparison"] == "lt" else value <= node["threshold"]
            node = node["left"] if left else node["right"]
        total += node["value"]
    return 1 / (1 + math.exp(-total)) if model["transform"] == "logistic" else total


def combined_dataset(directory, previous=()):
    collections = [Path(directory), *map(Path, previous)]
    loaded = [dataset(path) for path in collections]
    run, features, _, _ = loaded[0]
    merged_run = json.loads(json.dumps(run))
    merged_rows = {"train": [], "validation": []}
    merged_files = []
    seen_seeds = set()
    provenance = []
    for path, (item_run, item_features, item_rows, item_files) in zip(collections, loaded):
        if item_run["sourceHash"] != run["sourceHash"] or item_features != features:
            raise ValueError("Combined collections must use the same frozen runtime and feature schema")
        all_seeds = [seed for key in ["trainSeeds", "validationSeeds", "heldOutSeeds"] for seed in item_run["config"][key]]
        if seen_seeds.intersection(all_seeds):
            raise ValueError("Collection seed groups overlap; use fresh seeds and never duplicate prior data")
        seen_seeds.update(all_seeds)
        for split in merged_rows:
            merged_rows[split].extend(item_rows[split])
        merged_files.extend({**item, "collection": str(path.resolve())} for item in item_files)
        provenance.append({"path": str(path.resolve()), "runHash": digest((path / "run.json").read_bytes()), "frozenManifestHash": item_run["frozenManifestHash"], "sourceHash": item_run["sourceHash"]})
    for key in ["trainSeeds", "validationSeeds", "heldOutSeeds"]:
        merged_run["config"][key] = [seed for item_run, _, _, _ in loaded for seed in item_run["config"][key]]
    merged_run["collections"] = provenance
    return merged_run, features, merged_rows, merged_files


def fit(directory, output, prefix, previous=()):
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,58}", prefix):
        raise ValueError("Use a short lowercase version ID")
    run, features, rows, files = combined_dataset(directory, previous)
    output = Path(output)
    output.mkdir(parents=True, exist_ok=False)
    x, y, weights = arrays(rows["train"])
    vx, vy, vw = arrays(rows["validation"])
    parameters = {"n_estimators": 64, "max_depth": 3, "learning_rate": 0.05, "min_child_weight": 8,
                  "reg_lambda": 10, "subsample": 1.0, "colsample_bytree": 1.0,
                  "objective": "reg:logistic", "base_score": 0.5, "tree_method": "hist", "n_jobs": 1, "random_state": 1}
    models = {"decision-tree": DecisionTreeRegressor(max_depth=3, min_samples_leaf=32, random_state=1), "xgboost": xgb.XGBRegressor(**parameters)}
    results = {}
    for name, estimator in models.items():
        estimator.fit(x, y, sample_weight=weights)
        trees = [sklearn_tree(estimator.tree_)] if name == "decision-tree" else [xgb_tree(json.loads(tree)) for tree in estimator.get_booster().get_dump(dump_format="json")]
        model = {"schema": "b5.action-model.v1", "featureSchema": features["schema"], "features": features["features"],
                 "algorithm": name, "transform": "identity" if name == "decision-tree" else "logistic", "bias": 0, "trees": trees}
        predictions = estimator.predict(vx)
        exported = np.array([predict_export(model, values) for values in vx])
        parity_error = float(np.max(np.abs(predictions - exported)))
        if parity_error > 2e-6:
            raise ValueError(f"Portable {name} export differs from native prediction: {parity_error}")
        metrics = {"validationBrier": float(np.average((predictions - vy) ** 2, weights=vw)), "exportMaxAbsoluteError": parity_error}
        player = {"schema": "b5.computer-player.v1", "id": f"{prefix}-{name}", "title": f"{prefix} · {name}",
                  "description": "Experimental learned action selection. Difficulty has not been calibrated.", "policy": "learned-action-v1", "calibration": "experimental", "model": model,
                  "provenance": {"baseline": "heuristic-0.65.0", "sourceHash": run["sourceHash"], "frozenManifestHash": run["frozenManifestHash"],
                                 "fitSeeds": run["config"]["trainSeeds"] + run["config"]["validationSeeds"],
                                 "trainSeeds": run["config"]["trainSeeds"], "validationSeeds": run["config"]["validationSeeds"],
                                 "trainingMatches": len({r["match"] for r in rows["train"]}), "validationMatches": len({r["match"] for r in rows["validation"]}),
                                 "trainingRows": len(y), "validationRows": len(vy), "dataFiles": files,
                                 "playerCounts": sorted({r["playerCount"] for split in rows.values() for r in split if "playerCount" in r}),
                                 "collections": run["collections"],
                                 "python": platform.python_version(), "xgboost": xgb.__version__, "sklearn": sklearn.__version__, "numpy": np.__version__,
                                 "fitScriptHash": digest(Path(__file__).read_bytes()), "parameters": parameters if name == "xgboost" else {"max_depth": 3, "min_samples_leaf": 32, "random_state": 1}, **metrics}}
        encoded = json.dumps(player, indent=2, allow_nan=False) + "\n"
        (output / f"{player['id']}.json").write_text(encoded, encoding="utf-8")
        # Cross-language parity examples are also checked by the TypeScript verifier.
        (output / f"{player['id']}.parity.json").write_text(json.dumps([{"features": values.tolist(), "prediction": float(prediction)} for values, prediction in zip(vx[:128], predictions[:128])]), encoding="utf-8")
        results[name] = {"id": player["id"], "sha256": digest(encoded.encode()), **metrics}
    (output / "fit-report.json").write_text(json.dumps({"models": results, "interpretation": "Validation prediction metrics do not establish playing strength. Evaluate both models against the frozen baseline on unused seeds."}, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(results))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("collection")
    parser.add_argument("output")
    parser.add_argument("--id", required=True)
    parser.add_argument("--previous", action="append", default=[])
    args = parser.parse_args()
    fit(args.collection, args.output, args.id, args.previous)
