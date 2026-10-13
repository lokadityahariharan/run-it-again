import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { clipLabel, generateQuiz, seededRng } from "./questions";
import { READS } from "./synergy";
import type { FilmClip, GameInfo, Question } from "./types";

const TEAM = "Emory University Eagles";
const games: Record<string, GameInfo> = { g1: { id: "g1", date: "2026-02-22", opponent: TEAM, location: "home" } };

let nextId = 0;
function clip(player: string, playType: string, overrides: Partial<FilmClip> = {}): FilmClip {
	const id = `c${++nextId}`;
	return {
		id, game_id: "g1", period: 2, clock: "12:34", duration_s: 20, result_raw: "Make 2 Pts", result_bucket: "make",
		synergy_string: "", video_key: `cmu/g1/${id}.mp4`, video_uploaded: true,
		actions: [{ seq: 1, jersey: player.length.toString(), player, play_type: playType }],
		...overrides,
	};
}

/** Rubin: 6 P&R BH + 2 Spot Up. Adams: 5 Spot Up + 1 Cut. Cole: 3 Post Up (under the 5-action minimum). */
function fixture(): FilmClip[] {
	return [
		...Array.from({ length: 6 }, () => clip("Darren Rubin", "P&R BH")),
		...Array.from({ length: 2 }, () => clip("Darren Rubin", "Spot Up", { result_bucket: "miss", result_raw: "Miss 3 Pts" })),
		...Array.from({ length: 5 }, () => clip("Sam Adams", "Spot Up")),
		clip("Sam Adams", "Cut", { result_bucket: "turnover", result_raw: "Turnover" }),
		...Array.from({ length: 3 }, () => clip("Joe Cole", "Post Up", { duration_s: 4 })),
	];
}

function checkWellFormed(questions: Question[]): void {
	for (const [i, q] of questions.entries()) {
		expect(q.choices).toContain(q.answer);
		expect(new Set(q.choices).size).toBe(q.choices.length);
		expect(q.choices.length).toBeGreaterThanOrEqual(2);
		expect(q.choices.length).toBeLessThanOrEqual(4);
		if (i > 0) expect(q.type, `question ${i} repeats the previous type`).not.toBe(questions[i - 1].type);
	}
	const clipIds = questions.flatMap((q) => (q.clip ? [q.clip.id] : []));
	expect(new Set(clipIds).size).toBe(clipIds.length);
}

