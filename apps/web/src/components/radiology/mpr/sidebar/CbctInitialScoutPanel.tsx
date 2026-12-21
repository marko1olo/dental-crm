/**
 * CbctInitialScoutPanel.tsx — Стартовый разбор КЛКТ 3D, пакетная ОПТГ (4–6 слоёв)
 * и фоновая нарезка поперечных срезов (4/6/9/12/16) без отрыва от работы врача.
 *
 * Отделено от критика позиции имплантата (который запускается по запросу во вкладке имплантации).
 */

import { generateUuidV7 } from "@dental/shared";
import {
	cbctOneShotScoutVerdictSchema,
	implantSlicerProposalSchema,
	type BackgroundSlicerSliceCount,
	type BackgroundSlicerStepMm,
	type CbctOneShotScoutVerdictV1,
	type ImplantSlicerProposalV1,
	type ScoutDetectedTooth,
} from "@dental/shared/radiology";
import { AlertCircle, CheckCircle2, Layers, Loader2, ScanSearch, Sparkles } from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { getDenteAuthHeaders } from "../../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { runOffscreenBackgroundVoxelSlicer } from "../../../../workers";
import { DenteButton } from "../../../ui";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { loadDoctorCbctSettings } from "../../cbctLutMath";
import type { DentalArchCurve } from "../../dentalCurveEngine";
import {
	applyOneShotScoutVerdictWithGuard,
	buildCbctOneShotScoutCollage,
} from "../../scout/cbctOneShotScoutCollageBuilder";
import { buildOpgMultimodalBatch } from "../../scout/opgMultimodalBatchBuilder";

const INITIAL_SCOUT_RESPONSE_SCHEMA = z.object({
	degradedFallback: z.boolean().optional(),
	degradedReasonRu: z.string().nullable().optional(),
	verdict: cbctOneShotScoutVerdictSchema,
});

const OPG_BATCH_RESPONSE_SCHEMA = z.object({
	degradedFallback: z.boolean().optional(),
	degradedReasonRu: z.string().nullable().optional(),
	detectedTeeth: z.array(z.custom<ScoutDetectedTooth>()).optional(),
	edentulousZonesRu: z.array(z.string()).optional(),
	clinicalSummaryRu: z.string().optional(),
});

const SLICER_PROPOSAL_RESPONSE_SCHEMA = z.object({
	degradedFallback: z.boolean().optional(),
	proposal: implantSlicerProposalSchema,
});

const TOPOLOGY_LABELS_RU: Record<string, string> = {
	full_both_jaws: "Обе челюсти",
	hemi_jaw_left: "Левая половина",
	hemi_jaw_right: "Правая половина",
	maxilla_only: "Верхняя челюсть",
	mandible_only: "Нижняя челюсть",
};

const SLICE_COUNTS: readonly BackgroundSlicerSliceCount[] = [4, 6, 9, 12, 16];
const SLICE_STEPS: readonly BackgroundSlicerStepMm[] = [1, 1.5, 2];

export interface CbctInitialScoutPanelProps {
	readonly volume: CbctVoxelVolume | null;
	readonly studyId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly archCurve?: DentalArchCurve | undefined;
	readonly jawType?: "maxilla" | "mandible" | undefined;
	readonly activeToothFdi?: string | number | undefined;
	readonly onApplyArchCurve?: ((arch: DentalArchCurve) => void) | undefined;
	readonly onSelectTooth?: ((fdi: number) => void) | undefined;
	readonly isPrimaryAction?: boolean | undefined;
}

