/**
 * useLabExchangeApi.ts — Типизированные React Query хуки и потоковая передача CAD для цифровой биржи ЗТЛ.
 */

import type { z } from "zod";
import { generateUuidV7 } from "@dental/shared";
import { useAppStore } from "../../../store/appStore.js";
import {
	HttpResponseError,
	parseJsonEnvelope,
	readApiErrorMessage,
} from "../../../lib/apiResponseHandler.js";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders.js";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
} from "../../../lib/query/clinicQueryKeys.js";
import { useClinicMutation } from "../../../lib/query/useClinicMutation.js";
import { useClinicQuery } from "../../../lib/query/useClinicQuery.js";
import { resolveApiUrl } from "../../../lib/resolveApiUrl.js";
import { scrubStlFile } from "../cad/stlHeaderScrubber.js";
import {
	assignOrderPartnerResponseSchema,
	cadStreamUploadResponseSchema,
	createLabPartnerTokenResponseSchema,
	labOrderRevisionSingleResponseSchema,
	labOrderRevisionsListResponseSchema,
	labPartnerSingleResponseSchema,
	labPartnersListResponseSchema,
	labPartnerTokensListResponseSchema,
	labSettlementActSingleResponseSchema,
	labSettlementActsListResponseSchema,
	labSlaAlertsResponseSchema,
	revokeTokenResponseSchema,
} from "./labExchangeSchemas.js";

function buildQs(
	pairs: ReadonlyArray<readonly [string, string | number | undefined]>,
): string {
	const sp = new URLSearchParams();
	for (const [k, v] of pairs) {
		if (v !== undefined && String(v).trim() !== "") {
			sp.set(k, String(v));
		}
	}
	const s = sp.toString();
	return s ? `?${s}` : "";
}

export function useLabPartnersQuery(status?: string, enabled = true) {
	const orgId = resolveActiveClinicQueryOrgId();
	const qs = buildQs([["status", status]]);
	return useClinicQuery({
		queryKey: clinicQueryKeys.labExchange.partners(orgId, status),
		endpoint: `/api/lab-exchange/partners${qs}`,
		responseSchema: labPartnersListResponseSchema,
		enabled,
		staleTime: 30_000,
		errorTitle: "Не удалось загрузить список лабораторий-партнёров",
	});
}

export function useCreateLabPartnerMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation<
		{
			readonly name: string;
			readonly contactPhone?: string | undefined;
			readonly contactName?: string | undefined;
			readonly anonymizePatientFio?: boolean | undefined;
		},
		z.infer<typeof labPartnerSingleResponseSchema>
	>({
		endpoint: "/api/lab-exchange/partners",
		method: "POST",
		responseSchema: labPartnerSingleResponseSchema,
		offlinePolicy: "online_only_with_retry_toast",
		invalidates: () => [clinicQueryKeys.labExchange.partners(orgId, undefined)],
		errorTitle: "Не удалось добавить лабораторию-партнёра",
	});
}

export function useUpdateLabPartnerMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation({
		endpoint: (input: {
			readonly partnerId: string;
			readonly status?: "active" | "paused" | "archived" | undefined;
			readonly anonymizePatientFio?: boolean | undefined;
		}) => `/api/lab-exchange/partners/${encodeURIComponent(input.partnerId)}`,
		method: "PATCH",
		responseSchema: labPartnerSingleResponseSchema,
		offlinePolicy: "online_only_with_retry_toast",
		buildBody: ({ status, anonymizePatientFio }) => ({
			...(status !== undefined ? { status } : {}),
			...(anonymizePatientFio !== undefined ? { anonymizePatientFio } : {}),
		}),
		invalidates: () => [clinicQueryKeys.labExchange.partners(orgId, undefined)],
		errorTitle: "Не удалось обновить настройки лаборатории",
	});
}

export function useLabPartnerTokensQuery(partnerId: string | null, enabled = true) {
	const orgId = resolveActiveClinicQueryOrgId();
	const safePartnerId = partnerId ?? "";
	return useClinicQuery({
		queryKey: clinicQueryKeys.labExchange.partnerTokens(orgId, safePartnerId),
		endpoint: `/api/lab-exchange/partners/${encodeURIComponent(safePartnerId)}/tokens`,
		responseSchema: labPartnerTokensListResponseSchema,
		enabled: Boolean(enabled && safePartnerId),
		staleTime: 15_000,
		errorTitle: "Не удалось загрузить токены доступа лаборатории",
	});
}

export function useCreateLabPartnerTokenMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation({
		endpoint: (input: {
			readonly partnerId: string;
			readonly label: string;
			readonly scopes?: readonly ("orders:read" | "orders:write" | "cad:read" | "cad:write")[] | undefined;
			readonly expiresInDays?: number | undefined;
		}) => `/api/lab-exchange/partners/${encodeURIComponent(input.partnerId)}/tokens`,
		method: "POST",
		responseSchema: createLabPartnerTokenResponseSchema,
		offlinePolicy: "online_only_with_retry_toast",
		buildBody: ({ label, scopes, expiresInDays }) => ({
			label,
			scopes: [...(scopes ?? ["orders:read", "orders:write", "cad:read", "cad:write"])],
			...(expiresInDays !== undefined ? { expiresInDays } : {}),
		}),
		invalidates: (_out, input) => [
			clinicQueryKeys.labExchange.partnerTokens(orgId, input.partnerId),
		],
		errorTitle: "Не удалось выпустить токен доступа",
	});
}

export function useRevokeLabPartnerTokenMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation({
		endpoint: (input: { readonly tokenId: string; readonly partnerId: string }) =>
			`/api/lab-exchange/tokens/${encodeURIComponent(input.tokenId)}/revoke`,
		method: "POST",
		responseSchema: revokeTokenResponseSchema,
		offlinePolicy: "online_only_with_retry_toast",
		buildBody: () => ({}),
		invalidates: (_out, input) => [
			clinicQueryKeys.labExchange.partnerTokens(orgId, input.partnerId),
		],
		errorTitle: "Не удалось отозвать токен",
	});
}

export function useAssignLabOrderPartnerMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation({
		endpoint: (input: { readonly orderId: string; readonly labPartnerId: string }) =>
			`/api/lab-exchange/orders/${encodeURIComponent(input.orderId)}/assign`,
		method: "PATCH",
		responseSchema: assignOrderPartnerResponseSchema,
		offlinePolicy: "online_only_with_retry_toast",
		buildBody: ({ labPartnerId }) => ({ labPartnerId }),
		invalidates: () => [clinicQueryKeys.labExchange.all(orgId)],
		errorTitle: "Не удалось назначить лабораторию на наряд",
	});
}

export function useLabOrderRevisionsQuery(orderId: string | null, enabled = true) {
	const orgId = resolveActiveClinicQueryOrgId();
	const safeOrderId = orderId ?? "";
	return useClinicQuery({
		queryKey: clinicQueryKeys.labExchange.revisions(orgId, safeOrderId),
		endpoint: `/api/lab-exchange/orders/${encodeURIComponent(safeOrderId)}/revisions`,
		responseSchema: labOrderRevisionsListResponseSchema,
		enabled: Boolean(enabled && safeOrderId),
		staleTime: 10_000,
		errorTitle: "Не удалось загрузить историю ревизий наряда",
	});
}

export function useCreateLabOrderRevisionMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation({
		endpoint: (input: {
			readonly orderId: string;
			readonly stage: "initial" | "try_in" | "correction" | "remake_warranty";
			readonly faultParty?: "clinic" | "lab" | "patient" | "none" | undefined;
			readonly comment?: string | undefined;
		}) =>
			`/api/lab-exchange/orders/${encodeURIComponent(input.orderId)}/revisions`,
		method: "POST",
		responseSchema: labOrderRevisionSingleResponseSchema,
		offlinePolicy: "online_only_with_retry_toast",
		buildBody: ({ stage, faultParty, comment }) => ({
			stage,
			...(faultParty !== undefined ? { faultParty } : {}),
			...(comment !== undefined ? { comment } : {}),
		}),
		invalidates: (_out, input) => [
			clinicQueryKeys.labExchange.revisions(orgId, input.orderId),
			clinicQueryKeys.labExchange.slaAlerts(orgId, 24),
		],
		errorTitle: "Не удалось зафиксировать ревизию наряда",
	});
}

export function useLabSlaAlertsQuery(windowHours = 24, enabled = true) {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicQuery({
		queryKey: clinicQueryKeys.labExchange.slaAlerts(orgId, windowHours),
		endpoint: `/api/lab-exchange/sla-alerts?windowHours=${windowHours}`,
		responseSchema: labSlaAlertsResponseSchema,
		enabled,
		staleTime: 60_000,
		errorTitle: "Не удалось проверить сроки готовности работ ЗТЛ",
	});
}

export function useLabSettlementActsQuery(params: {
	readonly labPartnerId?: string | undefined;
	readonly periodYm?: string | undefined;
	readonly status?: string | undefined;
	readonly enabled?: boolean | undefined;
}) {
	const orgId = resolveActiveClinicQueryOrgId();
	const qs = buildQs([
		["labPartnerId", params.labPartnerId],
		["periodYm", params.periodYm],
		["status", params.status && params.status !== "all" ? params.status : undefined],
	]);
	return useClinicQuery({
		queryKey: clinicQueryKeys.labExchange.acts(orgId, {
			labPartnerId: params.labPartnerId,
			periodYm: params.periodYm,
			status: params.status,
		}),
		endpoint: `/api/lab-exchange/acts${qs}`,
		responseSchema: labSettlementActsListResponseSchema,
		enabled: params.enabled ?? true,
		staleTime: 20_000,
		errorTitle: "Не удалось загрузить акты сверки с лабораторией",
	});
}

export function useGenerateLabSettlementActMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation<
		{ readonly labPartnerId: string; readonly periodYm: string; readonly notes?: string | undefined },
		z.infer<typeof labSettlementActSingleResponseSchema>
	>({
		endpoint: "/api/lab-exchange/acts/generate",
		method: "POST",
		responseSchema: labSettlementActSingleResponseSchema,
		offlinePolicy: "online_only_with_retry_toast",
		invalidates: () => [clinicQueryKeys.labExchange.all(orgId)],
		errorTitle: "Не удалось сформировать акт сверки",
	});
}

export function useApproveLabSettlementActMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation({
		endpoint: (input: { readonly actId: string; readonly notes?: string | undefined }) =>
			`/api/lab-exchange/acts/${encodeURIComponent(input.actId)}/approve`,
		method: "POST",
		responseSchema: labSettlementActSingleResponseSchema,
		offlinePolicy: "online_only_with_retry_toast",
		buildBody: ({ notes }) => (notes ? { notes } : {}),
		invalidates: () => [clinicQueryKeys.labExchange.all(orgId)],
		errorTitle: "Не удалось утвердить акт сверки",
	});
}

export function useReconcileLabSettlementActMutation() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useClinicMutation({
		endpoint: (input: {
			readonly actId: string;
			readonly bankStatementTxId: string;
			readonly notes?: string | undefined;
		}) => `/api/lab-exchange/acts/${encodeURIComponent(input.actId)}/reconcile-payment`,
		method: "POST",
		responseSchema: labSettlementActSingleResponseSchema,
		offlinePolicy: "online_only_with_retry_toast",
		buildBody: ({ bankStatementTxId, notes }) => ({
			bankStatementTxId,
			...(notes ? { notes } : {}),
		}),
		invalidates: () => [
			clinicQueryKeys.labExchange.all(orgId),
			clinicQueryKeys.billing.all(orgId),
		],
		errorTitle: "Не удалось провести оплату по акту сверки",
	});
}

/**
 * Потоковая загрузка обезличенного 3D-скана (STL/PLY/OBJ) в наряд ЗТЛ.
 */
export async function uploadScrubbedCadStream(params: {
	readonly orderId: string;
	readonly file: File;
	readonly stage?: "initial" | "try_in" | "correction" | undefined;
	readonly comment?: string | undefined;
}): Promise<{ readonly wasScrubbed: boolean }> {
	const scrubbed = await scrubStlFile(params.file);
	const lower = params.file.name.toLowerCase();
	const contentType = lower.endsWith(".ply")
		? "model/ply"
		: lower.endsWith(".obj")
			? "model/obj"
			: "model/stl";
	const qs = buildQs([
		["fileName", params.file.name],
		["stage", params.stage ?? "initial"],
		["comment", params.comment],
	]);
	const res = await fetch(
		resolveApiUrl(
			`/api/lab-exchange/orders/${encodeURIComponent(params.orderId)}/cad-stream${qs}`,
		),
		{
			method: "POST",
			headers: {
				...denteClinicalMutationHeaders({
					"Idempotency-Key": generateUuidV7(),
					"x-cad-filename": encodeURIComponent(params.file.name),
				}),
				"Content-Type": contentType,
			},
			body: scrubbed.blob,
		},
	);

	await parseJsonEnvelope(
		res,
		cadStreamUploadResponseSchema,
		"Не удалось загрузить 3D-модель в наряд ЗТЛ",
	);
	return { wasScrubbed: scrubbed.wasScrubbed };
}

/**
 * Потоковое чтение CAD-модели наряда во временный Blob URL (для передачи в существующий 3D-просмотрщик).
 */
export async function fetchCadStreamObjectUrl(params: {
	readonly orderId: string;
	readonly assetId?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}): Promise<{ readonly objectUrl: string; readonly sha256: string | null }> {
	const qs = buildQs([["assetId", params.assetId]]);
	const res = await fetch(
		resolveApiUrl(
			`/api/lab-exchange/orders/${encodeURIComponent(params.orderId)}/cad-stream${qs}`,
		),
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
			...(params.signal ? { signal: params.signal } : {}),
		},
	);

	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось загрузить CAD-модель");
		throw new HttpResponseError(msg, res.status);
	}

	const blob = await res.blob();
	const sha256 = res.headers.get("X-CAD-SHA256");
	return {
		objectUrl: URL.createObjectURL(blob),
		sha256,
	};
}

/**
 * Запуск сканирования и сохранения предупреждений по срокам готовности работ ЗТЛ.
 */
export async function scanLabExchangeSlaAlertsApi(
	windowHours = 24,
	options?: { readonly signal?: AbortSignal | undefined; readonly idempotencyKey?: string | undefined },
): Promise<z.infer<typeof labSlaAlertsResponseSchema>> {
	if (!Number.isInteger(windowHours) || windowHours < 1 || windowHours > 168) {
		throw new HttpResponseError("Окно проверки сроков должно быть от 1 до 168 часов.", 400);
	}
	const res = await fetch(resolveApiUrl("/api/lab-exchange/sla-alerts/scan"), {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify({ windowHours }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonEnvelope(
		res,
		labSlaAlertsResponseSchema,
		"Не удалось обновить предупреждения по срокам лаборатории",
	);
}
