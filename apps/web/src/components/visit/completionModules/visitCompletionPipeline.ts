/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DENTE Dental CRM — Visit Completion Pipeline
 * ═══════════════════════════════════════════════════════════════════════════
 * 
 * Асинхронный пайплайн пост-завершения визита (Мандаты 8e, 8k, 8n):
 * 1. Списание расходных материалов BOM по технологическим картам 804н
 * 2. Фоновое автосохранение черновика приёма
 * 3. Завершение наряда-заказа приёма (complete-work-order)
 * 4. Закрытие выполненных позиций плана лечения (complete-items)
 * 5. Фиксация вылеченных зубов в истории одонтограммы (tooth-states batch)
 * 
 * Отказоустойчивость: сбои сети или отдельных фоновых микросервисов
 * НИКОГДА не блокируют врача и не прерывают завершение приёма (Soft Mode).
 */

import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { logger } from "../../../utils/logger";
import { fetchWithHandling } from "../../../utils/networkUtils";
import { useOfflineStore } from "../../../store/offlineStore";
import {
	generateUuidV7,
	type AutoVisitBomDeductionResult,
	type Dashboard,
} from "@dental/shared";
import {
	useVisitStore,
	mapVisitUiStateToToothDataState,
	inferToothStateFromService,
} from "../../../store/visitStore";
import {
	loadStoredTeethData,
	saveStoredTeethData,
} from "../../odontogram/odontogramStorage";
import {
	createDefaultAdultTeethData,
	type ToothData,
	type ToothState,
} from "../../odontogram/chart/toothChartTypes";
import type { ClinicalVisitCompletionResult } from "../clinicalVisitWorkflow";
import { saveToothStatesBatchCanonicalApi } from "../../../services/odontogramApiClient";
import {
	createDiaryEntryApi,
	fetchVisitDiaryByVisitIdApi,
	lockDiaryEntryApi,
} from "../../../services/emrApi";
import { completeVisitWorkOrderApi } from "../../../services/visitApi";
import { fetchPatientTreatmentPlansListApi } from "../../../services/treatmentPlansApi";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export interface CompletedPlanItemReference {
	readonly id?: string | undefined;
	readonly itemId?: string | undefined;
	readonly name?: string | undefined;
	readonly title?: string | undefined;
	readonly code?: string | undefined;
	readonly toothNumber?: number | string | null | undefined;
	readonly priceRub?: number | string | undefined;
	readonly [key: string]: unknown;
}

export interface ActiveVisitCompletionContext {
	readonly id?: string | null | undefined;
	readonly status?: string | null | undefined;
	readonly revision?: number | null | undefined;
	readonly organizationId?: string | null | undefined;
	readonly transcript?: string | null | undefined;
	readonly treatmentPlanId?: string | null | undefined;
	readonly stageNumber?: number | string | null | undefined;
	readonly [key: string]: unknown;
}

export interface DashboardAppointmentContext {
	readonly id?: string | null | undefined;
	readonly treatmentPlanId?: string | null | undefined;
	readonly stageNumber?: number | string | null | undefined;
	readonly [key: string]: unknown;
}

export type DashboardCompletionContext = Partial<Dashboard> & {
	readonly activeAppointment?: DashboardAppointmentContext | null | undefined;
	readonly clinicSettings?: {
		readonly profile?: {
			readonly organizationId?: string | null | undefined;
		} | null | undefined;
	} | null | undefined;
	readonly [key: string]: unknown;
};

export interface VisitPostCompletionContext {
	effectiveVisitId: string;
	effectivePatientId: string;
	effectivePatientName: string;
	effectiveDoctorName: string;
	effectiveDiary: {
		complaint?: string | undefined;
		anamnesis: string;
		statusLocalis: string;
		diagnosisIcd10: string;
		diagnosisTooth: string;
		treatmentDescription: string;
	};
	effectiveCompletedPlan: readonly CompletedPlanItemReference[];
	targetPlanId?: string | null | undefined;
	stageNumber?: number | null | undefined;
	activeVisit?: ActiveVisitCompletionContext | null | undefined;
	dashboard?: DashboardCompletionContext | null | undefined;
	result: ClinicalVisitCompletionResult;
}

const isUuid = (id: string): boolean =>
	/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);

/**
 * 1. Списание расходных материалов BOM выполняется строго 1 раз на сервере
 * в visitCompletionEffects.ts внутри транзакции с RLS при закрытии визита (Мандаты 8e, 8v).
 */
