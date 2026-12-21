/**
 * CephQualityAndWhatIfPanel.tsx — Compact cephalometric QA alerts (0px when clean)
 * and collapsible shift simulation panel (Secondary/Ghost only, zero dev-jargon).
 */

import React, { useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, RotateCcw } from "lucide-react";
import type { LandmarkKey, LandmarkMap } from "../../orthodontics/cephalometricMath";
import type { CephContourLandmarkAssessment } from "./cephContourAutoAlign";
import { DenteButton } from "../../ui";
import {
	computeCephWhatIfShift,
	computeEastmanAnalysis,
	computeJarabakRatio,
	computeKimIndicators,
	computeSlavicekLowerFaceRatio,
	evaluateCephLandmarkDoubts,
	isValidCephScale,
	type CephMetricDelta,
	type KimExtractionZone,
	type KimIndicatorsResult,
} from "./cephQualityAndWhatIf";

export interface CephQualityAndWhatIfPanelProps {
	readonly landmarks: LandmarkMap;
	readonly scaleMmPerPixel?: number | undefined;
	readonly imageWidth?: number | undefined;
	readonly imageHeight?: number | undefined;
	readonly contourAssessments?: Readonly<Partial<Record<LandmarkKey, CephContourLandmarkAssessment>>> | null | undefined;
	readonly contourDraftNoticeRu?: string | null | undefined;
}

function formatMetricDelta(label: string, unit: string, metric: CephMetricDelta): string {
	if (metric.before === null || metric.after === null) return `${label}: —`;
	const deltaSign = metric.delta !== null && metric.delta > 0 ? "+" : "";
	const deltaText = metric.delta !== null && metric.delta !== 0 ? ` (${deltaSign}${metric.delta}${unit})` : "";
	return `${label}: ${metric.before}${unit} → ${metric.after}${unit}${deltaText}`;
}

function formatKimExtractionZoneRu(zone: KimExtractionZone): string {
	if (zone === "extraction") return "Ориентир в пользу удаления (< 149°)";
	if (zone === "borderline") return "Пограничный диапазон (149–155,9°)";
	return "Ориентир без удаления (> 155,9°)";
}

function getKimEiUnavailableHintRu(hasValidScale: boolean, kim: KimIndicatorsResult): string {
	if (!hasValidScale) return "Укажите масштаб снимка в мм/пикс.";
	if (kim.interincisalDeg === null) return "Отметьте ориентиры резцов U1 и L1.";
	return "Отметьте точки Prn, Pog', Ls и Li.";
}

