/**
 * treatmentPlansApi.ts — Канонический HTTP-клиент планов лечения, ПЭП-подписи, смет, гарантий и 3-тарифного синтеза (W12A SSOT).
 */

import {
	synthesize3TierPlanResponseSchema,
	threeTierSynthesizeRequestSchema,
	type Synthesize3TierPlanResponse,
	type ThreeTierSynthesizeRequest,
} from "@dental/shared";
import {
	HttpResponseError,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import {
	buildClinicalMutationHeaders,
	buildClinicalReadHeaders,
	type ClinicalRequestOptions,
	ensureClinicalResponseOk,
	readClinicalJsonStrict,
} from "./emrApi";
import {
	fetchPatientPhotosApi,
	fetchPatientToothStatesRawApi,
	fetchPatientTreatmentPlansRawApi,
} from "./patientsApi";

export async function fetchPlanPatientToothStatesApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	return fetchPatientToothStatesRawApi(patientId, {
		...(options?.headers ? { headers: options.headers } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function fetchPatientTreatmentPlansListApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown[]> {
	const raw = await fetchPatientTreatmentPlansRawApi(patientId, {
		...(options?.headers ? { headers: options.headers } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const unwrapped = unwrapApiEnvelope(raw);
	if (isPlainRecord(unwrapped) && Array.isArray(unwrapped.plans)) {
		return unwrapped.plans;
	}
	if (isPlainRecord(raw) && Array.isArray(raw.plans)) {
		return raw.plans;
	}
	return Array.isArray(unwrapped) ? unwrapped : [];
}

export async function fetchPatientPhotoProtocolForPlanApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	return fetchPatientPhotosApi(patientId, {
		...(options?.headers ? { headers: options.headers } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function listTreatmentPlansApi(
	filters?: {
		readonly patientId?: string | undefined;
		readonly status?: "Draft" | "Active" | "Approved" | "Completed" | "Rejected" | undefined;
		readonly limit?: number | undefined;
		readonly cursor?: string | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<{ readonly plans: unknown[]; readonly totalCount: number }> {
	const params = new URLSearchParams();
	if (filters?.patientId) params.set("patientId", filters.patientId);
	if (filters?.status) params.set("status", filters.status);
	if (filters?.limit !== undefined) params.set("limit", String(filters.limit));
	if (filters?.cursor) params.set("cursor", filters.cursor);
	const qs = params.toString();
	const res = await fetch(resolveApiUrl(qs ? `/api/treatment-plans?${qs}` : "/api/treatment-plans"), {
		method: "GET",
		headers: buildClinicalReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить список планов лечения", "treatmentPlansApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const plans = obj && Array.isArray(obj.plans) ? obj.plans : [];
	const totalCount = obj && typeof obj.totalCount === "number" ? obj.totalCount : plans.length;
	return { plans, totalCount };
}

export async function getTreatmentPlanByIdApi(
	planId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}`), {
		method: "GET",
		headers: buildClinicalReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить план лечения", "treatmentPlansApi");
	return unwrapApiEnvelope(raw);
}

export async function createTreatmentPlanApi(
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<{ planId?: string | undefined; raw: unknown }> {
	const res = await fetch(resolveApiUrl("/api/treatment-plans"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Ошибка создания плана лечения", "treatmentPlansApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const pickId = (obj: unknown): string | undefined => {
		if (!isPlainRecord(obj)) return undefined;
		if (isPlainRecord(obj.treatmentPlan) && typeof obj.treatmentPlan.id === "string") {
			return obj.treatmentPlan.id;
		}
		if (typeof obj.planId === "string") return obj.planId;
		return undefined;
	};
	const planId = pickId(unwrapped) ?? pickId(raw);
	return { ...(planId ? { planId } : {}), raw };
}

export async function updateTreatmentPlanStageApi(
	planId: string,
	stageId: string,
	payload: {
		readonly status?: "planned" | "in_progress" | "completed" | "agreed" | "declined" | undefined;
		readonly completionPercentage?: number | undefined;
		readonly stageName?: string | undefined;
		readonly isCompleted?: boolean | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(
		resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}/stages/${encodeURIComponent(stageId)}`),
		{
			method: "PATCH",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(res, "Ошибка обновления этапа плана лечения", "treatmentPlansApi");
	return unwrapApiEnvelope(raw);
}

export async function updateTreatmentPlanStatusApi(
	planId: string,
	payload: {
		readonly status: "Draft" | "Active" | "Approved" | "Completed" | "Rejected";
		readonly selectedTier?: string | undefined;
		readonly alternativeTier?: string | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(
		resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}/status`),
		{
			method: "PATCH",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(res, "Ошибка обновления статуса плана лечения", "treatmentPlansApi");
	return unwrapApiEnvelope(raw);
}

export async function requestPlanPepSmsCodeApi(
	planId: string,
	payload: { readonly phone: string; readonly signerName: string },
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}/sign-pep`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			action: "request_code",
			method: "sms",
			phone: payload.phone,
			signerName: payload.signerName,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Ошибка отправки проверочного СМС-кода.");
}

export async function confirmPlanPepSignatureApi(
	planId: string,
	payload: {
		readonly method: string;
		readonly code: string;
		readonly phone: string;
		readonly signerName: string;
		readonly signatureBase64: string;
	},
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}/sign-pep`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			action: "confirm",
			...payload,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Неверный код подтверждения");
}

export async function saveTreatmentPlanApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<{ planId?: string | undefined; raw: unknown }> {
	const res = await fetch(resolveApiUrl(`/api/patients/${encodeURIComponent(patientId)}/treatment-plans`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Ошибка сохранения плана на сервере", "treatmentPlansApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const pickId = (obj: unknown): string | undefined => {
		if (!isPlainRecord(obj)) return undefined;
		if (typeof obj.planId === "string") return obj.planId;
		if (isPlainRecord(obj.plan) && typeof obj.plan.id === "string") return obj.plan.id;
		if (isPlainRecord(obj.treatmentPlan) && typeof obj.treatmentPlan.id === "string") {
			return obj.treatmentPlan.id;
		}
		return undefined;
	};
	const planId = pickId(unwrapped) ?? pickId(raw);
	return { ...(planId ? { planId } : {}), raw };
}

export async function approveTreatmentPlanApi(
	planId: string,
	selectedTier: string,
	options?: ClinicalRequestOptions,
): Promise<{ invoice?: unknown; raw: unknown }> {
	const res = await fetch(resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}/approve`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({ selectedTier }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Ошибка утверждения плана лечения на сервере", "treatmentPlansApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const pickInvoice = (obj: unknown): unknown => {
		if (!isPlainRecord(obj)) return undefined;
		return obj.invoice ?? obj.createdInvoice;
	};
	const invoice = pickInvoice(unwrapped) ?? pickInvoice(raw);
	return { ...(invoice !== undefined ? { invoice } : {}), raw };
}

export async function generateInvoiceFromPlanStageApi(
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(resolveApiUrl("/api/invoices/generate-from-plan"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Не удалось выставить счёт на этап", "treatmentPlansApi");
	return unwrapApiEnvelope(raw);
}

export async function patchTreatmentPlanCuratorApi(
	planId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}`), {
		method: "PATCH",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Ошибка сохранения настроек куратора на сервере");
}

export async function registerWarrantyCertificateRawApi(
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(resolveApiUrl("/api/warranty/certificates"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readClinicalJsonStrict(
		res,
		"Не удалось зарегистрировать гарантийный сертификат на сервере",
		"treatmentPlansApi",
	);
}

export async function registerWarrantyCertificateApi(
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	await registerWarrantyCertificateRawApi(payload, options);
}

export async function synthesizeThreeTierPlanViaApi(
	input: ThreeTierSynthesizeRequest,
	options?: ClinicalRequestOptions,
): Promise<Synthesize3TierPlanResponse> {
	const reqParsed = threeTierSynthesizeRequestSchema.safeParse(input);
	if (!reqParsed.success) {
		throw new HttpResponseError("Проверьте текст описания и параметры пациента перед расчётом.", 400);
	}
	const res = await fetch(resolveApiUrl("/api/ai/treatment-plan/synthesize-3tier"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(reqParsed.data),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const rawPayload = await readClinicalJsonStrict(
		res,
		"Не удалось сформировать три варианта плана лечения.",
		"treatmentPlansApi",
	);
	const unwrapped = unwrapApiEnvelope(rawPayload);
	const parsed = synthesize3TierPlanResponseSchema.safeParse(unwrapped);
	if (!parsed.success) {
		throw new HttpResponseError("Полученные данные вариантов плана не прошли проверку структуры.", 502);
	}
	return parsed.data;
}

export async function createPlanBudgetPublicLinkRawApi(
	planId: string,
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown> | null> {
	const res = await fetch(resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}/create-budget-link`), {
		method: "POST",
		credentials: options?.credentials ?? "include",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Не удалось создать ссылку на смету", "treatmentPlansApi");
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
}

export async function createPlanBudgetPublicLinkApi(
	planId: string,
	options?: ClinicalRequestOptions,
): Promise<string | null> {
	const obj = await createPlanBudgetPublicLinkRawApi(planId, options);
	if (!obj) return null;
	if (typeof obj.shareUrl === "string") return obj.shareUrl;
	if (typeof obj.publicUrl === "string") return obj.publicUrl;
	return null;
}

export async function sendTreatmentPlanTelegramFollowupApi(
	planId: string,
	force = false,
	options?: ClinicalRequestOptions,
): Promise<{ messageId?: string | undefined; message: string }> {
	const res = await fetch(resolveApiUrl(`/api/telegram/treatment-plans/${encodeURIComponent(planId)}/send-followup`), {
		method: "POST",
		credentials: options?.credentials ?? "include",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(force ? { force: true } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(
		res,
		"Не удалось отправить план в Telegram",
		"treatmentPlansApi",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const messageId = obj && typeof obj.messageId === "string" ? obj.messageId : undefined;
	const message =
		obj && typeof obj.message === "string"
			? obj.message
			: "План лечения отправлен пациенту в Telegram.";
	return { ...(messageId ? { messageId } : {}), message };
}

export { buildClinicalReadHeaders };
