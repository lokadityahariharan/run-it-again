"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { answerLive, joinLiveSession, rateLive } from "@/app/actions";
import { AnswerButtons, calibrationNote, ConfidencePicker, TimerBar, useCountdown } from "@/app/components/Answers";
import { ordinal } from "@/lib/kahoot";
import type { PlayerView } from "@/lib/liveState";
import { CONFIDENCE_LEVELS, type Confidence } from "@/lib/types";
import { useLiveView } from "../useLiveView";

/** A player's phone during a live session: answer buttons, timer, and only their own result. */
export default function LivePlayer({ id }: { id: string }) {
	const [sending, setSending] = useState<string | null>(null);
	const [message, setMessage] = useState<string | null>(null);
	const [rating, setRating] = useState(false);
	const joining = useRef(false);

	const { view, error, refresh } = useLiveView<PlayerView>(id, "player");

	// Joining is automatic: opening the page is the "I'm here".
	useEffect(() => {
		if (!view || view.joined || view.status === "finished" || joining.current) return;
		joining.current = true;
		joinLiveSession(id).then((result) => {
			if (!result.ok) setMessage(result.error);
			refresh();
		});
	}, [view, id, refresh]);

	const msLeft = useCountdown(view?.status === "answering" && !view.myChoice ? view.msLeft : null);

	async function choose(choice: string) {
		if (!view?.question || sending) return;
		setSending(choice);
		const result = await answerLive(id, view.question.index, choice);
		if (!result.ok) setMessage(result.error);
		else if (!result.value.accepted) setMessage("Too late for that one.");
		else setMessage(null);
		await refresh();
		setSending(null);
	}

	async function rate(confidence: Confidence) {
		if (!view?.question || rating) return;
		setRating(true);
		await rateLive(id, view.question.index, confidence);
		await refresh();
		setRating(false);
	}

	if (!view) return <section className="panel empty"><p>{error ?? "Connecting…"}</p></section>;
	const q = view.question;

	return (
		<section className="panel question live-player">
			<div className="quiz-top">
				<div className="meta">{view.team}{q ? ` · ${q.index + 1} of ${q.total}` : ""}</div>
				{error && <span className="hint">{error}</span>}
			</div>

			{view.status === "lobby" && (
				<div className="empty">
					<h2>You&apos;re in.</h2>
					<p>Eyes on the screen. Your coach will start in a moment.</p>
				</div>
			)}

			{view.status === "watching" && q && (
				<div className="empty">
					<div className="meta">Watch the screen</div>
					<h2>{q.prompt}</h2>
					<p>Choices appear here when the clip stops.</p>
				</div>
			)}

			{(view.status === "answering" || view.status === "reveal") && q && (
				<>
					<h2>{q.prompt}</h2>
					{view.status === "answering" && !view.myChoice && <TimerBar ms={msLeft} />}
					<AnswerButtons
						choices={q.choices}
						answer={view.reveal?.answer ?? null}
						chosen={view.myChoice ?? sending}
						disabled={view.status !== "answering" || Boolean(view.myChoice) || Boolean(sending) || msLeft === 0}
						onChoose={choose}
					/>
					<div className="feedback" aria-live="polite">
						{view.status === "answering" && view.myChoice && !view.myConfidence && <ConfidencePicker onPick={rate} disabled={rating} />}
						{view.status === "answering" && view.myChoice && view.myConfidence && (
							<div className="verdict">Locked in ({CONFIDENCE_LEVELS[view.myConfidence - 1].toLowerCase()}). Watch the screen for the answer.</div>
						)}
						{view.status === "answering" && !view.myChoice && msLeft === 0 && <div className="verdict miss">Time&apos;s up.</div>}
						{view.reveal && (
							<>
								<div className={`verdict ${view.reveal.correct ? "right" : "miss"}`}>
									{view.reveal.correct ? "Correct." : view.myChoice ? `No. It's ${view.reveal.answer}.` : `No answer. It's ${view.reveal.answer}.`}
								</div>
								{view.standing && (
									<div className="standing">
										<strong>{view.standing.lastPoints > 0 ? `+${view.standing.lastPoints.toLocaleString()}` : "+0"}</strong>
										<span>{ordinal(view.standing.rank)} of {view.standing.of} · {view.standing.points.toLocaleString()} points{view.standing.streak >= 2 ? ` · ${view.standing.streak} in a row` : ""}</span>
									</div>
								)}
								<div>{view.reveal.detail}</div>
								{calibrationNote(view.reveal.correct, view.myConfidence) && <div className="calibration">{calibrationNote(view.reveal.correct, view.myConfidence)}</div>}
							</>
						)}
						{message && <div className="error-text">{message}</div>}
					</div>
				</>
			)}

			{view.status === "finished" && (
				<div className="empty">
					<div className="meta">Session complete</div>
					<h2>{view.standing ? `${ordinal(view.standing.rank)} place` : "Thanks for playing."}</h2>
					{view.standing && <p className="standing-final">{view.standing.points.toLocaleString()} points · {view.final ? `${view.final.score} of ${view.final.total} right` : ""}</p>}
					<Link className="button" href="/">Back to quizzes</Link>
				</div>
			)}
		</section>
	);
}
