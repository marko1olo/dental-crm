/**
 * ImagingExportModal.tsx — Модальное окно экспорта и передачи снимков (Мандат 8b <= 120 строк).
 */

import React from "react";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import {
	type ImagingExportModalProps,
	useImagingExport,
	ExportComplianceBanner,
	ExportContextCard,
	ExportOptionsSelectors,
	ExportActionButtons,
} from "./exportModal";

export type { ImagingExportModalProps };

export function ImagingExportModal(props: ImagingExportModalProps) {
	const { isOpen, onClose, toothCode, doctorName = "", rulers, angles, lesions } = props;
	const {
		options, setOptions, isAnonymized, setIsAnonymized, isSaving, effectiveStudy,
		patientName, cardNum, handleDownload, handleSendTelegram, handlePrint,
	} = useImagingExport(props);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Экспорт и передача снимков"
			subtitle="Юридическая фиксация, экспорт на накопитель, в архив, печать или Telegram"
			size="md"
			testId="imaging-export-modal"
			footer={
				<ExportActionButtons
					isSaving={isSaving}
					onPrint={handlePrint}
					onSendTelegram={handleSendTelegram}
					onDownload={handleDownload}
				/>
			}
		>
			<div className="flex flex-col gap-3.5">
			<ExportComplianceBanner
				isAnonymized={isAnonymized}
				format={options.format}
				hasBurnedInAnnotation={props.hasBurnedInAnnotation}
				onToggleAnonymized={(val) => {
					setIsAnonymized(val);
					setOptions((p) => ({ ...p, withPatientData: !val }));
				}}
			/>
			<ExportContextCard
				effectiveStudy={effectiveStudy}
				toothCode={toothCode}
				patientName={patientName}
				cardNum={cardNum}
				doctorName={doctorName}
				clinicTimezone={props.clinicTimezone}
				rulers={rulers}
				angles={angles}
				lesions={lesions}
			/>
			<ExportOptionsSelectors options={options} onOptionsChange={setOptions} />
			</div>
		</ResponsiveModalSurface>
	);
}
