import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCoach } from "@/lib/auth";
import { adminDb } from "@/lib/db";
import { weeklyTrend } from "@/lib/insightsCore";
import { accuracy, confidenceBreakdown, confidenceRows, listAttempts } from "@/lib/results";
import AttemptsTable from "../../_components/AttemptsTable";
import { confidenceName, pct } from "../../_components/format";
import TrendChart from "../../_components/TrendChart";

/** Everything one player has done: solo (Edpuzzle-style) and live (Kahoot-style) results. */
export default async function PlayerResults({ params }: PageProps<"/coach/players/[id]">) {
	const session = await requireCoach();
	const { id } = await params;
	const db = adminDb();
	const { data: member } = await db.from("members").select("id, display_name, role, created_at").eq("id", id).eq("org_id", session.orgId).maybeSingle();
	if (!member) notFound();
	const [{ rows }, answers] = await Promise.all([listAttempts(db, session.orgId, { memberId: id, all: true }), confidenceRows(db, session.orgId, id)]);
	const confidence = confidenceBreakdown(answers).filter((c) => c.answered > 0);
	const sureMisses = answers.filter((a) => a.confidence === 3 && !a.correct).length;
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
				<div className="meta">Confidence</div>
				<h2 className="page-title">How sure vs. how right</h2>
				{confidence.length ? (
					<>
						<p className="hint">
							After each answer, {member.display_name} says how sure they are.
							{sureMisses > 0 ? ` ${sureMisses} ${sureMisses === 1 ? "answer was" : "answers were"} certain but wrong: the habits most worth correcting.` : " No certain-but-wrong answers so far."}
						</p>
						<div className="table-wrap">
							<table>
								<thead><tr><th>Said</th><th>Answers</th><th>Right</th><th>Accuracy</th></tr></thead>
								<tbody>
									{confidence.map((c) => (
										<tr key={c.level}>
											<td>{confidenceName(c.level)}</td>
											<td>{c.answered}</td>
											<td>{c.correct}</td>
											<td>{pct(Math.round((100 * c.correct) / c.answered))}</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					</>
				) : (
					<p className="hint">No answers yet.</p>
				)}
			</section>
			<section className="panel">
				<div className="meta">Over the season</div>
				<h2 className="page-title">Accuracy by week</h2>
				<TrendChart points={weeklyTrend(rows)} />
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
