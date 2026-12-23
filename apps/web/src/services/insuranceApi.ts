/**
 * insuranceApi.ts — Canonical SSOT HTTP client for DMS Insurance, Guarantee Letters & Claims Registries.
 *
 * Invariants:
 * - Auth strictly uses `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Mutations send RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Inline template literals inside `fetch(...)` preserve exact route-caller topology.
 * - Zero silent catches, zero `any`, strict Zod validation via `readAndValidateJsonResponse`.
 */

import {
	generateUuidV7,
	type AddDmsRegistryItemsBody,
	type CreateDmsBillingRegistryBody,
	type DmsCoverageCheckRequest,
	type DmsSplitCalculationItem,
	type ParseDmsGuaranteeDocumentInput,
	type ReconcileDmsBankPaymentBody,
	type RecordDmsMeeDefectBody,
} from "@dental/shared";
import { z } from "zod";
import { HttpResponseError } from "../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../lib/denteRequestHeaders";
import {
	buildCleanReadHeaders,
	buildOptionalQuerySuffix,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "./emrApi";

export interface InsuranceMutationOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

function buildInsuranceMutationHeaders(
	options?: InsuranceMutationOptions,
): Record<string, string> {
	const merged: Record<string, string> = {
		"Content-Type": "application/json",
		"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
	};
	if (options?.headers) {
		for (const [k, v] of Object.entries(options.headers)) {
			if (k.toLowerCase() !== "x-dente-admin-secret") {
				merged[k] = v;
			}
		}
	}
	return denteClinicalMutationHeaders(merged);
}

const genericRecordSchema = z.record(z.string(), z.unknown());
const genericArraySchema = z.array(z.unknown());

export const insuranceInsurersResponseSchema = z
	.object({
		insurers: z.array(
			z
				.object({
					key: z.string(),
					name: z.string(),
					shortName: z.string().optional(),
					inn: z.string().optional(),
					isPartner: z.boolean().optional(),
				})
				.passthrough(),
		),
		contracts: z
			.array(
				z
					.object({
						key: z.string(),
						name: z.string(),
						shortName: z.string().optional(),
						contractId: z.string(),
						annualLimitRub: z.number().nullable().optional(),
						patientFranchisePct: z.number().optional(),
						isPartner: z.boolean().optional(),
					})
					.passthrough(),
			)
			.optional(),
	})
	.passthrough();

export type InsuranceInsurersResponse = z.infer<
	typeof insuranceInsurersResponseSchema
>;

export async function fetchInsuranceContractsApi(
	options?: ReadApiRequestOptions,
): Promise<unknown[]> {
	const res = await fetch("/api/insurance/contracts", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericArraySchema,
		"insuranceApi",
		"договоров ДМС",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"договоров ДМС",
				"Договоры ДМС клиники не найдены.",
			),
	);
}

export async function fetchInsuranceInsurersApi(
	options?: ReadApiRequestOptions,
): Promise<InsuranceInsurersResponse> {
	const res = await fetch("/api/insurance/insurers", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		insuranceInsurersResponseSchema,
		"insuranceApi",
		"справочника страховых компаний",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"справочника страховых компаний",
				"Справочник страховых компаний недоступен.",
			),
	);
}

