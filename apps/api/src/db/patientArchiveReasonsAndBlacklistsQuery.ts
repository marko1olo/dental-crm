import { and, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { db } from "./client.js";
import { withTenantWriteCtx, type TenantDb } from "./rls.js";
import { patientArchiveReasonsAndBlacklists, patients } from "./schema.js";
import { BoundedStringSet } from "../lib/boundedTtlMap.js";
import {
	nameFuzzySimilarity,
	nameKey,
} from "../services/patients/duplicateDetection.js";

export const IN_MEMORY_BLACKLIST_MAX_ENTRIES = 4096;
export const IN_MEMORY_BLACKLIST_TTL_MS = 60_000;
export const inMemoryBlacklist = new BoundedStringSet(
	IN_MEMORY_BLACKLIST_MAX_ENTRIES,
	IN_MEMORY_BLACKLIST_TTL_MS,
);

export async function getPatientArchiveReasonsAndBlacklistsFromDb(
	orgId: string,
	_patientId?: string,
	txOrDb?: TenantDb,
) {
	return (txOrDb ?? db)
		.select()
		.from(patientArchiveReasonsAndBlacklists)
		.where(eq(patientArchiveReasonsAndBlacklists.organizationId, orgId));
}

/**
 * Внесён ли пациент в чёрный список с запретом записи.
 *
 * ПОЧЕМУ ЭТА ПРОВЕРКА ТЕПЕРЬ ПАДАЕТ, А НЕ ОТВЕЧАЕТ «НЕ ЗАПРЕЩЕНО».
 *
 * Здесь стояли два глушителя ошибок, и оба давали ответ в сторону «разрешено»:
 *   1. внешний catch возвращал inMemoryBlacklist.has(...) — набор в памяти
 *      процесса, который после перезапуска сервера ПУСТ. То есть любой сбой базы
 *      превращался в «пациент не в чёрном списке»;
 *   2. внутренний catch вокруг чтения ФИО молча оставлял имя пустым, и правило
 *      чёрного списка ПО ИМЕНИ переставало применяться — а по имени как раз и
 *      ловится человек, которого завели новой карточкой.
 * Вместе это означало: клиника внесла человека в чёрный список, база икнула — и
 * запись на приём прошла.
 *
 * Чёрный список — защита персонала и других пациентов. Отвечать «разрешено», когда
 * проверить не удалось, здесь недопустимо: ошибка в эту сторону приводит в клинику
 * того, кого решили не принимать, а ошибка в другую сторону всего лишь просит
 * повторить попытку.
 *
 * ДОСТУПНОСТЬ ОТ ЭТОГО НЕ СТРАДАЕТ, и это главный довод, а не смелость. Единственный
 * вызов — createAppointmentInDb (db/appointmentsQuery.ts:126), и сразу после проверки
 * он ВСТАВЛЯЕТ строку в ту же базу. Если база недоступна, запись не создалась бы и
 * так: прежний «мягкий» ответ не давал работать дальше, он лишь подменял причину
 * отказа на неверную. Падение здесь ничего не отнимает и убирает ложный ответ.
 *
 * Набор в памяти ограничен (4096 ключей, TTL 60 с) и служит ТОЛЬКО как быстрый
 * ответ «да, запрещено» — проверка первой строкой. В эту сторону он безопасен
 * и не удерживает устаревшие блокировки навечно после разархивации на другой ноде.
 */
export async function isPatientBookingBlocked(
	orgId: string,
	patientId: string,
	tx?: TenantDb | typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0] | undefined,
): Promise<boolean> {
	if (inMemoryBlacklist.has(`${orgId}:${patientId}`)) {
		return true;
	}
	const executor = tx ?? db;
	try {
		let fullName = "";
		const [patientRow] = await executor
			.select({ fullName: patients.fullName, status: patients.status })
			.from(patients)
			.where(
				and(eq(patients.id, patientId), eq(patients.organizationId, orgId)),
			)
			.limit(1);
		if (patientRow?.status === "archived") {
			return true;
		}
		if (patientRow?.fullName) {
			fullName = patientRow.fullName.trim();
		}

		const rows = await executor
			.select({
				id: patientArchiveReasonsAndBlacklists.id,
				patientId: patientArchiveReasonsAndBlacklists.patientId,
				patientName: patientArchiveReasonsAndBlacklists.patientName,
			})
			.from(patientArchiveReasonsAndBlacklists)
			.where(
				and(
					eq(patientArchiveReasonsAndBlacklists.organizationId, orgId),
					eq(patientArchiveReasonsAndBlacklists.isBookingBlocked, true),
				),
			);

		if (rows.some((r) => r.patientId === patientId)) {
			return true;
		}

		if (fullName) {
			const blockedByName = rows.some((b) => {
				if (!b.patientName) return false;
				if (b.patientName.trim().toLowerCase() === fullName.toLowerCase()) return true;
				if (nameKey(b.patientName) === nameKey(fullName)) return true;
				return nameFuzzySimilarity(b.patientName, fullName) >= 0.85;
			});
			if (blockedByName) {
				return true;
			}
		}

		return false;
	} catch (_err) {
		/*
		 * Текст предназначен администратору у стойки, поэтому называет и причину, и
		 * последствие, и следующий шаг. Молча пропустить запись нельзя, но и пугать
		 * его словом «исключение» незачем.
		 */
		throw new Error(
			"Не удалось проверить, не внесён ли пациент в чёрный список: база не ответила. " +
				"Запись не создана — повторите через минуту, а если не поможет, позовите администратора.",
		);
	}
}

