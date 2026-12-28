import { z } from "zod";
import { apiAuthFetch } from "../apiAuthFetch";
import { denteClinicalReadHeaders } from "../denteRequestHeaders";
import { clinicQueryKeys } from "./clinicQueryKeys";
import { useClinicQuery } from "./useClinicQuery";
import type { Conflict409Error } from "./useClinicMutation";
import { useClinicMutation } from "./useClinicMutation";

export const invoiceRecordSchema = z
	.object({
		id: z.string(),
		updatedAt: z.string().optional(),
	})
	.passthrough();

export const invoicesKeysetResponseSchema = z
	.object({
		success: z.boolean().optional(),
		ok: z.boolean().optional(),
		data: z.array(invoiceRecordSchema).optional(),
		invoices: z.array(invoiceRecordSchema).optional(),
		items: z.array(invoiceRecordSchema).optional(),
		hasMore: z.boolean().optional(),
		nextCursorUpdatedAt: z.string().nullable().optional(),
		nextCursorId: z.string().nullable().optional(),
	})
	.passthrough();

export type InvoicesKeysetResponse = z.infer<typeof invoicesKeysetResponseSchema>;

export interface FetchInvoicesKeysetParams {
	patientId?: string | undefined;
	status?: string | undefined;
	limit?: number | undefined;
	cursorUpdatedAt?: string | null | undefined;
	cursorId?: string | null | undefined;
	fetchFn?: typeof fetch | undefined;
}

export function buildInvoicesKeysetEndpoint(params: Omit<FetchInvoicesKeysetParams, "fetchFn"> = {}): string {
	const qs = new URLSearchParams();
	qs.set("sortBy", "updatedAt");
	qs.set("limit", String(params.limit ?? 100));
	if (params.patientId && params.patientId.trim().length > 0) {
		qs.set("patientId", params.patientId.trim());
	}
	if (params.status && params.status.trim().length > 0) {
		qs.set("status", params.status.trim());
	}
	if (params.cursorUpdatedAt && params.cursorId) {
		qs.set("cursorUpdatedAt", params.cursorUpdatedAt);
		qs.set("cursorId", params.cursorId);
	}
	return `/api/invoices?${qs.toString()}`;
}

export function extractInvoicesFromResponse(payload: InvoicesKeysetResponse): z.infer<typeof invoiceRecordSchema>[] {
	// API /api/invoices returns { data: invoices, invoices, items: invoiceLineItems }.
	// Prefer invoices/data so an empty or populated line-items array never masks invoices.
	if (Array.isArray(payload.invoices)) {
		return payload.invoices;
	}
	if (Array.isArray(payload.data)) {
		return payload.data;
	}
	if (Array.isArray(payload.items)) {
		return payload.items;
	}
	return [];
}

export async function fetchInvoicesKeysetPage(
	params: FetchInvoicesKeysetParams = {},
): Promise<InvoicesKeysetResponse> {
	const endpoint = buildInvoicesKeysetEndpoint(params);
	const fn = params.fetchFn ?? apiAuthFetch;
	const res = await fn(endpoint, {
		method: "GET",
		headers: denteClinicalReadHeaders(),
	});
	const rawText = await res.text();
	if (!res.ok) {
		throw new Error(`Invoices keyset fetch failed (${res.status}): ${rawText.slice(0, 180)}`);
	}
	const parsedJson: unknown = rawText.trim().length > 0 ? JSON.parse(rawText) : {};
	const validated = invoicesKeysetResponseSchema.safeParse(parsedJson);
	if (!validated.success) {
		throw new Error(`Invalid invoices keyset payload: ${validated.error.issues[0]?.message ?? "schema mismatch"}`);
	}
	return validated.data;
}

export interface UseInvoicesKeysetQueryOptions {
	orgId: string;
	patientId?: string | undefined;
	status?: string | undefined;
	limit?: number | undefined;
	cursorUpdatedAt?: string | null | undefined;
	cursorId?: string | null | undefined;
	enabled?: boolean | undefined;
	fetchFn?: typeof fetch | undefined;
}

export function useInvoicesKeysetQuery(options: UseInvoicesKeysetQueryOptions) {
	const endpoint = buildInvoicesKeysetEndpoint(options);
	return useClinicQuery({
		queryKey: clinicQueryKeys.invoices.list(options.orgId, {
			patientId: options.patientId ?? null,
			status: options.status ?? null,
			limit: options.limit ?? 100,
			cursorUpdatedAt: options.cursorUpdatedAt ?? null,
			cursorId: options.cursorId ?? null,
		}),
		endpoint,
		responseSchema: invoicesKeysetResponseSchema,
		enabled: options.enabled ?? true,
		staleTime: 20_000,
		errorTitle: "Ошибка загрузки счетов",
		...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
	});
}

const invoiceMutationResponseSchema = z
	.object({
		ok: z.boolean().optional(),
		success: z.boolean().optional(),
		invoice: invoiceRecordSchema.optional(),
		data: invoiceRecordSchema.optional(),
	})
	.passthrough();

export interface UpdateInvoiceMutationInput {
	invoiceId: string;
	patch: Record<string, unknown>;
	expectedUpdatedAt?: string | null | undefined;
}

export function useUpdateInvoiceMutation(
	orgId: string,
	options?: {
		onConflict409?: ((serverEntity: unknown, serverUpdatedAt: string | null) => void) | undefined;
		fetchFn?: typeof fetch | undefined;
	},
) {
	return useClinicMutation<UpdateInvoiceMutationInput, z.infer<typeof invoiceMutationResponseSchema>>({
		endpoint: (input) => `/api/invoices/${encodeURIComponent(input.invoiceId)}`,
		method: "PATCH",
		responseSchema: invoiceMutationResponseSchema,
		invalidates: () => [clinicQueryKeys.invoices.all(orgId), clinicQueryKeys.billing.all(orgId)],
		offlinePolicy: "online_only_with_retry_toast",
		errorTitle: "Ошибка обновления счёта",
		buildBody: (input) => ({
			...input.patch,
			...(input.expectedUpdatedAt ? { expectedUpdatedAt: input.expectedUpdatedAt } : {}),
		}),
		...(options?.onConflict409
			? {
					onConflict409: (err: Conflict409Error) => {
						options.onConflict409?.(err.serverEntity, err.serverUpdatedAt ?? null);
					},
			  }
			: {}),
		...(options?.fetchFn ? { fetchFn: options.fetchFn } : {}),
	});
}
