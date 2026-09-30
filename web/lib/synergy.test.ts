import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { actionDetails, READS, readsFor } from "./synergy";

describe("actionDetails", () => {
	it("splits details per action and drops the result", () => {
		expect(actionDetails("4 Darren Rubin > P&R Ball Handler > Right P&R > Side > Dribble Off Pick > Defense Commits > Ball Delivered > 1 Carnegie Johnson > Spot-Up > No Dribble Jumper > Open > Long/3pt > Make 3 Pts")).toEqual([
			["Right P&R", "Side", "Dribble Off Pick", "Defense Commits", "Ball Delivered"],
			["No Dribble Jumper", "Open", "Long/3pt"],
		]);
		expect(actionDetails("0 Jeston Beatty > P&R Ball Handler > High P&R > Ball Delivered > 24 Major Rainey > ")).toEqual([["High P&R", "Ball Delivered"], []]);
	});
});

describe("readsFor", () => {
	it("reads decisions, never outcomes", () => {
		const reads = (pt: string, s: string) => readsFor(pt, actionDetails(s)[0]).map((r) => [r.aspect.key, r.answer]);
		expect(reads("P&R BH", "4 A > P&R Ball Handler > Right P&R > Side > Dribble Off Pick > Defense Commits > Ball Delivered > Miss 3 Pts")).toEqual([["pnr_read", "Uses it and passes"], ["pnr_side", "Right side"]]);
		expect(reads("P&R BH", "4 A > P&R Ball Handler > High P&R > Go Away from Pick > To Basket > Make 2 Pts")).toEqual([["pnr_read", "Rejects the screen"], ["pnr_side", "High (top of the key)"]]);
		expect(reads("Post Up", "15 B > Post-Up > Right Block > Left Shoulder > Dribble Move > To Hook > Miss 2 Pts")).toEqual([["post_move", "Hook shot"], ["post_shoulder", "Left shoulder"]]);
		expect(reads("Spot Up", "1 C > Spot-Up > Drives Left > To Basket > Make 2 Pts")).toEqual([["spotup_move", "Drives left"]]);
		expect(reads("Transition", "2 D > Transition > Ballhandler > To Basket > Make 2 Pts")).toEqual([]); // no read defined
	});

	it("only answers with one of the aspect's choices", () => {
		for (const aspects of Object.values(READS)) for (const a of aspects) expect(a.choices.length).toBeGreaterThanOrEqual(2);
	});
});

const clipsJson = resolve(__dirname, "../../data/clips.json");
describe.skipIf(!existsSync(clipsJson))("reads on the real film", () => {
	it("finds a read for most actions of each covered play type, always a listed choice", () => {
		const data = JSON.parse(readFileSync(clipsJson, "utf8"));
		const coverage: Record<string, [number, number]> = {};
		for (const clip of data.clips) {
			if (!clip.quizzable) continue;
			const details = actionDetails(clip.synergy_string);
			clip.actions.forEach((action: { play_type: string }, i: number) => {
				for (const aspect of READS[action.play_type] ?? []) {
					const answer = aspect.read(details[i] ?? []);
					const c = (coverage[aspect.key] ??= [0, 0]);
					c[1]++;
					if (answer) {
						c[0]++;
						expect(aspect.choices).toContain(answer);
					}
				}
			});
		}
		for (const [key, [found, total]] of Object.entries(coverage)) expect(found / total, key).toBeGreaterThan(0.6);
	});
});
