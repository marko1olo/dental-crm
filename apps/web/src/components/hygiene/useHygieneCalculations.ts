/**
 * @dental/web/components/hygiene/useHygieneCalculations.ts
 *
 * Клинический хук расчета стоматологических индексов:
 * - OHI-S Грина-Вермиллиона
 * - Федорова-Володкиной (дети)
 * - PMA Парма (гингивит)
 * - Silness-Löe (налет)
 */

import { useState, useMemo, useCallback } from "react";
import {
	calculateFedorovVolodkinaScore,
	calculateOhiSScore,
	calculatePmaScore,
} from "@dental/shared";
import {
	createIdealOhiSTeethScores,
	type OhiSLevel,
} from "./hygieneCatalogData";
import {
	SILNESS_LOE_TEETH,
	type SilnessSurface,
} from "./HygieneSilnessLoeTab";
import {
	FEDOROV_TEETH,
	PMA_INDEX_TEETH,
} from "./HygienePediatricAndPmaTabs";

export type OhisScoresMap = Record<number, { debris?: number | undefined; calculus?: number | undefined }>;
export type SilnessScoresMap = Record<number, Partial<Record<SilnessSurface, number>>>;

export interface OhisComputedResult {
	readonly id: OhiSLevel | "unmeasured";
	readonly score: number | null;
	readonly debris: number | null;
	readonly calculus: number | null;
	readonly label: string;
	readonly statusDescription: string;
	readonly colorHex: string;
	readonly badgeClass: string;
	readonly ratingText: string;
	readonly isMeasured: boolean;
}

