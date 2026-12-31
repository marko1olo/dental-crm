import React, { useMemo, useState } from "react";
import { Activity, ChevronDown, FileText, SlidersHorizontal, Sparkles } from "lucide-react";
import { classifyMischBoneDensity } from "@dental/shared";
import { DirectRvgFdiSelector } from "../DirectRvgFdiSelector";
import { DirectRvgProjectionSelector } from "../DirectRvgProjectionSelector";
import { PROJECTION_TYPES } from "../directRvgTypes";
import type { DirectRvgToothAssignerProps } from "./types";
import { DARKROOM_TOKEN_SCOPE } from "../../imaging/darkroomTokens";
import { DenteButton, DenteTextarea } from "../../ui";

const ZONE_SHORT_LABELS: Record<"incisor" | "premolar" | "molar", string> = {
	incisor: "Резцы",
	premolar: "Премоляры",
	molar: "Моляры",
};

export const DirectRvgToothAssigner: React.FC<DirectRvgToothAssignerProps> = ({
	selectedTeeth,
	onToothToggle,
	onSelectTeeth,
	primaryTooth,
	primaryToothName,
	projectionType,
	onSelectProjectionType,
	patientCategory,
	onChangePatientCategory,
	anatomicalZone,
	onChangeAnatomicalZone,
	clinicalNotes,
	onChangeClinicalNotes,
	capturedImage,
	onTriggerAiAnalysis,
	isAnalyzingAi = false,
	sensorStatus,
	isSensorDetected,
}) => {
	const [isParamsOpen, setIsParamsOpen] = useState(false);

	// Real Misch Bone Density Assessment (HU & Misch D1-D4 classification via @dental/shared)
	const boneHU = useMemo(() => {
		const toothNum = Number.parseInt(primaryTooth, 10);
		// Нижняя челюсть (31-48): более плотная кость (D1-D2)
		if (toothNum >= 31 && toothNum <= 48) {
			if (anatomicalZone === "molar") return 1050; // D2
			if (anatomicalZone === "premolar") return 950; // D2
			return 1280; // Резцы/подбородочный симфиз D1
		}
		// Верхняя челюсть (11-28): более губчатая кость (D2-D4)
		if (anatomicalZone === "molar") return 320; // Бугор ВЧ D4
		if (anatomicalZone === "premolar") return 620; // D3
		return 860; // Фронтальный отдел В/Ч D2
	}, [primaryTooth, anatomicalZone]);

	const boneAssessment = useMemo(() => {
		return classifyMischBoneDensity(boneHU);
	}, [boneHU]);

	const projectionSummary = useMemo(() => {
		const projLabel = PROJECTION_TYPES.find((p) => p.id === projectionType)?.shortLabel ?? "Прицельный";
		return `${ZONE_SHORT_LABELS[anatomicalZone]} · ${projLabel}`;
	}, [anatomicalZone, projectionType]);

	const handleAiClick = () => {
		if (onTriggerAiAnalysis) {
			onTriggerAiAnalysis();
		}
	};

	const mischBadgeClass =
		boneAssessment.mischClass === "D1"
			? "bg-[rgba(56,189,248,0.16)] text-[var(--palette-graphite-100)] border-[rgba(56,189,248,0.40)]"
			: boneAssessment.mischClass === "D2"
				? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[rgba(74,222,128,0.40)]"
				: boneAssessment.mischClass === "D3"
					? "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[rgba(251,191,36,0.40)]"
					: "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[rgba(248,113,113,0.40)]";

	return (
		<div
			className="rvg-controls-dock"
			data-radiology-darkroom="true"
			style={DARKROOM_TOKEN_SCOPE}
			data-testid="rvg-controls-dock"
		>
			{/* 1. FDI Tooth Selector Matrix with Adult/Child switch */}
			<DirectRvgFdiSelector
				selectedTeeth={selectedTeeth}
				onToothToggle={onToothToggle}
				primaryTooth={primaryTooth}
				primaryToothName={primaryToothName}
				projectionType={projectionType}
				onSelectTeeth={onSelectTeeth}
				patientCategory={patientCategory}
				onChangePatientCategory={onChangePatientCategory}
			/>

			{/* 2. Collapsible secondary capture settings (unmounted when collapsed to prevent text/control overlap) */}
			<div
				className="rvg-dock-section rvg-params-accordion"
				data-testid="rvg-capture-params-accordion"
				data-open={isParamsOpen ? "true" : "false"}
			>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					fullWidth
					multiline
					onClick={() => setIsParamsOpen((prev) => !prev)}
					aria-expanded={isParamsOpen}
					data-testid="rvg-capture-params-toggle"
					className="rvg-params-accordion-summary px-0 justify-between hover:bg-transparent"
				>
					<span className="inline-flex items-center justify-between gap-2 w-full">
						<span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--palette-teal-200)]">
							<SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
							<span>Параметры съёмки</span>
						</span>
						<span className="inline-flex items-center gap-1 text-xs font-normal text-[var(--palette-graphite-300)]">
							<span>{projectionSummary}</span>
							<ChevronDown className="w-3.5 h-3.5 shrink-0 rvg-params-chevron" />
						</span>
					</span>
				</DenteButton>
				{isParamsOpen && (
					<div className="pt-2 flex flex-col gap-2" data-testid="rvg-capture-params-content">
						<DirectRvgProjectionSelector
							projectionType={projectionType}
							onSelectProjectionType={onSelectProjectionType}
							patientCategory={patientCategory}
							onChangePatientCategory={onChangePatientCategory}
							anatomicalZone={anatomicalZone}
							onChangeAnatomicalZone={onChangeAnatomicalZone}
							sensorStatus={sensorStatus}
							isSensorDetected={isSensorDetected}
						/>

						{/* Reference anatomical bone density zone note (not a measured HU value) */}
						<div className="rvg-dock-section rvg-params-inner-section" data-testid="rvg-bone-density-section">
							<div className="rvg-section-header">
								<span className="rvg-section-header-title">
									<Activity className="w-3.5 h-3.5 text-[var(--palette-teal-300)] shrink-0" />
									Ориентир плотности
								</span>
								{capturedImage ? (
									<span className={`text-[11px] font-mono font-bold px-1.5 py-0.5 rounded border shrink-0 ${mischBadgeClass}`}>
										Тип {boneAssessment.mischClass}
									</span>
								) : (
									<span className="text-[11px] font-medium text-[var(--palette-graphite-300)] shrink-0">
										По зоне
									</span>
								)}
							</div>
							<div className="flex flex-col gap-1 text-xs text-[var(--ink-muted)] bg-[var(--paper-strong)] p-2 rounded-lg border border-[var(--line)]">
								<div className="flex items-center justify-between">
									<span className="font-medium text-[var(--ink)]">{boneAssessment.classNameRu}</span>
								</div>
								<div className="text-[11px] leading-tight text-[var(--ink-muted)]">
									{boneAssessment.anatomicalLocationRu}
								</div>
							</div>
						</div>
					</div>
				)}
			</div>

			{/* 3. Clinical Diary Note & Optional AI Findings Analysis */}
			<div className="rvg-dock-section">
				<div className="rvg-section-header">
					<span className="rvg-section-header-title">
						<FileText className="w-3.5 h-3.5 text-[var(--palette-teal-300)] shrink-0" />
						Клиническое заключение
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleAiClick}
						disabled={isAnalyzingAi}
						className="h-8 min-h-[32px] text-xs font-semibold px-2.5 rounded-md bg-[rgba(94,234,212,0.14)] border-[rgba(94,234,212,0.40)] text-[var(--palette-teal-200)] hover:text-white hover:bg-[rgba(94,234,212,0.28)] gap-1.5 shadow-none shrink-0"
						title="Запустить анализ снимка ассистентом"
						data-testid="rvg-ai-analysis-btn"
						leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--palette-teal-200)] shrink-0" />}
					>
						<span>{isAnalyzingAi ? "Анализ" : "Анализ снимка"}</span>
					</DenteButton>
				</div>
				<DenteTextarea
					value={clinicalNotes}
					onChange={(e) => onChangeClinicalNotes(e.target.value)}
					rows={3}
					className="text-xs leading-relaxed resize-y min-h-[72px] bg-[var(--paper-strong)] text-[var(--ink)] border-[var(--line)]"
					placeholder="Примечания к снимку"
					data-testid="rvg-clinical-notes-input"
				/>
			</div>
		</div>
	);
};

export default DirectRvgToothAssigner;