export async function fetchInsuranceContractDetailApi(
	contractId: string,
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const id = contractId.trim();
	if (!id) {
		throw new HttpResponseError("Укажите договор ДМС.", 400);
	}
	const res = await fetch(`/api/insurance/contracts/${encodeURIComponent(id)}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"условий договора ДМС",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"условий договора ДМС",
				"Договор ДМС не найден.",
			),
	);
}

export interface CalculateContractCoverageInput {
	readonly usedAnnualAmountKopecks?: number | undefined;
	readonly usedAnnualAmountRub?: number | undefined;
	readonly items: ReadonlyArray<{
		readonly serviceId?: string | undefined;
		readonly serviceName: string;
		readonly category: "therapy" | "surgery" | "ortho" | "hygiene";
		readonly priceRub: number;
		readonly quantity?: number | undefined;
	}>;
}

export async function calculateInsuranceContractCoverageApi(
	contractId: string,
	input: CalculateContractCoverageInput,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const id = contractId.trim();
	if (!id) {
		throw new HttpResponseError("Укажите договор ДМС для расчёта покрытия.", 400);
	}
	const res = await fetch(
		`/api/insurance/contracts/${encodeURIComponent(id)}/calculate-coverage`,
		{
			method: "POST",
			headers: buildInsuranceMutationHeaders(options),
			body: JSON.stringify(input),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"расчёта покрытия по договору ДМС",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"расчёта покрытия по договору ДМС",
				"Договор ДМС не найден или неактивен.",
			),
	);
}

export async function checkDmsCoverageApi(
	input: DmsCoverageCheckRequest,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/insurance/coverage-check", {
		method: "POST",
		headers: buildInsuranceMutationHeaders(options),
		body: JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"проверки покрытия ДМС",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"проверки покрытия ДМС",
				"Гарантийное письмо или полис пациента не найдены.",
			),
	);
}

export interface SplitDmsInvoiceInput {
	readonly letterId?: string | undefined;
	readonly contractId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly visitDate?: string | undefined;
	readonly isEmergency?: boolean | undefined;
	readonly hasAcutePain?: boolean | undefined;
	readonly items: readonly DmsSplitCalculationItem[];
}

export async function calculateDmsSplitInvoiceApi(
	input: SplitDmsInvoiceInput,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/insurance/split-invoice", {
		method: "POST",
		headers: buildInsuranceMutationHeaders(options),
		body: JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"разделения счёта между страховой и пациентом",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"разделения счёта между страховой и пациентом",
				"Не найдены данные полиса для расчёта.",
			),
	);
}

export async function fetchGuaranteeLettersApi(
	params?: {
		readonly patientId?: string | undefined;
		readonly status?: string | undefined;
		readonly search?: string | undefined;
	},
	options?: ReadApiRequestOptions,
): Promise<unknown[]> {
	const search = new URLSearchParams();
	if (params?.patientId) search.set("patientId", params.patientId);
	if (params?.status) search.set("status", params.status);
	if (params?.search) search.set("search", params.search);
	const query = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/insurance/guarantee-letters${query}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericArraySchema,
		"insuranceApi",
		"гарантийных писем ДМС",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"гарантийных писем ДМС",
				"Гарантийные письма не найдены.",
			),
	);
}

export async function fetchGuaranteeLetterDetailApi(
	letterId: string,
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const id = letterId.trim();
	if (!id) {
		throw new HttpResponseError("Укажите гарантийное письмо.", 400);
	}
	const res = await fetch(
		`/api/insurance/guarantee-letters/${encodeURIComponent(id)}`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"данных гарантийного письма",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"данных гарантийного письма",
				"Гарантийное письмо не найдено.",
			),
	);
}

export async function createGuaranteeLetterApi(
	payload: Record<string, unknown>,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/insurance/guarantee-letters", {
		method: "POST",
		headers: buildInsuranceMutationHeaders(options),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"сохранения гарантийного письма",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сохранения гарантийного письма",
				"Пациент или договор ДМС не найдены.",
			),
	);
}

export async function updateGuaranteeLetterApi(
	letterId: string,
	payload: Record<string, unknown>,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const id = letterId.trim();
	if (!id) {
		throw new HttpResponseError("Укажите гарантийное письмо для обновления.", 400);
	}
	const res = await fetch(
		`/api/insurance/guarantee-letters/${encodeURIComponent(id)}`,
		{
			method: "PUT",
			headers: buildInsuranceMutationHeaders(options),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"обновления гарантийного письма",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"обновления гарантийного письма",
				"Гарантийное письмо не найдено.",
			),
	);
}

export async function cancelGuaranteeLetterApi(
	letterId: string,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const id = letterId.trim();
	if (!id) {
		throw new HttpResponseError("Укажите гарантийное письмо для аннулирования.", 400);
	}
	const res = await fetch(
		`/api/insurance/guarantee-letters/${encodeURIComponent(id)}`,
		{
			method: "DELETE",
			headers: buildInsuranceMutationHeaders(options),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"аннулирования гарантийного письма",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"аннулирования гарантийного письма",
				"Гарантийное письмо не найдено.",
			),
	);
}

export interface RecordGuaranteeLetterUsageInput {
	readonly amountKopecks: number;
	readonly invoiceId?: string | undefined;
	readonly notes?: string | undefined;
	readonly isEmergency?: boolean | undefined;
	readonly hasAcutePain?: boolean | undefined;
}

export async function recordGuaranteeLetterUsageApi(
	letterId: string,
	input: RecordGuaranteeLetterUsageInput,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const id = letterId.trim();
	if (!id) {
		throw new HttpResponseError("Укажите гарантийное письмо для списания лимита.", 400);
	}
	if (!Number.isInteger(input.amountKopecks) || input.amountKopecks <= 0) {
		throw new HttpResponseError("Сумма списания по письму должна быть больше нуля.", 400);
	}
	const res = await fetch(
		`/api/insurance/guarantee-letters/${encodeURIComponent(id)}/record-usage`,
		{
			method: "POST",
			headers: buildInsuranceMutationHeaders(options),
			body: JSON.stringify(input),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"списания лимита по гарантийному письму",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"списания лимита по гарантийному письму",
				"Гарантийное письмо не найдено.",
			),
	);
}

export async function parseDmsGuaranteeDocumentApi(
	input: ParseDmsGuaranteeDocumentInput,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/insurance/guarantee-letters/parse-document", {
		method: "POST",
		headers: buildInsuranceMutationHeaders(options),
		body: JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"распознавания гарантийного письма",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"распознавания гарантийного письма",
				"Пациент для привязки письма не найден.",
			),
	);
}

export interface QuickAttachDmsPolicyInput {
	readonly patientId: string;
	readonly insurerKey: string;
	readonly policyNumber: string;
	readonly patientFullName?: string | undefined;
	readonly patientBirthDate?: string | undefined;
	readonly isEmergency?: boolean | undefined;
	readonly maxCoverageKopecks?: number | undefined;
}

export async function quickAttachDmsPolicyApi(
	input: QuickAttachDmsPolicyInput,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/insurance/quick-attach", {
		method: "POST",
		headers: buildInsuranceMutationHeaders(options),
		body: JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"быстрой привязки полиса ДМС",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"быстрой привязки полиса ДМС",
				"Пациент не найден в клинике.",
			),
	);
}

export interface DmsPreAuthRequestInput {
	readonly letterId?: string | undefined;
	readonly patientId: string;
	readonly contractId?: string | undefined;
	readonly insurerKey?: string | undefined;
	readonly insurerName?: string | undefined;
	readonly policyNumber?: string | undefined;
	readonly curatorFullName?: string | undefined;
	readonly curatorPhone?: string | undefined;
	readonly estimatedCostKopecks?: number | undefined;
	readonly notes?: string | undefined;
}

export async function requestDmsPreAuthApi(
	input: DmsPreAuthRequestInput,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/insurance/pre-auth/request", {
		method: "POST",
		headers: buildInsuranceMutationHeaders(options),
		body: JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"запроса предварительного согласования ДМС",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"запроса предварительного согласования ДМС",
				"Пациент или гарантийное письмо не найдены.",
			),
	);
}

export type DmsLetterTransitionStatus =
	| "draft"
	| "pending_approval"
	| "approved"
	| "active"
	| "billed"
	| "paid"
	| "exhausted"
	| "expired"
	| "cancelled";

export async function transitionDmsLetterStatusApi(
	input: {
		readonly letterId: string;
		readonly status: DmsLetterTransitionStatus;
		readonly notes?: string | undefined;
		readonly resolutionReason?: string | undefined;
	},
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/insurance/claims/transition-status", {
		method: "POST",
		headers: buildInsuranceMutationHeaders(options),
		body: JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"смены статуса гарантийного письма",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"смены статуса гарантийного письма",
				"Гарантийное письмо не найдено.",
			),
	);
}

async function fetchInsuranceRegistryResponse(
	params?: {
		readonly insurerKey?: string | undefined;
		readonly contractId?: string | undefined;
		readonly patientId?: string | undefined;
		readonly format?: "xml" | "csv" | undefined;
	},
	options?: ReadApiRequestOptions,
): Promise<Response> {
	const search = new URLSearchParams();
	if (params?.insurerKey) search.set("insurerKey", params.insurerKey);
	if (params?.contractId) search.set("contractId", params.contractId);
	if (params?.patientId) search.set("patientId", params.patientId);
	if (params?.format) search.set("format", params.format);
	const query = buildOptionalQuerySuffix(search);
	return fetch(`/api/insurance/registry${query}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function downloadInsuranceRegistryBlobApi(
	format: "xml" | "csv",
	options?: ReadApiRequestOptions,
): Promise<{ readonly blob: Blob }> {
	const res = await fetchInsuranceRegistryResponse({ format }, options);
	if (!res.ok) {
		throw new HttpResponseError("Не удалось сформировать реестр счетов ДМС", res.status);
	}
	return { blob: await res.blob() };
}

export async function fetchInsuranceRegistryApi(
	params?: {
		readonly insurerKey?: string | undefined;
		readonly contractId?: string | undefined;
		readonly patientId?: string | undefined;
	},
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetchInsuranceRegistryResponse(params, options);
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"реестра оказанных услуг ДМС",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"реестра оказанных услуг ДМС",
				"Реестр услуг ДМС не найден.",
			),
	);
}