export function useHygieneCalculations() {
	// День 1 (8bi / ROT-034): все 4 индекса стартуют как «не измерено»; норму ставят только явные кнопки handleSetIdeal*
	const [ohisTeeth, setOhisTeeth] = useState<OhisScoresMap>({});
	const ohisResult = useMemo<OhisComputedResult>(() => {
		const measuredEntries = Object.entries(ohisTeeth).filter(
			([, v]) =>
				(typeof v?.debris === "number" && Number.isFinite(v.debris)) ||
				(typeof v?.calculus === "number" && Number.isFinite(v.calculus)),
		);
		if (measuredEntries.length === 0) {
			return {
				id: "unmeasured",
				score: null,
				debris: null,
				calculus: null,
				label: "Не измерено",
				statusDescription: "Оцените налёт и камень на индексных зубах или нажмите «Идеальная гигиена».",
				colorHex: "var(--muted)",
				badgeClass: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
				ratingText: "OHI-S: не измерено",
				isMeasured: false,
			};
		}
		const mapped: Record<number, { debrisScore?: number | undefined; calculusScore?: number | undefined }> = {};
		for (const [k, v] of measuredEntries) {
			mapped[Number(k)] = {
				...(typeof v.debris === "number" ? { debrisScore: v.debris } : {}),
				...(typeof v.calculus === "number" ? { calculusScore: v.calculus } : {}),
			};
		}
		const res = calculateOhiSScore(mapped);
		const score = res.totalScore;
		let id: OhiSLevel = "ideal";
		let label = "Идеальная (0.0)";
		let statusDescription = "Зубной налёт и камень отсутствуют, десна интактна.";
		let colorHex = "var(--primary)";
		let badgeClass = "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]";
		if (score === 0) {
			id = "ideal";
			label = "Идеальная (0.0)";
		} else if (score <= 1.2) {
			id = "fair";
			label = `Хорошая (${score.toFixed(1)})`;
			statusDescription = "Незначительный мягкий налёт, наддесневой камень минимален.";
			colorHex = "var(--info-fg)";
			badgeClass = "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-fg)]/30";
		} else if (score <= 3.0) {
			id = "poor";
			label = `Удовлетворительная (${score.toFixed(1)})`;
			statusDescription = "Умеренный зубной налёт до 1/2 коронки, наддесневой зубной камень.";
			colorHex = "var(--warn-fg)";
			badgeClass = "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]";
		} else {
			id = "severe";
			label = `Неудовлетворительная (${score.toFixed(1)})`;
			statusDescription = "Обильный зубной налёт, массивный над- и поддесневой камень.";
			colorHex = "var(--bad-fg)";
			badgeClass = "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]";
		}
		return {
			id,
			score,
			debris: res.debrisScore,
			calculus: res.calculusScore,
			label,
			statusDescription,
			colorHex,
			badgeClass,
			ratingText: `OHI-S: ${score.toFixed(1)} (${label})`,
			isMeasured: true,
		};
	}, [ohisTeeth]);

	// Федорова-Володкиной (6 нижних фронтальных зубов 43..33)
	const [fedorovScores, setFedorovScores] = useState<Record<number, number>>({});
	const fedorovResult = useMemo(() => {
		const assessments = FEDOROV_TEETH.flatMap((t) => {
			const val = fedorovScores[t];
			return typeof val === "number" && Number.isFinite(val)
				? [{ toothNumber: t, fedorovScore: val }]
				: [];
		});
		if (assessments.length === 0) {
			return {
				score: null as number | null,
				ratingText: "Не измерено",
				evaluation: "unmeasured" as const,
				isOptimal: false,
				isMeasured: false,
			};
		}
		return { ...calculateFedorovVolodkinaScore(assessments), isMeasured: true };
	}, [fedorovScores]);

	// РМА Парма (6 зубов)
	const [pmaScores, setPmaScores] = useState<Record<number, number>>({});
	const pmaResult = useMemo(() => {
		const assessments = PMA_INDEX_TEETH.flatMap((t) => {
			const val = pmaScores[t];
			return typeof val === "number" && Number.isFinite(val)
				? [{ toothNumber: t, pmaScore: val }]
				: [];
		});
		if (assessments.length === 0) {
			return {
				pmaPercent: null as number | null,
				totalPoints: 0,
				maxPossiblePoints: 0,
				assessedTeethCount: 0,
				severity: "unmeasured" as const,
				ratingText: "Не измерено",
				isHealthy: false,
				isMeasured: false,
			};
		}
		return { ...calculatePmaScore(assessments), isMeasured: true };
	}, [pmaScores]);

	// Silness-Löe (6 ключевых зубов, 4 поверхности)
	const [silnessScores, setSilnessScores] = useState<SilnessScoresMap>({});
	const silnessResult = useMemo(() => {
		let totalScore = 0;
		let count = 0;
		for (const t of SILNESS_LOE_TEETH) {
			const s = silnessScores[t];
			if (!s) continue;
			const surfaceValues = ([s.vestibular, s.oral, s.mesial, s.distal] as const).filter(
				(v): v is number => typeof v === "number" && Number.isFinite(v),
			);
			if (surfaceValues.length > 0) {
				const toothAvg = surfaceValues.reduce((acc, v) => acc + v, 0) / surfaceValues.length;
				totalScore += toothAvg;
				count++;
			}
		}
		if (count === 0) {
			return {
				score: null as number | null,
				ratingText: "Не измерено",
				evaluation: "unmeasured" as const,
				badgeClass: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
				isOptimal: false,
				isMeasured: false,
			};
		}
		const avg = Math.round((totalScore / count) * 10) / 10;
		let evaluation: "excellent" | "good" | "moderate" | "poor" = "excellent";
		let ratingText = "Отличная гигиена (налет отсутствует)";
		let badgeClass = "bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/30";

		if (avg === 0) {
			evaluation = "excellent";
			ratingText = "Отличная гигиена (налет отсутствует)";
		} else if (avg <= 0.9) {
			evaluation = "good";
			ratingText = "Хорошая гигиена (тонкая пленка)";
			badgeClass = "bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)]";
		} else if (avg <= 1.9) {
			evaluation = "moderate";
			ratingText = "Удовлетворительная (умеренный налет)";
			badgeClass = "bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]";
		} else {
			evaluation = "poor";
			ratingText = "Плохая гигиена (обильные отложения)";
			badgeClass = "bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]";
		}
		return { score: avg, ratingText, evaluation, badgeClass, isOptimal: avg === 0, isMeasured: true };
	}, [silnessScores]);

	const handleSetIdealOhis = useCallback(() => {
		setOhisTeeth(createIdealOhiSTeethScores());
	}, []);

	const handleSetIdealFedorov = useCallback(() => {
		setFedorovScores({ 43: 1, 42: 1, 41: 1, 31: 1, 32: 1, 33: 1 });
	}, []);

	const handleSetIdealPma = useCallback(() => {
		setPmaScores({ 16: 0, 11: 0, 26: 0, 36: 0, 31: 0, 46: 0 });
	}, []);

	const handleSetIdealSilness = useCallback(() => {
		setSilnessScores({
			16: { vestibular: 0, oral: 0, mesial: 0, distal: 0 },
			12: { vestibular: 0, oral: 0, mesial: 0, distal: 0 },
			24: { vestibular: 0, oral: 0, mesial: 0, distal: 0 },
			36: { vestibular: 0, oral: 0, mesial: 0, distal: 0 },
			32: { vestibular: 0, oral: 0, mesial: 0, distal: 0 },
			44: { vestibular: 0, oral: 0, mesial: 0, distal: 0 },
		});
	}, []);

	return {
		ohisTeeth,
		setOhisTeeth,
		ohisResult,
		handleSetIdealOhis,
		fedorovScores,
		setFedorovScores,
		fedorovResult,
		handleSetIdealFedorov,
		pmaScores,
		setPmaScores,
		pmaResult,
		handleSetIdealPma,
		silnessScores,
		setSilnessScores,
		silnessResult,
		handleSetIdealSilness,
	};
}
