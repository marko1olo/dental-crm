import React, { useMemo, useState } from "react";
import { CalendarPlus, X } from "lucide-react";
import { useAppLogicContext } from "../../contexts/AppLogicContext";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui";
import { useFreedSlotsReport } from "./freedSlots/useFreedSlotsReport";
import { type FreedSlot, formatDuration, formatMoment } from "./freedSlots/types";
import { FreedSlotCandidateDispatcher } from "./freedSlots/FreedSlotCandidateDispatcher";
import { FreedSlotsEmptyState, FreedSlotsErrorNotice } from "./freedSlots/FreedSlotsEmptyOrError";

export interface FreedSlotsPanelProps {
	onClose?: (() => void) | undefined;
}

export const FreedSlotsPanel: React.FC<FreedSlotsPanelProps> = ({ onClose }) => {
	const appLogic = useAppLogicContext();
	const { report, error, loading, reload } = useFreedSlotsReport();
	const [called, setCalled] = useState<Set<string>>(new Set());
	const [openSlot, setOpenSlot] = useState<string | null>(null);

	const handleMarkCalled = (key: string) => {
		setCalled((prev) => new Set(prev).add(key));
	};

	const slots = report?.slots ?? [];

	const columns = useMemo<readonly DenteVirtualColumn<FreedSlot>[]>(
		() => [
			{
				key: "when",
				header: "Когда",
				render: (slot) => (
					<div className="whitespace-nowrap">
						<div className="font-semibold text-[var(--ink)]">{formatMoment(slot.startsAt)}</div>
						<div className="text-xs text-[var(--ink-muted)]">
							{formatDuration(slot.startsAt, slot.endsAt)}
						</div>
					</div>
				),
			},
			{
				key: "doctor",
				header: "Врач",
				render: (slot) => (
					<span className="truncate block max-w-[180px]" title={slot.doctorName ?? "врач не указан"}>
						{slot.doctorName ?? "врач не указан"}
					</span>
				),
			},
			{
				key: "reason",
				header: "Почему освободилось",
				render: (slot) => (
					<DenteBadge tone={slot.status === "no_show" ? "danger" : "warning"}>
						{slot.freedBecause}
					</DenteBadge>
				),
			},
			{
				key: "dispatch",
				header: "Кому предложить",
				render: (slot) => (
					<FreedSlotCandidateDispatcher
						slot={slot}
						isOpen={openSlot === slot.appointmentId}
						onToggleOpen={() =>
							setOpenSlot((curr) => (curr === slot.appointmentId ? null : slot.appointmentId))
						}
						called={called}
						onMarkCalled={handleMarkCalled}
						onSelectPatientId={appLogic?.setSelectedPatientId}
					/>
				),
			},
		],
		[appLogic?.setSelectedPatientId, called, openSlot],
	);

	if (report !== null && slots.length === 0 && !error) {
		return <FreedSlotsEmptyState onClose={onClose} />;
	}

	return (
		<section className="panel ops-panel" data-testid="freed-slots-panel">
			<div className="panel-heading flex items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0 flex-wrap">
					<h2>Освободившиеся окна</h2>
					{report ? (
						<DenteBadge tone={slots.length > 0 ? "success" : "info"}>
							{slots.length}
						</DenteBadge>
					) : null}
				</div>
				{onClose ? (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClose}
						aria-label="Закрыть панель освободившихся окон"
						title="Закрыть"
						data-testid="freed-slots-close-btn"
						leftIcon={<X className="w-4 h-4 shrink-0" aria-hidden="true" />}
					/>
				) : null}
			</div>

			{error ? <FreedSlotsErrorNotice error={error} loading={loading} onRetry={() => void reload()} /> : null}

			{report === null && !error ? (
				<div className="ops-skeleton" aria-hidden="true">
					<span className="ops-skeleton__line" />
					<span className="ops-skeleton__line" />
				</div>
			) : null}

			{report ? (
				<>
					<DenteVirtualTable
						rows={slots}
						columns={columns}
						getRowKey={(slot) => slot.appointmentId}
						rowHeightPx={104}
						containerHeightPx={460}
						ariaLabel="Окна, освободившиеся после отмены или неявки"
						emptyState={
							<DenteEmptyState
								icon={<CalendarPlus className="w-8 h-8" />}
								title="Освободившихся окон нет"
							/>
						}
						renderMobileCard={(slot) => (
							<div className="space-y-2">
								<div className="flex items-start justify-between gap-2">
									<div className="min-w-0">
										<div className="font-semibold text-sm text-[var(--ink)]">
											{formatMoment(slot.startsAt)}
										</div>
										<div className="text-xs text-[var(--ink-muted)]">
											{formatDuration(slot.startsAt, slot.endsAt)} · {slot.doctorName ?? "врач не указан"}
										</div>
									</div>
									<DenteBadge tone={slot.status === "no_show" ? "danger" : "warning"}>
										{slot.freedBecause}
									</DenteBadge>
								</div>
								<div className="pt-1.5 border-t border-[var(--line)]">
									<FreedSlotCandidateDispatcher
										slot={slot}
										isOpen={openSlot === slot.appointmentId}
										onToggleOpen={() =>
											setOpenSlot((curr) =>
												curr === slot.appointmentId ? null : slot.appointmentId,
											)
										}
										called={called}
										onMarkCalled={handleMarkCalled}
										onSelectPatientId={appLogic?.setSelectedPatientId}
									/>
								</div>
							</div>
						)}
					/>
					<p className="ops-hint">{report.note}</p>
				</>
			) : null}
		</section>
	);
};

export default FreedSlotsPanel;
