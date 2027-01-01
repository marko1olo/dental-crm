import { z } from "zod";
import { unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	settingsMutateUnknown,
	settingsRequestRawResult,
} from "../../../../services/settingsApi";
import {
	normalizeTaxationId,
	type CanonicalTaxationSystem,
} from "./TaxationCardTypes";

export interface FiscalAuthContext {
	settingsAccessHeaders?: () => Record<string, string>;
}

const clinicFiscalDtoSchema = z
	.object({
		taxationSystem: z.string().optional(),
		ofdProvider: z.string().nullable().optional(),
		ffdVersion: z.string().optional(),
		autoSendReceipt: z.boolean().optional(),
		allowAutonomousBuffer: z.boolean().optional(),
		cashBoxId: z.string().nullable().optional(),
		cashBoxName: z.string().nullable().optional(),
		kkmModel: z.string().nullable().optional(),
		kkmSerialNumber: z.string().nullable().optional(),
		branchId: z.string().nullable().optional(),
		kkmActive: z.boolean().optional(),
		agentSign: z.string().nullable().optional(),
	})
	.passthrough();

export interface ClinicFiscalResponseDto {
	readonly taxationSystem: CanonicalTaxationSystem;
	readonly ofdProvider?: string | null | undefined;
	readonly ffdVersion?: string | undefined;
	readonly autoSendReceipt?: boolean | undefined;
	readonly allowAutonomousBuffer?: boolean | undefined;
	readonly cashBoxId?: string | null | undefined;
	readonly cashBoxName?: string | null | undefined;
	readonly kkmModel?: string | null | undefined;
	readonly kkmSerialNumber?: string | null | undefined;
	readonly branchId?: string | null | undefined;
	readonly kkmActive?: boolean | undefined;
	readonly agentSign?: string | null | undefined;
}

function normalizeOfd(rawOfd: string | null | undefined): string | null | undefined {
	if (rawOfd === null) return null;
	if (rawOfd === "platform_ofd") return "platforma_ofd";
	return rawOfd;
}

function parseFiscalDto(raw: unknown): ClinicFiscalResponseDto {
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = clinicFiscalDtoSchema.safeParse(unwrapped);
	if (!parsed.success) {
		clientLogger.warn("[fiscalApiService] Invalid clinic fiscal response schema", {
			issues: parsed.error.issues.slice(0, 3),
		});
		throw new Error("Некорректный ответ сервера по настройкам кассы");
	}
	const d = parsed.data;
	return {
		...d,
		taxationSystem: normalizeTaxationId(d.taxationSystem),
		ofdProvider: normalizeOfd(d.ofdProvider),
	};
}

export function createFiscalAuthHeaders(
	auth: FiscalAuthContext | null | undefined,
	extra: Record<string, string> = {},
): Record<string, string> {
	const base = getDenteAuthHeaders(extra);
	if (auth && typeof auth.settingsAccessHeaders === "function") {
		return {
			...base,
			...auth.settingsAccessHeaders(),
			...extra,
		};
	}
	return base;
}

export async function fetchClinicFiscal(
	headers: Record<string, string>,
	signal?: AbortSignal,
): Promise<ClinicFiscalResponseDto> {
	const res = await settingsRequestRawResult("GET", "/api/settings/clinic/fiscal", undefined, {
		headers,
		...(signal ? { signal } : {}),
	});
	if (!res.ok) {
		clientLogger.warn("[fiscalApiService] Failed to fetch clinic fiscal", {
			status: res.status,
		});
		throw new Error(
			res.status === 401
				? "Требуется вход сотрудника клиники."
				: res.status === 403
					? "Недостаточно прав для просмотра настроек кассы."
					: "Не удалось загрузить настройки кассы и СНО. Повторите попытку.",
		);
	}
	return parseFiscalDto(res.data);
}

export async function putClinicFiscal(
	payload: Record<string, unknown>,
	headers: Record<string, string>,
): Promise<ClinicFiscalResponseDto> {
	const raw = await settingsMutateUnknown(
		"PUT",
		"/api/settings/clinic/fiscal",
		payload,
		{ headers },
		"Не удалось сохранить настройки кассы и СНО",
	);
	return parseFiscalDto(raw);
}
