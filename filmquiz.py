from __future__ import annotations
import csv
import json
import random
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse
BASE_DIR = Path(__file__).parent
CSV_PATHS = sorted(BASE_DIR.glob("*.csv"))
CLIP_CSV_PATHS = sorted(BASE_DIR.rglob("Export.csv"))
PORT = 8000
def load_film_data() -> dict:
		if not CSV_PATHS and not CLIP_CSV_PATHS:
			raise FileNotFoundError("Add game folders containing Export.csv next to filmquiz.py before starting the app.")

		def number(value: str | None) -> float:
			try:
				return float(value or 0)
			except ValueError:
				return 0
		teams: dict[str, dict] = {}
		actions: set[str] = set()
		loaded_games: set[str] = set()
		def team_record(team_name: str) -> dict:
			return teams.setdefault(team_name, {"total": 0, "players": {}, "clips": []})

		def add_player(team_name: str, player_name: str, action: str, count: float = 1) -> None:
			if not player_name:
				return
			team = team_record(team_name)
			player = team["players"].setdefault(player_name, {"total": 0, "counts": {}})
			player["total"] += count
			player["counts"][action] = player["counts"].get(action, 0) + count
		# Clip-level exports are preferred because they include the game clock and
		# media in/out points. Each folder is treated as one game.
		seen_clip_games: set[tuple[str, str]] = set()
		for csv_path in sorted(CLIP_CSV_PATHS, key=lambda path: (len(path.parts), str(path))):
			with csv_path.open(newline="", encoding="utf-8-sig") as csv_file:
				reader = csv.DictReader(csv_file)
				rows = list(reader)
				fields = reader.fieldnames or []
			if not rows or not {"Team", "Player", "Play Type"}.issubset(fields):
				continue
			game_key = ((rows[0].get("Game") or "").strip(), (rows[0].get("Date") or "").strip())
			if game_key in seen_clip_games:
				continue
			seen_clip_games.add(game_key)
			game_name = csv_path.parent.name
			loaded_games.add(game_name)
			for row in rows:
				team_name = (row.get("Team") or "").strip()
				if not team_name:
					continue
				team = team_record(team_name)
				play_types = [item.strip() for item in (row.get("Play Type") or "").split(",") if item.strip()]
				players = [item.strip() for item in (row.get("Player") or "").split(",") if item.strip()]
				if not play_types:
					continue
				for action in play_types:
					actions.add(action)
					for player_name in players:
						add_player(team_name, player_name, action)
				team["total"] += 1
				team["clips"].append({
					"game": game_name,
					"player": row.get("Player", ""),
					"action": ", ".join(play_types),
					"clock": row.get("Clock", ""),
					"in_point": row.get("Media In Point", ""),
					"out_point": row.get("Media Out Point", ""),
					"result": row.get("Result", ""),
					"description": row.get("Synergy String", ""),
				})
		# Continue accepting the older summary exports during migration. A game
		# with a nested Export.csv is not loaded again from a duplicate summary.
		for csv_path in CSV_PATHS:
			if csv_path.stem in loaded_games:
				continue
			with csv_path.open(newline="", encoding="utf-8-sig") as csv_file:
				reader = csv.DictReader(csv_file)
				rows = list(reader)
				fieldnames = reader.fieldnames or []
				if not rows or "" not in fieldnames or "P&R BH" not in fieldnames:
					# Ignore transposed duplicates and box-score exports. Only the
					# player-by-play-type reports drive the film quiz.
					continue
			headers = [header for header in fieldnames if header and header != "Total"]
			actions.update(headers)
			# Each valid game export starts with a team summary row. Team rows
			# have the same total as that first summary row; player rows do not.
			first_team_total = number(rows[0].get("Total"))
			current_team: str | None = None
			for row in rows:
				name = (row.get("") or "").strip()
				if not name or name == "Total Clips":
					continue
				counts = {action: number(row.get(action)) for action in headers if number(row.get(action)) > 0}
				total = number(row.get("Total"))
				if total == first_team_total:
					current_team = name
					team_record(current_team)["total"] += total
					continue
				if current_team is None:
					continue
				team = team_record(current_team)
				player = team["players"].setdefault(name, {"total": 0, "counts": {}})
				player["total"] += total
				for action, count in counts.items():
					player["counts"][action] = player["counts"].get(action, 0) + count
			loaded_games.add(csv_path.stem)
		return {"actions": sorted(actions), "teams": teams, "source": f"{len(loaded_games)} games"}
