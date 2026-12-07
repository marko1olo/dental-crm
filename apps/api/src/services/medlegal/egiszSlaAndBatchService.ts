import {
	type EgiszBatchSignMoBody,
	type EgiszDssSignRequestBody,
	type EgiszSlaMonitorQuery,
} from "@dental/shared";
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import { executeSignDetachedGost } from "../../crypto/cryptoProCliEngine.js";
import {
	resolveCryptoProDssConfig,
	signDocumentWithCryptoProDssOffTx,
} from "../../crypto/cryptoProDssAdapter.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { egiszOutbox } from "../../db/schema.js";
import { createApiLogger } from "../../observability/logger.js";
import { appendEgiszAuditLog } from "../egisz/EgiszAuditService.js";
import { MedLegalDomainError } from "./signingEngine/types.js";

const egiszSlaLogger = createApiLogger("egiszSlaAndBatchService");

/** Фиксированные официальные праздничные даты РФ (ст. 112 ТК РФ), формат MM-DD. */
const RF_FIXED_HOLIDAY_MM_DD = new Set<string>([
	"01-01",
	"01-02",
	"01-03",
	"01-04",
	"01-05",
	"01-06",
	"01-07",
	"01-08",
	"02-23",
	"03-08",
	"05-01",
	"05-09",
	"06-12",
	"11-04",
]);

function formatLocalDateParts(
	date: Date,
	timeZone: string,
): { yyyyMmDd: string; mmDd: string; weekdayShort: string } {
	const dateFmt = new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(date);
	const weekdayShort = new Intl.DateTimeFormat("en-US", {
		timeZone,
		weekday: "short",
	}).format(date);
	return {
		yyyyMmDd: dateFmt,
		mmDd: dateFmt.slice(5, 10),
		weekdayShort,
	};
}

export function isRussianBusinessDay(
	date: Date,
	options?: {
		timeZone?: string | undefined;
		extraHolidays?: ReadonlySet<string> | undefined;
		extraWorkingDays?: ReadonlySet<string> | undefined;
	},
): boolean {
	const timeZone = options?.timeZone || "Europe/Moscow";
	const { yyyyMmDd, mmDd, weekdayShort } = formatLocalDateParts(date, timeZone);

	if (options?.extraWorkingDays?.has(yyyyMmDd)) {
		return true;
	}
	if (options?.extraHolidays?.has(yyyyMmDd) || RF_FIXED_HOLIDAY_MM_DD.has(mmDd)) {
		return false;
	}
	return weekdayShort !== "Sat" && weekdayShort !== "Sun";
}

/**
 * Приказ Минздрава РФ № 209н: срок передачи СЭМД в РЭМД — 1 рабочий день
 * с пропуском выходных (Сб/Вс) и нерабочих праздничных дней РФ.
 */
export function addRussianBusinessDays(
	startAt: Date,
	businessDays = 1,
	options?: {
		timeZone?: string | undefined;
		extraHolidays?: ReadonlySet<string> | undefined;
		extraWorkingDays?: ReadonlySet<string> | undefined;
	},
): { deadlineAt: Date; skippedNonWorkingDays: number } {
	let cursor = new Date(startAt.getTime());
	let counted = 0;
	let skippedNonWorkingDays = 0;
	let safetyGuard = 0;

	while (counted < businessDays && safetyGuard < 30) {
		cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000);
		safetyGuard++;
		if (isRussianBusinessDay(cursor, options)) {
			counted++;
		} else {
			skippedNonWorkingDays++;
		}
	}

	return { deadlineAt: cursor, skippedNonWorkingDays };
}

export type EgiszSlaState =
	| "registered"
	| "skipped_opt_out"
	| "within_sla"
	| "sla_warning"
	| "sla_breached";

export interface EgiszSlaMonitorItem {
	outboxId: string;
	visitId: string | null;
	patientId: string;
	docTypeNsiCode: string;
	status: string;
	signingMode: string;
	signedAtIso: string;
	slaDeadlineAtIso: string;
	remainingMinutes: number;
	slaState: EgiszSlaState;
	flkErrorCode: string | null;
	flkHumanHint: string | null;
}

