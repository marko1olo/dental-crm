/**
 * apps/web/src/components/settings/clinic/chairsModules/ClinicChairEditModal.tsx
 *
 * Layer 4: Chair detail configuration modal.
 */

import React, { useState, useEffect } from "react";
import { ShieldCheck } from "lucide-react";
import { isDentalSpecialty } from "../../../../utils/clinicProfileUtils";
import { DenteButton } from "../../../ui";
import type { ChairUpdatePatch, ClinicChairEditModalProps } from "./clinicChairsTypes";
import { ClinicChairEditModalHeader } from "./ClinicChairEditModalHeader";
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

	useEffect(() => {
		if (chair) {
			setName(chair.name || "");
			setRoom(chair.room || "");
			setColor(chair.color || CHAIR_PALETTE[0]?.value || "#0d9488");
			setSpecialization(chair.specialization || "");
			setIsActive(chair.active !== false);
		}
	}, [chair]);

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
			onClose();
		} finally {
			setIsSaving(false);
		}
	};

	return (
		<div
			className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
			data-testid="clinic-chair-edit-modal"
			role="dialog"
			aria-modal="true"
			aria-labelledby="chair-edit-modal-title"
		>
			<div className="w-full max-w-md rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xl overflow-hidden flex flex-col">
				<ClinicChairEditModalHeader color={color} onClose={onClose} />

				<form onSubmit={handleFormSubmit} className="p-5 space-y-4">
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

					<div className="pt-3 border-t border-[var(--line)] flex items-center justify-end gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							onClick={onClose}
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="submit"
							variant="primary"
							clinicalAutonomy={false}
							disabled={isSaving}
							leftIcon={<ShieldCheck size={14} />}
						>
							<span>{isSaving ? "Сохраняю..." : "Сохранить"}</span>
						</DenteButton>
					</div>
				</form>
			</div>
		</div>
	);
};
