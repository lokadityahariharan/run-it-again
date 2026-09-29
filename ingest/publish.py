"""Publish data/clips.json to Supabase and clip videos to Cloudflare R2.

Usage:
	python3 ingest/publish.py db                      # upsert orgs, games, clips, actions
	python3 ingest/publish.py video --team Emory      # upload that opponent's clips to R2
	python3 ingest/publish.py video --team Emory --dry-run
	python3 ingest/publish.py codes                   # show (or create) the team's sign-in codes
	python3 ingest/publish.py codes --rotate          # replace both codes
	python3 ingest/publish.py test-team               # create the local test team (cmu-local) and its codes
	python3 ingest/publish.py demo-team               # create the demo team (cmu-demo): your own team on the real site

Reads credentials from .env.local in the repo (see .env.example). Uploads are
resumable: clips already in the bucket with the same size are skipped.
"""
from __future__ import annotations
import argparse
import hashlib
import hmac
import json
import os
import secrets
import sys
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

REPO_DIR = Path(__file__).resolve().parent.parent
BATCH = 200


# Config ------------------------------------------------------------------------

def load_env(path: Path = REPO_DIR / ".env.local") -> None:
	"""Load KEY=VALUE lines into os.environ without overriding real env vars."""
	if not path.exists():
		sys.exit(f"error: {path.name} not found (see .env.example)")
	for line in path.read_text(encoding="utf-8").splitlines():
		line = line.strip()
		if not line or line.startswith("#") or "=" not in line:
			continue
		key, value = line.split("=", 1)
		os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def require_env(*names: str) -> list[str]:
	missing = [name for name in names if not os.environ.get(name)]
	if missing:
		sys.exit(f"error: set {', '.join(missing)} in .env.local (see .env.example)")
	return [os.environ[name] for name in names]


# Supabase (PostgREST) --------------------------------------------------------------

def supabase_request(method: str, path: str, body: object = None, prefer: str = "return=minimal") -> object:
	url, key = require_env("SUPABASE_URL", "SUPABASE_SECRET_KEY")
	headers = {"apikey": key, "Content-Type": "application/json", "Prefer": prefer}
	if not key.startswith("sb_"):
		headers["Authorization"] = f"Bearer {key}"  # legacy service_role JWT
	data = json.dumps(body).encode() if body is not None else None
	request = urllib.request.Request(f"{url.rstrip('/')}/rest/v1/{path}", data=data, method=method, headers=headers)
	try:
		text = urllib.request.urlopen(request, timeout=60).read()
		return json.loads(text) if text else None
	except urllib.error.HTTPError as error:
		sys.exit(f"error: Supabase {method} {path.split('?')[0]} failed ({error.code}): {error.read().decode(errors='replace')[:500]}")


def id_filter(column: str, ids: list[str]) -> str:
	return f"{column}=in.({','.join(json.dumps(i) for i in ids)})"


def upsert(table: str, rows: list[dict], on_conflict: str = "id") -> None:
	for start in range(0, len(rows), BATCH):
		supabase_request("POST", f"{table}?on_conflict={on_conflict}", rows[start:start + BATCH], "resolution=merge-duplicates,return=minimal")


def publish_db(data: dict, dry_run: bool) -> None:
	org = data["org"]
	games = [{key: game[key] for key in ("id", "game_code", "date", "opponent", "location", "folder", "clip_count")} | {"org_id": org["id"]} for game in data["games"]]
	clip_columns = ("id", "game_id", "clip_no", "offense_team", "period", "clock", "duration_s", "result_raw", "result_bucket", "synergy_string", "quizzable", "video_key")
	clips = [{key: clip[key] for key in clip_columns} for clip in data["clips"]]
	actions = [{"clip_id": clip["id"], **action} for clip in data["clips"] for action in clip["actions"]]
	print(f"{'would upsert' if dry_run else 'upserting'}: 1 org, {len(games)} games, {len(clips)} clips, {len(actions)} actions")
	if dry_run:
		return
	upsert("orgs", [{key: org[key] for key in ("id", "name", "home_team", "home_code")}])
	upsert("games", games)
	upsert("clips", clips)
	# Replace actions wholesale so a re-export with fewer actions leaves no stale rows.
	clip_ids = [clip["id"] for clip in clips]
	for start in range(0, len(clip_ids), BATCH):
		supabase_request("DELETE", f"clip_actions?{id_filter('clip_id', clip_ids[start:start + BATCH])}")
	upsert("clip_actions", actions, "clip_id,seq")
	print("done")


# Sign-in codes --------------------------------------------------------------------

# No 0/O/1/I/L so codes survive being read off a projector (same alphabet as web/lib/session.ts).
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


