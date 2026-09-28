import { headers } from "next/headers";
import { requireCoach } from "@/lib/auth";
import LiveHost from "./LiveHost";

export default async function LiveHostPage({ params }: PageProps<"/live/host/[id]">) {
	await requireCoach();
	const { id } = await params;
	const h = await headers();
	const joinUrl = `${h.get("host") ?? ""}/live`; // what players type, e.g. run-it-again.vercel.app/live
	return <LiveHost id={id} joinUrl={joinUrl} />;
}
