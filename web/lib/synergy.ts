/**
 * Reads the "how was it played" details out of a Synergy String, e.g.
 *   4 Darren Rubin > P&R Ball Handler > Right P&R > Side > Dribble Off Pick > Defense Commits > Ball Delivered > 1 Carnegie Johnson > Spot-Up > …
 * Each "## Name" token starts an action (same rule as ingest/ingest.py); the
 * tokens after its play-type label, up to the next player or the result, are
 * that action's details. Outcomes (makes, misses) are deliberately never used.
 */

const PLAYER_TOKEN = /^\d+ \S/;
const RESULTS = new Set(["Make 2 Pts", "Make 3 Pts", "Miss 2 Pts", "Miss 3 Pts", "Turnover", "Free Throw", "Foul", "Non Shooting Foul", "Run Offense", "No Violation", "Shot Clock Violation", "1 Pts", "0 Pts", "Kicked Ball", "Make 2 Pts Foul", "Make 3 Pts Foul"]);

/** Detail tokens for each action, in the same order as the clip's actions. */
export function actionDetails(synergyString: string): string[][] {
	const tokens = synergyString.split(" > ").map((t) => t.trim());
	const out: string[][] = [];
	for (let i = 0; i < tokens.length; i++) {
		if (!PLAYER_TOKEN.test(tokens[i]) || i + 1 >= tokens.length) continue;
		const details: string[] = [];
		let j = i + 2;
		while (j < tokens.length && !PLAYER_TOKEN.test(tokens[j]) && !RESULTS.has(tokens[j]) && tokens[j]) details.push(tokens[j++]);
		out.push(details);
		i = j - 1;
	}
	return out;
}

/**
 * A scouting read: one aspect of how a player runs a play type (e.g. how they
 * play a ball screen), with the fixed choices a question can offer.
 */
export interface ReadAspect {
	key: string;
	title: string; // coach-facing, e.g. "ball-screen read"
	choices: string[];
	read: (details: string[]) => string | null;
	watch: (player: string) => string; // prompt after watching a clip
	tendency: (player: string) => string; // prompt for a stat question
	defense?: Defense;
}

/**
 * The defensive answer to a read: given how a player usually plays an action,
 * what's the right way to guard it. This table is the answer key for "defend"
 * questions, so it encodes coaching judgment; coaches should review it.
 */
export interface Defense {
	title: string; // coach-facing, e.g. "ball-screen coverage"
	respond: Record<string, string>; // the player's usual read → the call
	watch: (player: string) => string; // prompt on a frozen clip
	scout: (player: string) => string; // prompt for a scouting-report question
}

/** Every call a Defense can give, used as the choices. */
export function defenseChoices(defense: Defense): string[] {
	return [...new Set(Object.values(defense.respond))];
}

const has = (details: string[], token: string) => details.includes(token);