export async function executeBomDeduction(
	_ctx: VisitPostCompletionContext,
): Promise<AutoVisitBomDeductionResult | undefined> {
	// Делегировано серверному эндпоинту завершения визита (устранение тройного списания)
	return undefined;
}

/**
 * 2. Фоновое автосохранение черновика приёма
 */
export async function executeDraftAutosave(
	ctx: VisitPostCompletionContext,
): Promise<void> {
	const targetVisitId =
		ctx.activeVisit?.id && ctx.activeVisit.id !== "no-active-visit"
			? ctx.activeVisit.id
			: isUuid(ctx.effectiveVisitId)
				? ctx.effectiveVisitId
				: null;
	if (
		!targetVisitId ||
		ctx.activeVisit?.status === "signed" ||
		ctx.activeVisit?.status === "voided"
	) {
		return;
	}

	try {
		const storeSnap = useVisitStore.getState();
		const currentForm = storeSnap.visitNoteForm;
		await fetchWithHandling(`/api/visits/${targetVisitId}/draft/autosave`, {
			method: "PUT",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({
				patientId: ctx.effectivePatientId,
				selectedSpecialty: storeSnap.selectedSpecialty || "therapist",
				transcript:
					storeSnap.transcript ||
					(ctx.activeVisit as { transcript?: string })?.transcript ||
					"",
				draft: {
					complaint:
						currentForm?.complaint ||
						ctx.effectiveDiary.complaint ||
						"Жалоб на момент осмотра активно не предъявляет",
					anamnesis:
						currentForm?.anamnesis ||
						ctx.effectiveDiary.anamnesis ||
						"Соматически здоров. Аллергоанамнез не отягощен.",
					objectiveStatus:
						currentForm?.objectiveStatus ||
						ctx.effectiveDiary.statusLocalis ||
						"Слизистая оболочка полости рта бледно-розовая, влажная.",
					diagnosis:
						currentForm?.diagnosis ||
						ctx.effectiveDiary.diagnosisIcd10 ||
						"Z01.2",
					treatmentPlan:
						currentForm?.treatmentPlan ||
						ctx.effectiveDiary.treatmentDescription ||
						"Проведен осмотр и санация полости рта.",
					warnings: [],
				},
				clientDraftId: `completion-${targetVisitId}`,
				clientSavedAt: new Date().toISOString(),
				baseRevision: ctx.activeVisit?.revision ?? null,
			}),
		}).catch((err) => {
			logger.warn("[visitCompletionPipeline] Мягкое фоновое автосохранение:", err);
		});
	} catch (err) {
		logger.warn("[visitCompletionPipeline] executeDraftAutosave failed:", err);
	}
}

/**
 * 3. Фоновое закрытие наряда приёма на бэкенде (`POST /api/visits/:visitId/complete-work-order`)
 * с отказоустойчивым резервом на канонический эндпоинт завершения визита.
 */
export async function executeWorkOrderCompletion(
	ctx: VisitPostCompletionContext,
): Promise<void> {
	if (!isUuid(ctx.effectiveVisitId)) return;
	try {
		await completeVisitWorkOrderApi(
			ctx.effectiveVisitId,
			{ status: "completed" },
			{ idempotencyKey: generateUuidV7() },
		);
		return;
	} catch (err) {
		logger.warn(
			"[visitCompletionPipeline] completeVisitWorkOrderApi failed, falling back to visit complete endpoint:",
			err,
		);
	}
	await executeVisitCompletionEndpoint(ctx);
}

export interface VisitCompletionEndpointEarnings {
	readonly doctorEarningsDeltaKopecks?: number | undefined;
	readonly doctorTodayTotalKopecks?: number | undefined;
}

export interface VisitPostCompletionPipelineResult {
	readonly materialsDeduction?: AutoVisitBomDeductionResult | undefined;
	readonly doctorEarningsDeltaKopecks?: number | undefined;
	readonly doctorTodayTotalKopecks?: number | undefined;
}

/**
 * 3.1. Сквозное завершение приёма в Fastify API / PostgreSQL 18 (/api/v1/visits/:visitId/complete)
 */
