import React, { useState, useEffect } from "react";
import { Check } from "lucide-react";
import type { DentalSpecialty } from "@dental/shared";
import { DenteButton, ResponsiveModalSurface } from "../ui";
import {
	QUICK_DOCTOR_SPECIALTIES, DOCTOR_COLOR_PRESETS, DOCTOR_COLOR_PALETTE, formatDoctorShortName,
	type QuickAddDoctorData, type QuickAddDoctorModalProps,
	type DoctorSpecialtyOption, type DoctorColorPreset,
} from "./quickDoctor/quickDoctorTypes";
import { QuickDoctorFormFields } from "./quickDoctor/QuickDoctorFormFields";
import { QuickDoctorColorPicker } from "./quickDoctor/QuickDoctorColorPicker";
import { useQuickAddDoctorSubmit } from "./quickDoctor/useQuickAddDoctorSubmit";

export type { QuickAddDoctorData, QuickAddDoctorModalProps, DoctorSpecialtyOption, DoctorColorPreset };
export { QUICK_DOCTOR_SPECIALTIES, DOCTOR_COLOR_PRESETS, DOCTOR_COLOR_PALETTE, formatDoctorShortName };

export function QuickAddDoctorModal({
	isOpen, onClose, onAddDoctor, onDoctorAdded,
	chairs = [], existingDoctorsCount = 0, defaultChairId = null,
}: QuickAddDoctorModalProps): React.ReactElement | null {
	const defaultDoctorName = `Врач ${existingDoctorsCount + 1}`;
	const [fullName, setFullName] = useState("");
	const [specialty, setSpecialty] = useState<DentalSpecialty>("therapist");
	const [phone, setPhone] = useState("");
	const [preferredChairId, setPreferredChairId] = useState<string>(defaultChairId || "");
	const [selectedColor, setSelectedColor] = useState<string>("#0d9488");

	const { isSubmitting, setIsSubmitting, handleSubmit } = useQuickAddDoctorSubmit({
		fullName, specialty, phone, preferredChairId, selectedColor, defaultDoctorName,
		onAddDoctor, onDoctorAdded, onClose,
	});

	const activeChairs = chairs.filter((c) => c.active !== false);

	useEffect(() => {
		if (isOpen) {
			setFullName(""); setSpecialty("therapist"); setPhone("");
			setPreferredChairId(defaultChairId || ""); setSelectedColor("#0d9488");
			setIsSubmitting(false);
		}
	}, [isOpen, defaultChairId, setIsSubmitting]);

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Новый врач в расписание"
			subtitle="Быстрое добавление специалиста с привязкой к креслу"
			size="md"
			testId="quick-doctor-modal"
			footer={
				<>
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onClose}
						data-testid="quick-doctor-cancel-btn"
					>
						Отмена
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						loading={isSubmitting}
						leftIcon={<Check className="w-4 h-4" aria-hidden="true" />}
						onClick={() => void handleSubmit()}
						data-testid="quick-doctor-submit-btn"
						title="Сохранить врача в расписание"
					>
						{isSubmitting ? "Сохранение..." : "Сохранить врача"}
					</DenteButton>
				</>
			}
		>
			<form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
				<QuickDoctorFormFields
					fullName={fullName} setFullName={setFullName} specialty={specialty} setSpecialty={setSpecialty}
					phone={phone} setPhone={setPhone} preferredChairId={preferredChairId} setPreferredChairId={setPreferredChairId}
					activeChairs={activeChairs} defaultDoctorName={defaultDoctorName}
				/>
				<QuickDoctorColorPicker selectedColor={selectedColor} onSelectColor={setSelectedColor} />
			</form>
		</ResponsiveModalSurface>
	);
}

export default QuickAddDoctorModal;
