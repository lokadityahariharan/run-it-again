import Link from "next/link";
import { hostLiveSession } from "@/app/actions";
import TeamSelect from "@/app/components/TeamSelect";
import { requireCoach } from "@/lib/auth";
import { adminDb } from "@/lib/db";
import { getOrg, listTeams } from "@/lib/film";
import { listActiveSessions } from "@/lib/live";

export default async function HostSetup({ searchParams }: PageProps<"/live/host">) {
	const session = await requireCoach();
	const params = await searchParams;
	const org = await getOrg(session.orgId);
	const [teams, live] = await Promise.all([listTeams(org), listActiveSessions(adminDb(), session.orgId)]);
	const defaultTeam = org.upcoming_opponent && teams.some((t) => t.name === org.upcoming_opponent) ? org.upcoming_opponent : teams[0]?.name;
	return (
		<div className="home">
			<form className="panel" action={hostLiveSession}>
				<div className="meta">Host a live session</div>
				<TeamSelect teams={teams} defaultTeam={defaultTeam} />
				<label htmlFor="count">Questions</label>
				<select id="count" name="count" defaultValue="10">
					<option value="5">5</option>
					<option value="10">10</option>
					<option value="15">15</option>
				</select>
				<button className="button" type="submit">Create session</button>
				{params.error === "nofilm" && <p className="error-text">No tagged film for that team yet.</p>}
			</form>
			<section className="panel">
				<div className="meta">On the projector</div>
				<h2>Open this on the big screen.</h2>
				<ul>
					<li>Players join from their phones. After each answer comes the scoreboard: points for speed, streak bonuses, and a podium at the end, like Kahoot.</li>
					<li>Answers open when the clip freezes or ends, and reveal when time&apos;s up or everyone has answered.</li>
					<li>Enter, space, → or a presentation clicker advances.</li>
				</ul>
				{live.length > 0 && (
					<>
						<div className="meta">Already running</div>
						{live.map((s) => (
							<div key={s.id} className="row spread session-row">
								<span><strong>{s.team}</strong> · {s.status}</span>
								<Link className="button secondary small" href={`/live/host/${s.id}`}>Open</Link>
							</div>
						))}
					</>
				)}
			</section>
		</div>
	);
}