export async function createDmsBillingRegistryApi(
	input: CreateDmsBillingRegistryBody,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/insurance/dms-registries", {
		method: "POST",
		headers: buildInsuranceMutationHeaders(options),
		body: JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"создания реестра счетов ДМС",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"создания реестра счетов ДМС",
				"Договор ДМС не найден.",
			),
	);
}

export async function fetchDmsBillingRegistryDetailApi(
	registryId: string,
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const id = registryId.trim();
	if (!id) {
		throw new HttpResponseError("Укажите реестр ДМС.", 400);
	}
	const res = await fetch(
		`/api/insurance/dms-registries/${encodeURIComponent(id)}?format=json`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"деталей реестра ДМС",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"деталей реестра ДМС",
				"Реестр ДМС не найден.",
			),
	);
}

export async function addDmsBillingRegistryItemsApi(
	registryId: string,
	input: AddDmsRegistryItemsBody,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const id = registryId.trim();
	if (!id) {
		throw new HttpResponseError("Укажите реестр ДМС для добавления услуг.", 400);
	}
	const res = await fetch(
		`/api/insurance/dms-registries/${encodeURIComponent(id)}/items`,
		{
			method: "POST",
			headers: buildInsuranceMutationHeaders(options),
			body: JSON.stringify(input),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"включения услуг в реестр ДМС",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"включения услуг в реестр ДМС",
				"Реестр ДМС не найден.",
			),
	);
}

