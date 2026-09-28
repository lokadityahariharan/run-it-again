"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ClipRef, Question } from "@/lib/types";

const TIMER_SECONDS = 20;

type Phase = "watching" | "answering" | "revealed";

interface Result {
	question: Question;
	chosen: string | null; // null = ran out of time
	correct: boolean;
}

export default function Quiz({ team, count, questions }: { team: string; count: number; questions: Question[] }) {
	const router = useRouter();
	const [index, setIndex] = useState(0);
	const [results, setResults] = useState<Result[]>([]);
	const [muted, setMuted] = useState(true);
	const score = results.filter((r) => r.correct).length;

	if (index >= questions.length) {
		return <Summary team={team} results={results} onAgain={() => router.push(`/quiz?team=${encodeURIComponent(team)}&count=${count}&r=${Date.now()}`)} />;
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

function pausePoint(clip: ClipRef, duration: number): number | null {
	if (!clip.pause || !Number.isFinite(duration)) return null;
	if ("fromEnd" in clip.pause) return Math.max(1, duration - clip.pause.fromEnd);
	return Math.min(duration - 1, Math.max(clip.pause.min, duration * clip.pause.fraction));
}

function QuestionCard({ question, muted, last, onNext }: { question: Question; muted: boolean; last: boolean; onNext: (result: Result) => void }) {
	const clip = question.clip;
	const [phase, setPhase] = useState<Phase>(clip ? "watching" : "answering");
	const [chosen, setChosen] = useState<string | null>(null);
	const [secondsLeft, setSecondsLeft] = useState(TIMER_SECONDS);
	const [needsTap, setNeedsTap] = useState(false);
	const [videoError, setVideoError] = useState(false);
	const [showEvidence, setShowEvidence] = useState(false);
	const videoRef = useRef<HTMLVideoElement>(null);
	const pauseAt = useRef<number | null>(null);
	const isPrediction = Boolean(clip?.pause);

	function reveal(choice: string | null) {
		if (phase === "revealed") return;
		setChosen(choice);
		setPhase("revealed");
		// Prediction clips pick up where they froze so you see how it played out.
		if (isPrediction) videoRef.current?.play().catch(() => setNeedsTap(true));
	}

	function startAnswering() {
		videoRef.current?.pause();
		setPhase("answering");
	}

	const onTimeout = useEffectEvent(() => reveal(null));
	const onFreeze = useEffectEvent(() => startAnswering());
	const onKey = useEffectEvent((event: KeyboardEvent) => {
		if (event.metaKey || event.ctrlKey || event.altKey) return;
		const choice = question.choices[Number(event.key) - 1];
		if (phase === "answering" && choice) reveal(choice);
		else if (phase === "revealed" && event.key === "Enter") next();
	});

	// Countdown once the choices are up.
	useEffect(() => {
		if (phase !== "answering") return;
		const started = performance.now();
		const id = setInterval(() => {
			const left = TIMER_SECONDS - (performance.now() - started) / 1000;
			if (left <= 0) {
				clearInterval(id);
				onTimeout();
			} else setSecondsLeft(left);
		}, 200);
		return () => clearInterval(id);
	}, [phase]);

	// Freeze prediction clips at their pause point (checked every frame for precision).
	useEffect(() => {
		if (phase !== "watching" || !isPrediction) return;
		let frame = 0;
		const tick = () => {
			const video = videoRef.current;
			if (video && pauseAt.current != null && video.currentTime >= pauseAt.current) {
				onFreeze();
				return;
			}
			frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	}, [phase, isPrediction]);

	useEffect(() => {
		if (videoRef.current) videoRef.current.muted = muted;
	}, [muted]);

	useEffect(() => {
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	function next() {
		onNext({ question, chosen, correct: chosen === question.answer });
	}

	function play() {
		setNeedsTap(false);
		videoRef.current?.play().catch(() => setNeedsTap(true));
	}

	const correct = chosen === question.answer;
	const showChoices = phase !== "watching";

	return (
		<>
			<h2>{question.prompt}</h2>

			{clip?.url && (
				<>
					<div className="video-wrap">
						{videoError ? (
							<div className="video-error">This clip didn&apos;t load. Answer from what you know, or reload the page for a fresh quiz.</div>
						) : (
							<video
								ref={videoRef}
								src={clip.url}
								muted={muted}
								playsInline
								autoPlay
								preload="auto"
								controls={phase === "revealed"}
								onLoadedMetadata={(event) => { pauseAt.current = pausePoint(clip, event.currentTarget.duration); }}
								onCanPlay={(event) => { if (phase === "watching" && event.currentTarget.paused && event.currentTarget.currentTime === 0) play(); }}
								onEnded={() => { if (phase === "watching") setPhase("answering"); }}
								onError={() => { setVideoError(true); if (phase === "watching") setPhase("answering"); }}
							/>
						)}
						<span className="video-label">{clip.label}</span>
						{isPrediction && phase === "answering" && <span className="video-status">Frozen</span>}
					</div>
					<div className="row video-controls">
						{needsTap && <button className="button small" type="button" onClick={play}>Play clip</button>}
						{phase === "watching" && <button className="button secondary small" type="button" onClick={startAnswering}>Answer now</button>}
						{phase === "answering" && !isPrediction && (
							<button className="button secondary small" type="button" onClick={() => { const v = videoRef.current; if (v) { v.currentTime = 0; v.play().catch(() => setNeedsTap(true)); } }}>
								Replay clip
							</button>
						)}
					</div>
				</>
			)}

			{phase === "answering" && (
				<div className={`timer${secondsLeft < 6 ? " low" : ""}`} role="timer" aria-label={`${Math.ceil(secondsLeft)} seconds left`}>
					<span style={{ width: `${(secondsLeft / TIMER_SECONDS) * 100}%` }} />
				</div>
			)}

			{showChoices && (
				<div className={`answers${question.choices.length === 4 ? " grid" : ""}`}>
					{question.choices.map((choice, i) => {
						const state = phase === "revealed" ? (choice === question.answer ? " correct" : choice === chosen ? " wrong" : "") : "";
						return (
							<button key={choice} type="button" className={state.trim()} disabled={phase !== "answering"} onClick={() => reveal(choice)}>
								<span className="key">{i + 1}</span> {choice}
							</button>
						);
					})}
				</div>
			)}

			{phase === "revealed" && (
				<div className="feedback" aria-live="polite">
					<div className={`verdict ${correct ? "right" : "miss"}`}>
						{correct ? "Correct." : chosen === null ? `Time. The answer is ${question.answer}.` : `No. The answer is ${question.answer}.`}
					</div>
					<div>{question.detail}</div>
					{question.evidence?.url && !showEvidence && (
						<div className="next-row"><button className="button secondary small" type="button" onClick={() => setShowEvidence(true)}>Watch an example</button></div>
					)}
					{question.evidence?.url && showEvidence && <ReviewClip clip={question.evidence} />}
					<div className="next-row">
						<button className="button" type="button" onClick={next}>{last ? "See results" : "Next question"}</button>
					</div>
				</div>
			)}
		</>
	);
}

function ReviewClip({ clip }: { clip: ClipRef }) {
	return (
		<div className="video-wrap">
			<video src={clip.url} controls playsInline autoPlay muted preload="auto" />
			<span className="video-label">{clip.label}</span>
		</div>
	);
}

function Summary({ team, results, onAgain }: { team: string; results: Result[]; onAgain: () => void }) {
	const [open, setOpen] = useState<number | null>(null);
	const score = results.filter((r) => r.correct).length;
	const percent = results.length ? Math.round((score / results.length) * 100) : 0;
	return (
		<section className="panel summary">
			<div className="meta">{team} · Session complete</div>
			<h2>{score} / {results.length}</h2>
			<p className="hint">{percent}% correct. Missed questions are listed first.</p>
			<div className="row next-row">
				<button className="button" type="button" onClick={onAgain}>Run it again</button>
				<Link className="button secondary" href="/">Pick another team</Link>
			</div>
			<ol className="review">
				{results
					.map((result, i) => ({ result, i }))
					.sort((a, b) => Number(a.result.correct) - Number(b.result.correct) || a.i - b.i)
					.map(({ result, i }) => {
						const clip = result.question.clip ?? result.question.evidence;
						return (
							<li key={i}>
								<div className="q">
									<span className={`mark ${result.correct ? "right" : "miss"}`}>{result.correct ? "✓" : "✗"}</span>
									{result.question.prompt}
								</div>
								<div>
									{result.correct ? `You said ${result.chosen}.` : `You said ${result.chosen ?? "nothing (time ran out)"}; the answer is ${result.question.answer}.`} {result.question.detail}
								</div>
								{clip?.url && (
									open === i ? <ReviewClip clip={clip} /> : <button className="button secondary small" type="button" onClick={() => setOpen(i)}>Watch clip</button>
								)}
							</li>
						);
					})}
			</ol>
		</section>
	);
}
