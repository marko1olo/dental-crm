/**
 * CbctInitialScoutPanel.tsx — Стартовый разбор КЛКТ 3D, пакетная ОПТГ (4–6 слоёв)
 * и фоновая нарезка поперечных срезов (4/6/9/12/16) без отрыва от работы врача.
 *
 * Первичные бейджи и предупреждения проверки строятся строго из типизированных словарей
 * (TS enum), чтобы свободный текст слабой модели никогда не попадал в основные статусы.
 * При недоступности сервера нарезки не подставляются выдуманные D2/мм — показываются
 * только реально измеренные поля среза либо честная ошибка с кнопкой «Повторить».
 */

import { generateUuidV7 } from "@dental/shared";
import {
	cbctOneShotScoutVerdictSchema,
	implantSlicerProposalSchema,
	type BackgroundSlicerSliceCount,
	type BackgroundSlicerSliceItem,
	type BackgroundSlicerStepMm,
	type CbctOneShotScoutVerdictV1,
	type CbctVlmSanityFlag,
	type ImplantSlicerProposalV1,
	type ScoutDetectedTooth,
} from "@dental/shared/radiology";
import { AlertCircle, AlertTriangle, CheckCircle2, Layers, Loader2, ScanSearch } from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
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

export const OPG_BATCH_RESPONSE_SCHEMA = z.object({
	degradedFallback: z.boolean().optional(),
	degradedReasonRu: z.string().nullable().optional(),
	frameCount: z.number().int().positive().optional(),
	detectedTeeth: z.array(z.custom<ScoutDetectedTooth>()).optional(),
	edentulousZonesRu: z.array(z.string()).optional(),
	clinicalSummaryRu: z.string().optional(),
	sanityFlags: z.array(z.string()).optional(),
	needsDoctorReview: z.boolean().optional(),
	requiresDoctor3dMeasurement: z.boolean().optional(),
	sanityNotesRu: z.array(z.string()).optional(),
});

export const SLICER_PROPOSAL_RESPONSE_SCHEMA = z.object({
	degradedFallback: z.boolean().optional(),
	degradedReasonRu: z.string().nullable().optional(),
	proposal: implantSlicerProposalSchema.nullable(),
});

export const SANITY_FLAG_BADGE_RU: Readonly<Record<CbctVlmSanityFlag, string>> = {
	CONTRADICTION_NEEDS_REVIEW: "Есть противоречие — проверьте вручную",
	LR_INVERSION_DETECTED: "Возможна путаница сторон — сверьте с 3D",
	ECHO_BANNER_MISMATCH: "Сторона в заголовке не совпала с координатами",
	QUADRANT_COUNT_MISMATCH: "Счёт зубов не сходится",
	COORD_SCALE_UNIT_FLOAT: "Координаты требуют проверки",
	COORD_SCALE_MIXED_INVALID: "Координаты требуют проверки",
	COORD_OUT_OF_RANGE: "Координаты требуют проверки",
	INVALID_FDI_CODE: "Некорректный номер зуба отсеян",
};

const UNKNOWN_SANITY_FLAG_BADGE_RU = "Есть замечания — проверьте разметку вручную";

export const TOOTH_PRESENCE_BADGE_RU: Readonly<Record<ScoutDetectedTooth["presenceStatus"], string>> = {
	present: "Определяется",
	missing: "Отсутствует",
	impacted: "Ретинирован",
	implant: "Имплантат",
	root_remnant: "Корень",
};

const TOPOLOGY_LABELS_RU: Readonly<Record<string, string>> = {
	full_both_jaws: "Обе челюсти",
	hemi_jaw_left: "Левая половина",
	hemi_jaw_right: "Правая половина",
	maxilla_only: "Верхняя челюсть",
	mandible_only: "Нижняя челюсть",
};

const SLICE_COUNTS: readonly BackgroundSlicerSliceCount[] = [4, 6, 9, 12, 16];
const SLICE_STEPS: readonly BackgroundSlicerStepMm[] = [1, 1.5, 2];

type FailedScoutAction = "scout" | "opg" | "slicer" | null;

