import { connection } from "next/server";
import { getOrg, listTeams } from "@/lib/film";

export default async function Home() {
	await connection(); // team list and uploads change over time; always read fresh
	const org = await getOrg();
	const teams = await listTeams(org);
	const defaultTeam = org.upcoming_opponent && teams.some((t) => t.name === org.upcoming_opponent) ? org.upcoming_opponent : teams[0]?.name;

	return (
		<div className="home">
			<form className="panel" action="/quiz" method="get">
				<label htmlFor="team">Opponent</label>
				<select id="team" name="team" defaultValue={defaultTeam}>
					{teams.map((team) => (
						<option key={team.name} value={team.name}>
							{team.name}{team.videoClips ? "" : " (stats only)"}
						</option>
					))}
				</select>
				<label htmlFor="count">Questions</label>
				<select id="count" name="count" defaultValue="10">
					<option value="5">5 (about 3 min)</option>
					<option value="10">10 (about 6 min)</option>
					<option value="15">15 (about 9 min)</option>
				</select>
				<button className="button" type="submit">Start quiz</button>
				<p className="hint">Teams without uploaded video get stat questions only.</p>
			</form>
			<section className="panel">
				<div className="meta">How it works</div>
				<h2>Watch the film.<br />Call the answer.</h2>
				<ul>
					<li><strong>Name it:</strong> watch a possession, then name the play type or the player.</li>
					<li><strong>Freeze frame:</strong> the clip stops early. Call what they&apos;re running, then watch it play out.</li>
					<li><strong>Tendencies:</strong> who runs the most P&amp;R, what a player goes to most, and true/false scouting calls.</li>
				</ul>
				<p className="hint">20 seconds per question once the choices appear. Every question comes from {org.name}&apos;s Synergy film.</p>
			</section>
		</div>
	);
}