FILM_DATA = load_film_data()
PAGE = r"""<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<title>Film Room Quiz</title>
	<style>
		:root { --ink:#17222d; --muted:#687581; --paper:#f4f1e9; --panel:#fffdf8; --line:#d9d4c8; --accent:#c84b2f; --accent-dark:#91311f; --green:#237a5a; }
		* { box-sizing:border-box; }
		body { margin:0; color:var(--ink); background:radial-gradient(circle at 90% 0%, #e8d9c4 0, transparent 36%), var(--paper); font-family: Georgia, 'Times New Roman', serif; }
		.shell { max-width:1080px; margin:0 auto; padding:34px 22px 64px; }
		header { display:flex; justify-content:space-between; gap:24px; align-items:end; border-bottom:2px solid var(--ink); padding-bottom:20px; }
		.kicker { color:var(--accent); font:700 12px/1.2 ui-sans-serif, system-ui, sans-serif; letter-spacing:.14em; text-transform:uppercase; }
		h1 { margin:8px 0 0; font-size:clamp(38px, 7vw, 78px); line-height:.9; letter-spacing:-.04em; font-weight:700; }
		.source { color:var(--muted); font:13px ui-sans-serif, system-ui, sans-serif; text-align:right; max-width:240px; }
		.layout { display:grid; grid-template-columns:280px 1fr; gap:22px; margin-top:24px; }
		.panel { background:var(--panel); border:1px solid var(--line); padding:20px; box-shadow:5px 5px 0 #ded8ca; }
		label { display:block; margin:0 0 7px; font:700 11px ui-sans-serif, system-ui, sans-serif; letter-spacing:.1em; text-transform:uppercase; }
		select, button { width:100%; border:1px solid var(--ink); border-radius:0; padding:12px 10px; background:#fff; color:var(--ink); font:15px Georgia, serif; }
		select { margin-bottom:18px; }
		button { cursor:pointer; background:var(--accent); color:#fff; font-weight:700; transition:transform .15s, background .15s; }
		button:hover { background:var(--accent-dark); transform:translateY(-2px); }
		.stats { display:grid; grid-template-columns:repeat(3, 1fr); gap:10px; margin-top:20px; }
		.stat { border-top:2px solid var(--ink); padding-top:8px; } .stat strong { display:block; font-size:26px; } .stat span { color:var(--muted); font:11px ui-sans-serif, system-ui, sans-serif; text-transform:uppercase; }
		.quiz { min-height:500px; display:flex; flex-direction:column; justify-content:center; }
		.quiz.empty { align-items:center; text-align:center; } .quiz.empty h2 { font-size:38px; margin:10px 0; }
		.question-meta { color:var(--accent); font:700 12px ui-sans-serif, system-ui, sans-serif; letter-spacing:.12em; text-transform:uppercase; }
		h2 { font-size:clamp(28px, 4vw, 48px); line-height:1.05; margin:14px 0 24px; }
		.answers { display:grid; gap:10px; } .answers button { background:transparent; color:var(--ink); text-align:left; font-size:18px; } .answers button:hover { background:#f5e7d8; }
		.answers button.correct { background:#dceee5; border-color:var(--green); color:#15543d; } .answers button.wrong { background:#f5ddd6; border-color:var(--accent-dark); }
		.feedback { min-height:52px; margin-top:18px; font:15px/1.45 ui-sans-serif, system-ui, sans-serif; } .feedback strong { color:var(--green); }
		.next { width:auto; min-width:150px; margin-top:5px; display:none; } .next.visible { display:block; }
		@media (max-width:720px) { .shell { padding:22px 15px 45px; } header { display:block; } .source { text-align:left; margin-top:15px; } .layout { grid-template-columns:1fr; } .quiz { min-height:430px; } }
	</style>
</head>
	<body>
		<main class="shell">
			<header><div><div class="kicker">Opponent preparation / film room</div><h1>Film Room<br>Quiz</h1></div><div class="source">Study the opponent.<br><strong id="source">Know their next move.</strong></div></header>
			<div class="layout">
				<aside class="panel">
					<label for="team">Team</label><select id="team"></select>
					<label for="mode">Quiz mode</label><select id="mode"><option value="player-action">Player → go-to move</option><option value="action-player">Action → likely player</option><option value="team-action">Team → favorite action</option><option value="true-false">Scouting statement: true or false</option></select>
					<label for="count">Questions</label><select id="count"><option>5</option><option selected>10</option><option>15</option></select>
					<button id="start">Start quiz</button>
					<div class="stats"><div class="stat"><strong id="score">0</strong><span>score</span></div><div class="stat"><strong id="progress">0/0</strong><span>progress</span></div><div class="stat"><strong id="accuracy">0%</strong><span>accuracy</span></div></div>
				</aside>
				<section id="quiz" class="panel quiz empty"><div class="question-meta">Ready when you are</div><h2>Know their habits.<br>Call the answer.</h2><p>Choose a team and quiz mode to begin.</p></section>
			</div>
		</main>
		<script>
			const data = __FILM_DATA__;
			const teamSelect = document.querySelector('#team');
			const quiz = document.querySelector('#quiz');
			let questions = [], current = 0, score = 0, answered = false;
			Object.keys(data.teams).forEach(team => teamSelect.add(new Option(team, team)));
			const esc = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
			const shuffle = values => [...values].sort(() => Math.random() - .5);
			const questionChoices = (choices, answer) => shuffle([answer, ...shuffle(choices.filter(choice => choice !== answer)).slice(0, 3)]);
			function actionTotals(team) { const totals = {}; Object.values(team.players).forEach(player => Object.entries(player.counts).forEach(([action, count]) => totals[action] = (totals[action] || 0) + count)); return totals; }
			function makeQuestions(teamName, mode, count) {
				const team = data.teams[teamName], players = Object.entries(team.players).filter(([, p]) => p.total > 0), actions = data.actions;
				const totals = actionTotals(team);
				const common = entries => entries.sort((a,b) => b[1] - a[1])[0];
				let made = [];
				if (mode === 'player-action') players.forEach(([name, player]) => { const answer = common(Object.entries(player.counts)); if (answer) made.push({text:`What does ${name} do most often when they have the ball?`, answer:answer[0], detail:`The film shows ${name} going to ${answer[0]} most often, with ${answer[1]} examples.`, choices:actions}); });
				if (mode === 'action-player') actions.forEach(action => { const ranked = players.map(([name,p]) => [name,p.counts[action] || 0]).sort((a,b) => b[1]-a[1]); if (ranked[0][1]) made.push({text:`Who do we see most often in ${action} situations?`, answer:ranked[0][0], detail:`${ranked[0][0]} leads this team in ${action} situations, with ${ranked[0][1]} examples.`, choices:players.map(([name])=>name)}); });
				if (mode === 'team-action') { const answer = common(Object.entries(totals)); made.push({text:`Which action does ${teamName} use most often?`, answer:answer[0], detail:`${answer[0]} is the team's most common action, with ${answer[1]} examples in the film.`, choices:actions}); }
				if (mode === 'true-false') players.forEach(([name, player]) => { const answer = common(Object.entries(player.counts)); if (answer) { const truth = Math.random() > .5, claimed = truth ? answer[0] : shuffle(actions.filter(action => action !== answer[0]))[0]; made.push({text:`${name} goes to ${claimed} more than anything else. Is that true?`, answer:truth ? 'True' : 'False', detail:`The film shows ${name}'s most common action is ${answer[0]}, with ${answer[1]} examples.`, choices:['True','False']}); } });
				if (!made.length) return [];
				const selected = [];
				while (selected.length < count) selected.push(...shuffle(made).slice(0, Math.min(count - selected.length, made.length)));
				return selected;
			}
			function render() { const q = questions[current]; if (!q) { quiz.className='panel quiz'; const finalAccuracy = questions.length ? Math.round(score / questions.length * 100) : 0; quiz.innerHTML=`<div class="question-meta">Session complete</div><h2>${score} / ${questions.length}</h2><p>You answered ${finalAccuracy}% correctly. Run it again with another mode or team.</p>`; return; } answered=false; document.querySelector('#progress').textContent=`${current+1}/${questions.length}`; quiz.className='panel quiz'; quiz.innerHTML=`<div class="question-meta">Question ${current+1} of ${questions.length}</div><h2>${esc(q.text)}</h2><div class="answers">${questionChoices(q.choices, q.answer).map(choice=>`<button data-answer="${esc(choice)}">${esc(choice)}</button>`).join('')}</div><div class="feedback"></div><button class="next">Next question</button>`; quiz.querySelectorAll('.answers button').forEach(button=>button.addEventListener('click', () => answer(button, q))); quiz.querySelector('.next').addEventListener('click', () => { current++; render(); }); }
			function answer(button, q) { if (answered) return; answered=true; const correct=button.dataset.answer === q.answer; if (correct) score++; quiz.querySelectorAll('.answers button').forEach(item => { item.disabled=true; if (item.dataset.answer === q.answer) item.classList.add('correct'); }); if (!correct) button.classList.add('wrong'); quiz.querySelector('.feedback').innerHTML=correct ? '<strong>Yes, correct.</strong>' : '<strong>No.</strong>'; quiz.querySelector('.next').classList.add('visible'); document.querySelector('#score').textContent=score; document.querySelector('#accuracy').textContent=Math.round(score/(current+1)*100)+'%'; }
			document.querySelector('#start').addEventListener('click', () => { questions=makeQuestions(teamSelect.value, document.querySelector('#mode').value, Number(document.querySelector('#count').value)); current=0; score=0; document.querySelector('#score').textContent='0'; document.querySelector('#accuracy').textContent='0%'; render(); });
		</script>
	</body>
</html>"""
class QuizHandler(BaseHTTPRequestHandler):
		def do_GET(self) -> None:
				if urlparse(self.path).path != "/":
						self.send_error(404)
						return
				page = PAGE.replace("__FILM_DATA__", json.dumps(FILM_DATA))
				content = page.encode("utf-8")
				self.send_response(200)
				self.send_header("Content-Type", "text/html; charset=utf-8")
				self.send_header("Content-Length", str(len(content)))
				self.end_headers()
				self.wfile.write(content)
		def log_message(self, format: str, *args: object) -> None:
				return
if __name__ == "__main__":
		print(f"Film Room Quiz running at http://localhost:{PORT}")
		ThreadingHTTPServer(("localhost", PORT), QuizHandler).serve_forever()