export async function executeVisitCompletionEndpoint(
	ctx: VisitPostCompletionContext,
): Promise<VisitCompletionEndpointEarnings | undefined> {
	if (!isUuid(ctx.effectiveVisitId)) return undefined;

	const payload = {
		diary: ctx.effectiveDiary,
		doctorSummary: ctx.effectiveDiary?.treatmentDescription || null,
		status: "completed",
	};

	const completionIdempotencyKey = generateUuidV7();

	const extractEarnings = async (
		res: Response,
	): Promise<VisitCompletionEndpointEarnings | undefined> => {
		try {
			const rawJson = (await res.json()) as { data?: Record<string, unknown> } & Record<string, unknown>;
			const data = rawJson?.data ?? rawJson;
			const delta =
				typeof data?.doctorEarningsDeltaKopecks === "number" &&
				Number.isFinite(data.doctorEarningsDeltaKopecks)
					? Math.round(data.doctorEarningsDeltaKopecks)
					: undefined;
			const total =
				typeof data?.doctorTodayTotalKopecks === "number" &&
				Number.isFinite(data.doctorTodayTotalKopecks)
					? Math.round(data.doctorTodayTotalKopecks)
					: undefined;
			if (delta === undefined && total === undefined) {
				return undefined;
			}
			return {
				...(delta !== undefined ? { doctorEarningsDeltaKopecks: delta } : {}),
				...(total !== undefined ? { doctorTodayTotalKopecks: total } : {}),
			};
		} catch (parseErr) {
			logger.debug("[visitCompletionPipeline] Не удалось распарсить дельту ЗП врача:", parseErr);
			return undefined;
		}
	};

	try {
		try {
			const primaryRes = await fetchWithHandling(
				`/api/v1/visits/${ctx.effectiveVisitId}/complete`,
				{
					method: "POST",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": completionIdempotencyKey,
					}),
					body: JSON.stringify(payload),
				},
			);
			return await extractEarnings(primaryRes);
		} catch (primaryErr) {
			logger.warn("[visitCompletionPipeline] Primary complete failed, trying fallback:", primaryErr);
			try {
				const fallbackRes = await fetchWithHandling(
					`/api/visits/${ctx.effectiveVisitId}/complete`,
					{
						method: "POST",
						headers: denteClinicalMutationHeaders({
							"Content-Type": "application/json",
							"Idempotency-Key": completionIdempotencyKey,
						}),
						body: JSON.stringify({
							diary: ctx.effectiveDiary,
							status: "completed",
						}),
					},
				);
				return await extractEarnings(fallbackRes);
			} catch (fallbackErr) {
				logger.warn("[visitCompletionPipeline] Fallback completion failed, enqueuing to offlineStore:", fallbackErr);
				void useOfflineStore.getState().enqueue({
					entityType: "visit",
					entityId: ctx.effectiveVisitId,
					action: "update",
					payload,
				}).catch((enqueueErr) => {
					logger.error("[visitCompletionPipeline] Failed to enqueue visit completion to offlineStore:", enqueueErr);
				});
				return undefined;
			}
		}
	} catch (err) {
		logger.warn("[visitCompletionPipeline] executeVisitCompletionEndpoint exception, enqueuing to offlineStore:", err);
		void useOfflineStore.getState().enqueue({
			entityType: "visit",
			entityId: ctx.effectiveVisitId,
			action: "update",
			payload,
		}).catch((enqueueErr) => {
			logger.error("[visitCompletionPipeline] Failed to enqueue visit completion to offlineStore:", enqueueErr);
		});
		return undefined;
	}
}

/**
 * 3.2. Блокировка и фиксация дневника приёма ПЭП (/api/diaries/:id/lock)
 * Гарантирует завершение цепочки подписания и исключает оставление дневника вечным черновиком.
 */
