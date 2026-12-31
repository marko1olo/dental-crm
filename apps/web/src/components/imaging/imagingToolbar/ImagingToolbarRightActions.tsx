/**
 * ImagingToolbarRightActions.tsx — Правая группа кнопок тулбара (печать, скачивание, сброс)
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { Download, Printer, RefreshCw } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";
import { DARKROOM_TOKEN_SCOPE } from "../darkroomTokens.js";
import type { ImagingStudy } from "../types.js";
import { ImagingToothVisitGroup } from "./ImagingToothVisitGroup.js";
import { downloadStudyImageAsJpg, printStudyForPatient } from "../imagingExportPrintHelper.js";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone.js";
import { useAppStore } from "../../../store/appStore.js";

interface Props {
	selectedImagingStudy?: ImagingStudy | null | undefined;
	activeAppointment?: { id: string; date?: string; patientName?: string } | null | undefined;
	activePatient?: { readonly id?: string | undefined; readonly fullName?: string | undefined; readonly name?: string | undefined } | null | undefined;
	previewSrc?: string | null | undefined;
	rulerMeasurementsCount: number;
	onAttachToTooth?: ((toothCode: string) => Promise<void> | void) | undefined;
	onAttachToVisit?: ((visitId: string) => Promise<void> | void) | undefined;
	onReset: () => void;
}

export const ImagingToolbarRightActions: React.FC<Props> = ({
	selectedImagingStudy,
	activeAppointment,
	activePatient,
	previewSrc,
	rulerMeasurementsCount,
	onAttachToTooth,
	onAttachToVisit,
	onReset,
}) => {
	const clinicTimezone = useEffectiveClinicTimezone();
	const clinicName = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.clinicName || s.dashboard?.clinicSettings?.profile?.legalName || "",
	);
	const handleDownloadJpg = () => {
		if (!previewSrc) return;
		downloadStudyImageAsJpg(
			previewSrc,
			selectedImagingStudy?.kind === "opg" ? "panoramic_opg" : "dental_rvg",
			selectedImagingStudy?.toothCode,
		);
	};

	const handlePrint = () => {
		if (!previewSrc) return;
		printStudyForPatient({
			imageUrl: previewSrc,
			studyTitle: selectedImagingStudy?.title,
			toothCode: selectedImagingStudy?.toothCode,
			patientName: activePatient?.fullName || activePatient?.name || activeAppointment?.patientName,
			clinicName: clinicName || undefined,
			clinicTimezone,
			measurementsCount: rulerMeasurementsCount,
		});
	};

	const actionBtnClass =
		"h-8 px-2.5 rounded-xl border border-[var(--line)] bg-[var(--palette-graphite-900)] text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-750)] active:scale-95 transition-all inline-flex items-center justify-center gap-1.5 text-xs font-semibold shrink-0 cursor-pointer shadow-2xs";

	return (
		<div
			className="flex items-center gap-1.5 shrink-0 flex-wrap"
			data-radiology-darkroom="true"
			style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
		>
			<ImagingToothVisitGroup
				selectedImagingStudy={selectedImagingStudy}
				activeAppointment={activeAppointment}
				onAttachToTooth={onAttachToTooth}
				onAttachToVisit={onAttachToVisit}
			/>
			{previewSrc && (
				<>
					<DenteButton
						variant="secondary"
						size="sm"
						className={actionBtnClass}
						type="button"
						data-testid="btn-print-xray"
						title="Печать снимка с протоколом для пациента"
						aria-label="Печать снимка"
						onClick={handlePrint}
						leftIcon={<Printer size={13} aria-hidden="true" />}
					>
						Печать
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						className={actionBtnClass}
						type="button"
						data-testid="btn-download-jpg"
						title="Скачать снимок в формате JPG"
						aria-label="Скачать снимок JPG"
						onClick={handleDownloadJpg}
						leftIcon={<Download size={13} aria-hidden="true" />}
					>
						JPG
					</DenteButton>
				</>
			)}
			<DenteButton
				variant="secondary"
				size="sm"
				className="viewer-tool-button h-8 px-3 rounded-xl border border-[var(--line)] bg-[var(--palette-graphite-900)] text-[var(--palette-graphite-200)] hover:text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-750)]"
				type="button"
				title="Сбросить все параметры просмотра"
				aria-label="Сбросить настройки снимка"
				onClick={onReset}
				leftIcon={<RefreshCw size={13} aria-hidden="true" />}
			>
				Сброс
			</DenteButton>
		</div>
	);
};