describe("generateQuiz", () => {
	it("mixes roughly 70% video and 30% stat questions", () => {
		for (let seed = 1; seed <= 20; seed++) {
			const questions = generateQuiz(TEAM, fixture(), games, { count: 10, rng: seededRng(seed) });
			expect(questions).toHaveLength(10);
			expect(questions.filter((q) => q.type.startsWith("stat_")).length).toBe(3);
			checkWellFormed(questions);
		}
	});

	it("gets stat answers right and skips players under the minimum", () => {
		const all = Array.from({ length: 30 }, (_, seed) => generateQuiz(TEAM, fixture(), games, { count: 15, rng: seededRng(seed) })).flat();
		const topAction = all.filter((q) => q.type === "stat_player_top_action");
		expect(topAction.length).toBeGreaterThan(0);
		for (const q of topAction) {
			if (q.prompt.includes("Rubin")) expect(q.answer).toBe("P&R BH");
			if (q.prompt.includes("Adams")) expect(q.answer).toBe("Spot Up");
			expect(q.prompt).not.toContain("Cole");
		}
		const team = all.find((q) => q.type === "stat_team_top_action");
		expect(team?.answer).toBe("Spot Up"); // 7 Spot Up vs 6 P&R BH
		for (const q of all.filter((q) => q.type === "stat_true_false")) {
			const claimsTop = q.prompt.includes("Darren Rubin's most common action is P&R BH") || q.prompt.includes("Sam Adams's most common action is Spot Up");
			expect(q.answer).toBe(claimsTop ? "True" : "False");
		}
	});

	it("builds video questions with the right answers and freeze points", () => {
		const film = fixture();
		const all = Array.from({ length: 30 }, (_, seed) => generateQuiz(TEAM, film, games, { count: 10, rng: seededRng(seed) })).flat();
		const clips = new Map(film.map((c) => [c.video_key, c]));
		for (const q of all.filter((q) => q.clip)) {
			const source = clips.get(q.clip!.videoKey)!;
			const lead = source.actions[0];
			if (q.type === "name_play_type" || q.type === "predict_action") expect(q.answer).toBe(lead.play_type);
			if (q.type === "name_player") expect(q.answer).toBe(`#${lead.jersey} ${lead.player}`);
			if (q.type === "predict_action") {
				expect(q.clip!.pause).toEqual({ fraction: 0.3, min: 2 });
				expect(source.duration_s).toBeGreaterThanOrEqual(6);
			}
			else expect(q.clip!.pause).toBeNull();
		}
	});

	it("falls back to stat questions when no video is uploaded", () => {
		const clips = fixture().map((c) => ({ ...c, video_uploaded: false }));
		const questions = generateQuiz(TEAM, clips, games, { count: 10, rng: seededRng(3) });
		expect(questions.length).toBeGreaterThan(0);
		expect(questions.every((q) => q.clip === null && q.evidence === null)).toBe(true);
	});

	it("never asks how a possession ends", () => {
		const all = Array.from({ length: 30 }, (_, seed) => generateQuiz(TEAM, fixture(), games, { count: 15, rng: seededRng(seed) })).flat();
		for (const q of all) expect(q.choices.join(" ")).not.toMatch(/Made shot|Missed shot|Fouled/);
		for (const q of all) expect(q.detail).not.toMatch(/made|missed|hit the|turned|line|foul/i);
	});

	it("returns fewer questions rather than repeating when film runs out", () => {
		const questions = generateQuiz(TEAM, fixture().slice(0, 2), games, { count: 15, rng: seededRng(1) });
		expect(questions.length).toBeLessThan(15);
		checkWellFormed(questions);
	});

	it("asks how a player plays an action, from the Synergy details", () => {
		// Rubin rejects ball screens 4 of 6 times; Adams catches and shoots 3 of 3 (under the 4-read minimum).
		const reject = "4 Darren Rubin > P&R Ball Handler > High P&R > Go Away from Pick > To Basket > Make 2 Pts";
		const drive = "4 Darren Rubin > P&R Ball Handler > Right P&R > Side > Dribble Off Pick > To Basket > Miss 2 Pts";
		const film = [
			...Array.from({ length: 4 }, () => clip("Darren Rubin", "P&R BH", { synergy_string: reject })),
			...Array.from({ length: 2 }, () => clip("Darren Rubin", "P&R BH", { synergy_string: drive })),
			...Array.from({ length: 3 }, () => clip("Sam Adams", "Spot Up", { synergy_string: "1 Sam Adams > Spot-Up > No Dribble Jumper > Open > Long/3pt > Miss 3 Pts" })),
		];
		const byKey = new Map(film.map((c) => [c.video_key, c]));
		const all = Array.from({ length: 40 }, (_, seed) => generateQuiz(TEAM, film, games, { count: 10, rng: seededRng(seed) })).flat();

		const tendencies = all.filter((q) => q.type === "stat_player_read");
		expect(tendencies.length).toBeGreaterThan(0);
		for (const q of tendencies) {
			expect(q.prompt).not.toContain("Sam Adams"); // not enough film yet
			if (q.prompt.startsWith("When #12 Darren Rubin gets a ball screen")) expect(q.answer).toBe("Rejects the screen");
			if (q.prompt.includes("ball screens usually come")) expect(q.answer).toBe("High (top of the key)");
			expect(q.detail).not.toMatch(/make|miss/i);
		}

		const watched = all.filter((q) => q.type === "name_read");
		expect(watched.length).toBeGreaterThan(0);
		for (const q of watched) {
			const source = byKey.get(q.clip!.videoKey)!;
			if (q.prompt.startsWith("Ball screen for")) expect(q.answer).toBe(source.synergy_string === reject ? "Rejects the screen" : "Uses it and drives");
			if (q.prompt.includes("catches it spotting up")) expect(q.answer).toBe("Catches and shoots");
			expect(q.choices).toContain(q.answer);
		}
	});

	it("asks for the defensive call against a player's habit", () => {
		// Rubin pulls up off ball screens 4 of 6 times; Cole turns over his left shoulder 4 of 4 (short clips, too short to freeze).
		const pullUp = "4 Darren Rubin > P&R Ball Handler > High P&R > Dribble Off Pick > Dribble Jumper > Miss 2 Pts";
		const drive = "4 Darren Rubin > P&R Ball Handler > Right P&R > Side > Dribble Off Pick > To Basket > Make 2 Pts";
		const post = "5 Joe Cole > Post-Up > Right Block > Left Shoulder > To Hook > Make 2 Pts";
		const film = [
			...Array.from({ length: 4 }, () => clip("Darren Rubin", "P&R BH", { synergy_string: pullUp })),
			...Array.from({ length: 2 }, () => clip("Darren Rubin", "P&R BH", { synergy_string: drive })),
			...Array.from({ length: 4 }, () => clip("Joe Cole", "Post Up", { synergy_string: post, duration_s: 4 })),
		];
		const byKey = new Map(film.map((c) => [c.video_key, c]));
		const all = Array.from({ length: 40 }, (_, seed) => generateQuiz(TEAM, film, games, { count: 10, rng: seededRng(seed) })).flat();

		const scouting = all.filter((q) => q.type === "stat_defend_read");
		expect(scouting.length).toBeGreaterThan(0);
		for (const q of scouting) {
			if (q.prompt.includes("Rubin")) expect(q.answer).toBe("Go over the top and contest the pull-up");
			if (q.prompt.includes("Cole")) expect(q.answer).toBe("Take away the left shoulder; force the turn right");
			expect(q.factKey).toMatch(/^player:(Darren Rubin|Joe Cole):defend:/);
			expect(q.detail).toMatch(/\d+ of \d+ times/);
			expect(q.detail).not.toMatch(/make|miss/i);
		}

		const frozen = all.filter((q) => q.type === "defend_read");
		expect(frozen.length).toBeGreaterThan(0);
		for (const q of frozen) {
			expect(q.prompt).toContain("Darren Rubin"); // Cole's clips are too short to freeze
			expect(q.answer).toBe("Go over the top and contest the pull-up");
			expect(byKey.get(q.clip!.videoKey)!.synergy_string).toBe(pullUp); // only clips that show the habit
			expect(q.clip!.pause).toEqual({ fraction: 0.3, min: 2 });
			expect(q.choices.length).toBe(4);
		}
	});

	it("only defends reads that exist", () => {
		for (const aspect of Object.values(READS).flat()) {
			for (const read of Object.keys(aspect.defense?.respond ?? {})) expect(aspect.choices, `${aspect.key} defends an unknown read`).toContain(read);
		}
	});

	it("never mentions outcomes in feedback", () => {
		const film = [clip("Darren Rubin", "P&R BH", { synergy_string: "4 Darren Rubin > P&R Ball Handler > High P&R > Go Away from Pick > To Basket > Make 2 Pts" })];
		for (const q of generateQuiz(TEAM, film, games, { count: 5, rng: seededRng(2) })) expect(q.detail).not.toMatch(/make|miss|scored|turnover/i);
	});

	it("labels clips with date, half, and clock", () => {
		expect(clipLabel(clip("A", "Cut", { period: 2, clock: "12:34" }), games.g1)).toBe("Feb 22 · 2nd half 12:34");
		expect(clipLabel(clip("A", "Cut", { period: 3, clock: null }), games.g1)).toBe("Feb 22 · OT");
	});
});

