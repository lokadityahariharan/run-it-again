import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCoach } from "@/lib/auth";
import { adminDb } from "@/lib/db";
import { accuracy, listAttempts } from "@/lib/results";
import AttemptsTable from "../../_components/AttemptsTable";
import { pct } from "../../_components/format";

/** Everything one player has done: solo (Edpuzzle-style) and live (Kahoot-style) results. */
export default async function PlayerResults({ params }: PageProps<"/coach/players/[id]">) {
	const session = await requireCoach();
	const { id } = await params;
	const db = adminDb();
	const { data: member } = await db.from("members").select("id, display_name, role, created_at").eq("id", id).eq("org_id", session.orgId).maybeSingle();
	if (!member) notFound();
	const { rows } = await listAttempts(db, session.orgId, { memberId: id, all: true });
	const solo = rows.filter((r) => r.mode === "solo");
	const live = rows.filter((r) => r.mode === "live");

	// Accuracy per opponent, most-studied first.
	const teams = [...new Set(rows.map((r) => r.team))]
		.map((team) => ({ team, rows: rows.filter((r) => r.team === team) }))
		.sort((a, b) => b.rows.length - a.rows.length);

	return (
		<div className="stack">
			<section className="panel">
				<Link className="hint" href="/coach">← All players</Link>
				<h2 className="page-title">{member.display_name}{member.role === "coach" && <span className="tag">coach</span>}</h2>
				<div className="stat-cards">
					<div><strong>{rows.length}</strong><span>quizzes</span></div>
					<div><strong>{pct(accuracy(rows))}</strong><span>overall</span></div>
					<div><strong>{pct(accuracy(solo))}</strong><span>solo ({solo.length})</span></div>
					<div><strong>{pct(accuracy(live))}</strong><span>live ({live.length})</span></div>
				</div>
				{teams.length > 0 && (
					<div className="table-wrap">
						<table>
							<thead><tr><th>Opponent</th><th>Quizzes</th><th>Accuracy</th></tr></thead>
							<tbody>
								{teams.map((t) => <tr key={t.team}><td>{t.team}</td><td>{t.rows.length}</td><td>{pct(accuracy(t.rows))}</td></tr>)}
							</tbody>
						</table>
					</div>
				)}
			</section>
			<section className="panel">
				<div className="meta">Solo · Edpuzzle-style</div>
				<h2 className="page-title">On their own</h2>
				<AttemptsTable rows={solo} showPlayer={false} />
			</section>
			<section className="panel">
				<div className="meta">Live · Kahoot-style</div>
				<h2 className="page-title">Film sessions</h2>
				<AttemptsTable rows={live} showPlayer={false} />
			</section>
		</div>
	);
}
