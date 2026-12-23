import React from "react";
import { Check } from "lucide-react";
import { resolveRealVisitId } from "../../../lib/resolveRealVisitId.js";
import { useAppStore } from "../../../store/appStore.js";
import { DenteButton } from "../../ui/DenteButton.js";
import { DenteSelect } from "../../ui/DenteSelect.js";
import type { ImagingStudy } from "../types.js";

const TOOTH_VISIT_OPTIONS = [
	{ value: "", label: "Все" },
	...[18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28].map((t) => ({
		value: String(t),
		label: `ВЧ #${t}`,
	})),
	...[48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38].map((t) => ({
		value: String(t),
		label: `НЧ #${t}`,
	})),
	...[55, 54, 53, 52, 51, 61, 62, 63, 64, 65].map((t) => ({
		value: String(t),
		label: `Молочн. ВЧ #${t}`,
	})),
	...[85, 84, 83, 82, 81, 71, 72, 73, 74, 75].map((t) => ({
		value: String(t),
		label: `Молочн. НЧ #${t}`,
	})),
];

export interface ImagingToothVisitGroupProps {
	readonly selectedImagingStudy?: ImagingStudy | null | undefined;
	readonly activeAppointment?: { id: string; date?: string; patientName?: string } | null | undefined;
	readonly onAttachToTooth?: ((toothCode: string) => Promise<void> | void) | undefined;
	readonly onAttachToVisit?: ((visitId: string) => Promise<void> | void) | undefined;
}

export const ImagingToothVisitGroup: React.FC<ImagingToothVisitGroupProps> = ({
	selectedImagingStudy,
	activeAppointment,
	onAttachToTooth,
	onAttachToVisit,
}) => {
	const realVisitId = resolveRealVisitId(useAppStore.getState().dashboard, activeAppointment);
	const isAttachedToCurrentVisit = Boolean(realVisitId && selectedImagingStudy?.visitId === realVisitId);

	return (
		<div className="flex items-center gap-1.5 shrink-0 flex-wrap">
			<div className="inline-flex items-center gap-1.5 text-xs shrink-0">
				<span className="text-xs font-medium text-[#94a3b8] shrink-0">Зуб:</span>
				<DenteSelect
					testId="study-tooth-selector"
					ariaLabel="Привязать снимок к зубу FDI"
					value={selectedImagingStudy?.toothCode ?? ""}
					onChange={(val) => onAttachToTooth?.(val)}
					options={TOOTH_VISIT_OPTIONS}
				/>
			</div>

			{realVisitId && (
				<DenteButton
					data-testid="btn-attach-to-visit"
					id="study-attach-visit-btn"
					type="button"
					variant="secondary"
					size="sm"
					className={
						isAttachedToCurrentVisit
							? "border-[var(--success)]/50 bg-[var(--success-soft)] text-[var(--success)] font-semibold"
							: "border-[var(--primary)]/50 text-[#5eead4] hover:border-[var(--primary)]"
					}
					title={isAttachedToCurrentVisit ? "Снимок прикреплен к текущему приёму" : "Привязать снимок к приёму"}
					onClick={() => onAttachToVisit?.(realVisitId)}
					leftIcon={<Check size={14} className={isAttachedToCurrentVisit ? "text-[var(--success)]" : "text-[#5eead4] stroke-[2.5]"} />}
				>
					{isAttachedToCurrentVisit ? "В приёме" : "В приём"}
				</DenteButton>
			)}
		</div>
	);
};