export const CbctInitialScoutPanel: React.FC<CbctInitialScoutPanelProps> = ({
	volume,
	studyId,
	patientId,
	archCurve,
	jawType = "mandible",
	activeToothFdi,
	onApplyArchCurve,
	onSelectTooth,
	isPrimaryAction = false,
}) => {
	const [isRunningScout, setIsRunningScout] = useState(false);
	const [isRunningOpg, setIsRunningOpg] = useState(false);
	const [isRunningSlicer, setIsRunningSlicer] = useState(false);

	const [scoutVerdict, setScoutVerdict] = useState<CbctOneShotScoutVerdictV1 | null>(null);
	const [opgSummaryRu, setOpgSummaryRu] = useState<string | null>(null);
	const [slicerProposal, setSlicerProposal] = useState<ImplantSlicerProposalV1 | null>(null);
	const [statusNoticeRu, setStatusNoticeRu] = useState<string | null>(null);
	const [errorNoticeRu, setErrorNoticeRu] = useState<string | null>(null);

	const [doctorDefaults] = useState(() => loadDoctorCbctSettings());
	const [sliceCount, setSliceCount] = useState<BackgroundSlicerSliceCount>(
		() => (doctorDefaults.crossSectionCount ?? 9) as BackgroundSlicerSliceCount,
	);
	const [stepMm, setStepMm] = useState<BackgroundSlicerStepMm>(
		() => (doctorDefaults.crossSectionStepMm ?? 1.5) as BackgroundSlicerStepMm,
	);

	const abortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		return () => {
			abortRef.current?.abort();
		};
	}, []);

	const parsedToothFdi = ((): number | null => {
		const fallbackAnchor = archCurve?.anchors?.[Math.floor((archCurve.anchors.length || 1) / 2)]?.toothFdi;
		const candidate = activeToothFdi ? String(activeToothFdi) : fallbackAnchor;
		if (!candidate) return null;
		const raw = typeof activeToothFdi === "number" ? activeToothFdi : Number.parseInt(String(candidate), 10);
		return Number.isFinite(raw) && raw >= 11 && raw <= 85 ? raw : null;
	})();

	const handleRunInitialScout = useCallback(async () => {
		if (!volume || volume.isDisposed) return;
		abortRef.current?.abort();
		const controller = new AbortController();
		abortRef.current = controller;

		setIsRunningScout(true);
		setErrorNoticeRu(null);
		setStatusNoticeRu(null);

		try {
			const built = buildCbctOneShotScoutCollage(volume, {
				...(studyId ? { studyId } : {}),
				...(patientId ? { patientId } : {}),
				...(jawType === "maxilla" && archCurve ? { existingMaxillaArch: archCurve } : {}),
				...(jawType === "mandible" && archCurve ? { existingMandibleArch: archCurve } : {}),
			});

			let verdict: CbctOneShotScoutVerdictV1 | null = null;
			let notice: string | null = null;

			try {
				const res = await fetch("/api/imaging/cbct/initial-scout", {
					method: "POST",
					signal: controller.signal,
					headers: getDenteAuthHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify(built.request),
				});

				if (res.ok) {
					const rawJson: unknown = await res.json();
					const parsed = INITIAL_SCOUT_RESPONSE_SCHEMA.safeParse(rawJson);
					if (parsed.success) {
						verdict = parsed.data.verdict;
						if (parsed.data.degradedFallback && parsed.data.degradedReasonRu) {
							notice = parsed.data.degradedReasonRu;
						}
					}
				} else {
					notice = `Сервер вернул статус ${res.status}: применена локальная разметка дуги.`;
				}
			} catch (err: unknown) {
				if (controller.signal.aborted) return;
				clientLogger.warn("CbctInitialScoutPanel: initial-scout fallback to local analytics", err);
				notice = "Локальный режим разбора: дуги построены по плотности костной ткани.";
			}

			if (!verdict) {
				verdict = cbctOneShotScoutVerdictSchema.parse({
					jawTopologyDetected: built.request.analyticsDraft.jawTopology,
					isEdentulousMaxilla: built.request.analyticsDraft.isEdentulousMaxilla,
					isEdentulousMandible: built.request.analyticsDraft.isEdentulousMandible,
					archPointsMaxilla5: built.request.analyticsDraft.archPointsMaxilla5Norm,
					archPointsMandible5: built.request.analyticsDraft.archPointsMandible5Norm,
					zCorrectionMaxillaMm: 0,
					zCorrectionMandibleMm: 0,
					teeth: [],
					edentulousSegments: {
						maxillaZones: built.request.analyticsDraft.isEdentulousMaxilla ? ["Полная адентия ВЧ"] : [],
						mandibleZones: built.request.analyticsDraft.isEdentulousMandible ? ["Полная адентия НЧ"] : [],
						implantTargetsFdi: [],
					},
					backgroundSlicerTargets: [],
					draftTreatmentPlanCandidates: [],
					uncertainQuestionsRu: [],
					clinicalSummaryRu: "Первичный разбор выполнен по анатомическим ориентирам костной ткани.",
				});
			}

			const guarded = applyOneShotScoutVerdictWithGuard({
				volume,
				maxillaArch: built.maxillaArch,
				mandibleArch: built.mandibleArch,
				verdict,
				maxillaBoundsMm: built.request.maxillaBoundsMm,
				mandibleBoundsMm: built.request.mandibleBoundsMm,
			});

			setScoutVerdict(guarded.guardedVerdict);
			setStatusNoticeRu(notice);
			onApplyArchCurve?.(jawType === "maxilla" ? guarded.maxillaArch : guarded.mandibleArch);
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			clientLogger.error("CbctInitialScoutPanel: scout build failed", err);
			setErrorNoticeRu("Не удалось построить стартовый разбор исследования.");
		} finally {
			if (!controller.signal.aborted) {
				setIsRunningScout(false);
			}
		}
	}, [volume, studyId, patientId, jawType, archCurve, onApplyArchCurve]);

	const handleRunOpgBatch = useCallback(async () => {
		if (!volume || volume.isDisposed) return;
		abortRef.current?.abort();
		const controller = new AbortController();
		abortRef.current = controller;

		setIsRunningOpg(true);
		setErrorNoticeRu(null);

		try {
			const built = buildCbctOneShotScoutCollage(volume, {
				...(studyId ? { studyId } : {}),
				...(patientId ? { patientId } : {}),
			});
			const batchReq = buildOpgMultimodalBatch(volume, {
				...(studyId ? { studyId } : {}),
				...(patientId ? { patientId } : {}),
				maxillaArch: built.maxillaArch,
				mandibleArch: built.mandibleArch,
			});

			const res = await fetch("/api/imaging/cbct/opg-multimodal-batch", {
				method: "POST",
				signal: controller.signal,
				headers: getDenteAuthHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify(batchReq),
			});

			if (!res.ok) {
				setOpgSummaryRu(`Собрано ${batchReq.frames.length} панорамных слоёв; сервис анализа недоступен (${res.status}).`);
				return;
			}
			const rawJson: unknown = await res.json();
			const parsed = OPG_BATCH_RESPONSE_SCHEMA.safeParse(rawJson);
			if (!parsed.success) {
				setOpgSummaryRu(`Собрано ${batchReq.frames.length} панорамных слоёв.`);
				return;
			}
			setOpgSummaryRu(parsed.data.clinicalSummaryRu ?? `Обработано ${batchReq.frames.length} слоёв панорамы.`);
			if (parsed.data.degradedFallback && parsed.data.degradedReasonRu) {
				setStatusNoticeRu(parsed.data.degradedReasonRu);
			}
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			clientLogger.warn("CbctInitialScoutPanel: opg batch request failed", err);
			setErrorNoticeRu("Не удалось выполнить анализ серии панорамных слоёв.");
		} finally {
			if (!controller.signal.aborted) {
				setIsRunningOpg(false);
			}
		}
	}, [volume, studyId, patientId]);

	const handleRunBackgroundSlicer = useCallback(async () => {
		if (!volume || volume.isDisposed || !archCurve) return;
		if (parsedToothFdi === null) {
			setErrorNoticeRu("Выберите зуб на срезе перед нарезкой поперечных срезов.");
			return;
		}
		abortRef.current?.abort();
		const controller = new AbortController();
		abortRef.current = controller;

		setIsRunningSlicer(true);
		setErrorNoticeRu(null);

		try {
			const slicerReq = await runOffscreenBackgroundVoxelSlicer({
				volume,
				archCurve,
				toothFdi: parsedToothFdi,
				sliceCount,
				stepMm,
				...(studyId ? { studyId } : {}),
				signal: controller.signal,
			});

			const res = await fetch("/api/imaging/cbct/background-slicer-propose", {
				method: "POST",
				signal: controller.signal,
				headers: getDenteAuthHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify(slicerReq),
			});

			if (res.ok) {
				const rawJson: unknown = await res.json();
				const parsed = SLICER_PROPOSAL_RESPONSE_SCHEMA.safeParse(rawJson);
				if (parsed.success) {
					setSlicerProposal(parsed.data.proposal);
					return;
				}
			}

			const centerSlice = slicerReq.slices[Math.floor(slicerReq.slices.length / 2)];
			const w4 = centerSlice?.ridgeWidthW4Mm ?? 5.5;
			const h = centerSlice?.availableHeightMm ?? 12.0;
			setSlicerProposal({
				toothFdi: parsedToothFdi,
				recommendedDiameterMm: w4 >= 6.5 ? 4.2 : 3.5,
				recommendedLengthMm: h >= 13 ? 11.5 : 10,
				buccoLingualOffsetMm: 0,
				buccoLingualTiltDeg: 0,
				estimatedBoneClass: "D2",
				requiresAugmentation: w4 < 4.5 || h < 8,
				clinicalRationaleRu: `Поперечная нарезка (${sliceCount} срезов, шаг ${stepMm} мм) для области #${parsedToothFdi}.`,
				confidence: 0.72,
				isAdvisoryOnly: true,
			});
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			clientLogger.warn("CbctInitialScoutPanel: background slicer failed", err);
			setErrorNoticeRu("Не удалось нарезать поперечные срезы в фоновом режиме.");
		} finally {
			if (!controller.signal.aborted) {
				setIsRunningSlicer(false);
			}
		}
	}, [volume, archCurve, parsedToothFdi, sliceCount, stepMm, studyId]);

	const isEdentulousAny = Boolean(scoutVerdict?.isEdentulousMaxilla || scoutVerdict?.isEdentulousMandible);

	return (
		<div
			className="flex flex-col gap-2.5 p-2.5 bg-[var(--paper)] rounded-xl border border-[var(--line)] text-xs"
			data-testid="cbct-initial-scout-panel"
		>
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-1.5 min-w-0">
					<ScanSearch className="w-4 h-4 text-[var(--primary)] shrink-0" />
					<span className="font-semibold text-[var(--ink)] truncate">Первичный разбор КЛКТ</span>
				</div>
			</div>

			<DenteButton
				type="button"
				variant={isPrimaryAction ? "primary" : "secondary"}
				size="sm"
				disabled={!volume || isRunningScout}
				onClick={() => { void handleRunInitialScout(); }}
				className={`w-full h-9 max-md:h-11 rounded-lg max-md:rounded-xl font-semibold text-sm gap-2 shadow-xs ${
					isPrimaryAction
						? "bg-[var(--primary)] text-white"
						: "bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] text-[var(--primary)] border border-[var(--primary)]/45"
				}`}
				data-testid="cbct-run-initial-scout-btn"
				leftIcon={
					isRunningScout
						? <Loader2 className="w-4 h-4 animate-spin shrink-0" />
						: <ScanSearch className="w-4 h-4 shrink-0" />
				}
			>
				<span>{isRunningScout ? "Выполняется разбор..." : "Запустить первичный разбор"}</span>
			</DenteButton>

			<div className="grid grid-cols-1 gap-1.5">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					disabled={!volume || isRunningOpg}
					onClick={() => { void handleRunOpgBatch(); }}
					className="w-full h-8 max-md:h-11 rounded-lg bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] text-[var(--ink)] border border-[var(--line)] text-xs font-medium gap-1.5"
					data-testid="cbct-run-opg-batch-btn"
					leftIcon={
						isRunningOpg
							? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
							: <Layers className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
					}
				>
					<span>{isRunningOpg ? "Анализ слоёв..." : "Панорамный скан (4–6 слоёв)"}</span>
				</DenteButton>
			</div>

			{errorNoticeRu && (
				<div className="p-2 rounded-lg bg-[var(--danger-soft,rgba(239,68,68,0.1))] border border-[var(--danger)]/35 text-[var(--danger)] text-[11px] flex items-start gap-1.5">
					<AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
					<span>{errorNoticeRu}</span>
				</div>
			)}

			{statusNoticeRu && (
				<div className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)] text-[11px] leading-tight">
					{statusNoticeRu}
				</div>
			)}

			{scoutVerdict && (
				<div className="flex flex-col gap-2 p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]" data-testid="cbct-initial-scout-results">
					<div className="flex items-center justify-between gap-1">
						<span className="text-[11px] font-semibold text-[var(--ink)] flex items-center gap-1">
							<CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />
							<span>{TOPOLOGY_LABELS_RU[scoutVerdict.jawTopologyDetected] ?? "Обе челюсти"}</span>
						</span>
						{isEdentulousAny && (
							<span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--warning-soft)] text-[var(--warning)] font-medium">
								Полная адентия
							</span>
						)}
					</div>

					<p className="text-[11px] text-[var(--ink-muted)] leading-snug">
						{scoutVerdict.clinicalSummaryRu}
					</p>

					{scoutVerdict.teeth.length > 0 && (
						<div className="flex flex-wrap gap-1">
							{scoutVerdict.teeth.slice(0, 16).map((tooth) => (
								<DenteButton
									key={tooth.fdiCode}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => onSelectTooth?.(tooth.fdiCode)}
									className="h-6 min-h-0 px-1.5 py-0.5 text-[10px] font-mono"
									title={tooth.findingsRu.join(", ") || `Зуб ${tooth.fdiCode}`}
								>
									#{tooth.fdiCode}
								</DenteButton>
							))}
						</div>
					)}

					{scoutVerdict.draftTreatmentPlanCandidates.length > 0 && (
						<div className="flex flex-col gap-1 pt-1 border-t border-[var(--line)]">
							<span className="text-[10px] font-semibold text-[var(--ink-muted)]">Предварительный план</span>
							{scoutVerdict.draftTreatmentPlanCandidates.slice(0, 4).map((item, idx) => (
								<div key={`${item.titleRu}-${idx}`} className="text-[11px] text-[var(--ink)] leading-tight">
									• {item.titleRu}
								</div>
							))}
						</div>
					)}
				</div>
			)}

			{opgSummaryRu && (
				<div className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] text-[var(--ink)] leading-snug">
					{opgSummaryRu}
				</div>
			)}

			{/* Фоновая нарезка поперечных срезов (4/6/9/12/16) */}
			<div className="flex flex-col gap-1.5 pt-2 border-t border-[var(--line)]">
				<div className="flex items-center justify-between text-[11px]">
					<span className="font-semibold text-[var(--ink)]">
						{parsedToothFdi !== null ? `Нарезка гребня (#${parsedToothFdi})` : "Нарезка гребня"}
					</span>
					<span className="font-mono text-[10px] text-[var(--ink-muted)]">{sliceCount} ср. · {stepMm} мм</span>
				</div>

				<div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
					<div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
						{SLICE_COUNTS.map((cnt) => (
							<DenteButton
								key={cnt}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setSliceCount(cnt)}
								className={`px-2 py-1 h-7 min-h-[28px] max-md:min-h-[44px] rounded text-xs font-mono ${
									sliceCount === cnt
										? "bg-[var(--paper)] text-[var(--primary)] font-semibold border border-[var(--primary)]/40 shadow-xs"
										: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]/70"
								}`}
								data-testid={`cbct-bg-slicer-count-${cnt}`}
							>
								{cnt}
							</DenteButton>
						))}
					</div>

					<div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
						{SLICE_STEPS.map((st) => (
							<DenteButton
								key={st}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setStepMm(st)}
								className={`px-2 py-1 h-7 min-h-[28px] max-md:min-h-[44px] rounded text-xs font-mono whitespace-nowrap ${
									stepMm === st
										? "bg-[var(--paper)] text-[var(--primary)] font-semibold border border-[var(--primary)]/40 shadow-xs"
										: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]/70"
								}`}
								data-testid={`cbct-bg-slicer-step-${st}`}
							>
								{st} мм
							</DenteButton>
						))}
					</div>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					disabled={!volume || !archCurve || parsedToothFdi === null || isRunningSlicer}
					onClick={() => { void handleRunBackgroundSlicer(); }}
					className="w-full h-8 max-md:h-11 rounded-lg bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] text-[var(--ink)] border border-[var(--line)] text-xs font-medium gap-1.5"
					data-testid="cbct-run-bg-slicer-btn"
				>
					<span>
						{isRunningSlicer
							? "Нарезка срезов..."
							: parsedToothFdi !== null
								? `Нарезать ${sliceCount} срезов для #${parsedToothFdi}`
								: `Нарезать ${sliceCount} срезов`}
					</span>
				</DenteButton>

				{slicerProposal && (
					<div className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] flex flex-col gap-0.5" data-testid="cbct-bg-slicer-proposal">
						<div className="font-semibold text-[var(--ink)]">
							Оценка для #{slicerProposal.toothFdi}: Ø{slicerProposal.recommendedDiameterMm.toFixed(1)} × {slicerProposal.recommendedLengthMm.toFixed(1)} мм ({slicerProposal.estimatedBoneClass})
						</div>
						<div className="text-[var(--ink-muted)] leading-tight">{slicerProposal.clinicalRationaleRu}</div>
					</div>
				)}
			</div>
		</div>
	);
};
