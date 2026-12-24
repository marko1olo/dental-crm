import { useCallback, useEffect, useMemo, useState } from "react";
import {
	ALL_PRIMARY_TEETH,
	type CariogramInput,
	DEFAULT_CARIOGRAM_INPUT,
	generatePediatricCariogramDiaryText,
	RESORPTION_STAGE_DEFINITIONS,
	type ResorptionStagePercent,
	calculateCariogramRisk as calculateCanonicalCariogramRisk,
	calculateEruptionTimelineByAge,
	type FranklRating,
	calculatePediatricPhysiologicalNorm,
	getPediatricProcedurePreset,
	isPrimaryTooth,
} from "@dental/shared";
import { dispatchPediatricSoapProtocol } from "../../pediatric/pediatricSoapBridge";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	fetchPediatricIndicesApi,
	formatPediatricApiError,
	isAbortError,
	isIgnorableHydrationStatus,
	type PediatricIndicesResponseDto,
} from "../../../services/pediatric/pediatricApi";
import type { ToothData } from "../ToothChart";
import { showToast } from "../../GlobalToast";
import {
	type ModalTab,
	UPPER_PRIMARY_TEETH,
	LOWER_PRIMARY_TEETH,
} from "./types";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export interface UsePediatricModalLogicProps {
	isOpen: boolean;
	onClose: () => void;
	patientId?: string | undefined;
	teethData?: ToothData[] | undefined;
	onApplyAgeArch?: ((teethNumbers: number[]) => void) | undefined;
	onUpdateToothResorption?: ((toothNumber: number, resorptionStage: ResorptionStagePercent) => void) | undefined;
	onBatchUpdateResorption?: ((updates: { toothNumber: number; resorptionStage: ResorptionStagePercent }[]) => void) | undefined;
	initialAge?: number | undefined;
}