const clipsJson = resolve(__dirname, "../../data/clips.json");

describe.skipIf(!existsSync(clipsJson))("generateQuiz on real Emory film", () => {
	type RawClip = FilmClip & { offense_team: string; quizzable: boolean };
	const data = existsSync(clipsJson) ? JSON.parse(readFileSync(clipsJson, "utf8")) : { games: [], clips: [] };
	const emoryGames: GameInfo[] = data.games.filter((g: GameInfo) => g.opponent === TEAM);
	const ids = new Set(emoryGames.map((g) => g.id));
	const clips: FilmClip[] = data.clips
		.filter((c: RawClip) => ids.has(c.game_id) && c.offense_team === TEAM && c.quizzable)
		.map((c: RawClip) => ({ ...c, video_uploaded: true }));

	it("produces full, well-formed quizzes", () => {
		expect(clips.length).toBe(183);
		for (let seed = 1; seed <= 50; seed++) {
			const questions = generateQuiz(TEAM, clips, Object.fromEntries(emoryGames.map((g) => [g.id, g])), { count: 15, rng: seededRng(seed) });
			expect(questions).toHaveLength(15);
			checkWellFormed(questions);
			for (const q of questions) expect(q.prompt).not.toMatch(/Carnegie|Tartans/);
		}
	});

	it("puts at least one defensive call in every five questions", () => {
		const byId = Object.fromEntries(emoryGames.map((g) => [g.id, g]));
		for (const [count, minimum] of [[5, 1], [10, 2], [15, 3]]) {
			for (let seed = 1; seed <= 50; seed++) {
				for (const uploaded of [true, false]) { // with video, and stats-only like opponents without uploads
					const questions = generateQuiz(TEAM, clips.map((c) => ({ ...c, video_uploaded: uploaded })), byId, { count, rng: seededRng(seed) });
					expect(questions.filter((q) => q.type === "defend_read" || q.type === "stat_defend_read").length, `${count} questions, seed ${seed}`).toBeGreaterThanOrEqual(minimum);
					checkWellFormed(questions);
				}
			}
		}
	});
});
