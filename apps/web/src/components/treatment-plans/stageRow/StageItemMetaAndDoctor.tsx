import React from "react";
import { UserCheck, X } from "lucide-react";
import type { TreatmentPlanDoctorOption, TreatmentPlanItem } from "../types";
import { formatBookingDoctorSpecialtyRu } from "../../../lib/doctorSpecialtyLabels";
import { DenteButton } from "../../ui/DenteButton";
import { DenteSelect } from "../../ui/DenteSelect";

export interface StageItemMetaAndDoctorProps {
	readonly item: TreatmentPlanItem;
	readonly doctors?: readonly TreatmentPlanDoctorOption[] | undefined;
	readonly onAssignDoctor?: ((itemId: string, doctorId: string | null, doctorName: string | null, doctorSpecialty: string | null) => void) | undefined;
}

export const StageItemMetaAndDoctor: React.FC<StageItemMetaAndDoctorProps> = ({
	item,
	doctors,
	onAssignDoctor,
}) => {
	const itemSpecialtyLabel = formatBookingDoctorSpecialtyRu(item.doctorSpecialty);

	return (
		<div className="flex flex-col gap-0.5 min-w-0 flex-1">
			<div className="flex items-center gap-1.5 flex-wrap">
				{item.toothNumber && (
					<span className="text-[11px] font-mono font-bold px-1.5 py-0.5 rounded bg-[var(--paper-soft)] text-[var(--primary-text)] border border-[var(--line)] whitespace-nowrap">
						#{item.toothNumber}
					</span>
				)}
				<span className="text-[11px] font-mono text-[var(--muted,#64748b)] px-1.5 py-0.5 rounded bg-[var(--paper-soft,#f1f5f9)] dark:bg-[var(--paper-soft)] border border-[var(--line,#e2e8f0)] whitespace-nowrap">
					{item.serviceCode || item.code804n}
				</span>
				<span className="text-[11px] text-[var(--muted,#64748b)] font-medium">
					{item.category}
				</span>

				{item.doctorName ? (
					<span
						className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line)] whitespace-nowrap shadow-2xs"
						data-testid={`item-doctor-badge-${item.id}`}
						title={`Назначенный специалист: ${item.doctorName}${itemSpecialtyLabel ? ` (${itemSpecialtyLabel})` : ""}`}
					>
						<UserCheck size={11} className="text-[var(--primary-text)] shrink-0" />
						<span className="font-semibold">{item.doctorName}</span>
						{itemSpecialtyLabel && (
							<span className="text-[11px] opacity-75 hidden sm:inline">
								· {itemSpecialtyLabel}
							</span>
						)}
						{onAssignDoctor && (
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={(e) => {
									e.stopPropagation();
									onAssignDoctor(item.id, null, null, null);
								}}
								className="!h-4 !w-4 !px-0 !ml-0.5 hover:!text-[var(--danger)]"
								title="Снять назначение врача"
								aria-label="Снять назначение врача"
								data-testid={`clear-doctor-btn-${item.id}`}
								leftIcon={<X className="w-3 h-3" />}
							/>
						)}
					</span>
				) : onAssignDoctor && doctors && doctors.length > 0 ? (
					<div className="inline-flex items-center" onClick={(e) => e.stopPropagation()}>
						<DenteSelect
							testId={`assign-doctor-select-${item.id}`}
							ariaLabel="Назначить лечащего врача на позицию"
							placeholder="+ Врач"
							value={item.doctorId || ""}
							options={[
								{ value: "", label: "+ Врач" },
								...doctors.map((doc) => {
									const docSpecialtyLabel = formatBookingDoctorSpecialtyRu(doc.specialty);
									return {
										value: doc.id,
										label: `${doc.fullName}${docSpecialtyLabel ? ` (${docSpecialtyLabel})` : ""}`,
									};
								}),
							]}
							onChange={(docId) => {
								if (!docId) {
									onAssignDoctor(item.id, null, null, null);
								} else {
									const found = doctors.find((d) => d.id === docId);
									onAssignDoctor(
										item.id,
										docId,
										found?.fullName || "",
										formatBookingDoctorSpecialtyRu(found?.specialty) || null,
									);
								}
							}}
							className="min-w-[120px]"
						/>
					</div>
				) : null}
			</div>

			<span
				className="text-xs font-semibold text-[var(--ink,#0f172a)] leading-snug max-sm:whitespace-normal max-sm:break-words sm:truncate min-w-0 block"
				title={item.name}
			>
				{item.name}
			</span>

			{item.materials && (
				<p
					className="text-[11px] text-[var(--muted,#64748b)] italic m-0 truncate min-w-0"
					title={item.materials}
				>
					Материал: {item.materials}
				</p>
			)}
		</div>
	);
};
