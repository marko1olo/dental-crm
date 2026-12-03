import { Calendar } from "lucide-react";
import { DenteButton } from "../../ui";

export function CommunicationsMoreMenu({
	isOpen,
	onClose,
	onOpenRecallsHub,
	onGoToSchedule,
}: {
	isOpen: boolean;
	onClose: () => void;
	onOpenRecallsHub: () => void;
	onGoToSchedule: () => void;
}) {
	if (!isOpen) return null;

	return (
		<div
			className="absolute right-0 top-full mt-1.5 w-60 rounded-xl bg-[var(--paper-strong)] border border-[var(--line)] shadow-xl z-40 p-1.5 flex flex-col gap-1 select-none"
			role="menu"
		>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => { onClose(); onOpenRecallsHub(); }}
				className="!w-full !justify-start !px-3"
				data-testid="communications-recalls-hub-btn"
				role="menuitem"
				leftIcon={<Calendar className="w-4 h-4 text-[var(--primary)] shrink-0" />}
			>
				<span>Профосмотры и реколлы</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => { onClose(); onGoToSchedule(); }}
				className="!w-full !justify-start !px-3"
				role="menuitem"
				leftIcon={<Calendar className="w-4 h-4 shrink-0" />}
			>
				<span>Перейти в расписание</span>
			</DenteButton>
		</div>
	);
}