export const READS: Record<string, ReadAspect[]> = {
	"P&R BH": [
		{
			key: "pnr_read",
			title: "ball-screen read",
			choices: ["Uses it and drives", "Uses it and pulls up", "Uses it and passes", "Rejects the screen"],
			read: (d) => {
				if (has(d, "Go Away from Pick")) return "Rejects the screen";
				if (has(d, "Defense Commits")) return "Uses it and passes";
				if (has(d, "Dribble Jumper") || has(d, "Takes Early Jump Shot")) return "Uses it and pulls up";
				if (has(d, "To Basket")) return "Uses it and drives";
				return null;
			},
			watch: (p) => `Ball screen for ${p}. How does it get played?`,
			tendency: (p) => `When ${p} gets a ball screen, what happens most?`,
			defense: {
				title: "ball-screen coverage",
				respond: {
					"Uses it and drives": "Go under and wall off the drive",
					"Uses it and pulls up": "Go over the top and contest the pull-up",
					"Uses it and passes": "Keep it two-on-two; stay home on shooters",
					"Rejects the screen": "Sit on the reject; don't jump the screen",
				},
				watch: (p) => `Freeze. Ball screen coming for ${p}. What's your coverage?`,
				scout: (p) => `Scouting report: how do you guard ${p} in ball screens?`,
			},
		},
		{
			key: "pnr_side",
			title: "ball-screen spot",
			choices: ["High (top of the key)", "Right side", "Left side"],
			read: (d) => (has(d, "High P&R") ? "High (top of the key)" : has(d, "Right P&R") ? "Right side" : has(d, "Left P&R") ? "Left side" : null),
			watch: (p) => `Where on the floor does ${p}'s ball screen come?`,
			tendency: (p) => `Where do ${p}'s ball screens usually come?`,
		},
	],
	"Post Up": [
		{
			key: "post_move",
			title: "post move",
			choices: ["Hook shot", "Drop step", "Turnaround jumper", "Up and under", "Power move to the rim", "Kicks it out"],
			read: (d) => {
				if (has(d, "To Hook")) return "Hook shot";
				if (has(d, "To Drop Step")) return "Drop step";
				if (has(d, "To Jumper")) return "Turnaround jumper";
				if (has(d, "To Up and Under")) return "Up and under";
				if (has(d, "Defense Commits") || has(d, "Ball Delivered")) return "Kicks it out";
				if (has(d, "To Basket")) return "Power move to the rim";
				return null;
			},
			watch: (p) => `${p} posts up. What's the move?`,
			tendency: (p) => `What's ${p}'s go-to move on the block?`,
		},
		{
			key: "post_shoulder",
			title: "post shoulder",
			choices: ["Left shoulder", "Right shoulder"],
			read: (d) => (has(d, "Left Shoulder") ? "Left shoulder" : has(d, "Right Shoulder") ? "Right shoulder" : null),
			watch: (p) => `Which shoulder does ${p} turn over?`,
			tendency: (p) => `On the block, which shoulder does ${p} usually turn over?`,
			defense: {
				title: "post defense",
				respond: {
					"Left shoulder": "Take away the left shoulder; force the turn right",
					"Right shoulder": "Take away the right shoulder; force the turn left",
				},
				watch: (p) => `Freeze. ${p} is setting up on the block. How do you play it?`,
				scout: (p) => `Scouting report: how do you guard ${p} on the block?`,
			},
		},
	],
	"Spot Up": [
		{
			key: "spotup_move",
			title: "spot-up move",
			choices: ["Catches and shoots", "Drives left", "Drives right", "Drives middle"],
			read: (d) => (has(d, "No Dribble Jumper") ? "Catches and shoots" : has(d, "Drives Left") ? "Drives left" : has(d, "Drives Right") ? "Drives right" : has(d, "Drives Straight") ? "Drives middle" : null),
			watch: (p) => `${p} catches it spotting up. What's the move?`,
			tendency: (p) => `When ${p} catches it on a spot-up, what's the usual move?`,
			defense: {
				title: "closeout",
				respond: {
					"Catches and shoots": "Close out hard, high hand on the shot",
					"Drives left": "Close out short; take away the left drive",
					"Drives right": "Close out short; take away the right drive",
					"Drives middle": "Close out short; force baseline",
				},
				watch: (p) => `Freeze. The ball's swinging to ${p}. How do you close out?`,
				scout: (p) => `Scouting report: how do you close out on ${p}?`,
			},
		},
	],
	"P&R Roll Man": [
		{
			key: "screener_action",
			title: "action as a screener",
			choices: ["Rolls to the rim", "Pops", "Slips the screen"],
			read: (d) => (has(d, "Rolls to Basket") ? "Rolls to the rim" : has(d, "Pick and Pops") ? "Pops" : has(d, "Slips the Pick") ? "Slips the screen" : null),
			watch: (p) => `${p} sets the ball screen. Roll, pop, or slip?`,
			tendency: (p) => `After setting a ball screen, what does ${p} usually do?`,
			defense: {
				title: "screener coverage",
				respond: {
					"Rolls to the rim": "Drop and protect the rim",
					"Pops": "Stay attached and close out on the pop",
					"Slips the screen": "Don't show early; stay home for the slip",
				},
				watch: (p) => `Freeze. You're guarding ${p}, the screener. What's your job?`,
				scout: (p) => `Scouting report: when ${p} sets a ball screen, how should the screener's defender play it?`,
			},
		},
	],
	Iso: [
		{
			key: "iso_move",
			title: "isolation move",
			choices: ["Drives left", "Drives right", "Pulls up early"],
			read: (d) => (has(d, "Drives Left") ? "Drives left" : has(d, "Drives Right") ? "Drives right" : has(d, "Early Jumper") ? "Pulls up early" : null),
			watch: (p) => `${p} isolates. Which way?`,
			tendency: (p) => `In isolation, which way does ${p} usually go?`,
			defense: {
				title: "isolation defense",
				respond: {
					"Drives left": "Force the ball right",
					"Drives right": "Force the ball left",
					"Pulls up early": "Crowd the ball; take away the early jumper",
				},
				watch: (p) => `Freeze. ${p} is isolating on you. What's the plan?`,
				scout: (p) => `Scouting report: how do you guard ${p} in isolation?`,
			},
		},
	],
	Handoff: [
		{
			key: "handoff_move",
			title: "handoff read",
			choices: ["Attacks the rim", "Catches and shoots", "Pulls up off the dribble"],
			read: (d) => (has(d, "To Basket") ? "Attacks the rim" : has(d, "No Dribble Jumper") ? "Catches and shoots" : has(d, "Dribble Jumper") ? "Pulls up off the dribble" : null),
			watch: (p) => `${p} takes the handoff. What comes next?`,
			tendency: (p) => `Off a handoff, what does ${p} usually do?`,
			defense: {
				title: "handoff coverage",
				respond: {
					"Attacks the rim": "Go under and keep the ball out of the paint",
					"Catches and shoots": "Get over the handoff; take away the jumper",
					"Pulls up off the dribble": "Get over the handoff; take away the jumper",
				},
				watch: (p) => `Freeze. Handoff coming to ${p}. How do you guard it?`,
				scout: (p) => `Scouting report: how do you guard ${p} in handoffs?`,
			},
		},
	],
	"Off Screen": [
		{
			key: "off_screen_cut",
			title: "cut off screens",
			choices: ["Straight cut", "Curl", "Flare", "Fade"],
			read: (d) => (has(d, "Straight") ? "Straight cut" : has(d, "Curl") ? "Curl" : has(d, "Flare") ? "Flare" : has(d, "Fade") ? "Fade" : null),
			watch: (p) => `${p} comes off the screen. How?`,
			tendency: (p) => `Coming off a screen, what does ${p} usually do?`,
		},
	],
	Cut: [
		{
			key: "cut_type",
			title: "cut",
			choices: ["Basket cut", "Flash cut", "Off a screen"],
			read: (d) => (has(d, "Basket") ? "Basket cut" : has(d, "Flash") ? "Flash cut" : has(d, "Screen") ? "Off a screen" : null),
			watch: (p) => `What kind of cut does ${p} make?`,
			tendency: (p) => `What kind of cut does ${p} make most?`,
		},
	],
};

