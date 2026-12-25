import type React from "react";
import { useEffect, useState } from "react";
import { DenteSegmented, ResponsiveModalSurface } from "../ui";
import { PatientDuplicateMergeQueuesWidget } from "./PatientDuplicateMergeQueuesWidget";

export interface PatientDuplicateMergeModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
}

type DuplicateScope = "patient" | "clinic";

export const PatientDuplicateMergeModal: React.FC<PatientDuplicateMergeModalProps> = ({
	isOpen,
	onClose,
	patientId,
	patientName,
}) => {
	const [activePatientId, setActivePatientId] = useState<string | undefined>(patientId);
	const [scope, setScope] = useState<DuplicateScope>(patientId ? "patient" : "clinic");
	const [modalFooter, setModalFooter] = useState<React.ReactNode>(null);

	useEffect(() => {
		setActivePatientId(patientId);
		setScope(patientId ? "patient" : "clinic");
		if (!isOpen) setModalFooter(null);
	}, [patientId, isOpen]);

	const subtitle =
		scope === "patient" && patientName
			? `Проверка совпадений для карты «${patientName}»`
			: "Объединение повторяющихся карточек без потери визитов, снимков и оплат";

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Разбор дублей пациентов"
			mobileTitle="Дубли пациентов"
			subtitle={subtitle}
			size="xl"
			footer={modalFooter}
			testId="patient-duplicate-merge-modal"
		>
			<div className="space-y-3">
				{activePatientId ? (
					<div className="flex flex-wrap items-center justify-between gap-2">
						<DenteSegmented<DuplicateScope>
							value={scope}
							onChange={setScope}
							options={[
								{ value: "patient", label: "Текущая карточка" },
								{ value: "clinic", label: "Вся картотека" },
							]}
							ariaLabel="Область поиска дублей"
						/>
					</div>
				) : null}

				<PatientDuplicateMergeQueuesWidget
					patientId={scope === "patient" ? activePatientId : undefined}
					autoOpenFirstComparison
					onRenderFooter={setModalFooter}
					onMerged={({ keepPatientId, mergePatientId }) => {
						if (activePatientId === mergePatientId) {
							setActivePatientId(keepPatientId);
						}
					}}
				/>
			</div>
		</ResponsiveModalSurface>
	);
};

export default PatientDuplicateMergeModal;
