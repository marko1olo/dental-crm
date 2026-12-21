import { z } from "zod";
import { patientSchema, rublesToKopecks, type Patient } from "@dental/shared";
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

function readOptionalStringField(record: Record<string, unknown>, key: string): string | null | undefined {
	const value = record[key];
	if (typeof value === "string") return value;
	if (value === null) return null;
	return undefined;
}

function readOptionalNumberField(record: Record<string, unknown>, key: string): number | undefined {
	const value = record[key];
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function hydratePatientsFromKeysetItems(
	existing: readonly Patient[],
	incoming: readonly z.infer<typeof patientRecordSchema>[],
	fallbackOrganizationId = "",
): Patient[] {
	if (incoming.length === 0) return existing as Patient[];
	const existingById = new Map(existing.map((patient) => [patient.id, patient]));
	let hasChanges = false;
	const hydrated: Patient[] = [];

	for (const entry of incoming) {
		const prevItem = existingById.get(entry.id);
		if (prevItem) {
			const nextUpdatedAt = entry.updatedAt ?? prevItem.updatedAt;
			if (prevItem.updatedAt !== nextUpdatedAt) {
				hasChanges = true;
			}
			const parsedExisting = patientSchema.safeParse({
				...prevItem,
				...entry,
				updatedAt: nextUpdatedAt,
			});
			hydrated.push(parsedExisting.success ? parsedExisting.data : { ...prevItem, updatedAt: nextUpdatedAt });
			continue;
		}
		const fullName = readOptionalStringField(entry, "fullName")?.trim();
		if (!fullName) {
			continue;
		}
		const nowIso = new Date().toISOString();
		const statusRaw = readOptionalStringField(entry, "status");
		const genderRaw = readOptionalStringField(entry, "gender");
		const status: Patient["status"] = statusRaw === "archived" ? "archived" : "active";
		const gender: Patient["gender"] =
			genderRaw === "male" || genderRaw === "female" || genderRaw === "other"
				? genderRaw
				: null;
		const balanceRub = readOptionalNumberField(entry, "balanceRub") ?? 0;
		const balanceKopecks = readOptionalNumberField(entry, "balanceKopecks") ?? rublesToKopecks(balanceRub);
		const candidate = {
			...entry,
			id: entry.id,
			organizationId: readOptionalStringField(entry, "organizationId") ?? fallbackOrganizationId,
			status,
			fullName,
			birthDate: readOptionalStringField(entry, "birthDate") ?? null,
			gender,
			phone: readOptionalStringField(entry, "phone") ?? null,
			email: readOptionalStringField(entry, "email") ?? null,
			notes: readOptionalStringField(entry, "notes") ?? null,
			administrativeProfile: null,
			balanceRub,
			balanceKopecks,
			createdAt: readOptionalStringField(entry, "createdAt") ?? entry.updatedAt ?? nowIso,
			updatedAt: entry.updatedAt ?? nowIso,
		};
		const parsed = patientSchema.safeParse(candidate);
		const normalized: Patient = parsed.success
			? parsed.data
			: {
					id: entry.id,
					organizationId: candidate.organizationId,
					status,
					fullName,
					birthDate: candidate.birthDate,
					gender,
					phone: candidate.phone,
					email: candidate.email,
					notes: candidate.notes,
					administrativeProfile: null,
					balanceRub,
					balanceKopecks,
					createdAt: candidate.createdAt,
					updatedAt: candidate.updatedAt,
			  };
		hasChanges = true;
		hydrated.push(normalized);
	}

	if (!hasChanges || hydrated.length === 0) {
		return [...existing];
	}
	return mergeUniquePatientsById(existing, hydrated);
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
