import {
	checkPatientBookingBlockDetails,
	isPatientBookingBlocked,
	loadNonContactablePatients,
} from "../patientArchiveReasonsAndBlacklistsQuery.js";
import type { TenantDb } from "../rls.js";

export class PatientDeceasedError extends Error {
	readonly statusCode = 403;
	readonly code = "PatientDeceased";

	constructor(
		message = "Карта пациента закрыта в связи со смертью. Запись на приём невозможна даже в экстренном порядке.",
	) {
		super(message);
		this.name = "PatientDeceasedError";
	}
}

export function useInMemory() {
	return process.env.DENTAL_STATE_PERSISTENCE === "off";
}

/**
 * Экстренность приёма определяется ТОЛЬКО структурными флагами запроса,
 * которые клиент выставляет явно в карточке острой боли
 * (allowEmergencyOverride / allowOverbooking / urgency).
 *
 * Прежний разбор свободного текста причины регуляркой («острая боль»,
 * «пульпит», «флюс»…) превращал плановое перелечивание каналов с диагнозом
 * в анамнезе в экстренный приём: молча снимались проверка чёрного списка,
 * архивной блокировки и занятости слота, а приёму ставился фейковый флаг
 * isOverbooking. Текст причины пишут люди о плановом лечении — решать,
 * экстренный ли это приём, должен администратор переключателем, а не regex.
 */
export function isEmergencyBookingOverride(input: {
	allowEmergencyOverride?: boolean | null | undefined;
	allowOverbooking?: boolean | null | undefined;
	urgency?: "routine" | "urgent" | "emergency" | null | undefined;
	isCito?: boolean | null | undefined;
	cito?: boolean | null | undefined;
}): boolean {
	// Клинический приоритет ("urgent" / cito) не равен праву обходить чёрный список,
	// архив и занятость слота: обход включается только явными флагами администратора
	// либо экстренным режимом "emergency".
	return Boolean(
		input?.allowEmergencyOverride ||
			input?.allowOverbooking ||
			input?.urgency === "emergency",
	);
}

/**
 * Валидация блокировок пациента (архив / черный список) с учетом исключения для острой боли.
 * Ст. 124 УК РФ (Неоказание помощи больному): экстренная запись живого пациента не блокируется,
 * НО статус DECEASED (смерть пациента) не обходится никогда — даже при allowEmergencyOverride.
 */
export async function assertPatientNotBlocked(
	organizationId: string,
	patientId: string,
	patientStatus?: string | null,
	isEmergencyOverride = false,
	tx?: Parameters<typeof checkPatientBookingBlockDetails>[2],
): Promise<void> {
	if (tx) {
		const nonContactable = await loadNonContactablePatients(
			tx as TenantDb,
			organizationId,
			[patientId],
		);
		if (nonContactable.get(patientId) === "deceased") {
			throw new PatientDeceasedError();
		}
	}

	if (isEmergencyOverride) {
		return;
	}

	if (patientStatus === "archived") {
		const details = await checkPatientBookingBlockDetails(
			organizationId,
			patientId,
			tx,
		);
		const reasonText = details.reason ? ` Причина: ${details.reason}.` : "";
		const legalText = details.legalBasis
			? ` Правовое основание: ${details.legalBasis}.`
			: "";
		throw new Error(
			`Пациент находится в архиве. Запись заблокирована.${reasonText}${legalText}`,
		);
	}

	const blockDetails = await checkPatientBookingBlockDetails(
		organizationId,
		patientId,
		tx,
	);
	if (blockDetails.isBlocked) {
		const reasonText = blockDetails.reason
			? ` Причина: ${blockDetails.reason}.`
			: "";
		const legalText = blockDetails.legalBasis
			? ` Правовое основание: ${blockDetails.legalBasis}.`
			: "";
		throw new Error(
			`Пациент внесен в черный список / архив. Запись заблокирована.${reasonText}${legalText}`,
		);
	}
}

export { isPatientBookingBlocked, checkPatientBookingBlockDetails };