export interface OpgBatchDisplayState {
	readonly frameCount: number;
	readonly degradedFallback: boolean;
	readonly degradedReasonRu: string | null;
	readonly detectedTeeth: readonly ScoutDetectedTooth[];
	readonly sanityFlags: readonly string[];
	readonly sanityBadges: readonly string[];
	readonly needsDoctorReview: boolean;
	readonly requiresDoctor3dMeasurement: boolean;
	readonly sanityNotesRu: readonly string[];
	readonly secondarySummaryRu: string | null;
}

export interface LocalSlicerMeasurementState {
	readonly toothFdi: number;
	readonly sliceCount: BackgroundSlicerSliceCount;
	readonly stepMm: BackgroundSlicerStepMm;
	readonly ridgeWidthW4Mm: number | null;
	readonly availableHeightMm: number | null;
}

export type BackgroundSlicerOutcome =
	| {
			readonly kind: "server_proposal";
			readonly proposal: ImplantSlicerProposalV1;
			readonly statusNoticeRu: string | null;
			readonly errorNoticeRu: null;
	  }
	| {
			readonly kind: "local_only";
			readonly localMeasurement: LocalSlicerMeasurementState | null;
			readonly statusNoticeRu: null;
			readonly errorNoticeRu: string;
	  };

export function formatSliceCountRu(count: number): string {
	const abs = Math.abs(Math.trunc(count));
	const mod100 = abs % 100;
	const mod10 = abs % 10;
	if (mod10 === 1 && mod100 !== 11) return `${abs} срез`;
	if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${abs} среза`;
	return `${abs} срезов`;
}

function isKnownSanityFlag(flag: string): flag is CbctVlmSanityFlag {
	return Object.prototype.hasOwnProperty.call(SANITY_FLAG_BADGE_RU, flag);
}

export function resolveSanityFlagBadges(flags: readonly string[] | undefined): string[] {
	if (!flags || flags.length === 0) return [];
	const uniqueLabels = new Set<string>();
	for (const rawFlag of flags) {
		const trimmed = rawFlag.trim();
		if (!trimmed) continue;
		const label = isKnownSanityFlag(trimmed)
			? SANITY_FLAG_BADGE_RU[trimmed]
			: UNKNOWN_SANITY_FLAG_BADGE_RU;
		uniqueLabels.add(label);
	}
	return Array.from(uniqueLabels);
}

export function buildToothChipTitle(
	tooth: Pick<ScoutDetectedTooth, "fdiCode" | "presenceStatus">,
): string {
	const statusLabel = TOOTH_PRESENCE_BADGE_RU[tooth.presenceStatus] ?? "Требует проверки";
	return `Зуб #${tooth.fdiCode}: ${statusLabel} (предварительно)`;
}

export function buildOpgBatchViewState(
	rawJson: unknown,
	fallbackFrameCount: number,
): OpgBatchDisplayState | null {
	const parsed = OPG_BATCH_RESPONSE_SCHEMA.safeParse(unwrapApiEnvelope(rawJson));
	if (!parsed.success) return null;
	const data = parsed.data;
	const sanityFlags = (data.sanityFlags ?? []).filter((flag) => flag.trim().length > 0);
	const sanityBadges = resolveSanityFlagBadges(sanityFlags);
	const detectedTeeth = (data.detectedTeeth ?? []).filter(
		(t): t is ScoutDetectedTooth =>
			Boolean(t) &&
			typeof t.fdiCode === "number" &&
			Number.isFinite(t.fdiCode) &&
			t.fdiCode >= 11 &&
			t.fdiCode <= 85 &&
			typeof t.presenceStatus === "string" &&
			Object.prototype.hasOwnProperty.call(TOOTH_PRESENCE_BADGE_RU, t.presenceStatus),
	);
	const trimmedSummary = data.clinicalSummaryRu?.trim() ?? "";
	const sanityNotesRu = (data.sanityNotesRu ?? [])
		.map((note) => note.trim())
		.filter((note) => note.length > 0);

	return {
		frameCount: data.frameCount ?? fallbackFrameCount,
		degradedFallback: Boolean(data.degradedFallback),
		degradedReasonRu: data.degradedReasonRu?.trim() || null,
		detectedTeeth,
		sanityFlags,
		sanityBadges,
		needsDoctorReview: Boolean(data.needsDoctorReview) || sanityBadges.length > 0,
		requiresDoctor3dMeasurement: Boolean(data.requiresDoctor3dMeasurement),
		sanityNotesRu,
		secondarySummaryRu: trimmedSummary.length > 0 ? trimmedSummary : null,
	};
}

