/**
 * expressLabOrderHelper.ts — Единый SSOT хелпер быстрого оформления наряда ЗТЛ (Мандаты 8e, 8n, 8bf, 8zp).
 *
 * Консолидирует дублирующуюся логику экспресс-заказа из:
 * - apps/web/src/components/treatment-plans/networkSync/planLabOrderCreator.ts
 * - apps/web/src/components/odontogram/useOdontogramQuickActions.ts
 */

import { generateUuidV7, kopecksToRubles } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { addWorkingDaysRu, formatRuDate } from "./dentalLabCatalogData";
import {
	ONE_CLICK_LAB_DEFAULTS,
	calculateMaterialTotalCostKopecks,
} from "./labMath";
import { emitClinicEvent } from "../../lib/clinicEventBus";

export interface ExpressLabOrderRequest {
	readonly patientId: string;
	readonly doctorId?: string | null | undefined;
	readonly targetTeeth: readonly number[];
	readonly sourceContext?: "treatment_plan" | "odontogram" | string | undefined;
	readonly currentTierTitle?: string | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export interface ExpressLabOrderResult {
	readonly success: boolean;
	readonly order?: Record<string, unknown> | undefined;
	readonly error?: string | undefined;
}

/**
 * Оформляет экспресс-наряд ЗТЛ у кресла с базовыми клиническими параметрами (Цирконий A2).
 */
export async function submitExpressLabOrder({
	patientId,
	doctorId,
	targetTeeth,
	sourceContext,
	currentTierTitle,
	clinicTimezone,
}: ExpressLabOrderRequest): Promise<ExpressLabOrderResult> {
	if (!targetTeeth || targetTeeth.length === 0) {
		const msg = "Выберите зубы для оформления наряда ЗТЛ";
		showToast(msg, "warning");
		return { success: false, error: msg };
	}

	const tzCandidate = clinicTimezone?.trim();
	const tz = tzCandidate && isValidIanaTimeZone(tzCandidate) ? tzCandidate : DEFAULT_CLINIC_TIMEZONE;
	const due = addWorkingDaysRu(new Date(), ONE_CLICK_LAB_DEFAULTS.workingDays, tz);
	const dueDateIso = formatDateIsoInTimeZone(due, tz);
	const dueDateFormatted = formatRuDate(dueDateIso, tz);
	const isBridge = targetTeeth.length > 1;
	const priceKopecks = calculateMaterialTotalCostKopecks(
		ONE_CLICK_LAB_DEFAULTS.materialId,
		targetTeeth.length,
	);
	const priceRub = kopecksToRubles(priceKopecks);
	const toothFdiStr = targetTeeth.join(", ");

	const contextHeader = currentTierTitle
		? `• Наряд ЗТЛ из плана лечения (${currentTierTitle})`
		: sourceContext === "odontogram"
			? "• Экспресс-наряд ЗТЛ из одонтограммы"
			: "• Экспресс-наряд ЗТЛ";

	const constructionDescription = isBridge
		? `Мостовидный протез (${targetTeeth.length} ед.: ${targetTeeth.join("-")})`
		: "Одиночная коронка";

	const clinicalNotes = `${contextHeader}\n• Конструкция: ${constructionDescription}\n• Материал: ${ONE_CLICK_LAB_DEFAULTS.materialName}\n• Цвет: VITA Classical ${ONE_CLICK_LAB_DEFAULTS.colorVita}\n• Срок: ${ONE_CLICK_LAB_DEFAULTS.workingDays} рабочих дней (до ${dueDateFormatted})\n• Цементный зазор: ${ONE_CLICK_LAB_DEFAULTS.cementGapMicrons} мкм`;

	try {
		showToast(`Оформляем наряд ЗТЛ для зубов ${toothFdiStr}...`, "info", 2000);
		const res = await fetch("/api/lab/orders", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
				...denteClinicalMutationHeaders(),
			},
			body: JSON.stringify({
				patientId,
				doctorId: doctorId ?? null,
				toothFdi: toothFdiStr,
				material: ONE_CLICK_LAB_DEFAULTS.materialName,
				colorVita: ONE_CLICK_LAB_DEFAULTS.colorVita,
				dueDate: dueDateIso,
				clinicalNotes,
				priceRub,
				priceKopecks,
			}),
		});

		if (!res.ok) {
			let msg = "Ошибка создания наряда ЗТЛ на сервере";
			try {
				const errRaw: unknown = await res.json();
				msg = extractErrorMessageFromPayload(errRaw, msg, res.status);
			} catch (parseErr) {
				clientLogger.warn("[expressLabOrderHelper] Non-JSON error response:", parseErr);
			}
			clientLogger.warn("[expressLabOrderHelper] Lab order creation rejected", { status: res.status });
			throw new Error(msg);
		}

		const rawSaved: unknown = unwrapApiEnvelope(await res.json());
		const savedOrder = isPlainRecord(rawSaved) ? rawSaved : {};

		showToast(
			`Наряд ЗТЛ оформлен для зубов ${toothFdiStr} (Цирконий A2, срок до ${dueDateFormatted})`,
			"success",
			6000,
		);

		emitClinicEvent("lab:order-created", { ...savedOrder, order: savedOrder });

		return { success: true, order: savedOrder };
	} catch (err: unknown) {
		const message =
			err instanceof Error
				? err.message
				: "Не удалось оформить наряд в лабораторию";
		showToast(message, "error");
		return { success: false, error: message };
	}
}