export async function submitDmsBillingRegistryApi(
	registryId: string,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const id = registryId.trim();
	if (!id) {
		throw new HttpResponseError("Укажите реестр ДМС для отправки в страховую.", 400);
	}
	const res = await fetch(
		`/api/insurance/dms-registries/${encodeURIComponent(id)}/submit`,
		{
			method: "POST",
			headers: buildInsuranceMutationHeaders(options),
			body: JSON.stringify({}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"отправки реестра в страховую",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"отправки реестра в страховую",
				"Реестр ДМС не найден.",
			),
	);
}

export async function recordDmsMeeDefectsApi(
	registryId: string,
	input: RecordDmsMeeDefectBody,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const id = registryId.trim();
	if (!id) {
		throw new HttpResponseError("Укажите реестр ДМС для фиксации замечаний экспертизы.", 400);
	}
	const res = await fetch(
		`/api/insurance/dms-registries/${encodeURIComponent(id)}/mee-defects`,
		{
			method: "POST",
			headers: buildInsuranceMutationHeaders(options),
			body: JSON.stringify(input),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"фиксации замечаний экспертизы ДМС",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"фиксации замечаний экспертизы ДМС",
				"Реестр ДМС не найден.",
			),
	);
}

export async function reconcileDmsRegistryPaymentApi(
	registryId: string,
	input: ReconcileDmsBankPaymentBody,
	options?: InsuranceMutationOptions,
): Promise<Record<string, unknown>> {
	const id = registryId.trim();
	if (!id) {
		throw new HttpResponseError("Укажите реестр ДМС для сверки оплаты.", 400);
	}
	const res = await fetch(
		`/api/insurance/dms-registries/${encodeURIComponent(id)}/reconcile`,
		{
			method: "POST",
			headers: buildInsuranceMutationHeaders(options),
			body: JSON.stringify(input),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"insuranceApi",
		"сверки оплаты реестра ДМС",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сверки оплаты реестра ДМС",
				"Реестр ДМС не найден.",
			),
	);
}
