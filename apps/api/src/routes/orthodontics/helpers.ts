import { and, eq } from "drizzle-orm";
import { resolveValidIanaTimeZone, shiftCalendarDay, todayDateKeyInTimeZone } from "@dental/shared";
import type { TenantDb } from "../../db/rls.js";
import { visits } from "../../db/schema.js";
import { treatmentPlans } from "../../db/schema/clinical/treatmentPlansSchema.js";
import type { OrthodonticProgressRecord } from "./types.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const orthoHelpersLog = createApiLogger("orthodonticsHelpers");

/**
 * Парсит ортодонтические данные из профиля пациента.
 * DEF-ORTHO-09: Запрещена автоматическая подстановка 36/24 элайнеров, 14 дней или шага 1.
 * Если у пациента нет активного ортодонтического лечения, возвращает null.
 * Контракт `timeZone`: вызывающий код обязан передавать реальную `clinicTimezone` организации;
 * при отсутствии значения `resolveValidIanaTimeZone(undefined)` использует `DEFAULT_CLINIC_TIMEZONE`.
 */
export function parseOrthoData(
	raw: unknown,
	timeZone?: string | null,
): OrthodonticProgressRecord | null {
	if (!raw) return null;

	const parsed: Record<string, unknown> = {};
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!trimmed || trimmed === "null" || trimmed === "{}" || trimmed === '""') {
			return null;
		}
		try {
			const rawJson: unknown = JSON.parse(trimmed);
			if (!rawJson || typeof rawJson !== "object" || Array.isArray(rawJson)) {
				return null;
			}
			for (const [k, v] of Object.entries(rawJson)) {
				parsed[k] = v;
			}
		} catch (err: unknown) {
			orthoHelpersLog.warn(
				{ err: safeLogError(err) },
				"Failed to parse orthodontic progress JSON",
			);
			return null;
		}
	} else if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
		for (const [k, v] of Object.entries(raw)) {
			parsed[k] = v;
		}
	} else {
		return null;
	}

	const currentAlignerNum = Number(parsed.currentAligner ?? parsed.current);
	const totalAlignersNum = Number(parsed.totalAligners ?? parsed.total);
	const currentStage = Number(parsed.currentStage ?? parsed.stage);

	const hasAlignerSignals =
		(Number.isFinite(currentAlignerNum) && currentAlignerNum > 0) ||
		(Number.isFinite(totalAlignersNum) && totalAlignersNum > 0) ||
		String(parsed.applianceCategory || "").includes("aligner") ||
		String(parsed.lastActionSummary || "").includes("элайнер") ||
		String(parsed.lastActionSummary || "").includes("кап");

	const hasOrthoSignals =
		hasAlignerSignals ||
		(Number.isFinite(currentStage) && currentStage > 0) ||
		Boolean(parsed.archwire) ||
		Boolean(parsed.upperArchwire) ||
		Boolean(parsed.lowerArchwire) ||
		Boolean(parsed.elastics) ||
		Boolean(parsed.stageTitle) ||
		Boolean(parsed.lastActionSummary) ||
		Boolean(parsed.angleClass) ||
		Boolean(parsed.verticalBite) ||
		Boolean(parsed.skeletalClass);

	if (!hasOrthoSignals) {
		return null;
	}

	const wearDaysNum = Number(parsed.wearDaysPerAligner);
	const rawStartDate = parsed.startDate ?? parsed.start;
	const resolvedStartDate =
		typeof rawStartDate === "string" && rawStartDate.trim().length > 0
			? rawStartDate.trim()
			: todayDateKeyInTimeZone(resolveValidIanaTimeZone(timeZone));

	return {
		applianceId: parsed.applianceId ? String(parsed.applianceId) : undefined,
		applianceName: parsed.applianceName ? String(parsed.applianceName) : undefined,
		applianceCategory: (parsed.applianceCategory === "brackets" || parsed.applianceCategory === "aligners" || parsed.applianceCategory === "plate")
			? parsed.applianceCategory
			: undefined,
		selectedElasticId: parsed.selectedElasticId !== undefined && parsed.selectedElasticId !== null
			? String(parsed.selectedElasticId)
			: (parsed.selectedElasticId === null ? null : undefined),
		selectedActionIds: Array.isArray(parsed.selectedActionIds)
			? parsed.selectedActionIds.map(String)
			: undefined,
		currentAligner:
			Number.isFinite(currentAlignerNum) && currentAlignerNum > 0 ? currentAlignerNum : undefined,
		totalAligners:
			Number.isFinite(totalAlignersNum) && totalAlignersNum > 0 ? totalAlignersNum : undefined,
		startDate: resolvedStartDate,
		currentStage: Number.isFinite(currentStage) && currentStage > 0 ? currentStage : 1,
		stageTitle: parsed.stageTitle ? String(parsed.stageTitle) : "Диагностика и начало нивелирования",
		archwire: parsed.archwire ? String(parsed.archwire) : undefined,
		upperArchwire: parsed.upperArchwire ? String(parsed.upperArchwire) : undefined,
		lowerArchwire: parsed.lowerArchwire ? String(parsed.lowerArchwire) : undefined,
		elastics: parsed.elastics ? String(parsed.elastics) : undefined,
		lastActionDate: parsed.lastActionDate ? String(parsed.lastActionDate) : undefined,
		lastActionSummary: parsed.lastActionSummary ? String(parsed.lastActionSummary) : undefined,
		lastSoapSummary: parsed.lastSoapSummary ? String(parsed.lastSoapSummary) : undefined,
		wearDaysPerAligner:
			Number.isFinite(wearDaysNum) && wearDaysNum > 0 ? wearDaysNum : undefined,
		nextVisitRecommendedDate: parsed.nextVisitRecommendedDate ? String(parsed.nextVisitRecommendedDate) : undefined,
		angleClass: parsed.angleClass ? String(parsed.angleClass) : undefined,
		verticalBite: parsed.verticalBite ? String(parsed.verticalBite) : undefined,
		overjetMm: typeof parsed.overjetMm === "number" && Number.isFinite(parsed.overjetMm) ? parsed.overjetMm : undefined,
		overbitePercent: typeof parsed.overbitePercent === "number" && Number.isFinite(parsed.overbitePercent) ? parsed.overbitePercent : undefined,
		anbAngle: typeof parsed.anbAngle === "number" && Number.isFinite(parsed.anbAngle) ? parsed.anbAngle : undefined,
		skeletalClass: parsed.skeletalClass ? String(parsed.skeletalClass) : undefined,
		treatmentPlanId: parsed.treatmentPlanId ? String(parsed.treatmentPlanId) : undefined,
	};
}

