import React from "react";
import { Plus } from "lucide-react";
import { dentalSpecialtySchema, type Dashboard } from "@dental/shared";
import { QuickAddChairModal, type QuickAddChairData } from "../QuickAddChairModal";
import { DenteButton, DenteEmptyState } from "../../ui";

export interface ScheduleZeroChairsEmptyStateProps {
	onOpenAddChair?: (() => void) | undefined;
	isInternalAddChairModalOpen: boolean;
	setIsInternalAddChairModalOpen: (open: boolean) => void;
	doctors: Array<{
		id: string;
		fullName: string;
		role?: string;
		specialties?: string[];
		active?: boolean;
	}>;
	onAddChair?: ((chairData: QuickAddChairData) => Promise<unknown> | unknown) | undefined;
	dashboard: Dashboard;
	handleConfirmAssignDoctor: (
		chairId: string,
		docId: string,
		shiftPreset: "full",
	) => void;
	handleOpenAddChair: () => void;
}

export function ScheduleZeroChairsEmptyState({
	onOpenAddChair,
	isInternalAddChairModalOpen,
	setIsInternalAddChairModalOpen,
	doctors,
	onAddChair,
	dashboard,
	handleConfirmAssignDoctor,
	handleOpenAddChair,
}: ScheduleZeroChairsEmptyStateProps) {
	return (
		<DenteEmptyState
			illustration="schedule"
			testId="schedule-zero-chairs-empty-state"
			className="my-6 border-2 border-dashed"
			title="В клинике пока нет настроенных кресел"
			description="Для отображения сетки расписания и записи пациентов создайте первое кресло клиники."
		>
			<div className="pt-1">
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={handleOpenAddChair}
					leftIcon={<Plus className="w-4 h-4" strokeWidth={1.75} />}
					data-testid="btn-create-first-chair"
				>
					Создать первое кресло
				</DenteButton>
			</div>
			{!onOpenAddChair && isInternalAddChairModalOpen && (
				<QuickAddChairModal
					isOpen={isInternalAddChairModalOpen}
					onClose={() => setIsInternalAddChairModalOpen(false)}
					existingChairsCount={0}
					doctors={doctors}
					onAddChair={
						onAddChair
							? async (chairData) => {
									await onAddChair(chairData);
								}
							: async (chairData) => {
									const newChairId = chairData.id || `chair-${Date.now()}`;
									if (dashboard?.clinicSettings) {
											const parsedSpec = dentalSpecialtySchema.safeParse(chairData.specialization);
											const chairItem: NonNullable<Dashboard["clinicSettings"]["chairs"]>[number] = {
											id: newChairId,
											organizationId: dashboard.clinicSettings.profile?.organizationId || "",
											name: chairData.name,
											room: chairData.room || chairData.roomNumber || null,
											color: chairData.color || "#0d9488",
											specialization: parsedSpec.success ? parsedSpec.data : null,
											active: chairData.isActive ?? true,
											hasXraySensor: false,
											hasMicroscope: false,
											hasSurgeryKit: false,
											notes: null,
											...(chairData.defaultDoctorId ? { defaultDoctorId: chairData.defaultDoctorId } : {}),
										};
										dashboard.clinicSettings.chairs = [...(dashboard.clinicSettings.chairs || []), chairItem];
									}
									if (chairData.defaultDoctorId) {
										handleConfirmAssignDoctor(
											newChairId,
											chairData.defaultDoctorId,
											"full",
										);
									}
									setIsInternalAddChairModalOpen(false);
								}
					}
				/>
			)}
		</DenteEmptyState>
	);
}
