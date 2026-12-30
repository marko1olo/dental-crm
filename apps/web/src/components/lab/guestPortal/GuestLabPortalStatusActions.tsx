import React from "react";
import { CheckCircle2, Clock, RefreshCcw, Truck } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

export interface GuestLabPortalStatusActionsProps {
	readonly currentStatus: string;
	readonly isUpdating: boolean;
	readonly onUpdateStatus: (newStatus: string, comments?: string) => void;
}

export function GuestLabPortalStatusActions({
	currentStatus,
	isUpdating,
	onUpdateStatus,
}: GuestLabPortalStatusActionsProps): React.JSX.Element {
	const isInitialActionPrimary = currentStatus === "sent" || currentStatus === "draft";
	const isReadyActionPrimary = currentStatus === "in_progress" || currentStatus === "refitting";

	return (
		<div className="guest-portal-actions">
			<h3 className="text-sm font-semibold text-[var(--ink-muted)] mb-2 text-left">
				Управление статусом заказа
			</h3>

			<div className="flex gap-2.5 flex-wrap mb-4">
				<DenteButton
					type="button"
					variant={isInitialActionPrimary ? "primary" : "secondary"}
					size="md"
					data-testid="btn-status-in-progress"
					onClick={() => { if (!isUpdating) onUpdateStatus("in_progress"); }}
					aria-busy={isUpdating}
					aria-pressed={currentStatus === "in_progress"}
					className={`flex-1 min-w-[140px] min-h-[44px] ${!isInitialActionPrimary && currentStatus === "in_progress" ? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary-text)]" : ""}`}
					leftIcon={<Clock className="w-4 h-4" />}
				>
					Взять в работу
				</DenteButton>

				<DenteButton
					type="button"
					variant={isReadyActionPrimary ? "primary" : "secondary"}
					size="md"
					data-testid="btn-status-ready"
					onClick={() => { if (!isUpdating) onUpdateStatus("shipped", "Работа готова"); }}
					aria-busy={isUpdating}
					className="flex-1 min-w-[140px] min-h-[44px]"
					leftIcon={<CheckCircle2 className="w-4 h-4" />}
				>
					Работа готова
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid="btn-status-shipped"
					onClick={() => { if (!isUpdating) onUpdateStatus("shipped", "Отправлено курьером в клинику"); }}
					aria-busy={isUpdating}
					aria-pressed={currentStatus === "shipped"}
					className={`flex-1 min-w-[140px] min-h-[44px] ${currentStatus === "shipped" ? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary-text)]" : ""}`}
					leftIcon={<Truck className="w-4 h-4" />}
				>
					Отправлено курьером
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid="btn-status-refitting"
					onClick={() => { if (!isUpdating) onUpdateStatus("refitting", "На переделке"); }}
					aria-busy={isUpdating}
					aria-pressed={currentStatus === "refitting"}
					className={`flex-1 min-w-[140px] min-h-[44px] ${currentStatus === "refitting" ? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary-text)]" : ""}`}
					leftIcon={<RefreshCcw className="w-4 h-4" />}
				>
					На переделке
				</DenteButton>
			</div>
		</div>
	);
}
