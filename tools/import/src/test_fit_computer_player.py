"""Explicit training-environment checks: python tools/import/src/test_fit_computer_player.py."""
import hashlib
import json
import runpy
import tempfile
import unittest
from pathlib import Path

fit_module = runpy.run_path(str(Path(__file__).with_name("fit-computer-player.py")))


class FitPipelineTest(unittest.TestCase):
    def fixture(self, directory, offset=0, source="frozen", multiplayer=False, context=True):
        run = {"mode": "collect", "sourceHash": source, "frozenManifestHash": "manifest", "config": {"trainSeeds": [v + offset for v in [1, 2, 3, 4]], "validationSeeds": [v + offset for v in [5, 6]], "heldOutSeeds": [7 + offset]}}
        data = json.dumps(run).encode()
        (directory / "run.json").write_bytes(data)
        (directory / "run.sha256").write_text(hashlib.sha256(data).hexdigest())
        (directory / "features.json").write_text(json.dumps({"schema": "b5.action-features.v1", "features": ["x", "rank"]}))
        games = []
        for index in range(1, 7):
            seed = index + offset
            split = "train" if index < 5 else "validation"
            label = index % 2
            count = 4 + (index - 1) % 5 if multiplayer else 2
            seat = f"seat-{count}" if multiplayer else "seat-1"
            rows = [{"schema": "b5.action-training-row.v1", "match": str(seed), "featureSchema": "b5.action-features.v1", "split": split, "seed": seed,
                     "seat": seat, "features": [label * 10 + i / 100, i % 2], "label": label, "propensity": .8} for i in range(40)]
            spec = {"seed": seed, "decks": [f"deck-{i}" for i in range(count)], "rotation": count - 1}
            if multiplayer and context:
                for row in rows:
                    row.update(playerCount=count, decks=spec["decks"], rotation=spec["rotation"])
            encoded = "".join(json.dumps(row) + "\n" for row in rows).encode()
            (directory / f"{seed}.jsonl").write_bytes(encoded)
            games.append({"status": "finished", "label": label, "rejected": 0, "attempt": str(directory), "job": {"key": str(seed), "split": split, "spec": spec, "subject": seat},
                          "dataHash": hashlib.sha256(encoded).hexdigest(), "provenance": {"sourceHash": source}})
        (directory / "summary.json").write_text(json.dumps({"evaluated": 6, "planned": 6, "finished": 6, "sourceHash": source, "games": games}))

    def test_fits_multiplayer_seats_and_preserves_table_coverage(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            self.fixture(directory, multiplayer=True)
            fit_module["fit"](directory, directory / "models", "multiplayer-v1")
            for algorithm in ["decision-tree", "xgboost"]:
                player = json.loads((directory / f"models/multiplayer-v1-{algorithm}.json").read_text())
                self.assertEqual(player["provenance"]["playerCounts"], [4, 5, 6, 7, 8])
                self.assertEqual(player["provenance"]["trainingMatches"], 4)
            # Earlier rows remain readable using the table context in their verified jobs.
            self.fixture(directory, multiplayer=True, context=False)
            _, _, rows, _ = fit_module["dataset"](directory)
            self.assertEqual({r["playerCount"] for split in rows.values() for r in split}, {4, 5, 6, 7, 8})

    def test_rejects_multiplayer_rows_bound_to_the_wrong_table(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            for field, value in [("playerCount", 8), ("rotation", 0), ("decks", ["wrong-deck"]), ("seat", "seat-8")]:
                with self.subTest(field=field):
                    self.fixture(directory, multiplayer=True)
                    summary = json.loads((directory / "summary.json").read_text())
                    lines = (directory / "1.jsonl").read_text().splitlines()
                    row = json.loads(lines[0]); row[field] = value
                    lines[0] = json.dumps(row)
                    data = ("\n".join(lines) + "\n").encode()
                    (directory / "1.jsonl").write_bytes(data)
                    summary["games"][0]["dataHash"] = hashlib.sha256(data).hexdigest()
                    (directory / "summary.json").write_text(json.dumps(summary))
                    with self.assertRaisesRegex(ValueError, "completed game"):
                        fit_module["dataset"](directory)

    def test_combines_disjoint_collections_and_records_both_lineages(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            old, new = directory / "old", directory / "new"
            old.mkdir(); new.mkdir()
            self.fixture(old)
            self.fixture(new, offset=10)
            fit_module["fit"](new, directory / "models", "combined-v2", [old])
            player = json.loads((directory / "models/combined-v2-xgboost.json").read_text())
            self.assertEqual(player["provenance"]["trainingMatches"], 8)
            self.assertEqual(player["provenance"]["validationMatches"], 4)
            self.assertEqual(len(player["provenance"]["collections"]), 2)
            with self.assertRaisesRegex(ValueError, "overlap"):
                fit_module["combined_dataset"](old, [old])
            self.fixture(new, offset=10, source="different-runtime")
            with self.assertRaisesRegex(ValueError, "same frozen runtime"):
                fit_module["combined_dataset"](new, [old])

    def test_fits_both_models_and_checks_native_export(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            self.fixture(directory)
            fit_module["fit"](directory, directory / "models", "test-v1")
            report = json.loads((directory / "models/fit-report.json").read_text())
            self.assertEqual(set(report["models"]), {"decision-tree", "xgboost"})
            for model in report["models"].values():
                self.assertLessEqual(model["exportMaxAbsoluteError"], 2e-6)
            player = json.loads((directory / "models/test-v1-xgboost.json").read_text())
            self.assertEqual(player["provenance"]["fitSeeds"], [1, 2, 3, 4, 5, 6])
            self.assertEqual(player["calibration"], "experimental")

    def test_refuses_corrupted_data_and_config(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            self.fixture(directory)
            (directory / "1.jsonl").write_text("changed")
            with self.assertRaisesRegex(ValueError, "data changed"):
                fit_module["dataset"](directory)
            (directory / "run.json").write_text("{}")
            with self.assertRaisesRegex(ValueError, "configuration changed"):
                fit_module["dataset"](directory)

    def test_refuses_inadequate_completion(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            self.fixture(directory)
            summary = json.loads((directory / "summary.json").read_text())
            summary["finished"] = 2
            (directory / "summary.json").write_text(json.dumps(summary))
            with self.assertRaisesRegex(ValueError, "Too few completed"):
                fit_module["dataset"](directory)


if __name__ == "__main__":
    unittest.main()