export async function executeDiaryLockUponVisitCompletion(
	ctx: VisitPostCompletionContext,
): Promise<void> {
	if (!isUuid(ctx.effectiveVisitId)) return;

	try {
		let targetDiaryId: string | null = null;
		let isAlreadyLocked = false;

		// 1. Поиск дневника по visitId
		const diaryLookup = await fetchVisitDiaryByVisitIdApi(ctx.effectiveVisitId).catch((err) => {
			logger.warn("[visitCompletionPipeline] Failed to lookup diary for visit:", err);
			return null;
		});

		if (diaryLookup?.id && isUuid(diaryLookup.id)) {
			targetDiaryId = diaryLookup.id;
			isAlreadyLocked = Boolean(diaryLookup.isLocked);
		}

		// 2. Если дневник еще не существует в базе, создаем его со статусом signed
		if (!targetDiaryId && isUuid(ctx.effectivePatientId)) {
			const createRes = await createDiaryEntryApi(
				{
					visitId: ctx.effectiveVisitId,
					patientId: ctx.effectivePatientId,
					complaint:
						ctx.effectiveDiary.complaint ||
						"Жалоб на момент осмотра активно не предъявляет.",
					anamnesis:
						ctx.effectiveDiary.anamnesis ||
						"Соматически здоров. Аллергоанамнез не отягощен.",
					statusLocalis: ctx.effectiveDiary.statusLocalis || "Слизистая оболочка полости рта бледно-розовая, влажная. Патологических изменений не выявлено.",
					diagnosisIcd10: ctx.effectiveDiary.diagnosisIcd10 || "Z01.2",
					diagnosisTooth: ctx.effectiveDiary.diagnosisTooth || undefined,
					treatmentDescription: ctx.effectiveDiary.treatmentDescription || "Проведен осмотр, санация / консультация.",
					status: "signed",
				},
				{ idempotencyKey: generateUuidV7() },
			).catch((err) => {
				logger.warn("[visitCompletionPipeline] Failed to create diary upon visit completion:", err);
				return null;
			});

			if (createRes && typeof createRes === "object" && "diary" in createRes) {
				const created = (createRes as { diary?: { id?: string | null; isLocked?: boolean | null } | null }).diary;
				if (created?.id && isUuid(created.id)) {
					targetDiaryId = created.id;
					isAlreadyLocked = Boolean(created.isLocked);
				}
			}
		}

		// 3. Если дневник найден и еще не заблокирован, фиксируем подпись дневника
		if (targetDiaryId && !isAlreadyLocked) {
			await lockDiaryEntryApi(
				targetDiaryId,
				{},
				{ idempotencyKey: generateUuidV7() },
			).catch((lockErr) => {
				logger.warn("[visitCompletionPipeline] Фоновая блокировка дневника ПЭП завершилась с предупреждением:", lockErr);
			});
		}

		// 4. Оповещение подсистем UI
		if (typeof window !== "undefined") {
			emitClinicEvent("diary:saved", { visitId: ctx.effectiveVisitId, patientId: ctx.effectivePatientId });
			emitClinicEvent("emk:updated", { visitId: ctx.effectiveVisitId, patientId: ctx.effectivePatientId });
		}
	} catch (diaryLockErr) {
		logger.warn("[visitCompletionPipeline] Ошибка блокировки дневника при завершении визита:", diaryLockErr);
	}
}

interface TreatmentPlanItemCandidate {
	readonly id: string;
	readonly toothNumber?: number | null | undefined;
	readonly priceId?: string | null | undefined;
	readonly code?: string | null | undefined;
	readonly name?: string | null | undefined;
	readonly title?: string | null | undefined;
	readonly isCompleted?: boolean | undefined;
	readonly status?: string | null | undefined;
}

interface TreatmentPlanRecord {
	readonly id: string;
	readonly planNumber?: string | null | undefined;
	readonly title?: string | null | undefined;
	readonly name?: string | null | undefined;
	readonly status?: string | null | undefined;
	readonly items?: readonly TreatmentPlanItemCandidate[] | undefined;
}

function parseToothNumberCandidate(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value) && value > 0) {
		return Math.trunc(value);
	}
	if (typeof value === "string" && value.trim()) {
		const parsed = Number.parseInt(value.trim(), 10);
		if (Number.isFinite(parsed) && parsed > 0) return parsed;
	}
	return null;
}

function parseTreatmentPlanItemCandidate(entry: unknown): TreatmentPlanItemCandidate | null {
	if (!isPlainRecord(entry)) return null;
	const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : "";
	const toothNumber = parseToothNumberCandidate(entry.toothNumber ?? entry.toothCode);
	const priceId = typeof entry.priceId === "string" ? entry.priceId : null;
	const code = typeof entry.code === "string"
		? entry.code
		: typeof entry.serviceCode === "string"
			? entry.serviceCode
			: null;
	const name = typeof entry.name === "string" ? entry.name : null;
	const title = typeof entry.title === "string" ? entry.title : null;
	const status = typeof entry.status === "string" ? entry.status : null;
	const isCompleted =
		typeof entry.isCompleted === "boolean"
			? entry.isCompleted
			: status?.toLowerCase() === "completed";
	if (!id && toothNumber === null && !priceId && !code && !name && !title) {
		return null;
	}
	return {
		id,
		toothNumber,
		priceId,
		code,
		name,
		title,
		isCompleted,
		status,
	};
}

