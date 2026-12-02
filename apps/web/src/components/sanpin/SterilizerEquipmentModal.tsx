import { Clock, Flame, Wrench } from "lucide-react";
import React from "react";
import { DenteSegmented, ResponsiveModalSurface } from "../ui/index.js";
import {
	SterilizerCycleLogsTable,
	SterilizerMaintenanceSchedule,
	SterilizerModalFooterActions,
	SterilizerPassportCard,
	type SterilizerEquipmentModalProps,
	useSterilizerEquipmentForm,
} from "./sterilizerEquipment";

export type { SterilizerEquipmentModalProps };
export * from "./sterilizerEquipment";

export function SterilizerEquipmentModal({
	isOpen,
	onClose,
	onSuccess,
	editingEquipment = null,
}: SterilizerEquipmentModalProps) {
	const form = useSterilizerEquipmentForm(editingEquipment, isOpen, onSuccess, onClose);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={form.isEditing ? `Редактирование стерилизатора: ${editingEquipment?.name}` : "Постановка на учёт стерилизатора"}
			subtitle="Паспорт оборудования, метрологическая поверка и журнал автоклавирования"
			size="lg"
		>
			<div className="flex flex-col gap-4">
				<DenteSegmented
					value={form.activeTab}
					onChange={form.setActiveTab}
					options={[
						{ value: "passport", label: "Паспорт аппарата", icon: <Flame className="w-3.5 h-3.5" /> },
						{ value: "cycles", label: "Журнал циклов", icon: <Clock className="w-3.5 h-3.5" /> },
						{ value: "maintenance", label: "ТО и поверка", icon: <Wrench className="w-3.5 h-3.5" /> },
					]}
				/>

				<form onSubmit={form.handleSubmit} className="flex flex-col gap-4">
					{form.activeTab === "passport" && (
						<SterilizerPassportCard formData={form.formData} onFieldChange={form.updateField} selectedPresetId={form.selectedPresetId} onApplyPreset={form.applyPreset} isEditing={form.isEditing} />
					)}
					{form.activeTab === "cycles" && (
						<SterilizerCycleLogsTable equipmentId={editingEquipment?.id ?? null} equipmentName={form.formData.name || form.formData.brandModel} deviceClass={form.formData.deviceClass} deviceType={form.formData.deviceType} />
					)}
					{form.activeTab === "maintenance" && (
						<SterilizerMaintenanceSchedule formData={form.formData} onFieldChange={form.updateField} isEditing={form.isEditing} submitting={form.submitting} onQuickMaintenance={form.handleQuickMaintenance} onQuickReturnToService={form.handleQuickReturnToService} onQuickDecommission={form.handleQuickDecommission} decommissionReason={form.decommissionReason} setDecommissionReason={form.setDecommissionReason} showDecommissionConfirm={form.showDecommissionConfirm} setShowDecommissionConfirm={form.setShowDecommissionConfirm} />
					)}
					<SterilizerModalFooterActions isEditing={form.isEditing} submitting={form.submitting} onClose={onClose} onQuickCycle={() => form.setActiveTab("cycles")} />
				</form>
			</div>
		</ResponsiveModalSurface>
	);
}
