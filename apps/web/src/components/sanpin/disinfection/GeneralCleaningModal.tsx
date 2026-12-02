import { CheckCircle2 } from "lucide-react";
import React from "react";
import { DenteButton, ResponsiveModalSurface } from "../../ui/index.js";
import type { DisinfectionJournalRecord } from "./disinfectionTypes.js";
import { GeneralCleaningExposureFields } from "./GeneralCleaningExposureFields.js";
import { GeneralCleaningHeader } from "./GeneralCleaningHeader.js";
import { GeneralCleaningRoomFields } from "./GeneralCleaningRoomFields.js";
import { GeneralCleaningSolutionFields } from "./GeneralCleaningSolutionFields.js";
import { useGeneralCleaningForm } from "./useGeneralCleaningForm.js";

export interface GeneralCleaningModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onSuccess?: ((record: DisinfectionJournalRecord) => void) | undefined;
}

export const GeneralCleaningModal: React.FC<GeneralCleaningModalProps> = ({
	isOpen,
	onClose,
	onSuccess,
}) => {
	const form = useGeneralCleaningForm(onClose, onSuccess);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Генеральная уборка и расчёт дезраствора"
			subtitle="Нормативный расчёт концентрации, расхода средства и график каждые 7 дней"
			size="lg"
			footer={
				<div className="flex items-center justify-end gap-3 w-full">
					<DenteButton type="button" variant="secondary" onClick={onClose}>
						Отмена
					</DenteButton>
					<DenteButton
						type="submit"
						form="general-cleaning-form"
						variant="primary"
						loading={form.isSubmitting}
						leftIcon={<CheckCircle2 className="w-4 h-4" />}
					>
						{form.isSubmitting ? "Сохранение..." : "Зафиксировать генеральную уборку"}
					</DenteButton>
				</div>
			}
		>
			<div className="flex flex-col gap-4">
				<GeneralCleaningHeader onClose={onClose} onApplyNormPreset={form.handleApplyNormPreset} />

				<form id="general-cleaning-form" onSubmit={form.handleSubmit} className="flex flex-col gap-4">
					<GeneralCleaningRoomFields
						roomType={form.roomType}
						onRoomChange={form.handleRoomChange}
						roomName={form.roomName}
						setRoomName={form.setRoomName}
						logDate={form.logDate}
						setLogDate={form.setLogDate}
						treatedAreaM2={form.treatedAreaM2}
						setTreatedAreaM2={form.setTreatedAreaM2}
						applicationMethod={form.applicationMethod}
						setApplicationMethod={form.setApplicationMethod}
					/>

					<GeneralCleaningSolutionFields
						selectedBrandId={form.selectedBrandId}
						onBrandChange={form.handleBrandChange}
						selectedBrand={form.selectedBrand}
						concentrationPercent={form.concentrationPercent}
						setConcentrationPercent={form.setConcentrationPercent}
						calculation={form.calculation}
					/>

					<GeneralCleaningExposureFields
						exposureMinutes={form.exposureMinutes}
						setExposureMinutes={form.setExposureMinutes}
						uvMinutes={form.uvMinutes}
						setUvMinutes={form.setUvMinutes}
						ventilationMinutes={form.ventilationMinutes}
						setVentilationMinutes={form.setVentilationMinutes}
						operatorStaffName={form.operatorStaffName}
						setOperatorStaffName={form.setOperatorStaffName}
						nextPlannedDate={form.nextPlannedDate}
					/>
				</form>
			</div>
		</ResponsiveModalSurface>
	);
};
