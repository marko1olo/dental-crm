import {
	clinicLocaleCodeSchema,
	generateUuidV7,
	patientSchema,
	type ClinicLocaleCode,
	type Patient,
} from "@dental/shared";
import type { QueryClient } from "@tanstack/react-query";
import { isSupportedUiLocale, type SupportedUiLocale } from "../../i18n/types.js";
import { readApiErrorMessage, unwrapApiEnvelope } from "../../lib/apiResponseHandler.js";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders.js";
import { clinicQueryKeys, resolveActiveClinicQueryOrgId } from "../../lib/query/index.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { useAppStore } from "../../store/appStore.js";

export function resolvePatientPreferredLocale(
	patient: unknown,
): SupportedUiLocale | null {
	if (!patient || typeof patient !== "object" || Array.isArray(patient)) {
		return null;
	}
	const directAdmin = Reflect.get(patient, "administrativeProfile");
	if (
		directAdmin &&
		typeof directAdmin === "object" &&
		!Array.isArray(directAdmin)
	) {
		const rawLocale = Reflect.get(directAdmin, "preferredLocale");
		if (typeof rawLocale === "string" && isSupportedUiLocale(rawLocale)) {
			return rawLocale;
		}
	}
	const directField = Reflect.get(patient, "preferredLocale");
	if (typeof directField === "string" && isSupportedUiLocale(directField)) {
		return directField;
	}
	return null;
}

export function applySavedPatientToCaches(
	savedPatient: Patient,
	queryClient?: QueryClient,
): void {
	useAppStore.getState().setDashboard((current) => {
		if (!current || !Array.isArray(current.patients)) {
			return current;
		}
		return {
			...current,
			patients: current.patients.map((existing) =>
				existing.id === savedPatient.id ? savedPatient : existing,
			),
		};
	});

	if (!queryClient) return;
	const orgId = resolveActiveClinicQueryOrgId();
	queryClient.setQueryData(
		clinicQueryKeys.patients.detail(orgId, savedPatient.id),
		savedPatient,
	);
	void queryClient.invalidateQueries({
		queryKey: clinicQueryKeys.patients.all(orgId),
	});
}

export interface SavePatientPreferredLocaleParams {
	readonly patientId: string;
	readonly preferredLocale: ClinicLocaleCode | SupportedUiLocale | null;
	readonly queryClient?: QueryClient | undefined;
	readonly fetchFn?: typeof fetch | undefined;
}

export type SavePatientPreferredLocaleResult =
	| { readonly ok: true; readonly patient: Patient }
	| { readonly ok: false; readonly message: string; readonly status: number | null };

export async function savePatientPreferredLocale(
	params: SavePatientPreferredLocaleParams,
): Promise<SavePatientPreferredLocaleResult> {
	const trimmedPatientId = params.patientId.trim();
	if (!trimmedPatientId) {
		return { ok: false, message: "Не указан пациент", status: null };
	}

	let validatedLocale: ClinicLocaleCode | null = null;
	if (params.preferredLocale !== null) {
		const parsedLocale = clinicLocaleCodeSchema.safeParse(params.preferredLocale);
		if (!parsedLocale.success) {
			return { ok: false, message: "Неподдерживаемый язык бланков", status: null };
		}
		validatedLocale = parsedLocale.data;
	}

	const fetchImpl = params.fetchFn ?? fetch;
	try {
		const res = await fetchImpl(
			`/api/patients/${encodeURIComponent(trimmedPatientId)}/administrative-profile`,
			{
				method: "PUT",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({ preferredLocale: validatedLocale }),
			},
		);

		if (!res.ok) {
			const message = await readApiErrorMessage(
				res,
				"Не удалось сохранить язык бланков в карточке пациента",
			);
			clientLogger.warn("[patientLocalePersistence] Failed to save preferredLocale", {
				patientId: trimmedPatientId,
				status: res.status,
				message,
			});
			return { ok: false, message, status: res.status };
		}

		const rawJson: unknown = await res.json();
		const unwrapped = unwrapApiEnvelope(rawJson);
		const parsedPatient = patientSchema.safeParse(unwrapped);
		if (!parsedPatient.success) {
			clientLogger.warn("[patientLocalePersistence] Invalid patient payload after preferredLocale save", {
				patientId: trimmedPatientId,
				issues: parsedPatient.error.issues,
			});
			return {
				ok: false,
				message: "Сервер вернул некорректные данные карточки пациента",
				status: res.status,
			};
		}

		applySavedPatientToCaches(parsedPatient.data, params.queryClient);
		return { ok: true, patient: parsedPatient.data };
	} catch (err: unknown) {
		clientLogger.warn("[patientLocalePersistence] Network error saving preferredLocale", err, {
			patientId: trimmedPatientId,
		});
		return {
			ok: false,
			message:
				err instanceof Error
					? err.message
					: "Ошибка сети при сохранении языка бланков",
			status: null,
		};
	}
}