/**
 * Проверка блокировки записи с получением детальной причины и правового основания (323-ФЗ).
 */
export async function checkPatientBookingBlockDetails(
	orgId: string,
	patientId: string,
	tx?: TenantDb | typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0] | undefined,
): Promise<{ isBlocked: boolean; reason?: string; legalBasis?: string }> {
	if (inMemoryBlacklist.has(`${orgId}:${patientId}`)) {
		return {
			isBlocked: true,
			reason: "Внесен в архив / черный список клиники",
			legalBasis: "Федеральный закон от 21.11.2011 № 323-ФЗ",
		};
	}
	const executor = tx ?? db;
	try {
		let fullName = "";
		const [patientRow] = await executor
			.select({ fullName: patients.fullName, status: patients.status })
			.from(patients)
			.where(
				and(eq(patients.id, patientId), eq(patients.organizationId, orgId)),
			)
			.limit(1);

		if (patientRow?.fullName) {
			fullName = patientRow.fullName.trim();
		}

		const conditions = [
			eq(patientArchiveReasonsAndBlacklists.organizationId, orgId),
			eq(patientArchiveReasonsAndBlacklists.isBookingBlocked, true),
		];

		const rows = await executor
			.select()
			.from(patientArchiveReasonsAndBlacklists)
			.where(and(...conditions));

		let blockedRow = rows.find((r) => r.patientId === patientId);

		if (!blockedRow && fullName) {
			blockedRow = rows.find((b) => {
				if (!b.patientName) return false;
				if (b.patientName.trim().toLowerCase() === fullName.toLowerCase()) return true;
				if (nameKey(b.patientName) === nameKey(fullName)) return true;
				return nameFuzzySimilarity(b.patientName, fullName) >= 0.85;
			});
		}

		if (blockedRow) {
			inMemoryBlacklist.add(`${orgId}:${patientId}`);
			return {
				isBlocked: true,
				reason:
					blockedRow.archiveReason ||
					blockedRow.blacklistReason ||
					"Архив",
				legalBasis:
					blockedRow.legalBasis ||
					"Федеральный закон от 21.11.2011 № 323-ФЗ",
			};
		}

		if (patientRow?.status === "archived") {
			inMemoryBlacklist.add(`${orgId}:${patientId}`);
			return {
				isBlocked: true,
				reason: "Карта пациента находится в архиве",
				legalBasis:
					"Приказ Минздрава России от 15.12.2014 № 834н (архивный статус медицинской карты приёма)",
			};
		}

		return { isBlocked: false };
	} catch (_err) {
		throw new Error(
			"Не удалось проверить, не внесён ли пациент в архив / чёрный список: база не ответила. " +
				"Запись не создана — повторите через минуту, а если не поможет, позовите администратора.",
		);
	}
}

/**
 * Запись/снятие запрета записи (чёрный список).
 *
 * БЫЛО: inMemoryBlacklist менялся ДО обращения к базе, а любая ошибка
 * INSERT/DELETE глоталась пустым catch («safe in-memory fallback»).
 * Маршрут patients archive-status уже перечитывает базу и отвечает 500,
 * если строка не совпала — но набор в памяти оставался рассинхронен:
 *   • INSERT упал → ключ в памяти, базы нет → isPatientBookingBlocked
 *     до перезапуска запрещал запись «из ниоткуда»;
 *   • DELETE упал → ключ из памяти снят, строка в базе жива → до
 *     перезапуска быстрый путь «запрещено» не срабатывал (чтение БД
 *     ещё спасало, но при сбое БД чтение падает fail-closed, а память
 *     уже «разрешила»).
 * СТАЛО: сначала база; память только после успеха; ошибка пробрасывается.
 */
