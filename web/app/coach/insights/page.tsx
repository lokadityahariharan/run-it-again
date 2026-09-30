import Link from "next/link";
import { requireCoach } from "@/lib/auth";
import { adminDb } from "@/lib/db";
import { getOrg } from "@/lib/film";
import { quizzedTeams, teamWeakSpots } from "@/lib/insights";
import ClipList from "../_components/ClipList";

/** What the team keeps missing about an opponent, weakest first, with the clips to review. */
export default async function WeakSpots({ searchParams }: PageProps<"/coach/insights">) {
	const session = await requireCoach();
	const params = await searchParams;
	const db = adminDb();
	const [org, teams] = await Promise.all([getOrg(session.orgId), quizzedTeams(db, session.orgId)]);
	const requested = typeof params.team === "string" ? params.team : null;
	const team = requested && teams.includes(requested) ? requested : org.upcoming_opponent && teams.includes(org.upcoming_opponent) ? org.upcoming_opponent : teams[0];
	const spots = team ? await teamWeakSpots(db, org, team) : [];

	return (
		<section className="panel">
			<div className="meta">Weak spots</div>
			<h2 className="page-title">What the team keeps missing</h2>
			{teams.length ? (
				<>
					<form className="filters" method="get">
						<label>Opponent
							<select name="team" defaultValue={team}>
								{teams.map((t) => <option key={t} value={t}>{t}</option>)}
							</select>
						</label>
						<button className="button small" type="submit">Show</button>
					</form>
					<p className="hint">Each row is one tendency, from every solo and live answer about {team}. Weakest first; tendencies asked fewer than 3 times aren&apos;t shown yet. &ldquo;Certain but wrong&rdquo; means they said they were certain and missed it: the habits worth correcting first.</p>
					{spots.length ? (
						<div className="table-wrap">
							<table className="spots">
								<thead><tr><th>Tendency</th><th>Right</th><th>Certain but wrong</th><th>Missed by</th><th>Review</th></tr></thead>
								<tbody>
									{spots.map((s) => (
										<tr key={s.factKey}>
											<td>{s.label}</td>
											<td className="nowrap"><span className={s.percent < 50 ? "pct-low" : s.percent < 75 ? "pct-mid" : "pct-ok"}>{s.percent}%</span> <span className="hint">({s.correct} of {s.asked})</span></td>
											<td>{s.sureButWrong.length ? <strong>{s.sureButWrong.join(", ")}</strong> : <span className="hint">—</span>}</td>
											<td>{s.missedBy.length ? s.missedBy.join(", ") : <span className="hint">No one</span>}</td>
											<td><ClipList clips={s.clips} /></td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					) : (
						<p className="hint">Not enough answers about {team} yet. Weak spots appear once a tendency has come up at least 3 times.</p>
					)}
				</>
			) : (
				<p className="hint">No quizzes yet. Once players take solo quizzes or join a <Link href="/live/host">live session</Link>, their weak spots show up here.</p>
			)}
		</section>
	);
}
