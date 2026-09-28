import { requireMember } from "@/lib/auth";
import LivePlayer from "./LivePlayer";

export default async function LivePlayerPage({ params }: PageProps<"/live/[id]">) {
	await requireMember();
	const { id } = await params;
	return <LivePlayer id={id} />;
}
