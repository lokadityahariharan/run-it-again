import Link from "next/link";
import { connection } from "next/server";
import { joinLiveByCode } from "@/app/actions";
import TeamSelect from "@/app/components/TeamSelect";
import { getSession } from "@/lib/auth";
import { adminDb } from "@/lib/db";
import { getOrg, listTeams } from "@/lib/film";
import { listActiveSessions } from "@/lib/live";

export default async function Home({ searchParams }: PageProps<"/">) {
	await connection(); // team list and live sessions change over time; always read fresh
	const params = await searchParams;
	const session = await getSession();
	const org = await getOrg(session?.orgId);
	const [teams, live] = await Promise.all([listTeams(org), session ? listActiveSessions(adminDb(), session.orgId) : Promise.resolve([])]);
	const defaultTeam = org.upcoming_opponent && teams.some((t) => t.name === org.upcoming_opponent) ? org.upcoming_opponent : teams[0]?.name;

	return (
		<>
			{session?.role === "coach" && (
				<section className="panel coach-strip row spread">
					<span><span className="meta">Coach</span> Run the film session or check results.</span>
					<span className="row">
						<Link className="button small" href="/live/host">Host a live session</Link>
						<Link className="button secondary small" href="/coach">Results</Link>
					</span>
				</section>
			)}

			<div className="paths">
				{/* Edpuzzle-style: self-paced, clips pause for questions. */}
				<form className="panel path" action="/quiz" method="get">
					<div className="meta">Watch on your own</div>
					<h2>Film study at your pace.</h2>
					<p className="path-blurb">Clips play and stop for questions: name the play, name the player, or call what they&apos;re running before it happens.</p>
					<TeamSelect teams={teams} defaultTeam={defaultTeam} />
					<label htmlFor="count">Questions</label>
					<select id="count" name="count" defaultValue="10">
						<option value="5">5 (about 3 min)</option>
						<option value="10">10 (about 6 min)</option>
						<option value="15">15 (about 9 min)</option>
					</select>
					<button className="button" type="submit">Start</button>
					<p className="hint">{session ? "Your scores are saved for your coach." : "Playing as a guest: scores aren't saved."}</p>
				</form>

				{/* Kahoot-style: the coach runs it on the projector, everyone answers on their phone. */}
				<section className="panel path">
					<div className="meta">Join live</div>
					<h2>Answer with the room.</h2>
					<p className="path-blurb">Your coach puts the clip on the big screen. You answer on your phone; faster right answers earn more points, and the scoreboard goes up after every question.</p>
					{session ? (
						<>
							<form action={joinLiveByCode}>
								<label htmlFor="code">Session number</label>
								<div className="row join-row">
									<input id="code" name="code" className="text-input code-input" inputMode="numeric" pattern="[0-9]*" maxLength={4} placeholder="4821" autoComplete="off" />
									<button className="button" type="submit">Join</button>
								</div>
								{params.live === "notfound" && <p className="error-text">No running session with that number. Check the projector.</p>}
							</form>
							{live.length > 0 ? (
								<div className="live-now">
									<div className="meta">Live now</div>
									{live.map((s) => (
										<div key={s.id} className="row spread session-row">
											<span><strong>{s.team}</strong>{s.host && ` · ${s.host}`} · #{s.joinCode}</span>
											<Link className="button small" href={`/live/${s.id}`}>Join</Link>
										</div>
									))}
								</div>
							) : (
								<p className="hint">No live session running right now.</p>
							)}
						</>
					) : (
						<>
							<p className="hint">Live sessions need your name so your coach can see your results.</p>
							<Link className="button" href="/join">Sign in with team code</Link>
						</>
					)}
				</section>
			</div>
		</>
	);
}