def new_code() -> str:
	return "".join(secrets.choice(CODE_ALPHABET) for _ in range(6))


def publish_codes(data: dict, rotate: bool) -> None:
	org_id = data["org"]["id"]
	rows = supabase_request("GET", f"org_codes?org_id=eq.{org_id}&select=player_code,coach_code", prefer="")
	if rows and not rotate:
		codes = rows[0]
	else:
		codes = {"player_code": new_code(), "coach_code": new_code()}
		upsert("org_codes", [{"org_id": org_id, **codes}], "org_id")
		print("created new codes" if not rows else "rotated codes")
	print(f"player code: {codes['player_code']}   (share with players)")
	print(f"coach code:  {codes['coach_code']}   (staff only: unlocks the dashboard and hosting)")


def publish_side_team(data: dict, kind: str) -> None:
	"""
	A team that borrows the real team's film but keeps its own names and results.
	"local": for your laptop only (the deployed site refuses its codes).
	"demo": works on the real site, for demos and your own use, so none of it
	lands in the real team's history.
	"""
	org = data["org"]
	team_id = f"{org['id']}-{kind}"
	label = "local testing" if kind == "local" else "demo"
	upsert("orgs", [{"id": team_id, "name": f"{org['name']} ({label})", "home_team": org["home_team"], "home_code": org["home_code"], "film_org_id": org["id"], "is_sandbox": kind == "local"}])
	rows = supabase_request("GET", f"org_codes?org_id=eq.{team_id}&select=player_code,coach_code", prefer="")
	codes = rows[0] if rows else {"player_code": new_code(), "coach_code": new_code()}
	if not rows:
		upsert("org_codes", [{"org_id": team_id, **codes}], "org_id")
	where = "only on your local copy; the deployed site refuses these codes" if kind == "local" else "on the real site; separate from the real team's history"
	print(f"{label} team: {team_id}  ({where})")
	print(f"{label} player code: {codes['player_code']}")
	print(f"{label} coach code:  {codes['coach_code']}")
	if kind == "local":
		print(f"make sure .env.local has: ORG_ID={team_id}")


# R2 (S3 API, Signature V4) --------------------------------------------------------

def sign_v4(method: str, url: str, payload_hash: str, access_key: str, secret_key: str, region: str, now: datetime, headers: dict[str, str] | None = None, service: str = "s3") -> dict[str, str]:
	"""Return request headers (including Authorization) for an AWS SigV4-signed request."""
	parts = urllib.parse.urlsplit(url)
	amz_date = now.strftime("%Y%m%dT%H%M%SZ")
	day = amz_date[:8]
	signed = {"host": parts.netloc, "x-amz-content-sha256": payload_hash, "x-amz-date": amz_date}
	signed.update({name.lower(): value.strip() for name, value in (headers or {}).items()})
	names = sorted(signed)
	query = "&".join(sorted(f"{urllib.parse.quote(k, safe='-_.~')}={urllib.parse.quote(v, safe='-_.~')}" for k, v in urllib.parse.parse_qsl(parts.query, keep_blank_values=True)))
	canonical = "\n".join([method, parts.path or "/", query, "".join(f"{name}:{signed[name]}\n" for name in names), ";".join(names), payload_hash])
	scope = f"{day}/{region}/{service}/aws4_request"
	to_sign = "\n".join(["AWS4-HMAC-SHA256", amz_date, scope, hashlib.sha256(canonical.encode()).hexdigest()])
	key = f"AWS4{secret_key}".encode()
	for part in (day, region, service, "aws4_request"):
		key = hmac.new(key, part.encode(), hashlib.sha256).digest()
	signature = hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()
	result = {name: value for name, value in signed.items() if name != "host"}
	result["Authorization"] = f"AWS4-HMAC-SHA256 Credential={access_key}/{scope}, SignedHeaders={';'.join(names)}, Signature={signature}"
	return result


class R2:
	def __init__(self) -> None:
		account, self.access_key, self.secret_key, self.bucket = require_env("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET")
		self.endpoint = f"https://{account}.r2.cloudflarestorage.com"

	def _request(self, method: str, key: str, body: bytes = b"", headers: dict[str, str] | None = None) -> urllib.request.Request:
		url = f"{self.endpoint}/{self.bucket}/{urllib.parse.quote(key, safe='/-_.~')}"
		payload_hash = hashlib.sha256(body).hexdigest()
		signed = sign_v4(method, url, payload_hash, self.access_key, self.secret_key, "auto", datetime.now(timezone.utc), headers)
		return urllib.request.Request(url, data=body if method == "PUT" else None, method=method, headers=signed)

	def size(self, key: str) -> int | None:
		try:
			with urllib.request.urlopen(self._request("HEAD", key), timeout=30) as response:
				return int(response.headers["Content-Length"])
		except urllib.error.HTTPError as error:
			if error.code == 404:
				return None
			raise

	def put(self, key: str, body: bytes, content_type: str) -> None:
		urllib.request.urlopen(self._request("PUT", key, body, {"Content-Type": content_type}), timeout=300).read()