export function usePediatricModalLogic({
	isOpen,
	onClose,
	patientId,
	teethData = [],
	onApplyAgeArch,
	onUpdateToothResorption,
	onBatchUpdateResorption,
	initialAge = 7.5,
}: UsePediatricModalLogicProps) {
	const [activeTab, setActiveTab] = useState<ModalTab>("timeline");
	const [franklRating, setFranklRating] = useState<FranklRating>(3);
	const [isParentMemoModalOpen, setIsParentMemoModalOpen] = useState<boolean>(false);
	const [pediatricIndices, setPediatricIndices] = useState<PediatricIndicesResponseDto | null>(null);
	const [pediatricIndicesError, setPediatricIndicesError] = useState<string | null>(null);
	const [indicesReloadSeq, setIndicesReloadSeq] = useState(0);

	// 1. Eruption Timeline State
	const [selectedAge, setSelectedAge] = useState<number>(initialAge);

	useEffect(() => {
		const trimmedPatientId = patientId?.trim() ?? "";
		if (!isOpen || !trimmedPatientId || selectedAge >= 18) {
			setPediatricIndices(null);
			setPediatricIndicesError(null);
			return;
		}
		const controller = new AbortController();
		fetchPediatricIndicesApi(trimmedPatientId, controller.signal)
			.then((res) => {
				if (controller.signal.aborted) return;
				setPediatricIndices(res);
				setPediatricIndicesError(null);
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted || isAbortError(err)) return;
				if (isIgnorableHydrationStatus(err)) {
					setPediatricIndices(null);
					setPediatricIndicesError(null);
					return;
				}
				clientLogger.warn("[usePediatricModalLogic] Failed to fetch pediatric indices", err, {
					module: "Pediatric",
				});
				setPediatricIndicesError(
					formatPediatricApiError(err, "Не удалось загрузить детские индексы из карты."),
				);
			});
		return () => controller.abort();
	}, [isOpen, patientId, selectedAge, indicesReloadSeq]);

	const retryPediatricIndices = useCallback(() => {
		setIndicesReloadSeq((seq) => seq + 1);
	}, []);
	const timelineAnalysis = useMemo(
		() => calculateEruptionTimelineByAge(selectedAge),
		[selectedAge],
	);

	// First permanent molars erupt at age ~6 years
	const hasFirstPermanentMolars = selectedAge >= 6.0;

	// Anatomical dental arch models (10 primary columns for 3–5 years, 12 columns for 6–12 years)
	const upperRow = useMemo(() => {
		const pairs: Array<{ primary: number; permanent: number }> = [
			{ primary: 55, permanent: 15 },
			{ primary: 54, permanent: 14 },
			{ primary: 53, permanent: 13 },
			{ primary: 52, permanent: 12 },
			{ primary: 51, permanent: 11 },
			{ primary: 61, permanent: 21 },
			{ primary: 62, permanent: 22 },
			{ primary: 63, permanent: 23 },
			{ primary: 64, permanent: 24 },
			{ primary: 65, permanent: 25 },
		];
		const mid = pairs.map(({ primary, permanent }) => {
			const st = timelineAnalysis.toothStatuses.find((t) => t.predecessorPrimaryFdi === primary);
			return st?.status === "future_permanent" ? permanent : primary;
		});
		return hasFirstPermanentMolars ? [16, ...mid, 26] : mid;
	}, [hasFirstPermanentMolars, timelineAnalysis.toothStatuses]);

	const lowerRow = useMemo(() => {
		const pairs: Array<{ primary: number; permanent: number }> = [
			{ primary: 85, permanent: 45 },
			{ primary: 84, permanent: 44 },
			{ primary: 83, permanent: 43 },
			{ primary: 82, permanent: 42 },
			{ primary: 81, permanent: 41 },
			{ primary: 71, permanent: 31 },
			{ primary: 72, permanent: 32 },
			{ primary: 73, permanent: 33 },
			{ primary: 74, permanent: 34 },
			{ primary: 75, permanent: 35 },
		];
		const mid = pairs.map(({ primary, permanent }) => {
			const st = timelineAnalysis.toothStatuses.find((t) => t.predecessorPrimaryFdi === primary);
			return st?.status === "future_permanent" ? permanent : primary;
		});
		return hasFirstPermanentMolars ? [46, ...mid, 36] : mid;
	}, [hasFirstPermanentMolars, timelineAnalysis.toothStatuses]);

	// 2. Cariogram State: Dynamic Cariogram calculation based on actual teeth caries in odontogram
	const pediatricCariesStats = useMemo(() => {
		const primaryTeeth = (teethData ?? []).filter((t) => isPrimaryTooth(t.toothNumber));
		const activeCariesTeeth = primaryTeeth.filter(
			(t) =>
				t.state === "Caries" ||
				t.state === "Pulpitis" ||
				t.state === "Periodontitis" ||
				(Array.isArray(t.surfaces) && t.surfaces.length > 0 && t.state !== "Healthy"),
		);
		const filledTeeth = primaryTeeth.filter((t) => t.state === "Filled");
		const missingTeeth = primaryTeeth.filter((t) => t.state === "Missing" || t.state === "Extracted");

		return {
			totalPrimaryChecked: primaryTeeth.length,
			activeCariesCount: activeCariesTeeth.length,
			filledCount: filledTeeth.length,
			missingCount: missingTeeth.length,
			activeCariesToothNumbers: activeCariesTeeth.map((t) => t.toothNumber),
			filledToothNumbers: filledTeeth.map((t) => t.toothNumber),
		};
	}, [teethData]);

	// Auto-calibrate Cariogram initial risk level from live odontogram inspection
	const defaultInitialRiskLevel = useMemo(() => {
		if (pediatricCariesStats.activeCariesCount >= 4) return "high";
		if (pediatricCariesStats.activeCariesCount >= 1 || pediatricCariesStats.filledCount >= 3) return "moderate";
		return "low";
	}, [pediatricCariesStats.activeCariesCount, pediatricCariesStats.filledCount]);

	const [cariogramInput, setCariogramInput] = useState<CariogramInput>({
		cariesRiskLevel: defaultInitialRiskLevel,
	});

	// Sync when teeth data mutations happen
	useEffect(() => {
		setCariogramInput((prev) => {
			if (prev.cariesRiskLevel === defaultInitialRiskLevel) return prev;
			return { ...prev, cariesRiskLevel: defaultInitialRiskLevel };
		});
	}, [defaultInitialRiskLevel]);

	const cariogramResult = useMemo(() => {
		const canonical = calculateCanonicalCariogramRisk(cariogramInput);
		const activeCount = pediatricCariesStats.activeCariesCount;
		const filledCount = pediatricCariesStats.filledCount;

		// Dynamic chance calculation grounded on actual odontogram pathology count
		let dynamicChance = canonical.chanceOfAvoidingCariesPercent;
		if (cariogramInput.cariesRiskLevel === "low") {
			dynamicChance = Math.max(75, 90 - filledCount * 5);
		} else if (cariogramInput.cariesRiskLevel === "moderate") {
			dynamicChance = Math.max(40, 65 - activeCount * 7);
		} else {
			dynamicChance = Math.max(10, 35 - activeCount * 5);
		}

		const dominantFactor =
			activeCount > 0
				? `Обнаружено ${activeCount} кариозных поражений временных зубов (зубы: ${pediatricCariesStats.activeCariesToothNumbers.join(", ")})`
				: filledCount > 0
					? `Кариес компенсирован (${filledCount} пломб: зубы ${pediatricCariesStats.filledToothNumbers.join(", ")})`
					: "Временные зубы интактны, кариозных полостей не обнаружено";

		return {
			...canonical,
			chanceOfAvoidingCariesPercent: dynamicChance,
			dominantRiskFactorRu: dominantFactor,
			sectors: {
				...canonical.sectors,
				actualChanceOfAvoidingCaries: dynamicChance,
			},
		};
	}, [cariogramInput, pediatricCariesStats]);

	// 3. Resorption Selected Primary Tooth
	const [selectedPrimaryTooth, setSelectedPrimaryTooth] = useState<number>(51);
	const [selectedResorptionStage, setSelectedResorptionStage] = useState<ResorptionStagePercent>(0);

	const handleInsertCariogramToClinicalNote = () => {
		const teethStatesMap: Record<number, string> = {};
		for (const t of teethData ?? []) {
			teethStatesMap[t.toothNumber] = t.state;
		}
		const text = generatePediatricCariogramDiaryText({
			patientAgeYears: selectedAge,
			cariogramInput,
			teethStates: teethStatesMap,
			franklRating,
		});
		try {
			emitClinicEvent("soap:apply-protocol", {
						soap: {
							diagnosisIcd10: "Z01.2",
							statusLocalis: text,
							treatmentDescription: `• Индивидуальный план профилактики кариеса (Шанс избежать: ${cariogramResult.chanceOfAvoidingCariesPercent}%, Риск: ${cariogramResult.riskCategoryNameRu}).\n• Поведение по Франклу: Рейтинг ${franklRating}.\n• ${cariogramResult.preventiveProgram.professionalHygieneRu}\n• ${cariogramResult.preventiveProgram.fluorideVarnishProtocolRu}\n• ${cariogramResult.preventiveProgram.homeCareProtocolRu}\n• ${cariogramResult.preventiveProgram.dietaryGuidanceRu}`,
						},
						mode: "smart_append",
					});
			showToast(
				"Протокол Cariogram и шкала Франкла перенесены в медицинскую карту",
				"success",
			);
		} catch (err: unknown) {
			clientLogger.warn("[usePediatricModalLogic] Failed to dispatch cariogram protocol", err, {
				module: "Pediatric",
			});
			showToast("Не удалось перенести протокол в карту — попробуйте ещё раз", "warning");
		}
	};

	const handleInsertCariogramToMedicalCard = handleInsertCariogramToClinicalNote;

	const handleApplyPrimaryNorm = () => {
		const norm = calculatePediatricPhysiologicalNorm("primary");
		setSelectedAge(3.0);
		if (onApplyAgeArch) {
			onApplyAgeArch([...norm.teethNumbers]);
		}
		if (onBatchUpdateResorption) {
			const batch: Array<{ toothNumber: number; resorptionStage: ResorptionStagePercent }> =
				norm.teethNumbers.map((t) => ({
					toothNumber: t,
					resorptionStage: 0,
				}));
			onBatchUpdateResorption(batch);
		}
		dispatchPediatricSoapProtocol({
			diagnosisIcd10: norm.diagnosisIcd10,
			statusLocalis: norm.statusLocalisRu,
			treatmentDescription: norm.treatmentDescriptionRu,
		});
		showToast(
			"Применена норма временного прикуса (3 года: 51–85 интактны, кариеса нет, 0% резорбция). Протокол перенесен в дневник!",
			"success",
		);
	};

	const handleApplyFirstMolarNorm = () => {
		const norm = calculatePediatricPhysiologicalNorm("first_molar");
		setSelectedAge(6.0);
		if (onApplyAgeArch) {
			onApplyAgeArch([...norm.teethNumbers]);
		}
		if (onBatchUpdateResorption) {
			const batch = Object.entries(norm.resorptionStages).map(([toothStr, stage]) => ({
				toothNumber: Number(toothStr),
				resorptionStage: stage,
			}));
			onBatchUpdateResorption(batch);
		}
		dispatchPediatricSoapProtocol({
			diagnosisIcd10: norm.diagnosisIcd10,
			statusLocalis: norm.statusLocalisRu,
			treatmentDescription: norm.treatmentDescriptionRu,
		});
		showToast(
			"Применена норма прорезывания первых моляров (6 лет: 16, 26, 36, 46 + 20 молочных). Протокол перенесен в дневник!",
			"success",
		);
	};

	const handleApplyEarlyMixedNorm = () => {
		const norm = calculatePediatricPhysiologicalNorm("mixed");
		setSelectedAge(9.0);
		if (onApplyAgeArch) {
			onApplyAgeArch([...norm.teethNumbers]);
		}
		if (onBatchUpdateResorption) {
			const batch = Object.entries(norm.resorptionStages).map(([toothStr, stage]) => ({
				toothNumber: Number(toothStr),
				resorptionStage: stage,
			}));
			onBatchUpdateResorption(batch);
		}
		dispatchPediatricSoapProtocol({
			diagnosisIcd10: norm.diagnosisIcd10,
			statusLocalis: norm.statusLocalisRu,
			treatmentDescription: norm.treatmentDescriptionRu,
		});
		showToast(
			"Применена норма сменного прикуса (9 лет: резцы 11..42, 1-е моляры 16..46, молочные 53..85). Протокол перенесен в дневник!",
			"success",
		);
	};

	const handleApplyPermanentNorm = () => {
		const norm = calculatePediatricPhysiologicalNorm("permanent");
		setSelectedAge(12.0);
		if (onApplyAgeArch) {
			onApplyAgeArch([...norm.teethNumbers]);
		}
		if (onBatchUpdateResorption) {
			const batch: Array<{ toothNumber: number; resorptionStage: ResorptionStagePercent }> =
				ALL_PRIMARY_TEETH.map((t) => ({
					toothNumber: t,
					resorptionStage: 100,
				}));
			onBatchUpdateResorption(batch);
		}
		dispatchPediatricSoapProtocol({
			diagnosisIcd10: norm.diagnosisIcd10,
			statusLocalis: norm.statusLocalisRu,
			treatmentDescription: norm.treatmentDescriptionRu,
		});
		showToast(
			"Применена норма постоянного прикуса (12 лет: 28 зубов 17..27, 47..37). Протокол перенесен в дневник!",
			"success",
		);
	};

	const handleApplyProcedurePreset = (presetId: "saforide" | "fissurit" | "pulpotec") => {
		const preset = getPediatricProcedurePreset(presetId);
		dispatchPediatricSoapProtocol({
			diagnosisIcd10: preset.diagnosisIcd10,
			statusLocalis: preset.statusLocalisRu,
			treatmentDescription: preset.treatmentDescriptionRu,
		});
		showToast(
			`Протокол ${preset.labelRu} перенесен в медицинскую карту!`,
			"success",
		);
	};

	// Keyboard Navigation and Fast Hotkeys
	useEffect(() => {
		if (!isOpen) return;

		const handleKeyDown = (e: KeyboardEvent) => {
			const activeTag = (document.activeElement?.tagName || "").toUpperCase();
			if (activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT") {
				return;
			}

			// Esc: Close modal
			if (e.key === "Escape") {
				e.preventDefault();
				onClose();
				return;
			}

			// Enter: Apply timeline age formula or apply resorption
			if (e.key === "Enter") {
				e.preventDefault();
				if (activeTab === "timeline" && onApplyAgeArch) {
					onApplyAgeArch([
						...timelineAnalysis.expectedUpperArchTeeth,
						...timelineAnalysis.expectedLowerArchTeeth,
					]);
					showToast(
						`Возрастная зубная формула (${selectedAge.toFixed(1)} лет) применена к одонтограмме`,
						"success",
						3000,
					);
				} else if (activeTab === "resorption" && onUpdateToothResorption) {
					onUpdateToothResorption(selectedPrimaryTooth, selectedResorptionStage);
					showToast(
						`Резорбция ${selectedResorptionStage}% применена к молочному зубу ${selectedPrimaryTooth}`,
						"success",
						3000,
					);
				}
				return;
			}

			// Fast keys 0, 1, 2, 3, 4 for root resorption stages (0%, 25%, 50%, 75%, 100%)
			const resorptionMap: Record<string, ResorptionStagePercent> = {
				"0": 0,
				"1": 25,
				"2": 50,
				"3": 75,
				"4": 100,
			};
			const mappedStage = resorptionMap[e.key];
			if (mappedStage !== undefined) {
				e.preventDefault();
				setSelectedResorptionStage(mappedStage);
				if (onUpdateToothResorption) {
					onUpdateToothResorption(selectedPrimaryTooth, mappedStage);
					showToast(
						`Зуб ${selectedPrimaryTooth}: установлена резорбция ${mappedStage}% (${RESORPTION_STAGE_DEFINITIONS[mappedStage].nameRu})`,
						"info",
						2000,
					);
				}
				return;
			}

			// Arrow Navigation across primary dental arches
			if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Tab"].includes(e.key)) {
				e.preventDefault();
				let nextTooth: number = selectedPrimaryTooth;

				if (e.key === "Tab") {
					const all: readonly number[] = ALL_PRIMARY_TEETH;
					const firstTooth = all[0] ?? selectedPrimaryTooth;
					const lastTooth = all[all.length - 1] ?? firstTooth;
					const idx = all.indexOf(selectedPrimaryTooth);
					if (e.shiftKey) {
						nextTooth = idx > 0 ? (all[idx - 1] ?? firstTooth) : lastTooth;
					} else {
						nextTooth = idx >= 0 && idx < all.length - 1 ? (all[idx + 1] ?? firstTooth) : firstTooth;
					}
				} else if (e.key === "ArrowLeft") {
					const upperList: readonly number[] = UPPER_PRIMARY_TEETH;
					const isUpper = upperList.includes(selectedPrimaryTooth);
					const arch = isUpper ? UPPER_PRIMARY_TEETH : LOWER_PRIMARY_TEETH;
					const archList: readonly number[] = arch;
					const idx = archList.indexOf(selectedPrimaryTooth);
					const prevTooth = idx > 0 ? arch[idx - 1] : undefined;
					if (prevTooth !== undefined) nextTooth = prevTooth;
				} else if (e.key === "ArrowRight") {
					const upperList: readonly number[] = UPPER_PRIMARY_TEETH;
					const isUpper = upperList.includes(selectedPrimaryTooth);
					const arch = isUpper ? UPPER_PRIMARY_TEETH : LOWER_PRIMARY_TEETH;
					const archList: readonly number[] = arch;
					const idx = archList.indexOf(selectedPrimaryTooth);
					const rightTooth = idx >= 0 && idx < arch.length - 1 ? arch[idx + 1] : undefined;
					if (rightTooth !== undefined) nextTooth = rightTooth;
				} else if (e.key === "ArrowDown") {
					const upperList: readonly number[] = UPPER_PRIMARY_TEETH;
					const idx = upperList.indexOf(selectedPrimaryTooth);
					const lowerTooth = idx >= 0 ? LOWER_PRIMARY_TEETH[idx] : undefined;
					if (lowerTooth !== undefined) {
						nextTooth = lowerTooth;
					}
				} else if (e.key === "ArrowUp") {
					const lowerList: readonly number[] = LOWER_PRIMARY_TEETH;
					const idx = lowerList.indexOf(selectedPrimaryTooth);
					const upperTooth = idx >= 0 ? UPPER_PRIMARY_TEETH[idx] : undefined;
					if (upperTooth !== undefined) {
						nextTooth = upperTooth;
					}
				}

				setSelectedPrimaryTooth(nextTooth);
			}
		};

		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [
		isOpen,
		activeTab,
		selectedPrimaryTooth,
		selectedResorptionStage,
		selectedAge,
		timelineAnalysis,
		onApplyAgeArch,
		onUpdateToothResorption,
		onClose,
	]);

	return {
		activeTab,
		setActiveTab,
		franklRating,
		setFranklRating,
		isParentMemoModalOpen,
		setIsParentMemoModalOpen,
		selectedAge,
		setSelectedAge,
		timelineAnalysis,
		hasFirstPermanentMolars,
		upperRow,
		lowerRow,
		cariogramInput,
		setCariogramInput,
		cariogramResult,
		pediatricIndices,
		pediatricIndicesError,
		retryPediatricIndices,
		selectedPrimaryTooth,
		setSelectedPrimaryTooth,
		selectedResorptionStage,
		setSelectedResorptionStage,
		handleInsertCariogramToClinicalNote,
		handleInsertCariogramToMedicalCard,
		handleApplyPrimaryNorm,
		handleApplyFirstMolarNorm,
		handleApplyEarlyMixedNorm,
		handleApplyPermanentNorm,
		handleApplyProcedurePreset,
	};
}
