import { describe, expect, it } from "vitest";
import { ordinal, questionPoints, standings, streakBonus } from "./kahoot";

describe("questionPoints", () => {
	it("follows Kahoot's speed formula", () => {
		expect(questionPoints(true, 0)).toBe(1000);
		expect(questionPoints(true, 10_000)).toBe(750);
		expect(questionPoints(true, 20_000)).toBe(500);
		expect(questionPoints(true, 21_000)).toBe(500); // grace-period answers don't go below the buzzer value
		expect(questionPoints(false, 0)).toBe(0);
	});

	it("caps the streak bonus at 500", () => {
		expect([1, 2, 3, 6, 9].map(streakBonus)).toEqual([0, 100, 200, 500, 500]);
	});
});

describe("standings", () => {
	const players = [{ id: "a", name: "Ava" }, { id: "b", name: "Ben" }, { id: "c", name: "Cy" }];
	const answers = [
		{ attemptId: "a", index: 0, correct: true, ms: 0 }, // 1000
		{ attemptId: "a", index: 1, correct: true, ms: 20_000 }, // 500 + 100 streak
		{ attemptId: "b", index: 0, correct: true, ms: 10_000 }, // 750
		{ attemptId: "b", index: 1, correct: false, ms: 1_000 },
		{ attemptId: "c", index: 1, correct: true, ms: 0 }, // 1000 (no streak: missed Q1)
	];

	it("adds speed points and streaks, best first", () => {
		expect(standings(players, answers, 1)).toEqual([
			{ id: "a", name: "Ava", points: 1600, lastPoints: 600, streak: 2, rank: 1 },
			{ id: "c", name: "Cy", points: 1000, lastPoints: 1000, streak: 1, rank: 2 },
			{ id: "b", name: "Ben", points: 750, lastPoints: 0, streak: 0, rank: 3 },
		]);
	});

	it("only counts questions up to the one being revealed", () => {
		expect(standings(players, answers, 0).map((s) => [s.name, s.points])).toEqual([["Ava", 1000], ["Ben", 750], ["Cy", 0]]);
	});

	it("shares ranks on ties", () => {
		const tied = standings(players, [{ attemptId: "a", index: 0, correct: true, ms: 0 }, { attemptId: "b", index: 0, correct: true, ms: 0 }], 0);
		expect(tied.map((s) => s.rank)).toEqual([1, 1, 3]);
	});
});

it("ordinal", () => {
	expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "101st"]);
});
