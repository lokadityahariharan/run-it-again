"""Run: python3 -m unittest discover ingest"""
from __future__ import annotations
import csv
import tempfile
import unittest
from collections import defaultdict
from pathlib import Path

from ingest import REPO_DIR, IngestError, ingest, parse_actions, parse_seconds

FIELDS = ["#", "Title", "Result", "Duration", "Media In Point", "Media Out Point", "Team", "Game", "Date", "Pd.", "Clock", "Player", "Play Type", "Synergy String"]
EMORY = "Emory University Eagles"
CMU = "Carnegie Mellon Tartans"


def make_game(root: Path, rows: list[dict], durations: list[str] | None = None, name: str = "Emory@CarnegieMellon - Feb 22, 2026") -> Path:
	folder = root / name
	(folder / "video").mkdir(parents=True)
	with (folder / "Export.csv").open("w", newline="", encoding="utf-8-sig") as csv_file:
		writer = csv.DictWriter(csv_file, fieldnames=FIELDS)
		writer.writeheader()
		for row in rows:
			writer.writerow({"Game": "EUE@CMT", "Date": "2/22/2026", "Pd.": "1", "Result": "Make 2 Pts", "Duration": "0:10.0", **row})
	entries = "".join(f'<entry><title>{i} x</title><duration value="{d}" /><ref href="video\\{i}.mp4" /></entry>' for i, d in enumerate(durations or [row.get("Duration", "0:10.0") for row in rows], start=1))
	(folder / "Edit.asx").write_text(f"<asx><title>{name}</title>{entries}</asx>", encoding="utf-8")
	for i in range(1, len(rows) + 1):
		(folder / "video" / f"{i}.mp4").write_bytes(b"")
	return folder


def row(**values: str) -> dict:
	defaults = {"Team": EMORY, "Clock": "19:00", "Media In Point": "1:00.00", "Media Out Point": "1:10.00", "Play Type": "Spot Up", "Synergy String": "4 Darren Rubin > Spot-Up > No Dribble Jumper > Make 2 Pts"}
	return {**defaults, **values}


class ParseActionsTest(unittest.TestCase):
	def test_pairs_players_with_play_types_in_order(self) -> None:
		actions = parse_actions("4 Darren Rubin > P&R Ball Handler > Right P&R > Ball Delivered > 1 Carnegie Johnson > Spot-Up > No Dribble Jumper > Make 3 Pts", ["P&R BH", "Spot Up"])
		self.assertEqual(actions, [
			{"seq": 1, "jersey": "4", "player": "Darren Rubin", "play_type": "P&R BH"},
			{"seq": 2, "jersey": "1", "player": "Carnegie Johnson", "play_type": "Spot Up"},
		])

	def test_ignores_player_column_defenders(self) -> None:
		# Player column for this clip was "Luke Kolaja, Isaac Higgs"; Kolaja never appears in the string.
		actions = parse_actions("15 Nikola Dimitrijevic > Post-Up > Left Block > Ball Delivered > 10 Isaac Higgs > Spot-Up > Miss 3 Pts", ["Post Up", "Spot Up"])
		self.assertEqual([a["player"] for a in actions], ["Nikola Dimitrijevic", "Isaac Higgs"])

	def test_recovers_play_type_from_string_when_column_blank(self) -> None:
		actions = parse_actions("32 Robert Uhl > Post-Up > Right Block > To Hook > Make 2 Pts", [])
		self.assertEqual(actions, [{"seq": 1, "jersey": "32", "player": "Robert Uhl", "play_type": "Post Up"}])

	def test_skips_non_possessions_and_empty_trailing_labels(self) -> None:
		self.assertEqual(parse_actions("3 Sam Adusei > Non Possession > Foul", []), [])
		actions = parse_actions("0 Jeston Beatty > P&R Ball Handler > High P&R > Ball Delivered > 24 Major Rainey > ", [])
		self.assertEqual([(a["player"], a["play_type"]) for a in actions], [("Jeston Beatty", "P&R BH")])

	def test_parse_seconds(self) -> None:
		self.assertEqual(parse_seconds("0:22.9"), 22.9)
		self.assertEqual(parse_seconds("1:02:03.5"), 3723.5)
		self.assertIsNone(parse_seconds("N/A"))


class LoadGameTest(unittest.TestCase):
	def setUp(self) -> None:
		self.tmp = tempfile.TemporaryDirectory()
		self.root = Path(self.tmp.name)

	def tearDown(self) -> None:
		self.tmp.cleanup()

	def test_clip_numbers_follow_row_position_not_hash_column(self) -> None:
		make_game(self.root, [row(**{"#": "1"}), row(**{"#": "1", "Clock": "18:00", "Media In Point": "2:00.00"})])
		clips = ingest(self.root)["clips"]
		self.assertEqual([(c["clip_no"], c["source_path"].split("/", 1)[1]) for c in clips], [(1, "video/1.mp4"), (2, "video/2.mp4")])

	def test_drops_exact_duplicate_rows(self) -> None:
		make_game(self.root, [row(), row(), row(Clock="18:00", **{"Media In Point": "2:00.00"})])
		self.assertEqual([c["clip_no"] for c in ingest(self.root)["clips"]], [1, 3])

	def test_game_fields_and_result_buckets(self) -> None:
		make_game(self.root, [row(Result="Turnover"), row(Team=CMU, Result="Run Offense", Clock="18:00", **{"Media In Point": "2:00.00"}), row(Team="", Result="", **{"Play Type": "", "Synergy String": "3 Sam Adusei > Non Possession > Foul", "Clock": "", "Media In Point": "3:00.00"})])
		data = ingest(self.root)
		game = data["games"][0]
		self.assertEqual((game["id"], game["opponent"], game["location"], game["clip_count"]), ("2026-02-22-eue-at-cmt", EMORY, "home", 3))
		self.assertEqual([(c["result_bucket"], c["quizzable"]) for c in data["clips"]], [("turnover", True), (None, True), (None, False)])

	def test_playlist_mismatch_is_an_error(self) -> None:
		make_game(self.root, [row(), row(Clock="18:00", **{"Media In Point": "2:00.00"})], durations=["0:10.0", "0:12.0"])
		with self.assertRaisesRegex(IngestError, "row 2 lasts"):
			ingest(self.root)

	def test_nested_duplicate_game_folder_is_skipped(self) -> None:
		outer = make_game(self.root, [row()])
		make_game(outer, [row()])
		self.assertEqual(len(ingest(self.root)["games"]), 1)


@unittest.skipUnless(any(REPO_DIR.glob("*/Export.csv")), "no game exports in the repo")
class RealExportsTest(unittest.TestCase):
	@classmethod
	def setUpClass(cls) -> None:
		cls.data = ingest(REPO_DIR)

	def test_every_game_loads(self) -> None:
		self.assertEqual(len(self.data["games"]), len(list(REPO_DIR.glob("*/Export.csv"))))

	def test_no_player_credited_to_two_teams(self) -> None:
		teams: dict[str, set[str]] = defaultdict(set)
		for clip in self.data["clips"]:
			for action in clip["actions"]:
				teams[action["player"]].add(clip["offense_team"])
		self.assertEqual({player: t for player, t in teams.items() if len(t) > 1}, {})

	def test_every_quizzable_clip_has_a_primary_action(self) -> None:
		for clip in self.data["clips"]:
			if clip["quizzable"]:
				self.assertEqual(clip["actions"][0]["seq"], 1, clip["id"])


if __name__ == "__main__":
	unittest.main()
