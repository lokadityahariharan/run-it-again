import Link from "next/link";
import { requireCoach } from "@/lib/auth";
import { adminDb } from "@/lib/db";
import { listLiveSessions } from "@/lib/results";
import { pct, when } from "../_components/format";

export default async function LiveSessions() {
	const session = await requireCoach();
	const sessions = await listLiveSessions(adminDb(), session.orgId);
	return (
		<section className="panel">
			<div className="meta">Live · Kahoot-style</div>
			<h2 className="page-title">Live sessions</h2>
			{sessions.length ? (
				<div className="table-wrap">
					<table>
						<thead><tr><th>When</th><th>Opponent</th><th>Players</th><th>Team average</th><th>Status</th><th /></tr></thead>
						<tbody>
							{sessions.map((s) => (
								<tr key={s.id}>
									<td>{when(s.createdAt)}</td>
									<td>{s.team}</td>
									<td>{s.players}</td>
									<td>{pct(s.averagePercent)}</td>
									<td>{s.status === "finished" ? "Finished" : <Link href={`/live/host/${s.id}`}>Running · open projector</Link>}</td>
									<td><Link href={`/coach/sessions/${s.id}`}>Results</Link></td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : (
				<p className="hint">No live sessions yet. <Link href="/live/host">Host one</Link>.</p>
			)}
		</section>
	);
}
