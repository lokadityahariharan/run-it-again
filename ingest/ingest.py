"""Turn Synergy game exports into data/clips.json (spec §3).

Usage: python3 ingest/ingest.py [--film-dir DIR] [--out data/clips.json]

Each game folder holds Export.csv (one row per clip), Edit.asx (playlist), and
video/N.mp4. Row N of Export.csv is playlist entry N is video/N.mp4; the `#`
column is not reliable (Synergy can renumber it when it duplicates clips).
"""
from __future__ import annotations
import argparse
import csv
import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path

REPO_DIR = Path(__file__).resolve().parent.parent

# The program whose film this is. Its possessions are self-scout; every other
# team is an opponent.
ORG = {"id": "cmu", "name": "Carnegie Mellon", "home_team": "Carnegie Mellon Tartans", "home_code": "CMT"}

# Synergy String play-type labels → the short labels used in the Play Type column.
PLAY_TYPE_LABELS = {
	"P&R Ball Handler": "P&R BH",
	"P&R Roll Man": "P&R Roll Man",
	"Spot-Up": "Spot Up",
	"Transition": "Transition",
	"Offensive Rebound": "Off Reb",
	"Post-Up": "Post Up",
	"Cut": "Cut",
	"Hand Off": "Handoff",
	"ISO": "Iso",
	"Off Screen": "Off Screen",
}
NON_PLAY_LABELS = {"Non Possession", "No Play Type"}

RESULT_BUCKETS = {
	"Make 2 Pts": "make", "Make 3 Pts": "make",
	"Miss 2 Pts": "miss", "Miss 3 Pts": "miss",
	"Turnover": "turnover", "Shot Clock Violation": "turnover",
	"Free Throw": "fouled", "Foul": "fouled", "Non Shooting Foul": "fouled",
}

PLAYER_TOKEN = re.compile(r"^(\d+) (\S.*)$")


class IngestError(Exception):
	pass


def parse_actions(synergy_string: str, play_types: list[str]) -> list[dict]:
	"""Pair each player in the Synergy String with the play type they ran.

	Tokens like "4 Darren Rubin" start an action; the next token is that
	action's play-type label. The Play Type column lists the same actions in
	the same order, so it supplies the short label when present.
	"""
	tokens = [token.strip() for token in synergy_string.split(" > ")]
	raw: list[tuple[str, str, str]] = []
	for i, token in enumerate(tokens[:-1]):
		match = PLAYER_TOKEN.match(token)
		if match:
			raw.append((match.group(1), match.group(2).strip(), tokens[i + 1]))
	if play_types and len(play_types) == len(raw):
		labels = play_types
	else:
		if play_types:
			print(f"warning: {len(raw)} players but {len(play_types)} play types in {synergy_string!r}; using Synergy String labels", file=sys.stderr)
		labels = [PLAY_TYPE_LABELS.get(label, label) for _, _, label in raw]
	actions = []
	for (jersey, player, synergy_label), play_type in zip(raw, labels):
		if not play_type or synergy_label in NON_PLAY_LABELS:
			continue
		actions.append({"seq": len(actions) + 1, "jersey": jersey, "player": player, "play_type": play_type})
	return actions


def parse_seconds(value: str) -> float | None:
	"""'0:22.9' or '1:02:03.4' → seconds."""
	try:
		seconds = 0.0
		for part in value.strip().split(":"):
			seconds = seconds * 60 + float(part)
		return round(seconds, 2)
	except ValueError:
		return None


def read_playlist(asx_path: Path) -> list[float | None]:
	"""Durations of Edit.asx entries, in playlist order."""
	text = asx_path.read_text(encoding="utf-8", errors="replace")
	return [parse_seconds(value) for value in re.findall(r'<entry>.*?<duration value="([^"]*)"', text, re.S)]


def slug(value: str) -> str:
	return re.sub(r"[^a-z0-9]+", "-", value.lower().replace("@", " at ")).strip("-")


