"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { answerQuestion } from "@/app/actions";
import { AnswerButtons, calibrationNote, ConfidencePicker, TimerBar, useCountdown } from "@/app/components/Answers";
import ClipVideo, { ReviewClip, type ClipVideoHandle } from "@/app/components/ClipVideo";
import { ANSWER_SECONDS, CERTAIN, type Confidence, type PublicQuestion, type Reveal } from "@/lib/types";

type Phase = "watching" | "answering" | "rating" | "checking" | "revealed";

interface Result {
	question: PublicQuestion;
	chosen: string | null; // null = ran out of time
	confidence: Confidence | null;
	reveal: Reveal;
}

export default function Quiz({ attemptId, team, count, questions, signedIn }: { attemptId: string; team: string; count: number; questions: PublicQuestion[]; signedIn: boolean }) {
	const router = useRouter();
	const [index, setIndex] = useState(0);
	const [results, setResults] = useState<Result[]>([]);
	const [muted, setMuted] = useState(true);
	const score = results.filter((r) => r.reveal.correct).length;

	if (index >= questions.length) {
		return <Summary team={team} results={results} signedIn={signedIn} onAgain={() => router.push(`/quiz?team=${encodeURIComponent(team)}&count=${count}&r=${Date.now()}`)} />;
	}
	return (
		<section className="panel question">
			<div className="quiz-top">
				<div className="meta">{team} · Question {index + 1} of {questions.length}</div>
				<div className="stats">
					<span>Score <strong>{score}</strong></span>
					<button className="button secondary small" type="button" onClick={() => setMuted((m) => !m)}>Sound {muted ? "off" : "on"}</button>
				</div>
			</div>
			<QuestionCard
				key={index}
				attemptId={attemptId}
				index={index}
				question={questions[index]}
				muted={muted}
				last={index === questions.length - 1}
				onNext={(result) => {
					setResults((prev) => [...prev, result]);
					setIndex((i) => i + 1);
					window.scrollTo({ top: 0 });
				}}
			/>
		</section>
	);
}

