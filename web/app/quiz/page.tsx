import Link from "next/link";
import { redirect } from "next/navigation";
import { getOrg, getTeamFilm, withSignedUrls } from "@/lib/film";
import { generateQuiz } from "@/lib/questions";
import Quiz from "./Quiz";

const COUNTS = [5, 10, 15];

export default async function QuizPage({ searchParams }: PageProps<"/quiz">) {
	const params = await searchParams;
	const team = typeof params.team === "string" ? params.team : null;
	if (!team) redirect("/");
	const count = COUNTS.includes(Number(params.count)) ? Number(params.count) : 10;

	const org = await getOrg();
	const { clips, games } = await getTeamFilm(org, team);
	const questions = await withSignedUrls(generateQuiz(team, clips, games, { count }));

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
	// "Run it again" navigates with a new `r`, so the key remounts the quiz with fresh state.
	return <Quiz key={String(params.r ?? "")} team={team} count={count} questions={questions} />;
}
