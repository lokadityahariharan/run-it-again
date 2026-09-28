import type { TeamSummary } from "@/lib/film";

export default function TeamSelect({ teams, defaultTeam }: { teams: TeamSummary[]; defaultTeam: string | undefined }) {
	return (
		<>
			<label htmlFor="team">Opponent</label>
			<select id="team" name="team" defaultValue={defaultTeam}>
				{teams.map((team) => (
					<option key={team.name} value={team.name}>
						{team.name}{team.videoClips ? "" : " (stats only)"}
					</option>
				))}
			</select>
		</>
	);
}
