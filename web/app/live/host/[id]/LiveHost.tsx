"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { moveLiveSession } from "@/app/actions";
import { AnswerButtons, TimerBar, useCountdown } from "@/app/components/Answers";
import ClipVideo, { ReviewClip, type ClipVideoHandle } from "@/app/components/ClipVideo";
import type { HostView, LiveAction } from "@/lib/liveState";
import type { ClipRef } from "@/lib/types";
import { Podium, Scoreboard } from "../../Leaderboard";
import { useLiveView } from "../../useLiveView";

/** The projector. Drives the session: it opens answers when the clip stops and reveals when time's up or everyone has answered. */
export default function LiveHost({ id, joinUrl }: { id: string; joinUrl: string }) {
	const [clip, setClip] = useState<{ index: number; clip: ClipRef | null } | null>(null);
	const [muted, setMuted] = useState(true);
	const [busy, setBusy] = useState(false);
	const [showEvidence, setShowEvidence] = useState(false);
	const [boardFor, setBoardFor] = useState<number | null>(null); // question whose scoreboard is up
	const video = useRef<ClipVideoHandle>(null);
	const fired = useRef<string | null>(null); // last automatic move, so it only happens once

	const { view, error, refresh } = useLiveView<HostView>(id, "host", (next) => {
		const q = next.question;
		// Keep the first signed link per question so the video never reloads mid-play.
		if (q) setClip((prev) => (prev?.index === q.index ? prev : { index: q.index, clip: q.clip }));
		if (next.status === "reveal" && view?.status !== "reveal") {
			setShowEvidence(false);
			video.current?.play(); // prediction clips: show how it played out
		}
		if (next.status === "answering" && next.participants > 0 && next.answered >= next.participants) auto(next, "reveal");
	});

	async function move(action: LiveAction, from = view) {
		if (!from || busy) return;
		setBusy(true);
		try {
			await moveLiveSession(id, action, { status: from.status, question: from.question?.index ?? 0 });
			await refresh();
		} finally {
			setBusy(false);
		}
	}

	function auto(from: HostView, action: LiveAction) {
		const key = `${action}-${from.question?.index}`;
		if (fired.current === key) return;
		fired.current = key;
		move(action, from);
	}

	const msLeft = useCountdown(view?.status === "answering" ? view.msLeft : null, () => {
		if (view) auto(view, "reveal");
	});

	const showingBoard = view?.status === "reveal" && boardFor === view.question?.index;

	/** Kahoot order: … → answer reveal → scoreboard → next question. */
	function advance() {
		if (!view) return;
		if (view.status === "reveal" && !showingBoard) setBoardFor(view.question?.index ?? null);
		else {
			const action = ({ lobby: "start", watching: "open", answering: "reveal", reveal: "next" } as const)[view.status as "lobby" | "watching" | "answering" | "reveal"];
			if (action) move(action);
		}
	}

	const onKey = useEffectEvent((event: KeyboardEvent) => {
		// Enter, space, or → (most presentation clickers) advances.
		if (["Enter", " ", "ArrowRight", "PageDown"].includes(event.key) && !(event.target instanceof HTMLButtonElement)) {
			event.preventDefault();
			advance();
		}
	});
	useEffect(() => {
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	if (!view) return <section className="panel empty"><p>{error ?? "Loading session…"}</p></section>;

	const q = view.question;
	const isLast = q ? q.index === q.total - 1 : false;
	const currentClip = q && clip?.index === q.index ? clip.clip : null;
	const split = view.reveal ? new Map(view.reveal.split.map((s) => [s.choice, s.count])) : undefined;

	return (
		<section className="panel question live-host">
			<div className="quiz-top">
				<div className="meta">{view.team}{q ? ` · Question ${q.index + 1} of ${q.total}` : ""}</div>
				<div className="stats">
					<span><strong>{view.participants}</strong> joined</span>
					<button className="button secondary small" type="button" onClick={() => setMuted((m) => !m)}>Sound {muted ? "off" : "on"}</button>
					{view.status !== "finished" && <button className="button secondary small" type="button" disabled={busy} onClick={() => move("end")}>End session</button>}
				</div>
			</div>
			{error && <p className="error-text">{error}</p>}

			{view.status === "lobby" && (
				<div className="lobby">
					<h2>Get your phones out.</h2>
					<p>Go to <strong>{joinUrl.replace(/\/live$/, "")}</strong> and enter session number</p>
					<p className="join-url">{view.joinCode}</p>
					<p className="hint">Or open {joinUrl} to jump straight in.</p>
					<p className="big-count">{view.participants} {view.participants === 1 ? "player" : "players"} in</p>
					<button className="button" type="button" disabled={busy} onClick={() => move("start")}>Start</button>
				</div>
			)}

			{showingBoard && view.leaderboard && q && (
				<div className="board-screen">
					<div className="meta">Scoreboard after question {q.index + 1}</div>
					<Scoreboard standings={view.leaderboard} />
					<div className="next-row">
						<button className="button" type="button" disabled={busy} onClick={() => move("next")}>{isLast ? "Final results" : "Next question"}</button>
					</div>
				</div>
			)}

			{q && !showingBoard && (
				<>
					<h2>{q.prompt}</h2>
					{currentClip?.url && (
						<ClipVideo
							key={q.index}
							ref={video}
							clip={currentClip}
							muted={muted}
							watching={view.status === "watching"}
							controls={view.status === "reveal"}
							badge={currentClip.pause && view.status === "answering" ? "Frozen" : null}
							onStop={() => auto(view, "open")}
						/>
					)}
					{view.status === "watching" && (
						<div className="row next-row">
							<span className="hint">Choices open on phones when the clip {currentClip?.pause ? "freezes" : "ends"}.</span>
							<button className="button secondary small" type="button" disabled={busy} onClick={() => move("open")}>Open answers now</button>
						</div>
					)}
					{view.status === "answering" && (
						<>
							<TimerBar ms={msLeft} />
							<div className="row spread next-row">
								<span className="big-count">{view.answered} of {view.participants} answered</span>
								<button className="button secondary small" type="button" disabled={busy} onClick={() => move("reveal")}>Reveal now</button>
							</div>
						</>
					)}
					{view.status !== "watching" && <AnswerButtons choices={q.choices} answer={view.reveal?.answer ?? null} chosen={null} disabled counts={split} />}
					{view.reveal && (
						<div className="feedback">
							<div className="verdict right">{view.reveal.answer}</div>
							<div>{view.reveal.detail}</div>
							{view.reveal.noAnswer > 0 && <div className="hint">{view.reveal.noAnswer} didn&apos;t answer in time.</div>}
							{view.reveal.sureButWrong > 0 && <div className="calibration">{view.reveal.sureButWrong} {view.reveal.sureButWrong === 1 ? "was" : "were"} certain and still missed it. Worth a rewatch.</div>}
							{view.reveal.evidence?.url && (showEvidence ? <ReviewClip clip={view.reveal.evidence} /> : <div className="next-row"><button className="button secondary small" type="button" onClick={() => setShowEvidence(true)}>Show an example</button></div>)}
							<div className="next-row">
								<button className="button" type="button" disabled={busy} onClick={advance}>Scoreboard</button>
							</div>
						</div>
					)}
				</>
			)}

			{view.status === "finished" && (
				<div className="summary">
					<div className="meta">Session complete</div>
					{view.leaderboard && view.leaderboard.length > 0 && (
						<>
							<Podium standings={view.leaderboard} />
							<Scoreboard standings={view.leaderboard} limit={view.leaderboard.length} />
						</>
					)}
					<h2 className="page-title">Team average: {view.summary?.averagePercent ?? 0}% right</h2>
					<p className="hint">Question by question below; confidence and full answers are in the coach dashboard.</p>
					<ol className="review">
						{view.summary?.questions.map((s, i) => (
							<li key={i}><span className={`mark ${s.percentCorrect >= 50 ? "right" : "miss"}`}>{s.percentCorrect}%</span> {s.prompt}</li>
						))}
					</ol>
					<div className="row">
						<Link className="button" href="/coach">Coach dashboard</Link>
						<Link className="button secondary" href="/live/host">Host another</Link>
					</div>
				</div>
			)}
		</section>
	);
}
