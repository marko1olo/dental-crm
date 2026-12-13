import React from "react";
import { ResponsiveModalSurface } from "../ui";
import {
	QuickAddChairArchetypes,
	QuickAddChairColorPicker,
	QuickAddChairFields,
	QuickAddChairFooter,
	QuickAddChairPreview,
	type QuickAddChairModalProps,
	useQuickAddChairForm,
} from "./quickAddChairModalModules";

export * from "./quickAddChairModalModules";

export function QuickAddChairModal(props: QuickAddChairModalProps): React.ReactElement | null {
	const { isOpen, onClose } = props;
	const form = useQuickAddChairForm(props);

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={form.isEditMode ? "Настройка стоматологического кресла" : "Новое стоматологическое кресло"}
			subtitle="Добавление кабинета и привязка дежурного врача в расписание"
			size="md"
			testId="quick-add-chair-modal"
			footer={
				<QuickAddChairFooter
					isEditMode={form.isEditMode}
					isSubmitting={form.isSubmitting}
					onClose={onClose}
					onSubmit={form.handleSubmit}
					onDuplicate={form.handleDuplicate}
				/>
			}
		>
			<form onSubmit={form.handleSubmit} className="space-y-4">
				<QuickAddChairArchetypes
					selectedArchetypeId={form.selectedArchetypeId}
					selectedSpecialty={form.selectedSpecialty}
					onSelectArchetype={form.handleSelectArchetype}
				/>
				<QuickAddChairFields
					chairName={form.chairName}
					setChairName={form.setChairName}
					defaultChairName={form.defaultChairName}
					roomNumber={form.roomNumber}
					setRoomNumber={form.setRoomNumber}
					defaultRoomName={form.defaultRoomName}
					selectedSpecialty={form.selectedSpecialty}
					setSelectedSpecialty={form.setSelectedSpecialty}
					defaultDoctorId={form.defaultDoctorId}
					setDefaultDoctorId={form.setDefaultDoctorId}
					isActive={form.isActive}
					setIsActive={form.setIsActive}
					doctors={props.doctors}
				/>
				<QuickAddChairColorPicker
					selectedColor={form.selectedColor}
					onSelectColor={form.setSelectedColor}
				/>
				<QuickAddChairPreview
					chairName={form.chairName}
					defaultChairName={form.defaultChairName}
					roomNumber={form.roomNumber}
					defaultRoomName={form.defaultRoomName}
					selectedColor={form.selectedColor}
					defaultDoctorId={form.defaultDoctorId}
					doctors={props.doctors}
				/>
			</form>
		</ResponsiveModalSurface>
	);
}
