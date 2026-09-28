"use client";

import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { ClipRef } from "@/lib/types";

export interface ClipVideoHandle {
	play(): void;
	pause(): void;
	restart(): void;
}

function pausePoint(clip: ClipRef, duration: number): number | null {
	if (!clip.pause || !Number.isFinite(duration)) return null;
	if ("fromEnd" in clip.pause) return Math.max(1, duration - clip.pause.fromEnd);
	return Math.min(duration - 1, Math.max(clip.pause.min, duration * clip.pause.fraction));
}

/**
 * A quiz clip. While `watching`, it autoplays and calls `onStop` when it
 * reaches its freeze point (prediction clips) or ends. Parents drive it
 * afterwards through the ref (e.g. play the rest after a reveal).
 */
export default function ClipVideo({ clip, muted, watching, controls, badge, onStop, ref }: {
	clip: ClipRef;
	muted: boolean;
	watching: boolean;
	controls: boolean;
	badge?: string | null;
	onStop?: () => void;
	ref?: Ref<ClipVideoHandle>;
}) {
	const videoRef = useRef<HTMLVideoElement>(null);
	const pauseAt = useRef<number | null>(null);
	const [needsTap, setNeedsTap] = useState(false);
	const [failed, setFailed] = useState(false);

	const play = () => {
		setNeedsTap(false);
		videoRef.current?.play().catch(() => setNeedsTap(true));
	};
	useImperativeHandle(ref, () => ({
		play,
		pause: () => videoRef.current?.pause(),
		restart: () => {
			if (videoRef.current) videoRef.current.currentTime = 0;
			play();
		},
	}));

	const stop = useEffectEvent(() => {
		videoRef.current?.pause();
		onStop?.();
	});

	// Freeze prediction clips at their pause point (checked every frame for precision).
	useEffect(() => {
		if (!watching || !clip.pause) return;
		let frame = 0;
		const tick = () => {
			const video = videoRef.current;
			if (video && pauseAt.current != null && video.currentTime >= pauseAt.current) {
				stop();
				return;
			}
			frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	}, [watching, clip.pause]);

	useEffect(() => {
		if (videoRef.current) videoRef.current.muted = muted;
	}, [muted]);

	return (
		<>
			<div className="video-wrap">
				{failed ? (
					<div className="video-error">This clip didn&apos;t load. Answer from what you know, or reload for a fresh link.</div>
				) : (
					<video
						ref={videoRef}
						src={clip.url}
						muted={muted}
						playsInline
						autoPlay={watching}
						preload="auto"
						controls={controls}
						onLoadedMetadata={(event) => { pauseAt.current = pausePoint(clip, event.currentTarget.duration); }}
						onCanPlay={(event) => { if (watching && event.currentTarget.paused && event.currentTarget.currentTime === 0) play(); }}
						onEnded={() => { if (watching) onStop?.(); }}
						onError={() => { setFailed(true); if (watching) onStop?.(); }}
					/>
				)}
				{clip.label && <span className="video-label">{clip.label}</span>}
				{badge && <span className="video-status">{badge}</span>}
			</div>
			{needsTap && (
				<div className="row video-controls">
					<button className="button small" type="button" onClick={play}>Play clip</button>
				</div>
			)}
		</>
	);
}

/** A plain clip with controls, for reviewing after a question. */
export function ReviewClip({ clip }: { clip: ClipRef }) {
	return (
		<div className="video-wrap">
			<video src={clip.url} controls playsInline autoPlay muted preload="auto" />
			{clip.label && <span className="video-label">{clip.label}</span>}
		</div>
	);
}
