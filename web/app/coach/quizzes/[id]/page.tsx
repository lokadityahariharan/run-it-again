import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCoach } from "@/lib/auth";
import { adminDb } from "@/lib/db";
import { attemptDetail } from "@/lib/results";
import { confidenceName, styleName, when } from "../../_components/format";

/** One quiz, question by question: the pick, right or wrong, and how sure they said they were. */
export default async function QuizDetail({ params }: PageProps<"/coach/quizzes/[id]">) {
	const session = await requireCoach();
	const { id } = await params;
	const quiz = await attemptDetail(adminDb(), session.orgId, id);
	if (!quiz) notFound();
	const sureMisses = quiz.questions.filter((q) => q.answered && !q.correct && q.confidence === 3).length;
	return (
		<section className="panel">
			<Link className="hint" href={`/coach/players/${quiz.memberId}`}>← {quiz.name}</Link>
			<h2 className="page-title">{quiz.team}</h2>
			<p className="hint">
				{styleName(quiz.mode)} · {when(quiz.startedAt)} · {quiz.score}/{quiz.total} right
				{sureMisses > 0 && ` · ${sureMisses} certain but wrong`}
				{quiz.liveSessionId && <> · <Link href={`/coach/sessions/${quiz.liveSessionId}`}>whole session</Link></>}
			</p>
			<div className="table-wrap">
				<table>
					<thead><tr><th>#</th><th>Question</th><th>Picked</th><th>Answer</th><th>How sure</th></tr></thead>
					<tbody>
						{quiz.questions.map((q, i) => (
							<tr key={i}>
								<td>{i + 1}</td>
								<td>{q.prompt}</td>
								<td className={!q.answered ? "cell-none" : q.correct ? "cell-right" : q.confidence === 3 ? "cell-miss cell-sure" : "cell-miss"}>
									{!q.answered ? "Not answered" : q.chosen === null ? "Ran out of time" : `${q.correct ? "✓" : "✗"} ${q.chosen}`}
								</td>
								<td>{q.answer}</td>
								<td>{q.answered && q.chosen !== null ? confidenceName(q.confidence) : "—"}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</section>
	);
}