function parseTreatmentPlanRecord(entry: unknown): TreatmentPlanRecord | null {
	if (!isPlainRecord(entry)) return null;
	if (typeof entry.id !== "string" || !entry.id.trim()) return null;
	const rawItems = Array.isArray(entry.items) ? entry.items : [];
	const parsedItems: TreatmentPlanItemCandidate[] = [];
	for (const rawItem of rawItems) {
		const parsed = parseTreatmentPlanItemCandidate(rawItem);
		if (parsed) parsedItems.push(parsed);
	}
	return {
		id: entry.id.trim(),
		planNumber: typeof entry.planNumber === "string" ? entry.planNumber : null,
		title: typeof entry.title === "string" ? entry.title : null,
		name: typeof entry.name === "string" ? entry.name : null,
		status: typeof entry.status === "string" ? entry.status : null,
		...(parsedItems.length > 0 ? { items: parsedItems } : {}),
	};
}

export function extractTreatmentPlansFromPayload(raw: unknown): TreatmentPlanRecord[] {
	const unwrapped = unwrapApiEnvelope(raw);
	let candidates: readonly unknown[] = [];
	if (isPlainRecord(unwrapped) && Array.isArray(unwrapped.plans)) {
		candidates = unwrapped.plans;
	} else if (Array.isArray(unwrapped)) {
		candidates = unwrapped;
	} else if (isPlainRecord(raw) && Array.isArray(raw.plans)) {
		candidates = raw.plans;
	} else if (Array.isArray(raw)) {
		candidates = raw;
	}
	const result: TreatmentPlanRecord[] = [];
	for (const candidate of candidates) {
		const parsed = parseTreatmentPlanRecord(candidate);
		if (parsed) result.push(parsed);
	}
	return result;
}

function scorePlanRelevanceForVisit(
	plan: TreatmentPlanRecord,
	planItemIds: readonly string[],
	renderedServices: readonly {
		readonly code?: string | undefined;
		readonly name?: string | undefined;
		readonly toothNumber?: number | string | null | undefined;
	}[],
): number {
	const items = plan.items ?? [];
	if (items.length === 0) return 0;

	let score = 0;
	const idSet = new Set(planItemIds.map((id) => id.toLowerCase()));
	for (const item of items) {
		if (item.id && idSet.has(item.id.toLowerCase())) {
			score += item.isCompleted ? 50 : 120;
		}
	}

	for (const srv of renderedServices) {
		const srvTooth = parseToothNumberCandidate(srv.toothNumber);
		const srvCode = (srv.code ?? "").trim().toLowerCase();
		const srvName = (srv.name ?? "").trim().toLowerCase();

		for (const item of items) {
			if (item.isCompleted) continue;
			const itemTooth = item.toothNumber ?? null;
			const itemCode = `${item.code ?? ""} ${item.priceId ?? ""}`.trim().toLowerCase();
			const itemTitle = (item.name || item.title || item.priceId || "").trim().toLowerCase();

			const toothMatches = srvTooth !== null && itemTooth !== null && srvTooth === itemTooth;
			const toothConflict = srvTooth !== null && itemTooth !== null && srvTooth !== itemTooth;
			if (toothConflict) continue;

			const codeMatches = Boolean(srvCode) && itemCode.includes(srvCode);
			const nameMatches =
				Boolean(srvName) &&
				Boolean(itemTitle) &&
				(itemTitle.includes(srvName) || srvName.includes(itemTitle));

			if (toothMatches && (codeMatches || nameMatches)) {
				score += 20;
			} else if (toothMatches) {
				score += 8;
			} else if (codeMatches || nameMatches) {
				score += 5;
			}
		}
	}

	return score;
}

/**
 * 4. Закрытие выполненных позиций плана лечения (Closed Loop)
 */