function readPositiveFiniteMeasurement(value: number | null | undefined): number | null {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

export function buildLocalSlicerMeasurement(params: {
	readonly toothFdi: number;
	readonly sliceCount: BackgroundSlicerSliceCount;
	readonly stepMm: BackgroundSlicerStepMm;
	readonly slices: readonly BackgroundSlicerSliceItem[];
}): LocalSlicerMeasurementState | null {
	const centerSlice = params.slices[Math.floor(params.slices.length / 2)];
	const ridgeWidthW4Mm = readPositiveFiniteMeasurement(centerSlice?.ridgeWidthW4Mm);
	const availableHeightMm = readPositiveFiniteMeasurement(centerSlice?.availableHeightMm);
	if (ridgeWidthW4Mm === null && availableHeightMm === null) {
		return null;
	}
	return {
		toothFdi: params.toothFdi,
		sliceCount: params.sliceCount,
		stepMm: params.stepMm,
		ridgeWidthW4Mm,
		availableHeightMm,
	};
}

export function resolveBackgroundSlicerOutcome(params: {
	readonly ok: boolean;
	readonly rawJson: unknown;
	readonly toothFdi: number;
	readonly sliceCount: BackgroundSlicerSliceCount;
	readonly stepMm: BackgroundSlicerStepMm;
	readonly slices: readonly BackgroundSlicerSliceItem[];
}): BackgroundSlicerOutcome {
	if (params.ok) {
		const parsed = SLICER_PROPOSAL_RESPONSE_SCHEMA.safeParse(unwrapApiEnvelope(params.rawJson));
		if (parsed.success) {
			if (parsed.data.proposal !== null) {
				return {
					kind: "server_proposal",
					proposal: parsed.data.proposal,
					statusNoticeRu:
						parsed.data.degradedFallback && parsed.data.degradedReasonRu
							? parsed.data.degradedReasonRu
							: null,
					errorNoticeRu: null,
				};
			}
			const localMeasurement = buildLocalSlicerMeasurement({
				toothFdi: params.toothFdi,
				sliceCount: params.sliceCount,
				stepMm: params.stepMm,
				slices: params.slices,
			});
			return {
				kind: "local_only",
				localMeasurement,
				statusNoticeRu: null,
				errorNoticeRu:
					parsed.data.degradedReasonRu?.trim() ||
					"Недостаточно замеров срезов для подбора имплантата. Уточните размеры и плотность кости вручную по 3D-срезам.",
			};
		}
	}

	const localMeasurement = buildLocalSlicerMeasurement({
		toothFdi: params.toothFdi,
		sliceCount: params.sliceCount,
		stepMm: params.stepMm,
		slices: params.slices,
	});
	const errorNoticeRu = !params.ok
		? localMeasurement
			? "Сервис подбора имплантата временно недоступен — показаны только локальные замеры срезов. Исследование не изменено. Нажмите «Повторить»."
			: "Сервис подбора имплантата временно недоступен. Исследование не изменено. Нажмите «Повторить»."
		: localMeasurement
			? "Не удалось прочитать ответ сервиса — показаны только локальные замеры срезов. Исследование не изменено. Нажмите «Повторить»."
			: "Не удалось прочитать ответ сервиса. Исследование не изменено. Нажмите «Повторить».";

	return {
		kind: "local_only",
		localMeasurement,
		statusNoticeRu: null,
		errorNoticeRu,
	};
}

export interface CbctSanityReviewNoticeProps {
	readonly needsDoctorReview: boolean;
	readonly sanityBadges: readonly string[];
	readonly requiresDoctor3dMeasurement: boolean;
}

export const CbctSanityReviewNotice: React.FC<CbctSanityReviewNoticeProps> = ({
	needsDoctorReview,
	sanityBadges,
	requiresDoctor3dMeasurement,
}) => {
	if (!needsDoctorReview && sanityBadges.length === 0 && !requiresDoctor3dMeasurement) {
		return null;
	}

	return (
		<div className="flex flex-col gap-1.5">
			{(needsDoctorReview || sanityBadges.length > 0) && (
				<div
					role="status"
					className="p-2 rounded-lg bg-[var(--warning-soft)] border border-[var(--warning)]/40 text-[var(--warning)] text-[11px] flex flex-col gap-1.5"
					data-testid="cbct-sanity-review-notice"
				>
					<div className="flex items-start gap-1.5 font-semibold leading-snug">
						<AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
						<span>Требуется ручная проверка разметки</span>
					</div>
					{sanityBadges.length > 0 && (
						<div className="flex flex-wrap gap-1" data-testid="cbct-sanity-flag-badges">
							{sanityBadges.map((label) => (
								<span
									key={label}
									className="px-2 py-0.5 rounded-full bg-[var(--paper)]/75 border border-[var(--warning)]/35 text-[var(--warning)] text-[10px] font-medium leading-snug"
								>
									{label}
								</span>
							))}
						</div>
					)}
				</div>
			)}

			{requiresDoctor3dMeasurement && (
				<p
					className="text-[11px] text-[var(--ink-muted)] leading-snug"
					data-testid="cbct-requires-3d-measurement-note"
				>
					Точные расстояния и углы измеряйте по 3D-срезам.
				</p>
			)}
		</div>
	);
};

export interface CbctOpgBatchSummaryCardProps {
	readonly result: OpgBatchDisplayState;
	readonly onSelectTooth?: ((fdi: number) => void) | undefined;
}

export const CbctOpgBatchSummaryCard: React.FC<CbctOpgBatchSummaryCardProps> = ({
	result,
	onSelectTooth,
}) => {
	return (
		<div
			className="flex flex-col gap-2 p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[11px]"
			data-testid="cbct-opg-batch-results"
		>
			<div className="flex items-center justify-between gap-2">
				<span className="font-semibold text-[var(--ink)] flex items-center gap-1">
					<Layers className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
					<span>Панорамная серия · {formatSliceCountRu(result.frameCount)}</span>
				</span>
				<span className="text-[10px] text-[var(--ink-muted)] shrink-0">Предварительно</span>
			</div>

			<CbctSanityReviewNotice
				needsDoctorReview={result.needsDoctorReview}
				sanityBadges={result.sanityBadges}
				requiresDoctor3dMeasurement={result.requiresDoctor3dMeasurement}
			/>

			{result.detectedTeeth.length > 0 && (
				<div className="flex flex-wrap gap-1" data-testid="cbct-opg-tooth-chips">
					{result.detectedTeeth.slice(0, 16).map((tooth) => (
						<DenteButton
							key={`${tooth.fdiCode}-${tooth.presenceStatus}`}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onSelectTooth?.(tooth.fdiCode)}
							className="h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] max-md:min-w-[44px] px-2 max-md:px-2.5 py-0.5 text-[11px] font-mono"
							title={buildToothChipTitle(tooth)}
						>
							#{tooth.fdiCode}
						</DenteButton>
					))}
				</div>
			)}

			{(result.sanityNotesRu.length > 0 || result.secondarySummaryRu !== null) && (
				<details className="rounded-md border border-[var(--line)] bg-[var(--paper)]/70 overflow-hidden">
					<summary className="px-2 py-1.5 max-md:min-h-[44px] flex items-center cursor-pointer select-none text-[11px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]">
						<span>Подробности проверки</span>
					</summary>
					<div className="px-2 py-1.5 border-t border-[var(--line)] flex flex-col gap-1 text-[11px] text-[var(--ink-muted)] leading-snug">
						{result.sanityNotesRu.map((note, idx) => (
							<div key={`${idx}-${note}`}>• {note}</div>
						))}
						{result.secondarySummaryRu !== null && (
							<p className="m-0 pt-0.5 text-[var(--ink-muted)]">
								Комментарий (предварительно): {result.secondarySummaryRu}
							</p>
						)}
					</div>
				</details>
			)}
		</div>
	);
};