/** Every read available for one action, with its answer. */
export function readsFor(playType: string, details: string[]): { aspect: ReadAspect; answer: string }[] {
	return (READS[playType] ?? []).flatMap((aspect) => {
		const answer = aspect.read(details);
		return answer ? [{ aspect, answer }] : [];
	});
}

/** How prompts refer to the primary player's role in each play type. */
export const ROLE: Record<string, string> = {
	"P&R BH": "the ball handler in this pick-and-roll",
	"P&R Roll Man": "the screener in this pick-and-roll",
	"Spot Up": "the spot-up shooter",
	"Post Up": "posting up",
	Transition: "pushing it in transition",
	Cut: "the cutter",
	Handoff: "taking the handoff",
	Iso: "isolating",
	"Off Screen": "coming off the screen",
	"Off Reb": "crashing the offensive glass",
};

/** Where a play type happens, for sentences like "Who's their go-to option in handoffs?". */
export const PHRASE: Record<string, string> = {
	"P&R BH": "in ball screens",
	"P&R Roll Man": "as the screener in pick-and-roll",
	"Spot Up": "on spot-ups",
	"Post Up": "in the post",
	Transition: "in transition",
	Cut: "on cuts",
	Handoff: "in handoffs",
	Iso: "in isolation",
	"Off Screen": "coming off screens",
	"Off Reb": "on the offensive glass",
};
