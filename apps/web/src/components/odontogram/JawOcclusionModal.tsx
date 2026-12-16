import type React from "react";
import { DenteInput, ResponsiveModalSurface } from "../ui";
import { JawOcclusionFooter } from "./JawOcclusionFooter";
import { JawOcclusionHeader } from "./JawOcclusionHeader";
import { JawOcclusionPresetCard } from "./JawOcclusionPresetCard";
import { JawOcclusionTabs } from "./JawOcclusionTabs";
import type { JawOcclusionModalProps } from "./jawOcclusionTypes";
import { useJawOcclusionModalLogic } from "./useJawOcclusionModalLogic";

export * from "./jawOcclusionPresets";

export const JawOcclusionModal: React.FC<JawOcclusionModalProps> = ({
	isOpen,
	onClose,
	patientId,
	initialTarget = "JU",
	onApply,
}) => {
	const logic = useJawOcclusionModalLogic(
		isOpen,
		initialTarget,
		onClose,
		onApply,
		patientId,
	);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={logic.targetLabelRu}
			subtitle="Челюстно-окклюзионная диагностика и внесение в медицинскую карту"
			size="lg"
			testId="jaw-occlusion-modal"
			headerActions={<JawOcclusionHeader onApplyNorm={logic.handle1ClickNorm} />}
			footer={
				<JawOcclusionFooter
					onClose={onClose}
					selectedPreset={logic.selectedPreset}
					activeTab={logic.activeTab}
					currentPresets={logic.currentPresets}
					onApplyPreset={logic.handleApplyPreset}
				/>
			}
		>
			<JawOcclusionTabs
				activeTab={logic.activeTab}
				onSelectTab={(t) => {
					logic.setActiveTab(t);
					logic.setSelectedPresetId("");
				}}
			/>

			<div className="flex flex-col gap-2.5">
				<div className="text-xs font-medium text-[var(--odontogram-ink-muted,#64748b)]">
					Выберите клиническое состояние или патологию:
				</div>
				<div className="flex flex-col gap-2">
					{logic.currentPresets.map((preset) => (
						<JawOcclusionPresetCard
							key={preset.id}
							preset={preset}
							isSelected={logic.selectedPresetId === preset.id}
							onSelect={logic.setSelectedPresetId}
						/>
					))}
				</div>
				<div className="flex flex-col gap-1.5 pt-2 border-t border-[var(--odontogram-border-subtle,#e2e8f0)]">
					<DenteInput
						id="jaw-modal-custom-comment"
						label="Дополнительное клиническое примечание к дневнику (опционально):"
						type="text"
						value={logic.customComment}
						onChange={(e) => logic.setCustomComment(e.target.value)}
						placeholder="Например: умеренная болезненность в ретромолярной области, плотный контакт..."
						data-testid="jaw-modal-custom-comment-input"
					/>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};
