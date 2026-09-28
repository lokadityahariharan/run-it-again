import type { NextRequest } from "next/server";
import { QuizError } from "@/lib/attempts";
import { getSession } from "@/lib/auth";
import { adminDb } from "@/lib/db";
import { signClip } from "@/lib/film";
import { hostView, playerView } from "@/lib/live";

/**
 * Current live-session state for the projector (?as=host, coaches only) or a
 * phone. A GET route rather than a Server Action because Next runs a client's
 * actions one at a time, and this is polled while answers are being sent.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/live/[id]">) {
	const { id } = await ctx.params;
	const session = await getSession();
	if (!session) return Response.json({ error: "Sign in first." }, { status: 401 });
	const asHost = request.nextUrl.searchParams.get("as") === "host";
	if (asHost && session.role !== "coach") return Response.json({ error: "Coaches only." }, { status: 403 });
	try {
		const view = asHost ? await hostView(adminDb(), { id, orgId: session.orgId, sign: signClip }) : await playerView(adminDb(), { id, session });
		return Response.json(view, { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		if (error instanceof QuizError) return Response.json({ error: error.message }, { status: 404 });
		throw error;
	}
}