export interface CbctSlicerOutcomeCardProps {
	readonly proposal: ImplantSlicerProposalV1 | null;
	readonly localMeasurement: LocalSlicerMeasurementState | null;
}

export const CbctSlicerOutcomeCard: React.FC<CbctSlicerOutcomeCardProps> = ({
	proposal,
	localMeasurement,
}) => {
	if (proposal !== null) {
		return (
			<div
				className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] flex flex-col gap-0.5"
				data-testid="cbct-bg-slicer-proposal"
			>
				<div className="font-semibold text-[var(--ink)]">
					Оценка для #{proposal.toothFdi}: Ø{proposal.recommendedDiameterMm.toFixed(1)} × {proposal.recommendedLengthMm.toFixed(1)} мм ({proposal.estimatedBoneClass})
				</div>
				<div className="text-[var(--ink-muted)] leading-tight">{proposal.clinicalRationaleRu}</div>
			</div>
		);
	}

	if (localMeasurement === null) {
		return null;
	}

	const measurementParts: string[] = [];
	if (localMeasurement.ridgeWidthW4Mm !== null) {
		measurementParts.push(`Ширина ${localMeasurement.ridgeWidthW4Mm.toFixed(1)} мм`);
	}
	if (localMeasurement.availableHeightMm !== null) {
		measurementParts.push(`Высота ${localMeasurement.availableHeightMm.toFixed(1)} мм`);
	}

	return (
		<div
			className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] flex flex-col gap-0.5"
			data-testid="cbct-bg-slicer-local-measurement"
		>
			<div className="font-semibold text-[var(--ink)]">
				Замеры среза #{localMeasurement.toothFdi} ({formatSliceCountRu(localMeasurement.sliceCount)}, шаг {localMeasurement.stepMm} мм)
			</div>
			{measurementParts.length > 0 && (
				<div className="font-mono tabular-nums text-[var(--ink)]">
					{measurementParts.join(" · ")}
				</div>
			)}
			<div className="text-[var(--ink-muted)] leading-tight">
				Плотность кости уточните по срезу.
			</div>
		</div>
	);
};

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
	const [scoutUsedServerVerdict, setScoutUsedServerVerdict] = useState(false);
	const [opgResult, setOpgResult] = useState<OpgBatchDisplayState | null>(null);
	const [slicerProposal, setSlicerProposal] = useState<ImplantSlicerProposalV1 | null>(null);
	const [localSlicerMeasurement, setLocalSlicerMeasurement] = useState<LocalSlicerMeasurementState | null>(null);
	const [statusNoticeRu, setStatusNoticeRu] = useState<string | null>(null);
	const [errorNoticeRu, setErrorNoticeRu] = useState<string | null>(null);
	const [failedAction, setFailedAction] = useState<FailedScoutAction>(null);

	const [doctorDefaults] = useState(() => loadDoctorCbctSettings());
	const [sliceCount, setSliceCount] = useState<BackgroundSlicerSliceCount>(
		() => (doctorDefaults.crossSectionCount ?? 9) as BackgroundSlicerSliceCount,
	);
	const [stepMm, setStepMm] = useState<BackgroundSlicerStepMm>(
		() => (doctorDefaults.crossSectionStepMm ?? 1.5) as BackgroundSlicerStepMm,
	);

	const abortRef = useRef<AbortController | null>(null);
	const activeScopeKey = `${patientId ?? ""}|${studyId ?? ""}|${volume?.id ?? ""}`;
	const prevScopeKeyRef = useRef<string>(activeScopeKey);

	useEffect(() => {
		if (prevScopeKeyRef.current !== activeScopeKey) {
			prevScopeKeyRef.current = activeScopeKey;
			abortRef.current?.abort();
			abortRef.current = null;
			setIsRunningScout(false);
			setIsRunningOpg(false);
			setIsRunningSlicer(false);
			setScoutVerdict(null);
			setScoutUsedServerVerdict(false);
			setOpgResult(null);
			setSlicerProposal(null);
			setLocalSlicerMeasurement(null);
			setStatusNoticeRu(null);
			setErrorNoticeRu(null);
			setFailedAction(null);
		}
	}, [activeScopeKey]);

	useEffect(() => {
		return () => {
			abortRef.current?.abort();
		};
	}, []);

	const beginRequest = useCallback((): AbortController => {
		abortRef.current?.abort();
		const controller = new AbortController();
		abortRef.current = controller;
		setIsRunningScout(false);
		setIsRunningOpg(false);
		setIsRunningSlicer(false);
		setErrorNoticeRu(null);
		setFailedAction(null);
		return controller;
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
		const controller = beginRequest();
		setIsRunningScout(true);
		setStatusNoticeRu(null);

		try {
			const built = buildCbctOneShotScoutCollage(volume, {
				...(studyId ? { studyId } : {}),
				...(patientId ? { patientId } : {}),
				...(jawType === "maxilla" && archCurve ? { existingMaxillaArch: archCurve } : {}),
				...(jawType === "mandible" && archCurve ? { existingMandibleArch: archCurve } : {}),
			});

			let verdict: CbctOneShotScoutVerdictV1 | null = null;
			let usedServer = false;
			let notice: string | null = null;
			let retryAction: FailedScoutAction = null;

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
					const rawJson: unknown = unwrapApiEnvelope(await res.json());
					const parsed = INITIAL_SCOUT_RESPONSE_SCHEMA.safeParse(rawJson);
					if (parsed.success) {
						verdict = parsed.data.verdict;
						usedServer = true;
						if (parsed.data.degradedFallback && parsed.data.degradedReasonRu) {
							notice = parsed.data.degradedReasonRu;
						}
					} else {
						notice = "Ответ сервиса оказался неполным — дуги построены локально по плотности кости.";
						retryAction = "scout";
					}
				} else {
					notice = "Сервис разбора временно недоступен — дуги построены локально по плотности кости. Данные не изменены.";
					retryAction = "scout";
				}
			} catch (err: unknown) {
				if (controller.signal.aborted) return;
				clientLogger.warn("CbctInitialScoutPanel: initial-scout fallback to local analytics", err);
				notice = "Нет связи с сервером разбора — дуги построены локально по плотности кости. Данные не изменены.";
				retryAction = "scout";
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
					clinicalSummaryRu: "Дуги построены по костным ориентирам. Проверьте положение точек вручную.",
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
			setScoutUsedServerVerdict(usedServer);
			setStatusNoticeRu(notice);
			setFailedAction(retryAction);
			onApplyArchCurve?.(jawType === "maxilla" ? guarded.maxillaArch : guarded.mandibleArch);
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			clientLogger.error("CbctInitialScoutPanel: scout build failed", err);
			setErrorNoticeRu("Не удалось разобрать исследование. Снимок остался без изменений — нажмите «Повторить».");
			setFailedAction("scout");
		} finally {
			if (abortRef.current === controller) {
				setIsRunningScout(false);
			}
		}
	}, [volume, studyId, patientId, jawType, archCurve, onApplyArchCurve, beginRequest]);

	const handleRunOpgBatch = useCallback(async () => {
		if (!volume || volume.isDisposed) return;
		const controller = beginRequest();
		setIsRunningOpg(true);
		setStatusNoticeRu(null);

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
				setOpgResult(null);
				setErrorNoticeRu(
					`Сервис анализа панорамных слоёв временно недоступен. Подготовлено: ${formatSliceCountRu(batchReq.frames.length)}. Снимок не изменён — нажмите «Повторить».`,
				);
				setFailedAction("opg");
				return;
			}
			const rawJson: unknown = unwrapApiEnvelope(await res.json());
			const viewState = buildOpgBatchViewState(rawJson, batchReq.frames.length);
			if (!viewState) {
				setOpgResult(null);
				setErrorNoticeRu(
					`Не удалось прочитать ответ анализа. Подготовлено: ${formatSliceCountRu(batchReq.frames.length)}. Снимок не изменён — нажмите «Повторить».`,
				);
				setFailedAction("opg");
				return;
			}
			setOpgResult(viewState);
			if (viewState.degradedFallback && viewState.degradedReasonRu) {
				setStatusNoticeRu(viewState.degradedReasonRu);
			}
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			clientLogger.warn("CbctInitialScoutPanel: opg batch request failed", err);
			setErrorNoticeRu("Не удалось проанализировать слои панорамы. Снимок не изменён — нажмите «Повторить».");
			setFailedAction("opg");
		} finally {
			if (abortRef.current === controller) {
				setIsRunningOpg(false);
			}
		}
	}, [volume, studyId, patientId, beginRequest]);

	const handleRunBackgroundSlicer = useCallback(async () => {
		if (!volume || volume.isDisposed || !archCurve) return;
		if (parsedToothFdi === null) {
			setErrorNoticeRu("Выберите зуб на срезе, чтобы нарезать поперечные срезы.");
			setFailedAction(null);
			return;
		}
		const controller = beginRequest();
		setIsRunningSlicer(true);
		setStatusNoticeRu(null);
		setSlicerProposal(null);
		setLocalSlicerMeasurement(null);

		try {
			let slicerReq: Awaited<ReturnType<typeof runOffscreenBackgroundVoxelSlicer>>;
			try {
				slicerReq = await runOffscreenBackgroundVoxelSlicer({
					volume,
					archCurve,
					toothFdi: parsedToothFdi,
					sliceCount,
					stepMm,
					...(studyId ? { studyId } : {}),
					signal: controller.signal,
				});
			} catch (slicerErr: unknown) {
				if (controller.signal.aborted) return;
				clientLogger.warn("CbctInitialScoutPanel: background slicer failed", slicerErr);
				setSlicerProposal(null);
				setLocalSlicerMeasurement(null);
				setErrorNoticeRu("Не удалось нарезать поперечные срезы. Снимок не изменён — нажмите «Повторить».");
				setFailedAction("slicer");
				return;
			}

			try {
				const res = await fetch("/api/imaging/cbct/background-slicer-propose", {
					method: "POST",
					signal: controller.signal,
					headers: getDenteAuthHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify(slicerReq),
				});

				const rawJson: unknown = res.ok ? unwrapApiEnvelope(await res.json()) : null;
				const outcome = resolveBackgroundSlicerOutcome({
					ok: res.ok,
					rawJson,
					toothFdi: parsedToothFdi,
					sliceCount,
					stepMm,
					slices: slicerReq.slices,
				});

				if (outcome.kind === "server_proposal") {
					setSlicerProposal(outcome.proposal);
					setLocalSlicerMeasurement(null);
					if (outcome.statusNoticeRu) setStatusNoticeRu(outcome.statusNoticeRu);
				} else {
					setSlicerProposal(null);
					setLocalSlicerMeasurement(outcome.localMeasurement);
					setErrorNoticeRu(outcome.errorNoticeRu);
					setFailedAction("slicer");
				}
			} catch (netErr: unknown) {
				if (controller.signal.aborted) return;
				clientLogger.warn("CbctInitialScoutPanel: slicer proposal request failed", netErr);
				const outcome = resolveBackgroundSlicerOutcome({
					ok: false,
					rawJson: null,
					toothFdi: parsedToothFdi,
					sliceCount,
					stepMm,
					slices: slicerReq.slices,
				});
				setSlicerProposal(null);
				setLocalSlicerMeasurement(outcome.kind === "local_only" ? outcome.localMeasurement : null);
				setErrorNoticeRu(outcome.errorNoticeRu ?? "Сервис подбора имплантата временно недоступен. Нажмите «Повторить».");
				setFailedAction("slicer");
			}
		} finally {
			if (abortRef.current === controller) {
				setIsRunningSlicer(false);
			}
		}
	}, [volume, archCurve, parsedToothFdi, sliceCount, stepMm, studyId, beginRequest]);

	const handleRetryFailedAction = useCallback(() => {
		if (failedAction === "scout") void handleRunInitialScout();
		else if (failedAction === "opg") void handleRunOpgBatch();
		else if (failedAction === "slicer") void handleRunBackgroundSlicer();
	}, [failedAction, handleRunInitialScout, handleRunOpgBatch, handleRunBackgroundSlicer]);

	const isEdentulousAny = Boolean(scoutVerdict?.isEdentulousMaxilla || scoutVerdict?.isEdentulousMandible);
	const canRetry =
		failedAction !== null &&
		Boolean(volume) &&
		(failedAction !== "slicer" || (Boolean(archCurve) && parsedToothFdi !== null));

	return (
		<div
			className="flex flex-col gap-2.5 p-2.5 bg-[var(--paper)] rounded-xl border border-[var(--line)] text-xs"
			data-testid="cbct-initial-scout-panel"
		>
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-1.5 min-w-0">
					<ScanSearch className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<span className="font-semibold text-[var(--ink)]">Первичный разбор КЛКТ</span>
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
						: "bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] text-[var(--primary-text)] border border-[var(--primary)]/45"
				}`}
				data-testid="cbct-run-initial-scout-btn"
				leftIcon={
					isRunningScout
						? <Loader2 className="w-4 h-4 animate-spin shrink-0" />
						: <ScanSearch className="w-4 h-4 shrink-0" />
				}
			>
				<span>{isRunningScout ? "Разбираем исследование" : "Запустить первичный разбор"}</span>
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
							: <Layers className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
					}
				>
					<span>{isRunningOpg ? "Проверяем слои панорамы" : "Панорамный скан (4–6 слоёв)"}</span>
				</DenteButton>
			</div>

			{errorNoticeRu && (
				<div
					role="alert"
					className="p-2 rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/35 text-[var(--danger)] text-[11px] flex flex-col gap-1.5"
					data-testid="cbct-scout-error-notice"
				>
					<div className="flex items-start gap-1.5">
						<AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
						<span>{errorNoticeRu}</span>
					</div>
					{canRetry && (
						<div className="flex justify-end">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={handleRetryFailedAction}
								className="h-8 max-md:h-11 px-2.5 text-xs"
								data-testid="cbct-scout-retry-btn"
							>
								<span>Повторить</span>
							</DenteButton>
						</div>
					)}
				</div>
			)}

			{statusNoticeRu && (
				<div
					className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)] text-[11px] leading-tight flex flex-col gap-1.5"
					data-testid="cbct-scout-status-notice"
				>
					<span>{statusNoticeRu}</span>
					{!errorNoticeRu && canRetry && (
						<div className="flex justify-end">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={handleRetryFailedAction}
								className="h-7 max-md:h-11 px-2 text-[11px] text-[var(--primary-text)]"
								data-testid="cbct-scout-retry-btn"
							>
								<span>Повторить</span>
							</DenteButton>
						</div>
					)}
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

					{scoutUsedServerVerdict ? (
						<details className="rounded-md border border-[var(--line)] bg-[var(--paper)]/70 overflow-hidden">
							<summary className="px-2 py-1.5 max-md:min-h-[44px] flex items-center cursor-pointer select-none text-[11px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]">
								<span>Комментарий (предварительно)</span>
							</summary>
							<p className="m-0 px-2 py-1.5 border-t border-[var(--line)] text-[11px] text-[var(--ink-muted)] leading-snug">
								{scoutVerdict.clinicalSummaryRu}
							</p>
						</details>
					) : (
						<p className="text-[11px] text-[var(--ink-muted)] leading-snug">
							{scoutVerdict.clinicalSummaryRu}
						</p>
					)}

					{scoutVerdict.teeth.length > 0 && (
						<div className="flex flex-wrap gap-1" data-testid="cbct-scout-tooth-chips">
							{scoutVerdict.teeth.slice(0, 16).map((tooth) => (
								<DenteButton
									key={tooth.fdiCode}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => onSelectTooth?.(tooth.fdiCode)}
									className="h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] max-md:min-w-[44px] px-2 max-md:px-2.5 py-0.5 text-[11px] font-mono"
									title={buildToothChipTitle(tooth)}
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

			{opgResult && (
				<CbctOpgBatchSummaryCard result={opgResult} onSelectTooth={onSelectTooth} />
			)}

			{/* Фоновая нарезка поперечных срезов (4/6/9/12/16) */}
			<div className="flex flex-col gap-1.5 pt-2 border-t border-[var(--line)]">
				<div className="flex items-center justify-between text-[11px]">
					<span className="font-semibold text-[var(--ink)]">
						{parsedToothFdi !== null ? `Нарезка гребня (#${parsedToothFdi})` : "Нарезка гребня"}
					</span>
					<span className="font-mono text-[10px] text-[var(--ink-muted)]">
						{formatSliceCountRu(sliceCount)} · {stepMm} мм
					</span>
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
								className={`px-2 py-1 h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] max-md:min-w-[44px] rounded text-xs font-mono ${
									sliceCount === cnt
										? "bg-[var(--paper)] text-[var(--primary-text)] font-semibold border border-[var(--primary)]/40 shadow-xs"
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
								className={`px-2 py-1 h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] rounded text-xs font-mono whitespace-nowrap ${
									stepMm === st
										? "bg-[var(--paper)] text-[var(--primary-text)] font-semibold border border-[var(--primary)]/40 shadow-xs"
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
							? "Готовим срезы"
							: parsedToothFdi !== null
								? `Нарезать ${formatSliceCountRu(sliceCount)} для #${parsedToothFdi}`
								: `Нарезать ${formatSliceCountRu(sliceCount)}`}
					</span>
				</DenteButton>

				<CbctSlicerOutcomeCard
					proposal={slicerProposal}
					localMeasurement={localSlicerMeasurement}
				/>
			</div>
		</div>
	);
};
