import React, { useState, useEffect } from "react";
import { Activity, Check, FileText, Printer } from "lucide-react";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	type FranklRating,
	type FranklRatingDefinition,
	getFranklDefinition,
	isPrimaryTooth,
	RESORPTION_STAGE_DEFINITIONS,
	RESORPTION_STAGES as SHARED_RESORPTION_STAGES,
} from "@dental/shared";
import { ToothDeciduous } from "../icons/DentalIcons";
import { FranklBehaviorBadge } from "../pediatric/FranklBehaviorBadge";
import { PediatricParentMemoModal } from "../pediatric/PediatricParentMemoModal";
import type { ToothData } from "../odontogram/ToothChart";
import type { RootResorptionStage } from "../odontogram/anatomicalGeometriesTypes";
import { showToast } from "../GlobalToast";
import { DenteButton, copyToClinicClipboard } from "../ui";

export interface ToothPediatricContextProps {
	toothNumber: number;
	toothData?: ToothData | undefined;
	patientName?: string | undefined;
	patientAgeYears?: number | undefined;
	doctorName?: string | undefined;
	initialFrankl?: FranklRating | undefined;
	onUpdateTooth?: ((updates: Partial<ToothData>) => void) | undefined;
	onInsertToProtocol?: ((text: string) => void) | undefined;
	onOpenParentMemo?: (() => void) | undefined;
	onOpenEndo?: ((toothNumber: number) => void) | undefined;
}

export interface PediatricResorptionStageOption {
	readonly id: RootResorptionStage;
	readonly stage: RootResorptionStage;
	readonly percent: number;
	readonly label: string;
	readonly sub: string;
	readonly stageName: string;
}

export const RESORPTION_STAGES: readonly PediatricResorptionStageOption[] =
	SHARED_RESORPTION_STAGES.map((stage) => {
		const def = RESORPTION_STAGE_DEFINITIONS[stage];
		return {
			id: stage,
			stage,
			percent: stage,
			label: stage === 0 ? "Норма (0%)" : `${stage}%`,
			sub: def.nameRu,
			stageName: def.descriptionRu,
		};
	});

