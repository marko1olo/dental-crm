/**
 * cbctInitialScoutHelpers.ts — Схемы ответов, типизированные словари статусов
 * и чистые функции разбора для панели первичного разбора КЛКТ.
 *
 * Первичные бейджи и предупреждения проверки строятся строго из типизированных словарей
 * (TS enum), чтобы свободный текст слабой модели никогда не попадал в основные статусы.
 */

import {
	cbctOneShotScoutVerdictSchema,
	implantSlicerProposalSchema,
	type BackgroundSlicerSliceCount,
	type BackgroundSlicerSliceItem,
	type BackgroundSlicerStepMm,
	type CbctVlmSanityFlag,
	type ImplantSlicerProposalV1,
	type ScoutDetectedTooth,
} from "@dental/shared/radiology";
import { z } from "zod";
import { unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";

export const INITIAL_SCOUT_RESPONSE_SCHEMA = z.object({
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

export const TOPOLOGY_LABELS_RU: Readonly<Record<string, string>> = {
	full_both_jaws: "Обе челюсти",
	hemi_jaw_left: "Левая половина",
	hemi_jaw_right: "Правая половина",
	maxilla_only: "Верхняя челюсть",
	mandible_only: "Нижняя челюсть",
};

export const SLICE_COUNTS: readonly BackgroundSlicerSliceCount[] = [4, 6, 9, 12, 16];
export const SLICE_STEPS: readonly BackgroundSlicerStepMm[] = [1, 1.5, 2];

export type FailedScoutAction = "scout" | "opg" | "slicer" | null;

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