export function classifyEgiszSlaState(
	row: {
		status: string;
		doctorSignedAt: Date | null;
		createdAt: Date;
		remdSlaDeadlineAt: Date | null;
	},
	now: Date = new Date(),
): { slaState: EgiszSlaState; deadlineAt: Date; remainingMinutes: number } {
	const signedAt = row.doctorSignedAt ?? row.createdAt;
	const deadlineAt =
		row.remdSlaDeadlineAt ?? addRussianBusinessDays(signedAt, 1).deadlineAt;
	const remainingMinutes = Math.round(
		(deadlineAt.getTime() - now.getTime()) / 60_000,
	);

	if (
		row.status === "registered_in_remd" ||
		row.status === "delivered_to_epgu" ||
		row.status === "registered"
	) {
		return { slaState: "registered", deadlineAt, remainingMinutes };
	}
	if (row.status === "skipped_patient_opt_out") {
		return { slaState: "skipped_opt_out", deadlineAt, remainingMinutes };
	}
	if (remainingMinutes < 0) {
		return { slaState: "sla_breached", deadlineAt, remainingMinutes };
	}
	if (remainingMinutes <= 240) {
		return { slaState: "sla_warning", deadlineAt, remainingMinutes };
	}
	return { slaState: "within_sla", deadlineAt, remainingMinutes };
}

export async function listEgiszSlaMonitorInTx(
	tx: TenantDb,
	organizationId: string,
	query: EgiszSlaMonitorQuery,
	now: Date = new Date(),
): Promise<{
	summary: {
		total: number;
		withinSla: number;
		warning: number;
		breached: number;
		registered: number;
		skippedOptOut: number;
	};
	items: EgiszSlaMonitorItem[];
}> {
	const rows = await tx
		.select()
		.from(egiszOutbox)
		.where(eq(egiszOutbox.organizationId, organizationId))
		.orderBy(desc(egiszOutbox.createdAt), desc(egiszOutbox.id))
		.limit(query.limit);

	const summary = {
		total: 0,
		withinSla: 0,
		warning: 0,
		breached: 0,
		registered: 0,
		skippedOptOut: 0,
	};

	const items: EgiszSlaMonitorItem[] = [];
	for (const row of rows) {
		const { slaState, deadlineAt, remainingMinutes } = classifyEgiszSlaState(
			row,
			now,
		);
		summary.total++;
		if (slaState === "registered") summary.registered++;
		else if (slaState === "skipped_opt_out") summary.skippedOptOut++;
		else if (slaState === "sla_breached") summary.breached++;
		else if (slaState === "sla_warning") summary.warning++;
		else summary.withinSla++;

		if (
			query.onlyBreachedOrWarning === "true" &&
			slaState !== "sla_breached" &&
			slaState !== "sla_warning"
		) {
			continue;
		}

		items.push({
			outboxId: row.id,
			visitId: row.visitId,
			patientId: row.patientId,
			docTypeNsiCode: row.docTypeNsiCode,
			status: row.status,
			signingMode: row.signingMode,
			signedAtIso: (row.doctorSignedAt ?? row.createdAt).toISOString(),
			slaDeadlineAtIso: deadlineAt.toISOString(),
			remainingMinutes,
			slaState,
			flkErrorCode: row.flkErrorCode,
			flkHumanHint: row.flkHumanHint,
		});
	}

	return { summary, items };
}

export interface DecodedFlkError {
	flkErrorCode: string;
	flkHumanHint: string;
}

/**
 * Декодер ошибок форматно-логического контроля (ФЛК) РЭМД / N3.Health
 * в понятные врачу и администратору действия.
 */
export function decodeEgiszFlkError(
	rawMessage: string | null | undefined,
	errorClass?: string | null | undefined,
): DecodedFlkError {
	const msg = (rawMessage ?? "").trim();
	const lower = msg.toLowerCase();

	if (lower.includes("снилс") || lower.includes("1.2.643.100.3") || lower.includes("snils")) {
		return {
			flkErrorCode: "FLK_SNILS_MISSING_OR_INVALID",
			flkHumanHint:
				"Проверьте СНИЛС пациента и врача (11 цифр с контрольной суммой) в карточке и профиле сотрудника.",
		};
	}
	if (
		lower.includes("подпись мо") ||
		lower.includes("организации") ||
		lower.includes("mo_signature") ||
		lower.includes("signature")
	) {
		return {
			flkErrorCode: "FLK_MO_UKEP_SIGNATURE_INVALID",
			flkHumanHint:
				"Подпишите пакет УКЭП медицинской организации (руководителя) через пакетную подпись или КриптоПро DSS.",
		};
	}
	if (
		lower.includes("frmo") ||
		lower.includes("oid") ||
		lower.includes("1.2.643.5.1.13")
	) {
		return {
			flkErrorCode: "FLK_OID_FRMO_MISMATCH",
			flkHumanHint:
				"Уточните OID клиники в ФРМО и код должности врача по справочнику ФРМР в настройках клиники.",
		};
	}
	if (lower.includes("сертификат") || lower.includes("expired") || lower.includes("revoked")) {
		return {
			flkErrorCode: "FLK_CERT_EXPIRED_OR_REVOKED",
			flkHumanHint:
				"Срок действия сертификата УКЭП истёк или он отозван. Обновите сертификат и переподпишите СЭМД.",
		};
	}
	if (lower.includes("schema") || lower.includes("cda") || lower.includes("xsd")) {
		return {
			flkErrorCode: "FLK_CDA_SCHEMA_VALIDATION",
			flkHumanHint:
				"Нарушена структура XML СЭМД (разделы CDA R2 / МКБ-10 / дата приёма). Переформируйте XML из осмотра.",
		};
	}

	return {
		flkErrorCode: errorClass ? `FLK_${errorClass.toUpperCase().slice(0, 32)}` : "FLK_REMD_REJECTED",
		flkHumanHint: msg
			? `РЭМД отклонил документ: ${msg.slice(0, 220)}`
			: "РЭМД отклонил документ на проверке ФЛК. Проверьте реквизиты пациента, врача и подписи.",
	};
}