function QuestionCard({ attemptId, index, question, muted, last, onNext }: { attemptId: string; index: number; question: PublicQuestion; muted: boolean; last: boolean; onNext: (result: Result) => void }) {
	const clip = question.clip;
	const [phase, setPhase] = useState<Phase>(clip?.url ? "watching" : "answering");
	const [chosen, setChosen] = useState<string | null>(null);
	const [confidence, setConfidence] = useState<Confidence | null>(null);
	const [reveal, setReveal] = useState<Reveal | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [showEvidence, setShowEvidence] = useState(false);
	const video = useRef<ClipVideoHandle>(null);
	const openedAt = useRef<number | null>(null);
	const answerMs = useRef<number | null>(null);
	const isPrediction = Boolean(clip?.pause);

	const msLeft = useCountdown(phase === "answering" ? ANSWER_SECONDS * 1000 : null, () => choose(null));

	// Picking stops the clock; then "How sure are you?" before the answer is checked.
	function choose(choice: string | null) {
		if (phase !== "answering") return;
		setChosen(choice);
		answerMs.current = openedAt.current == null ? null : performance.now() - openedAt.current;
		if (choice === null) submit(null, null); // time ran out: nothing to rate
		else setPhase("rating");
	}

	async function submit(choice: string | null, rating: Confidence | null) {
		setConfidence(rating);
		setPhase("checking");
		const result = await answerQuestion(attemptId, index, choice, answerMs.current, rating);
		if (!result.ok) {
			setError(result.error);
			setChosen(null);
			setConfidence(null);
			setPhase("answering"); // let them try again
			return;
		}
		setError(null);
		setReveal(result.value);
		setPhase("revealed");
		// Prediction clips pick up where they froze so you see how it played out.
		if (isPrediction) video.current?.play();
	}

	function startAnswering() {
		video.current?.pause();
		openedAt.current = performance.now();
		setPhase("answering");
	}

	function next() {
		if (reveal) onNext({ question, chosen, confidence, reveal });
	}

	const onKey = useEffectEvent((event: KeyboardEvent) => {
		if (event.metaKey || event.ctrlKey || event.altKey) return;
		const choice = question.choices[Number(event.key) - 1];
		const rating = Number(event.key);
		if (phase === "answering" && choice) choose(choice);
		else if (phase === "rating" && (rating === 1 || rating === 2 || rating === 3)) submit(chosen, rating);
		else if (phase === "revealed" && event.key === "Enter") next();
	});
	useEffect(() => {
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	// Stat questions have no clip, so the timer starts right away.
	useEffect(() => {
		if (!clip?.url) openedAt.current = performance.now();
	}, [clip?.url]);

	return (
		<>
			<h2>{question.prompt}</h2>

			{clip?.url && (
				<>
					<ClipVideo ref={video} clip={clip} muted={muted} watching={phase === "watching"} controls={phase === "revealed"} badge={isPrediction && phase === "answering" ? "Frozen" : null} onStop={startAnswering} />
					<div className="row video-controls">
						{phase === "watching" && <button className="button secondary small" type="button" onClick={startAnswering}>Answer now</button>}
						{phase === "answering" && !isPrediction && <button className="button secondary small" type="button" onClick={() => video.current?.restart()}>Replay clip</button>}
					</div>
				</>
			)}

			{phase === "answering" && <TimerBar ms={msLeft} />}

			{phase !== "watching" && <AnswerButtons choices={question.choices} answer={reveal?.answer ?? null} chosen={chosen} disabled={phase !== "answering"} onChoose={choose} />}

			{phase === "rating" && <ConfidencePicker onPick={(rating) => submit(chosen, rating)} />}

			{error && <p className="feedback error-text">{error}</p>}

			{reveal && (
				<div className="feedback" aria-live="polite">
					<div className={`verdict ${reveal.correct ? "right" : "miss"}`}>
						{reveal.correct ? "Correct." : chosen === null ? `Time. The answer is ${reveal.answer}.` : `No. The answer is ${reveal.answer}.`}
					</div>
					<div>{reveal.detail}</div>
					{calibrationNote(reveal.correct, confidence) && <div className="calibration">{calibrationNote(reveal.correct, confidence)}</div>}
					{reveal.evidence?.url && !showEvidence && (
						<div className="next-row"><button className="button secondary small" type="button" onClick={() => setShowEvidence(true)}>Watch an example</button></div>
					)}
					{reveal.evidence?.url && showEvidence && <ReviewClip clip={reveal.evidence} />}
					<div className="next-row">
						<button className="button" type="button" onClick={next}>{last ? "See results" : "Next question"}</button>
					</div>
				</div>
			)}
		</>
	);
}

/** Review order: confident misses, other misses, lucky guesses, then the rest. */
function rank(r: Result): number {
	if (!r.reveal.correct) return r.confidence === CERTAIN ? 0 : 1;
	return r.confidence === 1 ? 2 : 3;
}

function Summary({ team, results, signedIn, onAgain }: { team: string; results: Result[]; signedIn: boolean; onAgain: () => void }) {
	const [open, setOpen] = useState<number | null>(null);
	const score = results.filter((r) => r.reveal.correct).length;
	const percent = results.length ? Math.round((score / results.length) * 100) : 0;
	return (
		<section className="panel summary">
			<div className="meta">{team} · Session complete</div>
			<h2>{score} / {results.length}</h2>
			<p className="hint">
				{percent}% correct. Misses you were certain about are listed first.
				{signedIn ? " Your score is saved for your coach." : " Sign in with your team code to save scores."}
			</p>
			<div className="row next-row">
				<button className="button" type="button" onClick={onAgain}>Run it again</button>
				<Link className="button secondary" href="/">Pick another team</Link>
			</div>
			<ol className="review">
				{results
					.map((result, i) => ({ result, i }))
					.sort((a, b) => rank(a.result) - rank(b.result) || a.i - b.i)
					.map(({ result, i }) => {
						const clip = result.question.clip ?? result.reveal.evidence;
						return (
							<li key={i}>
								<div className="q">
									<span className={`mark ${result.reveal.correct ? "right" : "miss"}`}>{result.reveal.correct ? "✓" : "✗"}</span>
									{result.question.prompt}
								</div>
								<div>
									{result.reveal.correct ? `You said ${result.chosen}.` : `You said ${result.chosen ?? "nothing (time ran out)"}; the answer is ${result.reveal.answer}.`} {result.reveal.detail}
									{!result.reveal.correct && result.confidence === CERTAIN && <span className="tag">you were certain</span>}
									{result.reveal.correct && result.confidence === 1 && <span className="tag">guessed</span>}
								</div>
								{clip?.url && (open === i ? <ReviewClip clip={clip} /> : <button className="button secondary small" type="button" onClick={() => setOpen(i)}>Watch clip</button>)}
							</li>
						);
					})}
			</ol>
		</section>
	);
}
