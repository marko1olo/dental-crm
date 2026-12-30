import React, { useEffect, useState } from "react";
import { Check, Send } from "lucide-react";
import { type EmkDefectTag, EMK_DEFECT_TAGS_CATALOG } from "./cmoAuditEngine.js";
import { showToast } from "../../GlobalToast";
import type { RejectionModalProps } from "./types";
import { DenteButton, DenteTextarea, ResponsiveModalSurface } from "../../ui";

export function EmkVisitHandoffModal({
	visit,
	isOpen,
	onClose,
	onSubmit,
	isSubmitting,
}: RejectionModalProps) {
	const [reason, setReason] = useState("");
	const [selectedTags, setSelectedTags] = useState<EmkDefectTag[]>([]);

	useEffect(() => {
		if (isOpen) {
			setSelectedTags(
				visit.detectedDefects.length > 0
					? [...visit.detectedDefects]
					: ["missing_treatment_protocol"],
			);
			setReason(visit.cmoRemarks || "");
		}
	}, [isOpen, visit]);

	if (!isOpen) return null;

	const toggleTag = (tag: EmkDefectTag) => {
		setSelectedTags((prev) =>
			prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
		);
	};

	const handleSend = async () => {
		if (!reason.trim()) {
			showToast("Укажите причину отправки на доработку", "warning");
			return;
		}
		await onSubmit(visit.id, reason, selectedTags);
		onClose();
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			size="lg"
			title="Возврат карты на доработку врачу"
			subtitle={`Пациент: ${visit.patientFullName} · Врач: ${visit.doctorFullName}`}
			testId="emk-visit-handoff-modal"
			footer={
				<>
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onClose}
						disabled={isSubmitting}
					>
						Отмена
					</DenteButton>
					<DenteButton
						type="button"
						variant="destructive"
						onClick={handleSend}
						loading={isSubmitting}
						leftIcon={<Send className="w-4 h-4 shrink-0" />}
					>
						{isSubmitting ? "Отправка..." : "Отправить на доработку"}
					</DenteButton>
				</>
			}
		>
			<div className="flex flex-col gap-4">
				<div>
					<label className="block text-[13px] font-semibold text-[var(--ink)] mb-2">
						Укажите клинические замечания к разделам медицинской карты:
					</label>
					<div
						style={{
							display: "grid",
							gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
							gap: "6px",
						}}
					>
						{EMK_DEFECT_TAGS_CATALOG.map((meta) => {
							const isSelected = selectedTags.includes(meta.tag);
							return (
								<DenteButton
									key={meta.tag}
									type="button"
									variant="secondary"
									size="sm"
									multiline
									onClick={() => toggleTag(meta.tag)}
									className={`justify-start text-left min-h-[36px] py-2 px-2.5 text-xs ${
										isSelected
											? "border-[var(--bad)] bg-rose-500/10 text-[var(--bad)] font-semibold"
											: "font-normal"
									}`}
								>
									<span className="flex items-center gap-2 w-full min-w-0">
										<span
											className={`w-3.5 h-3.5 rounded-xs border flex items-center justify-center shrink-0 ${
												isSelected
													? "border-[var(--bad)] bg-[var(--bad)] text-white"
													: "border-[var(--ink-muted)] bg-transparent"
											}`}
										>
											{isSelected && <Check className="w-2.5 h-2.5 shrink-0 text-white" strokeWidth={3} />}
										</span>
										<span className="leading-snug break-words">{meta.labelRu}</span>
									</span>
								</DenteButton>
							);
						})}
					</div>
				</div>

				<DenteTextarea
					id="cmo-rejection-reason"
					label="Мотивированное предписание Главного врача: *"
					rows={4}
					value={reason}
					onChange={(e) => setReason(e.target.value)}
					placeholder="Опишите, какие разделы истории болезни необходимо исправить или дополнить..."
				/>
			</div>
		</ResponsiveModalSurface>
	);
}

export const RejectionModal = EmkVisitHandoffModal;
