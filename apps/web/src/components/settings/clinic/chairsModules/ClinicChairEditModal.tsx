/**
 * apps/web/src/components/settings/clinic/chairsModules/ClinicChairEditModal.tsx
 *
 * Layer 4: Chair detail configuration modal.
 */

import React, { useState, useEffect } from "react";
import { ShieldCheck } from "lucide-react";
import { isDentalSpecialty } from "../../../../utils/clinicProfileUtils";
import { DenteButton, ResponsiveModalSurface } from "../../../ui";
import type { ChairUpdatePatch, ClinicChairEditModalProps } from "./clinicChairsTypes";
import { ClinicChairEditFormFields, CHAIR_PALETTE } from "./ClinicChairEditFormFields";

export const ClinicChairEditModal: React.FC<ClinicChairEditModalProps> = ({
	isOpen,
	chair,
	onClose,
	onSave,
	specialtyLabels,
}) => {
	const [name, setName] = useState("");
	const [room, setRoom] = useState("");
	const [color, setColor] = useState(CHAIR_PALETTE[0]?.value ?? "#0d9488");
	const [specialization, setSpecialization] = useState("");
	const [isActive, setIsActive] = useState(true);
	const [isSaving, setIsSaving] = useState(false);

	const resetDraft = () => {
		setName(chair?.name || "");
		setRoom(chair?.room || "");
		setColor(chair?.color || CHAIR_PALETTE[0]?.value || "#0d9488");
		setSpecialization(chair?.specialization || "");
		setIsActive(chair?.active !== false);
	};

	const handleClose = () => {
		resetDraft();
		onClose();
	};

	useEffect(() => {
		if (chair) {
			setName(chair.name || "");
			setRoom(chair.room || "");
			setColor(chair.color || CHAIR_PALETTE[0]?.value || "#0d9488");
			setSpecialization(chair.specialization || "");
			setIsActive(chair.active !== false);
		}
	}, [chair, isOpen]);

	if (!isOpen || !chair) return null;

	const handleFormSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!name.trim()) return;
		setIsSaving(true);
		try {
			const patch: ChairUpdatePatch = {
				name: name.trim(),
				color,
				isActive,
			};
			if (room.trim()) {
				patch.room = room.trim();
			}
			if (isDentalSpecialty(specialization)) {
				patch.specialization = specialization;
			}
			await onSave(chair.id, patch);
			handleClose();
		} finally {
			setIsSaving(false);
		}
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleClose}
			title={`Настройка установки: ${chair.name}`}
			size="md"
			testId="clinic-chair-edit-modal"
			footer={
				<div className="flex items-center justify-end gap-2 w-full">
					<DenteButton type="button" variant="secondary" onClick={handleClose}>
						Отмена
					</DenteButton>
					<DenteButton
						type="submit"
						form="clinic-chair-edit-form"
						variant="primary"
						clinicalAutonomy={false}
						loading={isSaving}
						leftIcon={<ShieldCheck size={14} />}
					>
						<span>{isSaving ? "Сохраняю..." : "Сохранить"}</span>
					</DenteButton>
				</div>
			}
		>
			<form id="clinic-chair-edit-form" onSubmit={handleFormSubmit} className="space-y-4">
				<ClinicChairEditFormFields
					name={name}
					setName={setName}
					room={room}
					setRoom={setRoom}
					color={color}
					setColor={setColor}
					specialization={specialization}
					setSpecialization={setSpecialization}
					isActive={isActive}
					setIsActive={setIsActive}
					specialtyLabels={specialtyLabels}
				/>
			</form>
		</ResponsiveModalSurface>
	);
};
