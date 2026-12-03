import { z } from "zod";
import { unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	getDenteAuthHeaders,
} from "../../../../lib/denteRequestHeaders";
import { generateUuidV7 } from "../../../warranty/warrantyIdUtils";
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
		ofdProvider: z.string().optional(),
		ffdVersion: z.string().optional(),
		autoSendReceipt: z.boolean().optional(),
		allowAutonomousBuffer: z.boolean().optional(),
		cashBoxId: z.string().optional(),
		cashBoxName: z.string().optional(),
		kkmModel: z.string().optional(),
		kkmSerialNumber: z.string().optional(),
		branchId: z.string().optional(),
		kkmActive: z.boolean().optional(),
		agentSign: z.string().optional(),
	})
	.passthrough();

export interface ClinicFiscalResponseDto {
	readonly taxationSystem: CanonicalTaxationSystem;
	readonly ofdProvider?: string | undefined;
	readonly ffdVersion?: string | undefined;
	readonly autoSendReceipt?: boolean | undefined;
	readonly allowAutonomousBuffer?: boolean | undefined;
	readonly cashBoxId?: string | undefined;
	readonly cashBoxName?: string | undefined;
	readonly kkmModel?: string | undefined;
	readonly kkmSerialNumber?: string | undefined;
	readonly branchId?: string | undefined;
	readonly kkmActive?: boolean | undefined;
	readonly agentSign?: string | undefined;
}

function normalizeOfd(rawOfd: string | undefined): string | undefined {
	if (rawOfd === "platform_ofd") return "platforma_ofd";
	return rawOfd;
}

function parseFiscalDto(raw: unknown): ClinicFiscalResponseDto | null {
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = clinicFiscalDtoSchema.safeParse(unwrapped);
	if (!parsed.success) return null;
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
): Promise<ClinicFiscalResponseDto | null> {
	const res = await fetch("/api/settings/clinic/fiscal", {
		method: "GET",
		headers,
	});
	if (!res.ok) return null;
	const raw: unknown = await res.json();
	return parseFiscalDto(raw);
}

export async function putClinicFiscal(
	payload: Record<string, unknown>,
	headers: Record<string, string>,
): Promise<ClinicFiscalResponseDto> {
	const res = await fetch("/api/settings/clinic/fiscal", {
		method: "PUT",
		headers: denteClinicalMutationHeaders({
			...headers,
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(payload),
	});
	if (!res.ok) {
		throw new Error("Не удалось сохранить настройки кассы и СНО");
	}
	const raw: unknown = await res.json();
	const parsed = parseFiscalDto(raw);
	if (!parsed) {
		throw new Error("Некорректный ответ сервера по настройкам кассы");
	}
	return parsed;
}
