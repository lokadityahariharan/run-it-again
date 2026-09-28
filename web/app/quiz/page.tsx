import Link from "next/link";
import { redirect } from "next/navigation";
import { createSoloAttempt } from "@/lib/attempts";
import { getSession } from "@/lib/auth";
import { adminDb } from "@/lib/db";
import { getOrg, getTeamFilm, signClip } from "@/lib/film";
import { toPublic } from "@/lib/grading";
import { generateQuiz } from "@/lib/questions";
import Quiz from "./Quiz";

const COUNTS = [5, 10, 15];

export default async function QuizPage({ searchParams }: PageProps<"/quiz">) {
	const params = await searchParams;
	const team = typeof params.team === "string" ? params.team : null;
	if (!team) redirect("/");
	const count = COUNTS.includes(Number(params.count)) ? Number(params.count) : 10;

	const session = await getSession(); // guests can play; only signed-in scores are tracked
	const org = await getOrg(session?.orgId);
	const { clips, games } = await getTeamFilm(org, team);
	const questions = generateQuiz(team, clips, games, { count });

	if (!questions.length) {
		return (
			<section className="panel empty">
				<div className="meta">No film</div>
				<h2>Nothing to quiz on for {team}.</h2>
				<p>There are no tagged possessions for this team yet.</p>
				<Link className="button" href="/">Pick another team</Link>
			</section>
		);
	}

	// Answers stay on the server; the browser gets questions and signed clip links only.
	const attemptId = await createSoloAttempt(adminDb(), { orgId: org.id, memberId: session?.memberId ?? null, team, questions });
	const publicQuestions = await Promise.all(questions.map(async (q) => toPublic(q, await signClip(q.clip))));

	// "Run it again" navigates with a new `r`, so the key remounts the quiz with fresh state.
	return <Quiz key={attemptId} attemptId={attemptId} team={team} count={count} questions={publicQuestions} signedIn={Boolean(session)} />;
}