def load_game(csv_path: Path, film_dir: Path, org: dict) -> tuple[dict, list[dict], int]:
	"""Return (game, clips, duplicates_dropped) for one game folder."""
	folder = csv_path.parent
	with csv_path.open(newline="", encoding="utf-8-sig") as csv_file:
		rows = list(csv.DictReader(csv_file))
	if not rows:
		raise IngestError(f"{csv_path}: no rows")
	game_code = rows[0]["Game"].strip()
	date = datetime.strptime(rows[0]["Date"].strip(), "%m/%d/%Y").date().isoformat()
	teams = sorted({(row.get("Team") or "").strip() for row in rows} - {""})
	opponents = [team for team in teams if team != org["home_team"]]
	if len(opponents) != 1:
		raise IngestError(f"{csv_path}: expected {org['home_team']} and one opponent, found {teams}")
	away_code, _, home_code = game_code.partition("@")
	game_id = f"{date}-{slug(game_code)}"
	game = {
		"id": game_id,
		"game_code": game_code,
		"date": date,
		"opponent": opponents[0],
		"location": "home" if home_code == org["home_code"] else "away" if away_code == org["home_code"] else None,
		"folder": folder.name,
	}

	asx_path = folder / "Edit.asx"
	if asx_path.exists():
		durations = read_playlist(asx_path)
		if len(durations) != len(rows):
			raise IngestError(f"{folder.name}: Export.csv has {len(rows)} rows but Edit.asx has {len(durations)} entries")
		for position, (row, duration) in enumerate(zip(rows, durations), start=1):
			if parse_seconds(row["Duration"]) != duration:
				raise IngestError(f"{folder.name}: row {position} lasts {row['Duration']} but playlist entry {position} lasts {duration}s")

	clips = []
	seen: set[tuple[str, ...]] = set()
	duplicates = 0
	for position, row in enumerate(rows, start=1):
		fingerprint = (row["Media In Point"], row["Media Out Point"], row["Clock"], row["Synergy String"])
		if fingerprint in seen:
			duplicates += 1
			continue
		seen.add(fingerprint)
		video = folder / "video" / f"{position}.mp4"
		if not video.exists():
			raise IngestError(f"{folder.name}: missing video/{position}.mp4")
		play_types = [item.strip() for item in (row.get("Play Type") or "").split(",") if item.strip()]
		actions = parse_actions(row["Synergy String"], play_types)
		offense_team = (row.get("Team") or "").strip() or None
		result = row["Result"].strip()
		clips.append({
			"id": f"{game_id}-{position}",
			"game_id": game_id,
			"clip_no": position,
			"offense_team": offense_team,
			"period": int(row["Pd."]) if row["Pd."].strip().isdigit() else None,
			"clock": row["Clock"].strip() or None,
			"duration_s": parse_seconds(row["Duration"]),
			"result_raw": result or None,
			"result_bucket": RESULT_BUCKETS.get(result),
			"synergy_string": row["Synergy String"],
			"quizzable": bool(actions) and offense_team is not None,
			"video_key": f"{org['id']}/{game_id}/{position}.mp4",
			"source_path": video.relative_to(film_dir).as_posix(),
			"actions": actions,
		})
	return game, clips, duplicates


def ingest(film_dir: Path, org: dict = ORG) -> dict:
	# Shallowest first, so a stray nested copy of a game folder loses to the original.
	csv_paths = sorted(film_dir.rglob("Export.csv"), key=lambda path: (len(path.parts), str(path)))
	if not csv_paths:
		raise IngestError(f"no Export.csv files under {film_dir}")
	games: dict[str, dict] = {}
	clips: list[dict] = []
	for csv_path in csv_paths:
		game, game_clips, duplicates = load_game(csv_path, film_dir, org)
		if game["id"] in games:
			print(f"skipping {csv_path.parent}: duplicate of {games[game['id']]['folder']}", file=sys.stderr)
			continue
		if duplicates:
			print(f"{game['folder']}: dropped {duplicates} duplicate clips", file=sys.stderr)
		game["clip_count"] = len(game_clips)
		games[game["id"]] = game
		clips.extend(game_clips)
	return {
		"org": org,
		"games": sorted(games.values(), key=lambda game: game["id"]),
		"clips": sorted(clips, key=lambda clip: (clip["game_id"], clip["clip_no"])),
	}


def main() -> None:
	parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
	parser.add_argument("--film-dir", type=Path, default=Path(os.environ.get("FILM_DIR", REPO_DIR)), help="folder containing the game folders (default: $FILM_DIR or the repo)")
	parser.add_argument("--out", type=Path, default=REPO_DIR / "data" / "clips.json")
	args = parser.parse_args()
	try:
		data = ingest(args.film_dir.resolve())
	except IngestError as error:
		sys.exit(f"error: {error}")
	args.out.parent.mkdir(parents=True, exist_ok=True)
	args.out.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
	quizzable = sum(clip["quizzable"] for clip in data["clips"])
	print(f"wrote {args.out}: {len(data['games'])} games, {len(data['clips'])} clips ({quizzable} quizzable)")


if __name__ == "__main__":
	main()
