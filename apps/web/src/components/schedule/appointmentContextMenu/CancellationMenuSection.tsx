import React, { useState } from "react";
import { ChevronDown, Sparkles, UserX, XCircle } from "lucide-react";
import { APPOINTMENT_REFUSAL_REASONS_CATALOG, type Appointment } from "@dental/shared";
import { DenteButton } from "../../ui";

export function CancellationMenuSection({
	appointment,
	isQuickStatusUpdating,
	handleQuickStatusChange,
	onFreeSlotToWaitlist,
	onClose,
}: {
	appointment: Appointment;
	isQuickStatusUpdating: boolean;
	handleQuickStatusChange: (status: Appointment["status"], noteAppend?: string) => Promise<void> | void;
	onFreeSlotToWaitlist?: ((appointment: Appointment) => void) | undefined;
	onClose: () => void;
}) {
	const [isRefusalReasonsOpen, setIsRefusalReasonsOpen] = useState(false);

	return (
		<>
			<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)] border-t border-[var(--line)] mt-1 pt-1">
				Статус и отмена
			</div>
			<DenteButton
				variant="destructive-ghost"
				size="sm"
				fullWidth
				loading={isQuickStatusUpdating}
				clinicalAutonomy
				role="menuitem"
				onClick={() => setIsRefusalReasonsOpen((prev) => !prev)}
				title="Отменить приём"
				data-testid="appointment-card-refusal-menu-trigger"
				leftIcon={<XCircle />}
				rightIcon={<ChevronDown className={`transition-transform ${isRefusalReasonsOpen ? "rotate-180" : ""}`} />}
				className="justify-between"
			>
				Отменить приём
			</DenteButton>
			{isRefusalReasonsOpen && (
				<div className="p-1 rounded-xl bg-rose-500/10 border border-rose-500/20 space-y-0.5 my-1 max-h-[190px] overflow-y-auto [scrollbar-width:thin]" data-testid="appointment-card-refusal-reasons-dropdown">
					<div className="text-[11px] font-semibold text-rose-800 dark:text-rose-200 px-1">Причины отмены:</div>
					{APPOINTMENT_REFUSAL_REASONS_CATALOG.map((refuse) => (
						<DenteButton
							key={refuse.id}
							variant="ghost"
							size="sm"
							fullWidth
							onClick={() => {
								onClose();
								setIsRefusalReasonsOpen(false);
								const statusToSet = refuse.code.startsWith("no_show") ? "no_show" : "cancelled";
								void handleQuickStatusChange(statusToSet, `[Отмена: ${refuse.nameRu}]`);
							}}
							className="justify-start text-[11px] text-[var(--ink)]"
							data-testid={`appointment-card-refusal-reason-${refuse.code}`}
							title={`${refuse.nameRu} (${refuse.responsibility === "clinic" ? "Клиника" : refuse.responsibility === "patient" ? "Пациент" : "Система"})`}
						>
							{refuse.nameRu}
						</DenteButton>
					))}
				</div>
			)}
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				disabled={isQuickStatusUpdating}
				role="menuitem"
				data-testid="appointment-card-free-to-waitlist-btn"
				onClick={() => {
					onClose();
					void handleQuickStatusChange("cancelled", "Освобождено под лист ожидания");
					if (onFreeSlotToWaitlist) onFreeSlotToWaitlist(appointment);
				}}
				title="Отменить приём и подобрать пациента из листа ожидания"
				leftIcon={<Sparkles />}
				className="justify-between text-[var(--primary)]"
			>
				<span>В лист ожидания (отмена)</span>
			</DenteButton>
			<DenteButton
				variant="destructive-ghost"
				size="sm"
				fullWidth
				disabled={isQuickStatusUpdating}
				role="menuitem"
				onClick={() => {
					onClose();
					void handleQuickStatusChange("cancelled");
				}}
				title="Отменить приём без указания причины"
				leftIcon={<XCircle />}
				className="justify-start"
			>
				Отменить без причины
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				disabled={isQuickStatusUpdating}
				role="menuitem"
				onClick={() => {
					onClose();
					void handleQuickStatusChange("no_show");
				}}
				title="Отметить: пациент не явился"
				leftIcon={<UserX />}
				className="justify-start text-[var(--ink)]"
			>
				Не явился
			</DenteButton>
		</>
	);
}