export async function executeTreatmentPlanItemCompletion(
	ctx: VisitPostCompletionContext,
): Promise<void> {
	if (!isUuid(ctx.effectivePatientId)) return;

	try {
		const explicitPlanIdFromItems = (ctx.effectiveCompletedPlan || [])
			.map((item) => {
				const candidate = item.treatmentPlanId ?? item.planId;
				return typeof candidate === "string" && isUuid(candidate) ? candidate : null;
			})
			.find((id): id is string => Boolean(id));

		let targetPlanId =
			ctx.targetPlanId ||
			ctx.activeVisit?.treatmentPlanId ||
			ctx.dashboard?.activeAppointment?.treatmentPlanId ||
			explicitPlanIdFromItems ||
			null;

		const effectiveStage =
			ctx.stageNumber !== undefined
				? ctx.stageNumber
				: ctx.activeVisit?.stageNumber ??
					ctx.dashboard?.activeAppointment?.stageNumber ??
					undefined;

		const planItemIds = (ctx.effectiveCompletedPlan || [])
			.map((x) => String(x.id || x.itemId || ""))
			.filter(Boolean);

		if (!targetPlanId || !isUuid(targetPlanId)) {
			let rawPlansPayload: unknown = null;
			try {
				rawPlansPayload = await fetchPatientTreatmentPlansListApi(
					ctx.effectivePatientId,
				);
			} catch (plansErr) {
				logger.warn(
					"[visitCompletionPipeline] Не удалось загрузить планы лечения пациента:",
					plansErr,
				);
				rawPlansPayload = null;
			}

			const planList = extractTreatmentPlansFromPayload(rawPlansPayload);

			if (planList.length > 0) {
				if (targetPlanId) {
					const targetLower = String(targetPlanId).toLowerCase();
					const matched = planList.find(
						(p) =>
							p.id === targetPlanId ||
							String(p.planNumber || "").toLowerCase() === targetLower ||
							String(p.title || p.name || "")
								.toLowerCase()
								.includes(targetLower),
					);
					if (matched?.id) targetPlanId = matched.id;
				}
				if (!targetPlanId || !isUuid(targetPlanId)) {
					const activePlans = planList.filter((p) => {
						const st = (p.status ?? "").toLowerCase();
						return st === "active" || st === "approved";
					});
					const draftPlans = planList.filter(
						(p) => (p.status ?? "").toLowerCase() === "draft",
					);
					const candidatePool =
						activePlans.length > 0
							? activePlans
							: draftPlans.length > 0
								? draftPlans
								: planList;

					let selectedPlan = candidatePool[0];
					if (candidatePool.length > 1) {
						let bestScore = -1;
						for (const candidate of candidatePool) {
							const score = scorePlanRelevanceForVisit(
								candidate,
								planItemIds,
								ctx.result.items,
							);
							if (score > bestScore) {
								bestScore = score;
								selectedPlan = candidate;
							}
						}
					}
					if (selectedPlan?.id) targetPlanId = selectedPlan.id;
				}
			}
		}

		if (targetPlanId && isUuid(targetPlanId)) {
			const completeItemsKey = generateUuidV7();
			const completeItemsEndpoint = `/api/patients/${ctx.effectivePatientId}/treatment-plans/${targetPlanId}/complete-items`;
			const completeItemsPayload = {
				visitId: isUuid(ctx.effectiveVisitId) ? ctx.effectiveVisitId : undefined,
				phase: effectiveStage ? Number(effectiveStage) : undefined,
				itemIds: planItemIds.length > 0 ? planItemIds : undefined,
				renderedServices: ctx.result.items.map((it) => ({
					code: it.code,
					name: it.name,
					toothNumber: it.toothNumber,
				})),
			};

			await fetchWithHandling(
				completeItemsEndpoint,
				{
					method: "POST",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": completeItemsKey,
					}),
					body: JSON.stringify(completeItemsPayload),
				},
			).catch((planErr) => {
				logger.warn(
					"[visitCompletionPipeline] Мягкое фоновое завершение позиций плана лечения:",
					planErr,
				);
				const isPermanentClientError =
					planErr instanceof Error && /^HTTP 4(?!08|29)/.test(planErr.message);
				if (!isPermanentClientError) {
					void useOfflineStore.getState().enqueue({
						entityType: "treatment_item",
						entityId: targetPlanId,
						action: "update",
						endpoint: completeItemsEndpoint,
						idempotencyKey: completeItemsKey,
						payload: completeItemsPayload,
					});
				}
			});

			if (typeof window !== "undefined") {
				emitClinicEvent("treatment-plan:reload", {
							patientId: ctx.effectivePatientId,
							planId: targetPlanId,
							visitId: ctx.effectiveVisitId,
						});
			}
		}
	} catch (planLifecycleErr) {
		logger.warn(
			"[visitCompletionPipeline] Ошибка в цикле завершения позиций плана лечения:",
			planLifecycleErr,
		);
	}
}

