"use client";

import { useState } from "react";
import { ReviewClip } from "@/app/components/ClipVideo";
import type { ClipRef } from "@/lib/types";

/** "Clip 1 · Clip 2" buttons that open a clip inline. */
export default function ClipList({ clips }: { clips: ClipRef[] }) {
	const [open, setOpen] = useState<number | null>(null);
	if (!clips.length) return <span className="hint">No video</span>;
	return (
		<div className="clip-list">
			<div className="row">
				{clips.map((clip, i) => (
					<button key={clip.id} type="button" className={`button small ${open === i ? "" : "secondary"}`} onClick={() => setOpen(open === i ? null : i)}>
						{open === i ? "Hide" : clips.length > 1 ? `Clip ${i + 1}` : "Watch"}
					</button>
				))}
			</div>
			{open !== null && <ReviewClip key={clips[open].id} clip={clips[open]} />}
		</div>
	);
}
