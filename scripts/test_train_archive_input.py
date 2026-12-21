import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

import siphon_slice_matches as siphon
from canon_match_write import _utc_db_time, server_key_from_label
from train_archive_input import load_training_archive, merge_training_matches


class TrainingArchiveTest(unittest.TestCase):
    def test_canonical_server_keys_cover_the_whole_training_fleet(self):
        for n in range(1, 6):
            self.assertEqual(server_key_from_label(f"BlackBerry {n} (TR{n})"), f"tr{n}")

    def test_canonical_times_are_stored_as_utc_not_session_time(self):
        moment = datetime.fromisoformat("2026-12-22T00:54:58+03:00")
        self.assertEqual(_utc_db_time(moment), datetime(2026, 12, 21, 21, 54, 58))

    def test_scored_backup_slice_across_servers_and_live_size_limit(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            now = datetime.now(timezone.utc).replace(microsecond=0)
            start = now - timedelta(minutes=45)
            end = start + timedelta(minutes=5)

            def line(at, content):
                return f"[{at:%Y.%m.%d-%H.%M.%S}:000][0]{content}\n"

            events = (
                line(start - timedelta(seconds=3), "LogWorld: SeamlessTravel to: /Game/Oskil_River_AAS_v1")
                + line(start, "LogGameMode: Match State Changed from WaitingToStart to InProgress")
                + line(end, "LogGameMode: Match State Changed from InProgress to WaitingPostMatch")
            )
            staging = line(start - timedelta(minutes=4), "test staging data")
            after = end + timedelta(seconds=1)
            winner = line(after, "LogSquadGameEvents: Display: Team 1, China (PLA) has "
                          "won the match with 39 Tickets on layer Oskil River AAS v1 (level Oskil)!")
            loser = line(after, "LogSquadGameEvents: Display: Team 2, Ukraine (AFU) has "
                         "lost the match with 0 Tickets on layer Oskil River AAS v1 (level Oskil)!")
            for server in ("TR1", "TR2"):
                live = root / server / "_live" / "SquadGame.log"
                live.parent.mkdir(parents=True)
                live.write_text(events + winner, encoding="utf-8")
                backup = live.parent.parent / f"{start:%Y-%m}" / "SquadGame-backup-01.log"
                backup.parent.mkdir()
                backup.write_text(staging + events + winner + loser, encoding="utf-8")

            env = {
                "BB_LOG_ARCHIVE_ROOT": str(root),
                "BB_TRAIN_ARCHIVE_PULL_STARTED_AT": now.isoformat(),
                "BB_VERIFY_AFTER_SLICE": "0",
                "BB_FILL_PUBLIC_PLAYERS": "0",
            }
            self.assertEqual(siphon.run_slice(env)["new"], 2)
            catalog, records = load_training_archive(root)
            self.assertEqual(len(records), 2)
            self.assertGreaterEqual(datetime.fromisoformat(catalog["through"]), now - timedelta(minutes=2))
            self.assertLess(datetime.fromisoformat(catalog["through"]), now)
            for row in records:
                match = row["match"]
                self.assertEqual(match["end"], end)
                sliced = match["logPath"].read_text(encoding="utf-8")
                self.assertIn("test staging data", sliced)
                self.assertIn("lost the match", sliced)
                self.assertEqual((match["score1"], match["score2"]), (39, 0))
            log = records[0]["match"]["logPath"]
            with log.open("r+b") as output:
                output.truncate(190_000_000)
            _, reloaded = load_training_archive(root)
            matches = merge_training_matches([], reloaded, lambda _: "TR1")
            self.assertEqual({match["serverKey"] for match in matches}, {"TR1", "TR2"})
            log.unlink()
            _, reloaded = load_training_archive(root)
            self.assertEqual(sum("match" in row for row in reloaded), 1)

    def test_malformed_catalog_cannot_claim_empty_coverage(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "training-discovery.json").write_text(json.dumps({"matches": []}))
            self.assertEqual(load_training_archive(root), ({}, []))


if __name__ == "__main__":
    unittest.main()