export const ToothPediatricContext: React.FC<ToothPediatricContextProps> = ({
	toothNumber,
	toothData,
	patientName = "Юный пациент",
	patientAgeYears,
	doctorName = "Детский врач-стоматолог",
	initialFrankl = 3,
	onUpdateTooth,
	onInsertToProtocol,
	onOpenParentMemo,
	onOpenEndo,
}) => {
	const [isLocalMemoOpen, setIsLocalMemoOpen] = useState(false);
	const resolvedAgeYears = patientAgeYears ?? (isPrimaryTooth(toothNumber) ? 5 : 7);
	const [franklRating, setFranklRating] = useState<FranklRating>(initialFrankl);

	const initialResorption: RootResorptionStage | undefined =
		typeof toothData?.rootResorptionStage === "number"
			? toothData.rootResorptionStage
			: typeof toothData?.rootResorption === "number"
				? toothData.rootResorption
				: undefined;

	const [selectedResorption, setSelectedResorption] = useState<RootResorptionStage | undefined>(initialResorption);

	useEffect(() => {
		const currentResorption =
			typeof toothData?.rootResorptionStage === "number"
				? toothData.rootResorptionStage
				: typeof toothData?.rootResorption === "number"
					? toothData.rootResorption
					: undefined;
		setSelectedResorption(currentResorption);
	}, [toothData?.rootResorptionStage, toothData?.rootResorption]);

	const activeFranklDef: FranklRatingDefinition = getFranklDefinition(franklRating);

	const handleFranklChange = (rating: FranklRating) => {
		setFranklRating(rating);
		const def = getFranklDefinition(rating);
		showToast(`Шкала Франкла обновлена: ${def.symbol} (${def.nameRu})`, "info");
	};

	const handleResorptionChange = (stage: RootResorptionStage) => {
		const next: RootResorptionStage | undefined = selectedResorption === stage ? undefined : stage;
		setSelectedResorption(next);
		const mobilityDegree: 0 | 1 | 2 | 3 =
			next === 100 ? 3 : next === 75 ? 2 : next === 50 ? 1 : 0;
		const updates: Partial<ToothData> = {
			mobility: mobilityDegree,
			...(next !== undefined ? { rootResorptionStage: next, rootResorption: next } : {}),
		};
		onUpdateTooth?.(updates);
		const stageItem = next !== undefined ? RESORPTION_STAGES.find((s) => s.stage === next) : undefined;
		showToast(
			next !== undefined
				? `Физиологическая резорбция зуба #${toothNumber}: ${stageItem?.label || `${next}%`}`
				: `Физиологическая резорбция зуба #${toothNumber} сброшена`,
			"info",
		);
	};

	const handleInsertResorptionProtocol = async () => {
		const currentStageItem = selectedResorption !== undefined ? RESORPTION_STAGES.find((s) => s.stage === selectedResorption) : undefined;
		const stageName = currentStageItem?.stageName || "Физиологическая резорбция корней";
		const percent = currentStageItem?.percent ?? (selectedResorption ?? 0);
		const text = currentStageItem && currentStageItem.stage > 0
			? `Физиологическая резорбция корней зуба #${toothNumber}: ${stageName} (${percent}%). Физиологическая смена прикуса.`
			: `Физиологическая резорбция корней зуба #${toothNumber}: признаки резорбции корней отсутствуют (0%). Физиологическая норма.`;

		if (onInsertToProtocol) {
			onInsertToProtocol(text);
			showToast(`Запись о резорбции зуба #${toothNumber} внесена в карту!`, "success");
		} else {
			const ok = await copyToClinicClipboard(text);
			if (ok) {
				showToast("Протокол резорбции скопирован", "success");
			} else {
				clientLogger.warn("Failed to copy resorption protocol", undefined, { module: "ToothPediatricContext" });
				showToast("Не удалось скопировать", "error");
			}
		}
	};

	const handleInsertPsychologicalProtocol = async () => {
		const text = `Психоэмоциональный статус ребенка (Шкала Франкла): ${activeFranklDef.symbol} (${activeFranklDef.nameRu}). Применены техники психологической адаптации Tell-Show-Do («Сказать-Показать-Сделать»). Контакт установлен продуктивно.`;
		if (onInsertToProtocol) {
			onInsertToProtocol(text);
			showToast("Психологический статус Франкла внесен в карту!", "success");
		} else {
			const ok = await copyToClinicClipboard(text);
			if (ok) {
				showToast("Протокол адаптации скопирован", "success");
			} else {
				clientLogger.warn("Failed to copy psychological protocol", undefined, { module: "ToothPediatricContext" });
				showToast("Не удалось скопировать", "error");
			}
		}
	};

	return (
		<div className="dente-warm-tool-card" data-testid="tooth-pediatric-context">
			<div className="dente-warm-tool-header">
				<div className="dente-warm-tool-title-group">
					<ToothDeciduous size={18} className="text-[var(--primary)]" />
					<h3 className="dente-warm-tool-title">
						Детский прием: Шкала Франкла и резорбция (FDI #{toothNumber})
					</h3>
				</div>
				<div
					className="dente-warm-tag"
					style={{
						backgroundColor: activeFranklDef.badgeBg,
						color: activeFranklDef.badgeColor,
						borderColor: activeFranklDef.badgeBorder,
					}}
				>
					<span>Франкл {activeFranklDef.symbol}</span>
				</div>
			</div>

			<div className="dente-pediatric-badge-wrapper">
				<FranklBehaviorBadge rating={franklRating} onChange={handleFranklChange} showStrategies={true} compact={false} />
			</div>

			<div className="dente-resorption-box">
				<div className="dente-surface-label-row">
					<label className="dente-field-label mb-0">
						Физиологическая резорбция корней молочного зуба:
					</label>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleInsertResorptionProtocol}
						title={`Внести запись о резорбции корней зуба #${toothNumber} в карту`}
						leftIcon={<FileText size={14} />}
					>
						Внести в карту
					</DenteButton>
				</div>
				<div className="dente-resorption-grid">
					{RESORPTION_STAGES.map((st) => {
						const isSelected = selectedResorption === st.stage;
						return (
							<DenteButton
								key={st.id}
								variant={isSelected ? "primary" : "secondary"}
								size="md"
								multiline
								onClick={() => handleResorptionChange(st.stage)}
								className={`dente-resorption-btn ${isSelected ? "selected" : ""}`}
							>
								<span className="resorption-title block">{st.label}</span>
								<span className="resorption-sub block">{st.sub}</span>
								{isSelected && <Check size={13} className="resorption-check" />}
							</DenteButton>
						);
					})}
				</div>
			</div>

			<div className="dente-pediatric-footer flex flex-wrap items-center gap-2">
				<DenteButton
					variant="secondary"
					size="md"
					onClick={handleInsertPsychologicalProtocol}
					leftIcon={<FileText className="w-4 h-4 shrink-0" />}
				>
					Вставить статус Франкла в карту
				</DenteButton>

				{onOpenEndo && (
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => onOpenEndo(toothNumber)}
						className="text-[var(--primary)] border-[var(--primary)]/30 hover:bg-[var(--primary-soft)]"
						title="Открыть эндодонтический журнал каналов для молочного зуба"
						leftIcon={<Activity className="w-4 h-4 shrink-0" />}
					>
						Каналы (Metapex/ZOE)
					</DenteButton>
				)}

				<DenteButton
					variant="primary"
					size="md"
					onClick={() => {
						if (onOpenParentMemo) {
							onOpenParentMemo();
						} else {
							setIsLocalMemoOpen(true);
						}
					}}
					leftIcon={<Printer className="w-4 h-4 shrink-0" />}
				>
					Печать памятки для родителей
				</DenteButton>
			</div>

			{isLocalMemoOpen && (
				<PediatricParentMemoModal
					key={`memo-${toothNumber}-${patientName}-${resolvedAgeYears}`}
					isOpen={isLocalMemoOpen}
					onClose={() => setIsLocalMemoOpen(false)}
					patientName={patientName}
					patientAgeYears={resolvedAgeYears}
					doctorName={doctorName}
					initialFrankl={franklRating}
				/>
			)}
		</div>
	);
};

export default ToothPediatricContext;
