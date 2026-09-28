"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { channelName } from "@/lib/liveState";

let browserClient: SupabaseClient | null = null;
function realtime(): SupabaseClient {
	browserClient ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false } });
	return browserClient;
}

/**
 * Keeps a live-session view fresh. The server is the source of truth: realtime
 * messages only say "something changed", then we re-fetch. Polling covers
 * dropped connections (phones sleeping, flaky gym Wi-Fi).
 */
export function useLiveView<T>(id: string, as: "host" | "player", onView?: (view: T) => void) {
	const [view, setView] = useState<T | null>(null);
	const [error, setError] = useState<string | null>(null);
	const latest = useRef(0);
	const onViewRef = useRef(onView);
	useEffect(() => {
		onViewRef.current = onView; // always call the latest callback
	});

	const refresh = useCallback(async () => {
		const seq = ++latest.current;
		try {
			const response = await fetch(`/api/live/${id}${as === "host" ? "?as=host" : ""}`, { cache: "no-store" });
			const body = await response.json();
			if (seq !== latest.current) return; // a newer request already answered
			if (!response.ok) setError(body.error ?? "Something went wrong.");
			else {
				setError(null);
				onViewRef.current?.(body as T);
				setView(body as T);
			}
		} catch {
			if (seq === latest.current) setError("Reconnecting…");
		}
	}, [id, as]);

	useEffect(() => {
		const initial = setTimeout(refresh, 0);
		const channel = realtime()
			.channel(channelName(id))
			.on("broadcast", { event: "state" }, () => refresh())
			.on("broadcast", { event: "answers" }, () => {
				if (as === "host") refresh();
			})
			.subscribe();
		const poll = setInterval(refresh, as === "host" ? 3000 : 4000);
		return () => {
			clearTimeout(initial);
			clearInterval(poll);
			realtime().removeChannel(channel);
		};
	}, [id, as, refresh]);

	return { view, error, refresh };
}
