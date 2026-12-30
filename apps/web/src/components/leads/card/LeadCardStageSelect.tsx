/**
 * DENTE Dental CRM — Lead Card Stage Select & Next Stage Advancer
 * Mandate 8b (<= 120 lines)
 */

import { ArrowRight, Check } from "lucide-react";
import React from "react";
import { LEAD_STATUS_VALUES, type Lead } from "../../../store/leadsStore";
import { isStringUnionValue } from "../../../utils/typeGuards";
import { NEXT_STAGE_MAP } from "../leadsKanbanConstants";
import { DenteButton } from "../../ui/DenteButton";
import { DenteSelect } from "../../ui/DenteSelect";

interface LeadCardStageSelectProps {
	lead: Lead;
	borderColor: string;
	onStatusChange: (
		e: React.MouseEvent | React.ChangeEvent<HTMLSelectElement> | undefined,
		leadId: string,
		nextStatus: Lead["status"],
		options?: { reason?: string; dropReason?: string },
	) => void;
}

export const LeadCardStageSelect: React.FC<LeadCardStageSelectProps> = ({
	lead,
	borderColor,
	onStatusChange,
}) => {
	const currentSelectValue =
		lead.status === "new"
			? "new"
			: lead.status === "contacted"
				? "contacted"
				: lead.status === "consult_booked"
					? "consult_booked"
					: lead.status === "showed_up" || lead.status === "converted"
						? "showed_up"
						: "trash";

	return (
		<div
			style={{
				display: "flex",
				alignItems: "center",
				justifyContent: "space-between",
				gap: 6,
				marginTop: "4px",
				paddingTop: "6px",
				borderTop: `1px solid ${borderColor}`,
			}}
			onClick={(e) => e.stopPropagation()}
		>
			<div className="flex-1 min-w-0" onClick={(e) => e.stopPropagation()}>
				<DenteSelect
					value={currentSelectValue}
					onChange={(val) => {
						if (!isStringUnionValue(val, LEAD_STATUS_VALUES)) return;
						if (val === "trash") {
							onStatusChange(undefined, lead.id, val, {
								dropReason: lead.dropReason || "Отказ / Неактуально",
							});
						} else {
							onStatusChange(undefined, lead.id, val);
						}
					}}
					className="text-xs font-medium"
					ariaLabel="Выбрать статус обращения"
					options={[
						{ value: "new", label: "Новые обращения" },
						{ value: "contacted", label: "В работе" },
						{ value: "consult_booked", label: "Записан на приём" },
						{ value: "showed_up", label: "Дошёл до клиники" },
						{ value: "trash", label: "Архив / Неактуально" },
					]}
				/>
			</div>

			{NEXT_STAGE_MAP[lead.status] ? (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={(e) => {
						e.stopPropagation();
						const nextStatus = NEXT_STAGE_MAP[lead.status]?.status;
						if (nextStatus) {
							onStatusChange(e, lead.id, nextStatus);
						}
					}}
					className="!w-8 !min-w-[32px] !px-0 !bg-[var(--paper-soft)] !text-[var(--primary-text)] hover:!border-[var(--primary)] hover:!bg-[var(--primary-soft)] shrink-0"
					title={`Перевести на этап: ${NEXT_STAGE_MAP[lead.status]?.label}`}
					data-testid={`advance-stage-btn-${lead.id}`}
					aria-label={`Перевести на этап ${NEXT_STAGE_MAP[lead.status]?.label}`}
					leftIcon={<ArrowRight className="w-3.5 h-3.5 shrink-0 text-current" />}
				/>
			) : lead.status === "showed_up" || lead.status === "converted" ? (
				<span
					className="h-8 min-h-[32px] w-8 min-w-[32px] rounded-lg text-[11px] font-semibold bg-[var(--primary-soft)] text-[var(--primary-text)] border border-[var(--primary)] inline-flex items-center justify-center shrink-0"
					title="Пациент в клинике"
					aria-label="Пациент в клинике"
				>
					<Check size={13} className="shrink-0 stroke-[2.5]" />
				</span>
			) : null}
		</div>
	);
};
