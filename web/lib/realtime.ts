import "server-only";
import { env } from "./db";
import { channelName } from "./liveState";

/**
 * Nudge everyone watching a live session. Payloads carry nothing that matters:
 * clients re-fetch state from the server, so a spoofed message can only cause
 * an extra refresh.
 */
export async function notify(sessionId: string, event: "state" | "answers", payload: Record<string, unknown> = {}): Promise<void> {
	const key = env("SUPABASE_SECRET_KEY");
	const headers: Record<string, string> = { apikey: key, "Content-Type": "application/json" };
	if (!key.startsWith("sb_")) headers.Authorization = `Bearer ${key}`; // legacy service_role JWT
	try {
		const response = await fetch(`${env("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "")}/realtime/v1/api/broadcast`, {
			method: "POST",
			headers,
			body: JSON.stringify({ messages: [{ topic: channelName(sessionId), event, payload, private: false }] }),
		});
		if (!response.ok) console.error(`realtime broadcast failed: ${response.status}`);
	} catch (error) {
		// Clients also poll, so a dropped nudge only delays an update.
		console.error("realtime broadcast failed", error);
	}
}