def publish_video(data: dict, film_dir: Path, team_query: str, include_home: bool, dry_run: bool, workers: int) -> None:
	opponents = sorted({game["opponent"] for game in data["games"] if team_query.lower() in game["opponent"].lower()})
	if len(opponents) != 1:
		sys.exit(f"error: --team {team_query!r} matches {opponents or 'no teams'}; be more specific")
	opponent = opponents[0]
	game_ids = {game["id"] for game in data["games"] if game["opponent"] == opponent}
	teams = {opponent, data["org"]["home_team"]} if include_home else {opponent}
	clips = [clip for clip in data["clips"] if clip["game_id"] in game_ids and clip["quizzable"] and clip["offense_team"] in teams]
	total_bytes = sum((film_dir / clip["source_path"]).stat().st_size for clip in clips)
	print(f"{opponent}: {len(game_ids)} games, {len(clips)} clips, {total_bytes / 1e9:.2f} GB")
	if dry_run:
		return

	r2 = R2()

	def upload(clip: dict) -> str:
		body = (film_dir / clip["source_path"]).read_bytes()
		if r2.size(clip["video_key"]) == len(body):
			return "skipped"
		r2.put(clip["video_key"], body, "video/mp4")
		return "uploaded"

	counts = {"uploaded": 0, "skipped": 0}
	done: list[str] = []
	failures: list[str] = []
	with ThreadPoolExecutor(max_workers=workers) as pool:
		futures = {pool.submit(upload, clip): clip for clip in clips}
		for i, future in enumerate(as_completed(futures), start=1):
			clip = futures[future]
			try:
				counts[future.result()] += 1
				done.append(clip["id"])
			except Exception as error:  # keep going; report at the end
				failures.append(f"{clip['id']}: {error}")
			print(f"\r{i}/{len(clips)}  uploaded {counts['uploaded']}  skipped {counts['skipped']}  failed {len(failures)}", end="", flush=True)
	print()
	if os.environ.get("SUPABASE_URL") and os.environ.get("SUPABASE_SECRET_KEY"):
		for start in range(0, len(done), BATCH):
			supabase_request("PATCH", f"clips?{id_filter('id', done[start:start + BATCH])}", {"video_uploaded": True})
		print(f"marked {len(done)} clips as uploaded in Supabase")
	if failures:
		print("\n".join(["failed:", *failures[:20]]), file=sys.stderr)
		sys.exit(1)


def main() -> None:
	parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
	parser.add_argument("--data", type=Path, default=REPO_DIR / "data" / "clips.json")
	parser.add_argument("--film-dir", type=Path, default=None, help="folder containing the game folders (default: $FILM_DIR or the repo)")
	commands = parser.add_subparsers(dest="command", required=True)
	db = commands.add_parser("db", help="upsert orgs, games, clips, and actions into Supabase")
	video = commands.add_parser("video", help="upload one opponent's quizzable clips to R2")
	video.add_argument("--team", required=True, help="part of the opponent's name, e.g. Emory")
	video.add_argument("--include-home", action="store_true", help="also upload our own possessions from those games (self-scout)")
	video.add_argument("--workers", type=int, default=4)
	codes = commands.add_parser("codes", help="show or create the team's sign-in codes")
	codes.add_argument("--rotate", action="store_true", help="replace both codes")
	commands.add_parser("test-team", help="create the local test team and its codes")
	commands.add_parser("demo-team", help="create the demo team (works on the real site) and its codes")
	for command in (db, video):
		command.add_argument("--dry-run", action="store_true", help="show what would be published without sending anything")
	args = parser.parse_args()
	load_env()
	target = urllib.parse.urlsplit(os.environ.get("SUPABASE_URL", "")).hostname or "(no SUPABASE_URL)"
	print(f"using Supabase {target}")
	data = json.loads(args.data.read_text(encoding="utf-8"))
	if args.command == "db":
		publish_db(data, args.dry_run)
	elif args.command == "codes":
		publish_codes(data, args.rotate)
	elif args.command in ("test-team", "demo-team"):
		publish_side_team(data, "local" if args.command == "test-team" else "demo")
	else:
		film_dir = (args.film_dir or Path(os.environ.get("FILM_DIR", REPO_DIR))).resolve()
		publish_video(data, film_dir, args.team, args.include_home, args.dry_run, args.workers)


if __name__ == "__main__":
	main()