function assertEgiszRowsSignable(
	rows: ReadonlyArray<{ id: string; status: string }>,
): void {
	for (const row of rows) {
		if (row.status === "skipped_patient_opt_out") {
			throw new MedLegalDomainError(
				409,
				"PatientEgiszOptOut",
				`Запись ${row.id} заблокирована отказом пациента от передачи данных в ЕГИСЗ.`,
			);
		}
		if (
			row.status === "registered_in_remd" ||
			row.status === "delivered_to_epgu" ||
			row.status === "registered"
		) {
			throw new MedLegalDomainError(
				409,
				"EgiszAlreadyRegistered",
				`Запись ${row.id} уже зарегистрирована в РЭМД (${row.status}) и не требует повторного подписания.`,
			);
		}
	}
}

/**
 * Пакетное подписание УКЭП медицинской организации (МО) для очереди ЕГИСЗ.
 * Подписание через КриптоПро CLI или DSS выполняется строго ВНЕ транзакции БД.
 */
export async function batchSignEgiszOutboxMoOffTx(
	organizationId: string,
	actorUserId: string | null,
	body: EgiszBatchSignMoBody,
): Promise<{
	signedCount: number;
	signingMode: string;
	outboxIds: string[];
}> {
	const sortedIds = [...new Set(body.outboxIds)].sort();
	const rows = await withTenantReadCtx(organizationId, async (tx) => {
		return tx
			.select()
			.from(egiszOutbox)
			.where(
				and(
					eq(egiszOutbox.organizationId, organizationId),
					inArray(egiszOutbox.id, sortedIds),
				),
			)
			.orderBy(asc(egiszOutbox.id));
	});

	if (rows.length !== sortedIds.length) {
		throw new MedLegalDomainError(
			404,
			"EgiszOutboxItemsNotFound",
			"Часть указанных записей очереди ЕГИСЗ не найдена.",
		);
	}

	assertEgiszRowsSignable(rows);

	const dssConfig =
		body.signingMode === "cryptopro_dss_cloud"
			? await resolveCryptoProDssConfig(organizationId)
			: null;

	if (
		body.signingMode === "browser_cades" &&
		!body.moSignaturePkcs7
	) {
		throw new MedLegalDomainError(
			400,
			"MoSignatureMissing",
			"Для режима browser_cades передайте PKCS#7 подпись МО в moSignaturePkcs7.",
		);
	}
	if (
		body.signingMode === "server_cli_batch" &&
		!body.moSignaturePkcs7 &&
		!body.moCertThumbprint
	) {
		throw new MedLegalDomainError(
			400,
			"MoCertThumbprintMissing",
			"Укажите отпечаток сертификата МО (moCertThumbprint) или готовую подпись moSignaturePkcs7.",
		);
	}

	const signedPayloads: Array<{
		id: string;
		patientId: string;
		sig: string;
		certSerial: string | null;
		certSubject: string | null;
	}> = [];

	for (const row of rows) {
		if (body.signingMode === "cryptopro_dss_cloud" && dssConfig) {
			const res = await signDocumentWithCryptoProDssOffTx({
				organizationId,
				config: dssConfig,
				payloadXml: row.payloadXml,
			});
			signedPayloads.push({
				id: row.id,
				patientId: row.patientId,
				sig: res.signaturePkcs7Base64,
				certSerial: res.certSerial ?? body.moCertSerial ?? null,
				certSubject: res.certSubject ?? body.moCertSubject ?? null,
			});
		} else if (body.moSignaturePkcs7) {
			signedPayloads.push({
				id: row.id,
				patientId: row.patientId,
				sig: body.moSignaturePkcs7,
				certSerial: body.moCertSerial ?? null,
				certSubject: body.moCertSubject ?? null,
			});
		} else if (body.moCertThumbprint) {
			const signResult = await executeSignDetachedGost(
				Buffer.from(row.payloadXml, "utf-8"),
				body.moCertThumbprint,
			);
			if (!signResult.success) {
				throw new MedLegalDomainError(
					502,
					"CryptoProCliSignFailed",
					`КриптоПро CSP отклонил подписание: ${signResult.message}`,
				);
			}
			signedPayloads.push({
				id: row.id,
				patientId: row.patientId,
				sig: signResult.signatureBase64,
				certSerial: body.moCertSerial ?? null,
				certSubject: body.moCertSubject ?? null,
			});
		}
	}

	const now = new Date();
	await withTenantWriteCtx(organizationId, async (tx) => {
		for (const item of signedPayloads) {
			await tx
				.update(egiszOutbox)
				.set({
					moSignaturePkcs7: item.sig,
					moCertSerial: item.certSerial,
					moCertSubject: item.certSubject,
					moSignedAt: now,
					signingMode: body.signingMode,
					status: "ready_for_dispatch",
					updatedAt: now,
				})
				.where(
					and(
						eq(egiszOutbox.organizationId, organizationId),
						eq(egiszOutbox.id, item.id),
					),
				);

			await appendEgiszAuditLog(tx, {
				organizationId,
				eventType: "REMD_MO_BATCH_SIGNED",
				entityType: "egisz_outbox",
				entityId: item.id,
				patientId: item.patientId,
				actorUserId,
				payload: {
					outboxId: item.id,
					signingMode: body.signingMode,
					certSerial: item.certSerial,
				},
			});
		}
	});

	egiszSlaLogger.info(
		{ organizationId, signedCount: signedPayloads.length, signingMode: body.signingMode },
		"Batch signed EGISZ outbox rows with MO UKEP",
	);

	return {
		signedCount: signedPayloads.length,
		signingMode: body.signingMode,
		outboxIds: signedPayloads.map((s) => s.id),
	};
}

