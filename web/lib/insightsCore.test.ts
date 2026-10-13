import { describe, expect, it } from "vitest";
import { describeFact, weakSpots, weekOf, weeklyTrend, type FactAnswer } from "./insightsCore";

describe("describeFact", () => {
	it("reads every fact key the quiz generator produces", () => {
		expect(describeFact("player:Darren Rubin:does:P&R BH", "P&R BH")).toEqual({ label: "Darren Rubin in P&R BH", player: "Darren Rubin", playType: "P&R BH" });
		expect(describeFact("player:Darren Rubin:recognize", "#4 Darren Rubin")).toEqual({ label: "Recognizing Darren Rubin", player: "Darren Rubin", playType: null });
		expect(describeFact("player:Darren Rubin:top_action", "P&R BH")).toEqual({ label: "Darren Rubin's go-to (P&R BH)", player: "Darren Rubin", playType: "P&R BH" });
		expect(describeFact("action:Handoff:top_player", "#10 Ben Pearce")).toEqual({ label: "Their go-to in Handoff (Ben Pearce)", player: "Ben Pearce", playType: "Handoff" });
		expect(describeFact("team:top_action", "Spot Up")).toEqual({ label: "What they run most (Spot Up)", player: null, playType: "Spot Up" });
		expect(describeFact("player:Darren Rubin:read:pnr_read", "Rejects the screen").label).toBe("Darren Rubin's ball-screen read (Rejects the screen)");
		expect(describeFact("player:Darren Rubin:defend:pnr_read", "Go over the top and contest the pull-up")).toEqual({ label: "Guarding Darren Rubin: ball-screen coverage (Go over the top and contest the pull-up)", player: "Darren Rubin", playType: null });
		expect(describeFact("something:new", "x").label).toBe("something:new");
	});
});

describe("weakSpots", () => {
	const answer = (factKey: string, isCorrect: boolean, name: string, clipId: string | null = null, confidence: number | null = null): FactAnswer => ({ factKey, isCorrect, name, clipId, confidence, correctAnswer: "P&R BH" });

	it("ranks tendencies weakest first and names who missed them", () => {
		const spots = weakSpots([
			answer("player:A:does:P&R BH", false, "Sam", "c1", 3),
			answer("player:A:does:P&R BH", false, "Lee", "c2", 1),
			answer("player:A:does:P&R BH", true, "Kim", "c1"),
			answer("team:top_action", true, "Sam"),
			answer("team:top_action", true, "Lee"),
			answer("team:top_action", false, "Sam"),
			answer("team:top_action", false, "Sam"),
		]);
		expect(spots.map((s) => [s.label, s.correct, s.asked, s.percent])).toEqual([
			["A in P&R BH", 1, 3, 33],
			["What they run most (P&R BH)", 2, 4, 50],
		]);
		expect(spots[0].missedBy).toEqual(["Lee", "Sam"]);
		expect(spots[0].clipIds).toEqual(["c1", "c2"]);
		expect(spots[0].sureButWrong).toEqual(["Sam"]); // Lee was only guessing
		expect(spots[1].missedBy).toEqual(["Sam"]); // listed once
	});

	it("skips facts with too few answers", () => {
		expect(weakSpots([answer("team:top_action", false, "Sam"), answer("team:top_action", false, "Lee")])).toEqual([]);
	});
});

describe("weeklyTrend", () => {
	it("buckets by Monday-start week", () => {
		expect(weekOf("2026-09-28T15:00:00Z")).toBe("2026-09-28"); // a Monday
		expect(weekOf("2026-10-04T23:00:00Z")).toBe("2026-09-28"); // the Sunday after
		expect(weekOf("2026-10-05T01:00:00Z")).toBe("2026-10-05");
	});

	it("computes accuracy per week with the dashboard's rules", () => {
		expect(
			weeklyTrend([
				{ startedAt: "2026-10-06T12:00:00Z", mode: "solo", score: 8, total: 10, answered: 10 },
				{ startedAt: "2026-09-29T12:00:00Z", mode: "live", score: 3, total: 10, answered: 4 }, // live: out of 10
				{ startedAt: "2026-09-30T12:00:00Z", mode: "solo", score: 3, total: 10, answered: 5 }, // unfinished: out of 5
			]),
		).toEqual([
			{ weekStart: "2026-09-28", quizzes: 2, percent: 40 }, // 6 of 15
			{ weekStart: "2026-10-05", quizzes: 1, percent: 80 },
		]);
	});
});
