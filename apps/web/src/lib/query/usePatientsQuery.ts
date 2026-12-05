import { z } from "zod";
import { apiAuthFetch } from "../apiAuthFetch";
import { denteClinicalReadHeaders } from "../denteRequestHeaders";
import { clinicQueryKeys } from "./clinicQueryKeys";
import { useClinicQuery } from "./useClinicQuery";
import type { Conflict409Error } from "./useClinicMutation";
import { useClinicMutation } from "./useClinicMutation";

export const patientRecordSchema = z
	.object({
		id: z.string(),
		updatedAt: z.string().optional(),
	})
	.passthrough();

export const patientsKeysetEnvelopeSchema = z
	.object({
		ok: z.literal(true),
		items: z.array(patientRecordSchema),
		hasMore: z.boolean(),
		nextCursorUpdatedAt: z.string().nullable(),
		nextCursorId: z.string().nullable(),
	})
	.passthrough();

export type PatientsKeysetPage = z.infer<typeof patientsKeysetEnvelopeSchema>;

export interface FetchPatientsKeysetParams {
	search?: string | undefined;
	limit?: number | undefined;
	cursorUpdatedAt?: string | null | undefined;
	cursorId?: string | null | undefined;
	fetchFn?: typeof fetch | undefined;
}

export function buildPatientsKeysetEndpoint(params: Omit<FetchPatientsKeysetParams, "fetchFn"> = {}): string {
	const qs = new URLSearchParams();
	qs.set("envelope", "1");
	qs.set("sortBy", "updatedAt");
	qs.set("limit", String(params.limit ?? 50));
	if (params.search && params.search.trim().length > 0) {
		qs.set("search", params.search.trim());
	}
	if (params.cursorUpdatedAt && params.cursorId) {
		qs.set("cursorUpdatedAt", params.cursorUpdatedAt);
		qs.set("cursorId", params.cursorId);
	}
	return `/api/patients?${qs.toString()}`;
}

export async function fetchPatientsKeysetPage(
	params: FetchPatientsKeysetParams = {},
): Promise<PatientsKeysetPage> {
	const endpoint = buildPatientsKeysetEndpoint(params);
	const fn = params.fetchFn ?? apiAuthFetch;
	const res = await fn(endpoint, {
		method: "GET",
		headers: denteClinicalReadHeaders(),
	});
	const rawText = await res.text();
	if (!res.ok) {
		throw new Error(`Patients keyset fetch failed (${res.status}): ${rawText.slice(0, 180)}`);
	}
	const parsedJson: unknown = rawText.trim().length > 0 ? JSON.parse(rawText) : {};
	const validated = patientsKeysetEnvelopeSchema.safeParse(parsedJson);
	if (!validated.success) {
		throw new Error(`Invalid patients keyset payload: ${validated.error.issues[0]?.message ?? "schema mismatch"}`);
	}
	return validated.data;
}

export function mergeUniquePatientsById<T extends { id: string }>(existing: readonly T[], incoming: readonly T[]): T[] {
	const byId = new Map<string, T>();
	for (const item of existing) {
		byId.set(item.id, item);
	}
	for (const item of incoming) {
		byId.set(item.id, item);
	}
	return Array.from(byId.values());
}

export interface UsePatientsKeysetQueryOptions {
	orgId: string;
	search?: string | undefined;
	limit?: number | undefined;
	cursorUpdatedAt?: string | null | undefined;
	cursorId?: string | null | undefined;
	enabled?: boolean | undefined;
	fetchFn?: typeof fetch | undefined;
}

export function usePatientsKeysetQuery(options: UsePatientsKeysetQueryOptions) {
	const endpoint = buildPatientsKeysetEndpoint(options);
	return useClinicQuery({
		queryKey: clinicQueryKeys.patients.list(options.orgId, {
			q: options.search ?? "",
			...(options.cursorId ? { cursor: options.cursorId } : {}),
		}),
		endpoint,
		responseSchema: patientsKeysetEnvelopeSchema,
		enabled: options.enabled ?? true,
		staleTime: 30_000,
		errorTitle: "Ошибка загрузки списка пациентов",
		...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
	});
}

const patientMutationResponseSchema = z
	.object({
		ok: z.boolean().optional(),
		patient: patientRecordSchema.optional(),
	})
	.passthrough();

export interface UpdatePatientMutationInput {
	patientId: string;
	patch: Record<string, unknown>;
	expectedUpdatedAt?: string | null | undefined;
}

export function useUpdatePatientMutation(
	orgId: string,
	options?: {
		onConflict409?: ((serverEntity: unknown, serverUpdatedAt: string | null) => void) | undefined;
		fetchFn?: typeof fetch | undefined;
	},
) {
	return useClinicMutation<UpdatePatientMutationInput, z.infer<typeof patientMutationResponseSchema>>({
		endpoint: (input) => `/api/patients/${encodeURIComponent(input.patientId)}`,
		method: "PUT",
		responseSchema: patientMutationResponseSchema,
		invalidates: () => [clinicQueryKeys.patients.all(orgId)],
		offlinePolicy: "online_only_with_retry_toast",
		errorTitle: "Ошибка обновления карты пациента",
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
