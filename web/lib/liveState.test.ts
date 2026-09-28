import { describe, expect, it } from "vitest";
import { acceptsAnswers, answerMsLeft, transition, type LiveAction, type LivePosition } from "./liveState";

// Question 0 has a clip, question 1 is a stat question.
const clips = [true, false];

function run(actions: LiveAction[]): (LivePosition | null)[] {
	let position: LivePosition = { status: "lobby", question: 0 };
	return actions.map((action) => {
		const next = transition(position, action, clips);
		if (next) position = next;
		return next;
	});
}

describe("transition", () => {
	it("walks a full session", () => {
		expect(run(["start", "open", "reveal", "next", "reveal", "next"])).toEqual([
			{ status: "watching", question: 0 },
			{ status: "answering", question: 0 },
			{ status: "reveal", question: 0 },
			{ status: "answering", question: 1 }, // no clip, so straight to answering
			{ status: "reveal", question: 1 },
			{ status: "finished", question: 1 },
		]);
	});

	it("refuses out-of-order moves", () => {
		expect(transition({ status: "lobby", question: 0 }, "reveal", clips)).toBeNull();
		expect(transition({ status: "watching", question: 0 }, "next", clips)).toBeNull();
		expect(transition({ status: "answering", question: 0 }, "start", clips)).toBeNull();
		expect(transition({ status: "finished", question: 1 }, "end", clips)).toBeNull();
		expect(transition({ status: "lobby", question: 0 }, "start", [])).toBeNull();
	});

	it("can end from anywhere", () => {
		expect(transition({ status: "answering", question: 0 }, "end", clips)).toEqual({ status: "finished", question: 0 });
	});
});

describe("answer timing", () => {
	const started = "2026-09-28T12:00:00.000Z";
	const t = Date.parse(started);

	it("counts down 20 seconds only while answering", () => {
		expect(answerMsLeft("answering", started, t + 5000)).toBe(15000);
		expect(answerMsLeft("answering", started, t + 25000)).toBe(0);
		expect(answerMsLeft("reveal", started, t)).toBeNull();
	});

	it("accepts answers with a short grace period", () => {
		expect(acceptsAnswers("answering", started, t + 20000)).toBe(true);
		expect(acceptsAnswers("answering", started, t + 21400)).toBe(true);
		expect(acceptsAnswers("answering", started, t + 21600)).toBe(false);
		expect(acceptsAnswers("watching", started, t)).toBe(false);
	});
});
