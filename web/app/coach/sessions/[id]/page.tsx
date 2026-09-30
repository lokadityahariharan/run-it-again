import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCoach } from "@/lib/auth";
import { adminDb } from "@/lib/db";
import { liveSessionResults } from "@/lib/results";
import { CERTAIN, CONFIDENCE_LEVELS } from "@/lib/types";
import { confidenceLetter, when } from "../../_components/format";

/** Every player's answer to every question in one live session, by name. */
export default async function SessionResultsPage({ params }: PageProps<"/coach/sessions/[id]">) {
	const session = await requireCoach();
	const { id } = await params;
	const results = await liveSessionResults(adminDb(), session.orgId, id);
	if (!results) notFound();
	const { questions, players } = results;
	const correctOn = (i: number) => players.filter((p) => p.answers[i]?.correct).length;

	return (
		<div className="stack">
			<section className="panel">
				<Link className="hint" href="/coach/sessions">← All live sessions</Link>
				<h2 className="page-title">{results.team}</h2>
				<p className="hint">{when(results.createdAt)} · {players.length} players · {results.status === "finished" ? "finished" : "still running"}</p>
				{players.length ? (
					<div className="table-wrap">
						<table className="grid">
							<thead>
								<tr>
									<th>Player</th>
									<th>Score</th>
									{questions.map((q, i) => <th key={i} title={q.prompt}>Q{i + 1}</th>)}
								</tr>
							</thead>
							<tbody>
								{players.map((p) => (
									<tr key={p.name}>
										<td>{p.name}</td>
										<td>{p.score}/{p.total}</td>
										{p.answers.map((a, i) => (
											<td key={i} className={a ? (a.correct ? "cell-right" : a.confidence === CERTAIN ? "cell-miss cell-sure" : "cell-miss") : "cell-none"} title={a ? `${a.chosen ?? "No answer"}${a.confidence ? ` · ${CONFIDENCE_LEVELS[a.confidence - 1].toLowerCase()}` : ""}` : "No answer"}>
												{a ? (a.correct ? "✓" : "✗") : "—"}
												{a?.confidence ? <span className="conf-letter">{confidenceLetter(a.confidence)}</span> : null}
											</td>
										))}
									</tr>
								))}
							</tbody>
							<tfoot>
								<tr>
									<td>Correct</td>
									<td />
									{questions.map((_, i) => <td key={i}>{Math.round((100 * correctOn(i)) / players.length)}%</td>)}
								</tr>
							</tfoot>
						</table>
					</div>
				) : (
					<p className="hint">No one joined this session.</p>
				)}
				<p className="hint">✓ right · ✗ wrong · — no answer. Letters show how sure they said they were: C certain · F fairly sure · G guessing. Outlined = certain but wrong. Hover a cell for their pick.</p>
			</section>
			<section className="panel">
				<div className="meta">Questions</div>
				<ol className="review">
					{questions.map((q, i) => {
						const misses = players.filter((p) => p.answers[i] && !p.answers[i]!.correct);
						return (
							<li key={i}>
								<div className="q">Q{i + 1}. {q.prompt}</div>
								<div>Answer: <strong>{q.answer}</strong> · {correctOn(i)} of {players.length} right</div>
								{misses.length > 0 && <div className="hint">Missed: {misses.map((p) => `${p.name} (${p.answers[i]!.chosen}${p.answers[i]!.confidence === CERTAIN ? ", certain" : ""})`).join(", ")}</div>}
							</li>
						);
					})}
				</ol>
			</section>
		</div>
	);
}