export async function setPatientArchiveStatusInDb(
	orgId: string,
	patientId: string,
	isBlacklisted: boolean,
	patientName?: string,
	txOrDb?: TenantDb,
) {
	const execute = async (tx: TenantDb) => {
		if (isBlacklisted) {
			await tx.insert(patientArchiveReasonsAndBlacklists).values({
				organizationId: orgId,
				patientId: patientId,
				patientName: patientName?.trim() || "",
				archiveReason: "Внесен в черный список администратором",
				isBookingBlocked: true,
				isBlacklisted: true,
				warningBadge: "Чёрный список (запрет записи)",
			});
			inMemoryBlacklist.add(`${orgId}:${patientId}`);
		} else {
			await tx
				.delete(patientArchiveReasonsAndBlacklists)
				.where(
					and(
						eq(patientArchiveReasonsAndBlacklists.organizationId, orgId),
						or(
							eq(patientArchiveReasonsAndBlacklists.patientId, patientId),
							eq(
								patientArchiveReasonsAndBlacklists.patientName,
								patientName || "",
							),
						),
					),
				);
			await tx
				.update(patients)
				.set({ status: "active", updatedAt: new Date() })
				.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)));
			inMemoryBlacklist.delete(`${orgId}:${patientId}`);
		}
	};

	if (txOrDb) {
		await execute(txOrDb);
	} else {
		await withTenantWriteCtx(orgId, async (ctxTx) => {
			await execute(ctxTx);
		});
	}
}

export type PatientNonContactableReason =
	| "archived"
	| "merged"
	| "deceased"
	| "blacklisted";

/**
 * Единый SSOT SQL-предикат исключения умерших (DECEASED) и пациентов из чёрного списка.
 * Внешняя таблица квалифицирована явно (`${patients}."id"` / `${patients}."organization_id"`),
 * чтобы внутри подзапроса ссылка не разрешилась в колонки `pab`.
 */
export function sqlPatientNotDeceasedOrBlacklisted(): SQL<unknown> {
	return sql`NOT EXISTS (
		SELECT 1 FROM ${patientArchiveReasonsAndBlacklists} pab
		WHERE pab.organization_id = ${patients}."organization_id"
		  AND pab.patient_id = ${patients}."id"
		  AND (
		    pab.is_blacklisted = true
		    OR upper(coalesce(pab.reason_code, '')) = 'DECEASED'
		  )
	)`;
}

/**
 * Единый SSOT WHERE-предикат контактных пациентов:
 * `status = 'active'`, `merged_into_patient_id IS NULL`, без `DECEASED` и `is_blacklisted = true`.
 */
export function buildContactablePatientWhereClause(
	organizationId: string,
): SQL<unknown> {
	const clause = and(
		eq(patients.organizationId, organizationId),
		eq(patients.status, "active"),
		isNull(patients.mergedIntoPatientId),
		sqlPatientNotDeceasedOrBlacklisted(),
	);
	if (!clause) {
		throw new Error("buildContactablePatientWhereClause: failed to build SQL predicate");
	}
	return clause;
}

/**
 * Пакетная проверка неконтактных пациентов для очередей сообщений и напоминаний.
 * Приоритет причины: `deceased` > `merged` > `archived` > `blacklisted`.
 */
export async function loadNonContactablePatients(
	tx: TenantDb,
	organizationId: string,
	patientIds: readonly string[],
): Promise<Map<string, PatientNonContactableReason>> {
	const result = new Map<string, PatientNonContactableReason>();
	const uniqueIds = [...new Set(patientIds.filter((id) => id.trim().length > 0))];
	if (uniqueIds.length === 0) return result;

	const patientRows = await tx
		.select({
			id: patients.id,
			status: patients.status,
			mergedIntoPatientId: patients.mergedIntoPatientId,
		})
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, organizationId),
				inArray(patients.id, uniqueIds),
				or(
					ne(patients.status, "active"),
					isNotNull(patients.mergedIntoPatientId),
				),
			),
		)
		.limit(uniqueIds.length);
	for (const row of patientRows) {
		if (row.mergedIntoPatientId !== null) {
			result.set(row.id, "merged");
		} else if (row.status !== "active") {
			result.set(row.id, "archived");
		}
	}

	const restrictionRows = await tx
		.select({
			patientId: patientArchiveReasonsAndBlacklists.patientId,
			reasonCode: patientArchiveReasonsAndBlacklists.reasonCode,
			isBlacklisted: patientArchiveReasonsAndBlacklists.isBlacklisted,
		})
		.from(patientArchiveReasonsAndBlacklists)
		.where(
			and(
				eq(patientArchiveReasonsAndBlacklists.organizationId, organizationId),
				inArray(patientArchiveReasonsAndBlacklists.patientId, uniqueIds),
				or(
					eq(patientArchiveReasonsAndBlacklists.isBlacklisted, true),
					sql`upper(coalesce(${patientArchiveReasonsAndBlacklists.reasonCode}, '')) = 'DECEASED'`,
				),
			),
		);
	for (const row of restrictionRows) {
		if (!row.patientId) continue;
		if ((row.reasonCode ?? "").trim().toUpperCase() === "DECEASED") {
			result.set(row.patientId, "deceased");
		} else if (row.isBlacklisted && !result.has(row.patientId)) {
			result.set(row.patientId, "blacklisted");
		}
	}

	return result;
}
