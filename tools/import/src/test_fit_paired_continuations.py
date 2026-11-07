import hashlib
import json
import runpy
import tempfile
import unittest
from pathlib import Path

module = runpy.run_path(str(Path(__file__).with_name("fit-paired-continuations.py")))


class PairedFitTest(unittest.TestCase):
    def fixture(self, directory):
        features = ["heuristicScore", "rank", "turn", "power"]
        config = {"trainSeeds": list(range(1, 9)), "validationSeeds": list(range(11, 15)), "heldOutSeeds": [21], "samples": 2}
        run = {"sourceHash": "frozen", "frozenManifestHash": "manifest", "config": config,
               "configHash": hashlib.sha256(json.dumps(config, separators=(",", ":")).encode()).hexdigest()}
        positions, results, rows = [], [], []
        for seed in config["trainSeeds"] + config["validationSeeds"]:
            split = "train" if seed < 10 else "validation"
            key = str(seed)
            winner = seed % 2
            candidates = [{"id": str(branch), "features": [10 - branch, branch, 2, winner * 10]} for branch in [0, 1]]
            values = [int(branch == winner) for branch in [0, 1]]
            position = {"key": key, "seed": seed, "split": split, "candidates": candidates, "observation": {"turn": 2}}
            path = directory / f"{seed}.position.json"
            path.write_text(json.dumps(position))
            positions.append({"key": key, "path": str(path)})
            rows.append({"key": key, "seed": seed, "split": split, "candidates": candidates, "values": values})
            for sample in [1, 2]:
                for branch in [0, 1]:
                    container = directory / f"{seed}-{sample}-{branch}"
                    attempt = container / "attempt"
                    attempt.mkdir(parents=True)
                    result = {"position": key, "sampleSeed": sample, "branch": branch, "rootHash": f"root-{seed}-{sample}", "status": "finished", "rejected": 0, "profile": {"status": "complete"}, "value": values[branch], "directory": str(attempt)}
                    (container / "result.json").write_text(json.dumps(result))
                    results.append(result)
        for file, content in {"run.json": run, "features.json": {"schema": "b5.action-features.v1", "features": features},
                              "summary.json": {"status": "complete", "sourceHash": "frozen", "positions": positions, "results": results},
                              "pairs.json": {"schema": "b5.paired-training.v1", "sourceHash": "frozen", "config": config, "rows": rows}}.items():
            (directory / file).write_text(json.dumps(content))

    def test_fits_relative_ranker_and_guards_late_turns(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            self.fixture(directory)
            self.assertEqual(module["fit"](directory, directory / "models", "paired-test"), 0)
            player = json.loads((directory / "models/paired-test-xgboost.json").read_text())
            model = player["model"]
            for rank in [0, 1]:
                self.assertAlmostEqual(module["helpers"]["predict_export"](model, [10, rank, 5, 10]), -rank)
            self.assertEqual(player["provenance"]["labelSource"], "paired-sampled-continuations")

    def test_rejects_changed_labels_and_unmatched_sample_roots(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            self.fixture(directory)
            path = directory / "pairs.json"
            pairs = json.loads(path.read_text())
            pairs["rows"][0]["values"] = [0.5, 0.5]
            path.write_text(json.dumps(pairs))
            with self.assertRaisesRegex(ValueError, "label does not match"):
                module["load_pairs"](directory)
            self.fixture_reset_labels(directory)
            summary = json.loads((directory / "summary.json").read_text())
            summary["results"][0]["rootHash"] = "different"
            (directory / "summary.json").write_text(json.dumps(summary))
            with self.assertRaisesRegex(ValueError, "identical sampled state"):
                module["load_pairs"](directory)

    def fixture_reset_labels(self, directory):
        path = directory / "pairs.json"
        pairs = json.loads(path.read_text())
        pairs["rows"][0]["values"] = [0, 1]
        path.write_text(json.dumps(pairs))


if __name__ == "__main__":
    unittest.main()
