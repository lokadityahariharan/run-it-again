import { requireCoach } from "@/lib/auth";
import CoachNav from "./_components/CoachNav";

export default async function CoachLayout({ children }: LayoutProps<"/coach">) {
	await requireCoach();
	return (
		<>
			<CoachNav />
			{children}
		</>
	);
}
