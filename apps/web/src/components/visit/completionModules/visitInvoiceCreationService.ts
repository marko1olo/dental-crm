import { formatShortEntityCode, generateUuidV7, isValidUuid } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { logger } from "../../../utils/logger";
import { fetchWithHandling } from "../../../utils/networkUtils";
import type { ClinicalVisitCompletionResult, ClinicalEstimateItem } from "../clinicalVisitWorkflow";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export interface CreateVisitInvoiceParams {
	readonly effectiveVisitId: string;
	readonly effectivePatientId: string;
	readonly effectiveDoctorId?: string | null | undefined;
	readonly result: ClinicalVisitCompletionResult;
	readonly notes?: string | undefined;
}

export interface CreatedVisitInvoiceResult {
	readonly invoiceId: string;
	readonly invoiceNumber: string;
	readonly totalAmountRub: number;
	readonly isPersistedInDb: boolean;
}

const isUuid = (id: string | null | undefined): boolean =>
	typeof id === "string" && id.trim() === id && isValidUuid(id);

/**
 * Создание реального счёта в PostgreSQL 18 через Fastify API (POST /api/invoices).
 * Мандаты 8e, 8n: целочисленные расчеты, сквозная персистентность, soft fallback при сетевых сбоях.
 */
export async function createVisitInvoiceInApi(
	params: CreateVisitInvoiceParams,
): Promise<CreatedVisitInvoiceResult> {
	const { effectiveVisitId, effectivePatientId, effectiveDoctorId, result, notes } = params;

	if (!effectivePatientId || !isUuid(effectivePatientId)) {
		logger.error(
			`[visitInvoiceCreationService] Невалидный или отсутствующий patientId: "${effectivePatientId}". Счёт не может быть создан.`,
		);
		throw new Error(
			effectivePatientId
				? `Невозможно создать счёт: некорректный идентификатор пациента (${effectivePatientId}).`
				: "Невозможно создать счёт: пациент не выбран.",
		);
	}

	try {
		const mutationId = generateUuidV7();
		const invoicePayload = {
			visitId: isUuid(effectiveVisitId) ? effectiveVisitId : undefined,
			patientId: effectivePatientId,
			doctorId: isUuid(effectiveDoctorId) ? effectiveDoctorId : undefined,
			totalAmountRub: result.totalNetRub,
			totalAmountKopecks: result.totalNetKop,
			discountRub: result.totalDiscountRub,
			status: "issued" as const,
			documentType: "invoice" as const,
			items: (result.items || []).map((it: ClinicalEstimateItem) => ({
				serviceId: isUuid(it.id) ? it.id : undefined,
				serviceCode: it.code,
				serviceName: it.name,
				title: it.name,
				toothNumber: it.toothNumber,
				toothCode: it.toothNumber != null ? String(it.toothNumber) : null,
				priceRub: it.priceRub,
				unitPriceRub: it.priceRub,
				quantity: it.quantity || 1,
				discountRub: it.discountRub || 0,
				totalRub: it.totalRub,
			})),
			notes: notes || `Счёт по завершённому приёму ${effectiveVisitId}`,
			clientMutationId: mutationId,
		};

		const response = await fetchWithHandling("/api/invoices", {
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": mutationId,
			}),
			body: JSON.stringify(invoicePayload),
		});

		const data = (await response.json()) as {
			success?: boolean;
			invoice?: {
				id: string;
				invoiceNumber?: string;
				number?: string;
				totalAmountRub: number;
				status: string;
			};
		};

		if (data?.invoice?.id) {
			const inv = data.invoice;
			const realInvoiceNumber = inv.invoiceNumber || inv.number || `СЧ-${formatShortEntityCode(inv.id, 8)}`;

			if (typeof window !== "undefined") {
				emitClinicEvent("invoice:created", {
							invoiceId: inv.id,
							patientId: effectivePatientId,
							visitId: effectiveVisitId,
							totalAmountRub: inv.totalAmountRub,
						});
			}

			return {
				invoiceId: inv.id,
				invoiceNumber: realInvoiceNumber,
				totalAmountRub: inv.totalAmountRub,
				isPersistedInDb: true,
			};
		}

		throw new Error("Сервер не вернул сформированный счёт. Повторите попытку создания счёта.");
	} catch (err) {
		logger.error(
			"[visitInvoiceCreationService] Ошибка сохранения счёта в PostgreSQL 18:",
			err,
		);
		const message =
			err instanceof Error && err.message
				? err.message
				: "Не удалось сохранить счёт в базе данных. Проверьте соединение с сервером.";
		throw new Error(message);
	}
}
