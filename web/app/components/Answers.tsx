"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { ANSWER_SECONDS, CONFIDENCE_LEVELS, type Confidence } from "@/lib/types";

/**
 * Counts down from `startMs` (re-synced whenever a new value arrives, e.g.
 * from the server) and calls `onExpire` once at zero. Null = not counting.
 */
export function useCountdown(startMs: number | null, onExpire?: () => void): number | null {
	const [state, setState] = useState<{ start: number | null; left: number | null }>({ start: startMs, left: startMs });
	const expire = useEffectEvent(() => onExpire?.());
	useEffect(() => {
		if (startMs == null) return;
		const deadline = performance.now() + startMs;
		const id = setInterval(() => {
			const left = Math.max(0, deadline - performance.now());
			setState({ start: startMs, left });
			if (left <= 0) {
				clearInterval(id);
				expire();
			}
		}, 200);
		return () => clearInterval(id);
	}, [startMs]);
	if (startMs == null) return null;
	return state.start === startMs ? state.left : startMs;
}

export function TimerBar({ ms }: { ms: number | null }) {
	if (ms == null) return null;
	const seconds = Math.ceil(ms / 1000);
	return (
		<div className={`timer${seconds <= 5 ? " low" : ""}`} role="timer" aria-label={`${seconds} seconds left`}>
			<span style={{ width: `${Math.min(100, (ms / (ANSWER_SECONDS * 1000)) * 100)}%` }} />
		</div>
	);
}

/** Choice buttons. Once `answer` is known, marks it right and a wrong pick red. */
export function AnswerButtons({ choices, answer, chosen, disabled, onChoose, counts }: {
	choices: string[];
	answer: string | null;
	chosen: string | null;
	disabled: boolean;
	onChoose?: (choice: string) => void;
	counts?: Map<string, number>; // projector: anonymous answer split
}) {
	return (
		<div className={`answers${choices.length === 4 ? " grid" : ""}`}>
			{choices.map((choice, i) => {
				const state = answer !== null ? (choice === answer ? "correct" : choice === chosen ? "wrong" : "") : choice === chosen ? "picked" : "";
				return (
					<button key={choice} type="button" className={state} disabled={disabled} onClick={() => onChoose?.(choice)}>
						<span className="key">{i + 1}</span> <span className="choice">{choice}</span>
						{counts && <span className="count">{counts.get(choice) ?? 0}</span>}
					</button>
				);
			})}
		</div>
	);
}

/** "How sure are you?" asked after picking, before the answer is revealed. */
export function ConfidencePicker({ onPick, disabled }: { onPick: (confidence: Confidence) => void; disabled?: boolean }) {
	return (
		<div className="confidence" role="group" aria-label="How sure are you?">
			<div className="meta">How sure are you?</div>
			<div className="confidence-buttons">
				{CONFIDENCE_LEVELS.map((label, i) => (
					<button key={label} type="button" className="button secondary" disabled={disabled} onClick={() => onPick((i + 1) as Confidence)}>
						<span className="key">{i + 1}</span> {label}
					</button>
				))}
			</div>
		</div>
	);
}

/** A nudge that matches how sure they were to whether they were right. */
export function calibrationNote(correct: boolean, confidence: Confidence | null): string | null {
	if (confidence === null) return null;
	if (!correct && confidence === 3) return "You were certain on this one. Worth rewatching.";
	if (correct && confidence === 1) return "Right, but you were guessing. Lock this one in.";
	return null;
}