export const extractOrthoRecord = parseOrthoData;

export function createInitialOrthoRecord(params?: {
	applianceCategory?: "brackets" | "aligners" | "plate" | undefined;
	totalAligners?: number | undefined;
	wearDaysPerAligner?: number | undefined;
	timeZone?: string | null | undefined;
}): OrthodonticProgressRecord {
	const totalAligners =
		typeof params?.totalAligners === "number" && Number.isFinite(params.totalAligners) && params.totalAligners > 0
			? params.totalAligners
			: undefined;
	const wearDaysPerAligner =
		typeof params?.wearDaysPerAligner === "number" && Number.isFinite(params.wearDaysPerAligner) && params.wearDaysPerAligner > 0
			? params.wearDaysPerAligner
			: undefined;
	return {
		currentAligner: undefined,
		totalAligners,
		startDate: todayDateKeyInTimeZone(resolveValidIanaTimeZone(params?.timeZone)),
		currentStage: 1,
		stageTitle: "Диагностика и начало нивелирования",
		wearDaysPerAligner,
	};
}

export function calculateNextDate(daysToAdd: number, timeZone?: string | null): string {
	return shiftCalendarDay(todayDateKeyInTimeZone(resolveValidIanaTimeZone(timeZone)), daysToAdd);
}

/**
 * Verifies optional visitId / treatmentPlanId links belong to both the tenant
 * organization and the target patient (404 anti-enumeration, prevents cross-patient linkage).
 */
export async function assertOrthoLinksBelongToPatient(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
	links: { visitId?: string | null | undefined; treatmentPlanId?: string | null | undefined },
): Promise<{ ok: true } | { ok: false; error: "VisitNotFound" | "TreatmentPlanNotFound"; message: string }> {
	if (links.visitId) {
		const [visit] = await tx
			.select({ id: visits.id })
			.from(visits)
			.where(
				and(
					eq(visits.id, links.visitId),
					eq(visits.organizationId, organizationId),
					eq(visits.patientId, patientId),
				),
			)
			.limit(1);
		if (!visit) {
			return {
				ok: false,
				error: "VisitNotFound",
				message: "Визит не найден у этого пациента",
			};
		}
	}
	if (links.treatmentPlanId) {
		const [plan] = await tx
			.select({ id: treatmentPlans.id })
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.id, links.treatmentPlanId),
					eq(treatmentPlans.organizationId, organizationId),
					eq(treatmentPlans.patientId, patientId),
				),
			)
			.limit(1);
		if (!plan) {
			return {
				ok: false,
				error: "TreatmentPlanNotFound",
				message: "План лечения не найден у этого пациента",
			};
		}
	}
	return { ok: true };
}