export function CephQualityAndWhatIfPanel({
	landmarks,
	scaleMmPerPixel,
	imageWidth = 0,
	imageHeight = 0,
	contourAssessments = null,
	contourDraftNoticeRu = null,
}: CephQualityAndWhatIfPanelProps) {
	const [shiftAMm, setShiftAMm] = useState(0);
	const [shiftMandibleMm, setShiftMandibleMm] = useState(0);
	const [shiftU1Mm, setShiftU1Mm] = useState(0);
	const [shiftL1Mm, setShiftL1Mm] = useState(0);

	const doubts = useMemo(() => {
		const qa = evaluateCephLandmarkDoubts(
			landmarks,
			imageWidth,
			imageHeight,
			scaleMmPerPixel !== undefined ? { scaleMmPerPixel } : undefined,
		);
		if (!contourAssessments) return qa;
		const seen = new Set(qa.map((item) => `${item.key}:${item.code}`));
		const merged: Array<{ readonly key: string; readonly code: string; readonly messageRu: string }> = [...qa];
		for (const assessment of Object.values(contourAssessments)) {
			if (!assessment || !assessment.doubt) continue;
			for (let idx = 0; idx < assessment.doubtCodes.length; idx++) {
				const code = assessment.doubtCodes[idx] ?? "low_contour_contrast";
				const dedupKey = `${assessment.key}:${code}`;
				if (seen.has(dedupKey)) continue;
				seen.add(dedupKey);
				const reason =
					assessment.doubtReasonsRu[idx] ??
					"Низкий контраст контура рядом с точкой — проверьте положение вручную.";
				merged.push({
					key: assessment.key,
					code,
					messageRu: `${assessment.key}: ${reason}`,
				});
			}
		}
		return merged;
	}, [landmarks, imageWidth, imageHeight, scaleMmPerPixel, contourAssessments]);

	const hasAnyShift =
		shiftAMm !== 0 || shiftMandibleMm !== 0 || shiftU1Mm !== 0 || shiftL1Mm !== 0;

	const prediction = useMemo(
		() =>
			computeCephWhatIfShift(
				landmarks,
				{
					...(shiftAMm !== 0 ? { A: { dxMm: shiftAMm } } : {}),
					...(shiftMandibleMm !== 0
						? { B: { dxMm: shiftMandibleMm }, Pog: { dxMm: shiftMandibleMm } }
						: {}),
					...(shiftU1Mm !== 0 ? { U1t: { dxMm: shiftU1Mm } } : {}),
					...(shiftL1Mm !== 0 ? { L1t: { dxMm: shiftL1Mm } } : {}),
				},
				scaleMmPerPixel,
			),
		[landmarks, shiftAMm, shiftMandibleMm, shiftU1Mm, shiftL1Mm, scaleMmPerPixel],
	);

	const jarabak = useMemo(() => computeJarabakRatio(landmarks), [landmarks]);
	const slavicek = useMemo(() => computeSlavicekLowerFaceRatio(landmarks), [landmarks]);
	const eastman = useMemo(() => computeEastmanAnalysis(landmarks), [landmarks]);
	const hasValidScale = isValidCephScale(scaleMmPerPixel);
	const kimScale = hasValidScale ? scaleMmPerPixel : 0;
	const kim = useMemo(() => computeKimIndicators(landmarks, kimScale), [landmarks, kimScale]);

	const handleResetShifts = () => {
		setShiftAMm(0);
		setShiftMandibleMm(0);
		setShiftU1Mm(0);
		setShiftL1Mm(0);
	};

	const renderStepRow = (
		label: string,
		value: number,
		onChange: (next: number) => void,
		testIdPrefix: string,
	) => (
		<div className="flex items-center justify-between gap-2 text-xs">
			<span className="text-[var(--ink-muted)] truncate">{label}</span>
			<div className="flex items-center gap-1 shrink-0">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onChange(Math.max(-10, value - 1))}
					className="h-7 min-h-[28px] max-md:min-h-[44px] px-2 text-xs"
					data-testid={`${testIdPrefix}-minus`}
					aria-label={`Сместить ${label} назад на 1 мм`}
				>
					−1
				</DenteButton>
				<span
					className="w-12 text-center font-mono font-semibold text-[var(--ink)] tabular-nums"
					data-testid={`${testIdPrefix}-value`}
				>
					{value > 0 ? `+${value}` : `${value}`} мм
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onChange(Math.min(10, value + 1))}
					className="h-7 min-h-[28px] max-md:min-h-[44px] px-2 text-xs"
					data-testid={`${testIdPrefix}-plus`}
					aria-label={`Сместить ${label} вперёд на 1 мм`}
				>
					+1
				</DenteButton>
			</div>
		</div>
	);

	return (
		<div className="mb-4 flex flex-col gap-2.5" data-testid="ceph-qa-and-shift-panel">
			{contourDraftNoticeRu && (
				<div
					className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink-muted)]"
					role="status"
					data-testid="ceph-contour-draft-notice"
				>
					{contourDraftNoticeRu}
				</div>
			)}
			{doubts.length > 0 && (
				<div
					className="rounded-xl border border-[var(--warning-line)] bg-[var(--warning-soft)] p-3 flex flex-col gap-1.5"
					role="status"
					data-testid="ceph-landmark-doubts-banner"
				>
					<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--warning-ink)]">
						<AlertTriangle className="w-4 h-4 shrink-0 text-current" />
						<span>Сомнительная точка ({doubts.length})</span>
					</div>
					<ul className="m-0 pl-4 space-y-0.5 text-xs text-[var(--ink)]">
						{doubts.slice(0, 5).map((doubt, idx) => (
							<li key={`${doubt.key}-${doubt.code}-${idx}`} className="break-words">
								{doubt.messageRu}
							</li>
						))}
					</ul>
					{doubts.length > 5 && (
						<div className="text-[11px] text-[var(--ink-muted)]">
							И ещё замечаний: {doubts.length - 5}. Проверьте расстановку ориентиров на снимке.
						</div>
					)}
				</div>
			)}

			{(jarabak || slavicek || eastman.mmpaDeg !== null || kim.combinationFactorDeg !== null) && (
				<div
					className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 grid grid-cols-2 gap-2 text-xs"
					data-testid="ceph-extra-indices-card"
				>
					{jarabak && (
						<div className="min-w-0">
							<div className="text-[11px] text-[var(--ink-muted)]">Индекс Ярабака</div>
							<div className="font-mono font-semibold text-[var(--ink)] tabular-nums">
								{jarabak.ratioPercent}% (62–65%)
							</div>
						</div>
					)}
					{slavicek && (
						<div className="min-w-0">
							<div className="text-[11px] text-[var(--ink-muted)]">Нижний отдел (Славичек)</div>
							<div className="font-mono font-semibold text-[var(--ink)] tabular-nums">
								{slavicek.ratioPercent}% (53–57%)
							</div>
						</div>
					)}
					{eastman.mmpaDeg !== null && (
						<div className="min-w-0">
							<div className="text-[11px] text-[var(--ink-muted)]">Межбазисный угол (Eastman)</div>
							<div className="font-mono font-semibold text-[var(--ink)] tabular-nums">
								{eastman.mmpaDeg}° (27°±4°)
							</div>
						</div>
					)}
					{kim.combinationFactorDeg !== null && (
						<div className="min-w-0">
							<div className="text-[11px] text-[var(--ink-muted)]">Индекс Кима (CF)</div>
							<div className="font-mono font-semibold text-[var(--ink)] tabular-nums">
								{kim.combinationFactorDeg}° (ODI {kim.odiDeg ?? "—"} / APDI {kim.apdiDeg ?? "—"})
							</div>
						</div>
					)}
					{kim.combinationFactorDeg !== null && (
						<div className="min-w-0 col-span-2" data-testid="ceph-kim-extraction-index">
							<div className="text-[11px] text-[var(--ink-muted)]">Индекс удаления Кима (EI)</div>
							<div
								className="font-mono font-semibold text-[var(--ink)] tabular-nums"
								data-testid="ceph-kim-ei-value"
							>
								{kim.extractionIndexAvailable && kim.extractionIndexDeg !== null
									? `${kim.extractionIndexDeg}° (155,9 ± 6,9°)`
									: "—"}
							</div>
							<div className="text-[11px] text-[var(--ink-muted)]">
								{kim.extractionIndexAvailable && kim.extractionIndexZone !== null
									? formatKimExtractionZoneRu(kim.extractionIndexZone)
									: getKimEiUnavailableHintRu(hasValidScale, kim)}
							</div>
						</div>
					)}
				</div>
			)}

			<details
				className="group rounded-xl border border-[var(--line)] bg-[var(--paper)] overflow-hidden"
				data-testid="ceph-shift-simulation-accordion"
			>
				<summary className="flex items-center justify-between px-3 py-2 max-md:min-h-[44px] cursor-pointer select-none bg-[var(--paper-soft)]/70 hover:bg-[var(--paper-soft)] text-xs font-medium text-[var(--ink)] list-none">
					<span>Моделирование сдвига{hasAnyShift ? " (активно)" : ""}</span>
					<ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] group-open:rotate-180 transition-transform shrink-0" />
				</summary>
				<div className="p-3 border-t border-[var(--line)] flex flex-col gap-2">
					{renderStepRow("Точка A (ВЧ)", shiftAMm, setShiftAMm, "ceph-shift-a")}
					{renderStepRow("НЧ (B и Pog)", shiftMandibleMm, setShiftMandibleMm, "ceph-shift-mandible")}
					{renderStepRow("Верхний резец", shiftU1Mm, setShiftU1Mm, "ceph-shift-u1")}
					{renderStepRow("Нижний резец", shiftL1Mm, setShiftL1Mm, "ceph-shift-l1")}

					<div
						className="mt-1 pt-2 border-t border-[var(--line)] grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px] font-mono text-[var(--ink)] tabular-nums"
						data-testid="ceph-shift-results"
					>
						<span>{formatMetricDelta("SNA", "°", prediction.sna)}</span>
						<span>{formatMetricDelta("SNB", "°", prediction.snb)}</span>
						<span>{formatMetricDelta("ANB", "°", prediction.anb)}</span>
						<span>{formatMetricDelta("U1-L1", "°", prediction.interincisalAngle)}</span>
						<span>{formatMetricDelta("Ярабак", "%", prediction.jarabakPercent)}</span>
						<span>{formatMetricDelta("Славичек", "%", prediction.slavicekPercent)}</span>
					</div>

					<div className="flex items-center justify-end pt-1">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleResetShifts}
							className="h-8 px-2.5 text-xs"
							data-testid="ceph-shift-reset-btn"
							leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0 text-current" />}
						>
							<span>Сбросить сдвиг</span>
						</DenteButton>
					</div>
				</div>
			</details>
		</div>
	);
}
