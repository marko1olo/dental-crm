import React, { useState, useMemo } from "react";
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  CheckSquare,
  Edit3,
  FileSignature,
  FileText,
  HeartPulse,
  Percent,
  Pill,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Zap,
} from "lucide-react";
import type { ClinicalProtocolCardData, CopilotClinicalProtocolCardProps } from "./types";
import { useVisitStore } from "../../../store/visitStore";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { DenteButton } from "../../ui/index.js";
import {
	formatClinicalCountRu,
	formatClinicalProtocolsLabel,
	getClinicalProtocolsCount,
} from "../../visit/clinicalCatalog/clinicalProtocolsCatalog";

export const CopilotClinicalProtocolCard: React.FC<
	CopilotClinicalProtocolCardProps
> = ({
	data,
	callId = "apply_protocol",
	resolved,
	onApply,
	onOpenCatalog,
	onSelectAlternative,
	disabled = false,
}) => {
	const [appliedStatus, setAppliedStatus] = useState<boolean>(
		Boolean(data.applied || resolved === "confirm"),
	);
	const [isExpanded, setIsExpanded] = useState<boolean>(true);

	const targetTooth = data.tooth || data.toothNumber;
	const patch = data.patch || {};
	const loadedCatalogCount = getClinicalProtocolsCount();
	const catalogCount =
		typeof data.totalCatalogProtocols === "number" &&
		Number.isFinite(data.totalCatalogProtocols) &&
		data.totalCatalogProtocols > 0
			? Math.floor(data.totalCatalogProtocols)
			: loadedCatalogCount;
	const catalogBadgeLabel =
		catalogCount > 0 ? `Каталог ${formatClinicalCountRu(catalogCount)}` : "Каталог протоколов";
	const openCatalogLabel =
		catalogCount > 0
			? `Выбрать другой из ${formatClinicalCountRu(catalogCount)}`
			: "Выбрать другой протокол";
	const openCatalogTitle =
		catalogCount > 0
			? `Открыть полный каталог (${formatClinicalProtocolsLabel(catalogCount)})`
			: "Открыть полный каталог клинических протоколов";

	const handleApply = () => {
		setAppliedStatus(true);

		try {
			const store = useVisitStore.getState();
			if (patch) {
				const mergeField = (existing?: string, incoming?: string): string | undefined => {
					if (!incoming) return existing;
					if (!existing || !existing.trim()) return incoming;
					if (existing.trim() === incoming.trim() || existing.includes(incoming.trim())) return existing;
					return `${existing.trim()}\n${incoming.trim()}`;
				};

				store.setVisitNoteForm((prev) => ({
					...prev,
					complaint: mergeField(prev.complaint, patch.complaint) ?? prev.complaint,
					anamnesis: mergeField(prev.anamnesis, patch.anamnesis) ?? prev.anamnesis,
					objectiveStatus: mergeField(prev.objectiveStatus, patch.objectiveStatus) ?? prev.objectiveStatus,
					treatmentPlan: mergeField(prev.treatmentPlan, patch.treatmentPlan) ?? prev.treatmentPlan,
					recommendations: (mergeField(prev.recommendations, patch.recommendations) ?? prev.recommendations) || "",
					diagnosis: patch.diagnosis || prev.diagnosis,
				}));
			}

			if (targetTooth) {
				const toothCode = String(targetTooth);
				const toothState = data.toothState || "treatment";
				store.setToothState(toothCode, toothState);
				store.applyAiToothCodes(
					[toothCode],
					toothState,
					{ [toothCode]: toothState },
					{ [toothCode]: data.matchedIcd10 || data.procedureName },
				);
			}
		} catch (err) {
			clientLogger.warn("Ошибка синхронизации протокола приёма с картой визита", err, {
				module: "CopilotClinicalProtocolCard",
			});
		}

		onApply?.(data);
	};

	const handleOpenCatalog = () => {
		if (onOpenCatalog) {
			onOpenCatalog();
		} else if (typeof window !== "undefined") {
			emitClinicEvent("copilot:open-protocols-catalog", {
						tooth: targetTooth,
						query: data.procedureName,
					});
		}
	};

	return (
		<div
			className={`copilot-gen-card copilot-043-confirm-card ${appliedStatus ? "saved" : ""}`}
			data-testid="copilot-clinical-protocol-card"
			role="region"
			aria-label="Карточка предложения клинического протокола"
			style={{
				borderColor: appliedStatus ? "var(--green, #15803d)" : "var(--teal)",
			}}
		>
			{/* Шапка карточки */}
			<div className="copilot-043-header">
				<div className="copilot-043-title-row">
					<div
						className="copilot-043-icon"
						style={{
							backgroundColor: "var(--teal-soft, #ccfbf1)",
							color: "var(--primary-text)",
						}}
					>
						<BookOpen size={18} />
					</div>
					<div>
						<div className="flex items-center gap-2">
							<h4 className="copilot-043-title">
								{`Найден протокол: ${data.procedureName}`}
							</h4>
							<span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--teal-soft)]">
								{catalogBadgeLabel}
							</span>
						</div>
						<div className="copilot-043-meta flex items-center gap-2 flex-wrap">
							{data.matchedIcd10 && (
								<span className="font-bold text-[var(--primary-text)]">
									{`МКБ-10: ${data.matchedIcd10}`}
								</span>
							)}
							{targetTooth && (
								<span className="font-bold text-[var(--ink)]">
									{`• Зуб ${targetTooth}`}
								</span>
							)}
							{data.categoryName && (
								<span className="text-[var(--muted)]">
									{`• ${data.categoryName}`}
								</span>
							)}
						</div>
					</div>
				</div>

				<div className="flex items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="copilot-043-edit-btn"
						onClick={() => setIsExpanded(!isExpanded)}
						title={isExpanded ? "Свернуть превью" : "Развернуть превью"}
						leftIcon={<Edit3 size={13} />}
					>
						{isExpanded ? "Свернуть" : "Подробнее"}
					</DenteButton>
					<span
						className={`copilot-043-status-pill ${appliedStatus ? "saved" : "pending"}`}
					>
						{appliedStatus ? "Применено в медкарту" : "Готово к применению"}
					</span>
				</div>
			</div>

			{/* Превью полей протокола */}
			{isExpanded && (
				<div className="copilot-043-grid" style={{ marginTop: "4px" }}>
					{patch.complaint && (
						<div className="copilot-043-field">
							<span className="copilot-043-field-label">Жалобы:</span>
							<p className="copilot-043-field-text">{patch.complaint}</p>
						</div>
					)}

					{patch.anamnesis && (
						<div className="copilot-043-field">
							<span className="copilot-043-field-label">Анамнез заболевания:</span>
							<p className="copilot-043-field-text">{patch.anamnesis}</p>
						</div>
					)}

					{patch.objectiveStatus && (
						<div className="copilot-043-field">
							<span className="copilot-043-field-label">Объективный статус:</span>
							<p className="copilot-043-field-text">{patch.objectiveStatus}</p>
						</div>
					)}

					{patch.diagnosis && (
						<div className="copilot-043-field">
							<span className="copilot-043-field-label">Клинический диагноз:</span>
							<div className="copilot-043-diagnosis-pill">
								<Stethoscope size={13} className="text-[var(--teal-text)] flex-shrink-0" />
								<span className="font-bold text-[var(--ink)]">{patch.diagnosis}</span>
							</div>
						</div>
					)}

					{patch.treatmentPlan && (
						<div className="copilot-043-field">
							<span className="copilot-043-field-label">Протокол лечения и манипуляции:</span>
							<p className="copilot-043-field-text font-medium text-[var(--ink)]">
								{patch.treatmentPlan}
							</p>
						</div>
					)}

					{patch.recommendations && (
						<div className="copilot-043-field">
							<span className="copilot-043-field-label">Рекомендации пациенту:</span>
							<p className="copilot-043-field-text text-[var(--muted)]">
								{patch.recommendations}
							</p>
						</div>
					)}
				</div>
			)}

			{/* Альтернативные варианты из каталога клинических протоколов */}
			{Array.isArray(data.alternatives) && data.alternatives.length > 0 && (
				<div
					style={{
						paddingTop: "6px",
						borderTop: "1px dashed var(--line)",
						display: "flex",
						flexDirection: "column",
						gap: "4px",
					}}
				>
					<span
						style={{
							fontSize: "11px",
							fontWeight: 600,
							color: "var(--muted)",
						}}
					>
						Похожие протоколы из каталога:
					</span>
					<div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
						{data.alternatives.map((alt) => (
							<DenteButton
								key={alt.id}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onSelectAlternative?.(alt.id)}
								title={`Переключить на протокол «${alt.procedureName}»`}
							>
								<span>{alt.procedureName}</span>
								{alt.matchedIcd10 && (
									<span className="text-xs text-[var(--primary-text)]">
										{alt.matchedIcd10.split(" ")[0]}
									</span>
								)}
							</DenteButton>
						))}
					</div>
				</div>
			)}

			{/* Тулбар действий (Мандат 8e: Doctor Autonomy) */}
			<div
				className="copilot-043-actions"
				style={{
					display: "flex",
					flexDirection: "column",
					gap: "8px",
					paddingTop: "10px",
					marginTop: "10px",
					borderTop: "1px solid var(--line)",
				}}
			>
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					fullWidth
					disabled={disabled}
					onClick={handleApply}
					className={`copilot-043-save-btn ${appliedStatus ? "saved" : ""}`}
					data-testid="btn-apply-protocol-1click"
					title="Применить клинический протокол"
					leftIcon={appliedStatus ? <CheckCircle2 size={16} /> : <Zap size={16} />}
				>
					{appliedStatus ? "Протокол применён в медкарту" : "Применить рекомендацию"}
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					fullWidth
					onClick={handleOpenCatalog}
					className="copilot-pp-secondary-btn"
					data-testid="btn-open-catalog-1142"
					title={openCatalogTitle}
					leftIcon={<BookOpen size={14} className="text-[var(--primary-text)]" />}
				>
					{openCatalogLabel}
				</DenteButton>
			</div>
		</div>
	);
};

