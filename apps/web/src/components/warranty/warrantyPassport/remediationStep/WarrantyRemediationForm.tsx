import { Award, CheckCircle2 } from "lucide-react";
import type React from "react";
import type { WarrantyItem } from "../../warrantyEngine.js";
import {
	getAllWarrantyDefectTemplates,
	type WarrantyDefectType,
	type WarrantyRemediationMaterialItem,
} from "../../warrantyPresets.js";
import { DenteButton, DenteInput, DenteTextarea } from "../../../ui";

export interface WarrantyRemediationFormProps {
	items: WarrantyItem[];
	selectedRemediationTooth: string;
	onSelectRemediationTooth: (tooth: string) => void;
	selectedDefectType: WarrantyDefectType;
	onSelectDefectType: (type: WarrantyDefectType) => void;
	customRemediationFinding: string;
	onFindingChange: (val: string) => void;
	customRemediationAction: string;
	onActionChange: (val: string) => void;
	remediationMaterials: WarrantyRemediationMaterialItem[];
	remediationNotes: string;
	onNotesChange: (val: string) => void;
	onCreateRemediation: () => void;
}

export const WarrantyRemediationForm: React.FC<WarrantyRemediationFormProps> = ({
	items, selectedRemediationTooth, onSelectRemediationTooth, selectedDefectType,
	onSelectDefectType, customRemediationFinding, onFindingChange, customRemediationAction,
	onActionChange, remediationMaterials, remediationNotes, onNotesChange, onCreateRemediation,
}) => {
	return (
		<div className="warranty-remediation-form-card space-y-4">
			<div className="warranty-section-header">
				<h4><Award className="w-4 h-4 shrink-0" strokeWidth={1.75} /> 1. Выберите зуб и причину гарантийного обращения:</h4>
			</div>

			<div className="warranty-form-group">
				<label className="warranty-label">Зуб и исходная позиция гарантийного паспорта:</label>
				<div className="warranty-remediation-teeth-row">
					{items.length === 0 ? (
						<div className="text-xs text-[var(--ink-muted)]">
							В паспорте нет сохраненных позиций. Выберите зуб в редакторе или введите номер.
						</div>
					) : (
						items.map((it) => {
							const active = selectedRemediationTooth === it.toothNumber;
							return (
								<DenteButton
									key={it.id}
									variant="secondary"
									size="sm"
									className={`!h-auto !py-2 !px-3 !flex-col !items-start !text-left whitespace-normal ${
										active ? "border-[var(--primary)] bg-[var(--paper-soft)] shadow-xs" : ""
									}`}
									onClick={() => onSelectRemediationTooth(it.toothNumber)}
								>
									<strong>Зуб {it.toothNumber}</strong>
									<span className="text-xs font-normal text-[var(--ink-muted)]">{it.clinicalWorkTitle}</span>
								</DenteButton>
							);
						})
					)}
				</div>
			</div>

			<div className="warranty-form-group">
				<label className="warranty-label">Причина гарантийного обращения (0 ₽):</label>
				<div className="warranty-defect-templates-grid">
					{getAllWarrantyDefectTemplates().map((tmpl) => {
						const active = selectedDefectType === tmpl.defectType;
						return (
							<DenteButton
								key={tmpl.defectType}
								variant="secondary"
								size="sm"
								className={`!h-auto !py-2 !px-3 !flex-col !items-start !text-left whitespace-normal ${
									active ? "border-[var(--primary)] bg-[var(--paper-soft)] shadow-xs" : ""
								}`}
								onClick={() => onSelectDefectType(tmpl.defectType)}
							>
								<span className="defect-btn-title">{tmpl.shortTitle}</span>
								<span className="defect-btn-sub">{tmpl.code}</span>
							</DenteButton>
						);
					})}
				</div>
			</div>

			<div className="warranty-form-row">
				<div className="warranty-form-group">
					<label className="warranty-label">Клиническая картина дефекта:</label>
					<DenteTextarea className="warranty-textarea" containerClassName="min-w-0" rows={2} value={customRemediationFinding} onChange={(e) => onFindingChange(e.target.value)} placeholder="Описание выявленного дефекта..." />
				</div>
				<div className="warranty-form-group">
					<label className="warranty-label">Протокол гарантийного устранения:</label>
					<DenteTextarea className="warranty-textarea" containerClassName="min-w-0" rows={2} value={customRemediationAction} onChange={(e) => onActionChange(e.target.value)} placeholder="Выполненные лечебные действия..." />
				</div>
			</div>

			<div className="warranty-form-group">
				<label className="warranty-label">Стоматологические материалы, списываемые со склада по факту:</label>
				<div className="warranty-materials-pills-list">
					{remediationMaterials.map((mat, i) => (
						<div key={i} className="warranty-material-chip">
							<span>{mat.name}</span>
							<strong className="mat-qty">{mat.quantity} {mat.unit}</strong>
						</div>
					))}
				</div>
			</div>

			<DenteInput
				label="Клинические примечания врача (опционально)"
				type="text"
				value={remediationNotes}
				onChange={(e) => onNotesChange(e.target.value)}
				placeholder="Например: Пациент обратился по гарантии..."
			/>

			<div className="warranty-remediation-action-bar">
				<div className="warranty-zero-cost-block">
					<span className="zero-cost-lbl">К оплате пациентом:</span>
					<strong className="zero-cost-val">0 ₽</strong>
					<span className="zero-cost-note">Гарантия клиники 100%</span>
				</div>
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onCreateRemediation}
					leftIcon={<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)]" strokeWidth={1.75} />}
				>
					Оформить гарантийную переделку (0 ₽) и списать материалы
				</DenteButton>
			</div>
		</div>
	);
};