/**
 * 5. Фиксация вылеченных зубов в истории одонтограммы
 */
export async function executeOdontogramToothHistorySync(
	ctx: VisitPostCompletionContext,
): Promise<void> {
	if (!ctx.effectivePatientId || !isUuid(ctx.effectivePatientId)) return;

	try {
		const visitState = useVisitStore.getState();
		const treatedTeethMap = new Map<number, { state: ToothState; reason: string }>();

		// 1. Из структурированных записей зубов текущего визита
		for (const [codeStr, record] of Object.entries(
			visitState.visitToothRecordsByCode || {},
		)) {
			const num = Number.parseInt(codeStr, 10);
			if (!Number.isFinite(num)) continue;
			if (record.state && record.state !== "idle" && record.state !== "watch") {
				const clinicalState = mapVisitUiStateToToothDataState(record.state);
				const srvNames = (record.services || []).map((s) => s.title).filter(Boolean);
				const reason =
					srvNames.length > 0
						? srvNames.join(", ")
						: record.diagnosis || `Лечение зуба ${num}`;
				treatedTeethMap.set(num, { state: clinicalState, reason });
			}
		}

		// 2. Из выполненных услуг сметы текущего визита
		for (const item of ctx.result.items) {
			let toothNum: number | null = null;
			if (item.toothNumber !== undefined && item.toothNumber !== null) {
				const parsed = Number.parseInt(String(item.toothNumber), 10);
				if (Number.isFinite(parsed) && parsed > 0) toothNum = parsed;
			}
			if (!toothNum && item.name) {
				const match = item.name.match(
					/(?:\(?зуб(?:ы)?\s+([A-Za-z0-9]+)\)?|^зуб(?:ы)?\s+([A-Za-z0-9]+):)/i,
				);
				if (match) {
					const parsed = Number.parseInt(match[1] || match[2] || "", 10);
					if (Number.isFinite(parsed) && parsed > 0) toothNum = parsed;
				}
			}
			if (toothNum) {
				const existing = treatedTeethMap.get(toothNum);
				const uiState = inferToothStateFromService({
					...(item.code ? { code: item.code } : {}),
					...(item.name ? { title: item.name } : {}),
				});
				const clinicalState = mapVisitUiStateToToothDataState(uiState);
				const reason = existing
					? `${existing.reason}; ${item.name}`
					: item.name;
				treatedTeethMap.set(toothNum, {
					state: existing?.state || clinicalState,
					reason,
				});
			}
		}

		// 3. Из completedServices стора визита
		for (const srv of visitState.completedServices || []) {
			const toothCandidate = srv.toothNumber ?? srv.toothCode;
			if (toothCandidate !== undefined && toothCandidate !== null) {
				const parsed = Number.parseInt(String(toothCandidate), 10);
				if (Number.isFinite(parsed) && parsed > 0) {
					const existing = treatedTeethMap.get(parsed);
					const uiState = inferToothStateFromService({
						...(srv.code804n ? { code: srv.code804n } : {}),
						...(srv.name ? { title: srv.name } : {}),
					});
					const clinicalState = mapVisitUiStateToToothDataState(uiState);
					const reason = existing?.reason || srv.name || `Лечение зуба ${parsed}`;
					treatedTeethMap.set(parsed, {
						state: existing?.state || clinicalState,
						reason,
					});
				}
			}
		}

		// Обновление локального хранилища ToothChart и событий шины
		if (treatedTeethMap.size > 0) {
			const existingTeeth =
				loadStoredTeethData(ctx.effectivePatientId) ||
				createDefaultAdultTeethData();
			const updatedTeeth: ToothData[] = [...existingTeeth];

			for (const [toothNum, info] of treatedTeethMap.entries()) {
				const idx = updatedTeeth.findIndex((t) => t.toothNumber === toothNum);
				if (idx >= 0 && updatedTeeth[idx]) {
					updatedTeeth[idx] = {
						...updatedTeeth[idx],
						toothNumber: toothNum,
						state: info.state,
						updatedAt: new Date().toISOString(),
					};
				} else {
					updatedTeeth.push({
						toothNumber: toothNum,
						state: info.state,
						updatedAt: new Date().toISOString(),
					});
				}
			}
			saveStoredTeethData(ctx.effectivePatientId, updatedTeeth, true);

			if (typeof window !== "undefined") {
				emitClinicEvent("odontogram:update", {
							patientId: ctx.effectivePatientId,
							states: updatedTeeth,
							teeth: updatedTeeth,
						});
			}

			// Фиксация перехода в PostgreSQL (tooth_state_history)
			const stateGroups = new Map<string, { teeth: number[]; reasons: string[] }>();
			for (const [toothNum, info] of treatedTeethMap.entries()) {
				const group = stateGroups.get(info.state) || { teeth: [], reasons: [] };
				group.teeth.push(toothNum);
				if (info.reason && !group.reasons.includes(info.reason)) {
					group.reasons.push(info.reason);
				}
				stateGroups.set(info.state, group);
			}

			for (const [targetState, group] of stateGroups.entries()) {
				const toothBatchKey = generateUuidV7();
				const toothBatchEndpoint = `/api/patients/${encodeURIComponent(ctx.effectivePatientId)}/tooth-states/batch`;
				const toothBatchPayload = {
					toothNumbers: group.teeth,
					state: targetState,
					visitId: ctx.effectiveVisitId,
					reason:
						group.reasons.join("; ") || "Завершение визита и оказание услуг",
				};

				try {
					await saveToothStatesBatchCanonicalApi(
						ctx.effectivePatientId,
						toothBatchPayload,
						{ idempotencyKey: toothBatchKey },
					);
				} catch (batchErr: unknown) {
					logger.warn(
						"[visitCompletionPipeline] Мягкое фоновое обновление статуса зубов:",
						batchErr,
					);
					const errStatus =
						typeof batchErr === "object" && batchErr !== null && "status" in batchErr && typeof batchErr.status === "number"
							? batchErr.status
							: null;
					const isPermanentClientError =
						errStatus !== null
							? errStatus >= 400 && errStatus < 500 && errStatus !== 408 && errStatus !== 429
							: batchErr instanceof Error && /^HTTP 4(?!08|29)/.test(batchErr.message);
					if (!isPermanentClientError) {
						void useOfflineStore.getState().enqueue({
							entityType: "odontogram_state",
							entityId: ctx.effectivePatientId,
							action: "update",
							endpoint: toothBatchEndpoint,
							idempotencyKey: toothBatchKey,
							payload: toothBatchPayload,
						});
					}
				}
			}
		}
	} catch (toothHistoryErr) {
		logger.warn(
			"[visitCompletionPipeline] Ошибка синхронизации истории одонтограммы:",
			toothHistoryErr,
		);
	}
}