export async function signEgiszOutboxWithCryptoProDssOffTx(
	organizationId: string,
	actorUserId: string | null,
	body: EgiszDssSignRequestBody,
): Promise<{
	signedCount: number;
	outboxIds: string[];
}> {
	const dssConfig = await resolveCryptoProDssConfig(organizationId);
	const sortedIds = [...new Set(body.outboxIds)].sort();
	const rows = await withTenantReadCtx(organizationId, async (tx) => {
		return tx
			.select()
			.from(egiszOutbox)
			.where(
				and(
					eq(egiszOutbox.organizationId, organizationId),
					inArray(egiszOutbox.id, sortedIds),
				),
			)
			.orderBy(asc(egiszOutbox.id));
	});

	if (rows.length !== sortedIds.length) {
		throw new MedLegalDomainError(
			404,
			"EgiszOutboxItemsNotFound",
			"Записи очереди ЕГИСЗ не найдены.",
		);
	}

	assertEgiszRowsSignable(rows);

	const signedResults: Array<{
		id: string;
		patientId: string;
		sig: string;
		certSerial: string | null;
		certSubject: string | null;
	}> = [];

	for (const row of rows) {
		const res = await signDocumentWithCryptoProDssOffTx({
			organizationId,
			config: dssConfig,
			payloadXml: row.payloadXml,
			signerLogin: body.dssUserLogin,
			pinCode: body.pinCode,
		});
		signedResults.push({
			id: row.id,
			patientId: row.patientId,
			sig: res.signaturePkcs7Base64,
			certSerial: res.certSerial,
			certSubject: res.certSubject,
		});
	}

	const now = new Date();
	await withTenantWriteCtx(organizationId, async (tx) => {
		for (const item of signedResults) {
			await tx
				.update(egiszOutbox)
				.set({
					moSignaturePkcs7: item.sig,
					moCertSerial: item.certSerial,
					moCertSubject: item.certSubject,
					moSignedAt: now,
					signingMode: "cryptopro_dss_cloud",
					status: "ready_for_dispatch",
					updatedAt: now,
				})
				.where(
					and(
						eq(egiszOutbox.organizationId, organizationId),
						eq(egiszOutbox.id, item.id),
					),
				);

			await appendEgiszAuditLog(tx, {
				organizationId,
				eventType: "REMD_DSS_CLOUD_SIGNED",
				entityType: "egisz_outbox",
				entityId: item.id,
				patientId: item.patientId,
				actorUserId,
				payload: {
					outboxId: item.id,
					certSerial: item.certSerial,
				},
			});
		}
	});

	return {
		signedCount: signedResults.length,
		outboxIds: signedResults.map((r) => r.id),
	};
}