/**
 * Главный оркестратор фонового пайплайна пост-завершения
 */
export async function executeVisitPostCompletionPipeline(
	ctx: VisitPostCompletionContext,
): Promise<VisitPostCompletionPipelineResult> {
	// 1. Сохранение черновика приёма выполняется ДО закрытия наряда
	await executeDraftAutosave(ctx);

	// 2. Завершение визита в API/БД (где сервер выполняет каноническое BOM-списание 1 раз в транзакции RLS и возвращает доход врача),
	// блокировка дневника ПЭП (/api/diaries/:id/lock), закрытие позиций плана лечения и синхронизация одонтограммы
	const completionPromise = executeVisitCompletionEndpoint(ctx);
	void Promise.allSettled([
		completionPromise,
		executeDiaryLockUponVisitCompletion(ctx),
		executeTreatmentPlanItemCompletion(ctx),
		executeOdontogramToothHistorySync(ctx),
	]).catch((err) => {
		logger.warn(
			"[visitCompletionPipeline] Ошибка в группе фоновых пост-процессов:",
			err,
		);
	});

	const earnings = await completionPromise.catch((completionErr) => {
		logger.warn(
			"[visitCompletionPipeline] Завершение приёма завершилось с ошибкой при чтении результата:",
			completionErr,
		);
		return undefined;
	});
	return {
		...(earnings?.doctorEarningsDeltaKopecks !== undefined
			? { doctorEarningsDeltaKopecks: earnings.doctorEarningsDeltaKopecks }
			: {}),
		...(earnings?.doctorTodayTotalKopecks !== undefined
			? { doctorTodayTotalKopecks: earnings.doctorTodayTotalKopecks }
			: {}),
	};
}
