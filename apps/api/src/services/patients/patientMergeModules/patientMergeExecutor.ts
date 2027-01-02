import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { inMemoryBlacklist } from "../../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import { patientDuplicateDecisions } from "../../../db/patientsSchema.js";
import { onTenantTxCommit, withSavepoint, withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import {
	auditEvents,
	patientArchiveReasonsAndBlacklists,
	patients,
} from "../../../db/schema.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	patientReferenceColumns,
	rowCount,
	UNIQUE_CONFLICT_TABLES,
} from "./patientReferenceInspector.js";
import {
	canPatientHeadFamilyGroup,
	mergeBonusBalances,
	type PatientRecord,
	reconcileCommunicationConsents,
	reconcileCrossOrgEmrConsents,
	reconcileFamilyGroups,
	reconcilePatientProfiles,
	reconcilePatientRelationships,
	reconcilePeriodontogramDrafts,
	reconcileToothStates,
	removeSelfReferralLoops,
	resolveUniqueConflicts,
} from "./patientMergeReconciliation.js";

const mergeLogger = createApiLogger("patientMergeExecutor");

/**
 * Явный allowlist таблиц, для которых допустимо удаление строки дубликата при `23505`.
 * Клинические, юридические и финансовые таблицы (`patient_consents`, `generated_documents`,
 * `payments`, `patient_invoices`, `imaging_studies`, `appointments`, `visits`,
 * `patient_communication_consents`, `patient_archive_reasons_and_blacklists` и все прочие)
 * НЕ имеют права удаляться молча — конфликт вызывает откат транзакции слияния.
 */
export const SAFE_23505_DROP_TABLES: ReadonlySet<string> = new Set([
	"patient_bonus_balances",
	"patient_referral_codes",
	"patient_referrals",
	"corporate_contract_members",
	"waitlist_slot_offer_claims",
	"patient_relationships",
	"tooth_states",
]);

export function isSafe23505DropTable(tableName: string): boolean {
	return SAFE_23505_DROP_TABLES.has(tableName);
}

export type MergeResult =
	| {
			readonly ok: true;
			readonly primaryPatientId: string;
			readonly mergedPatientId: string;
			/** Таблица → сколько строк перенесено. Только непустые. */
			readonly movedRows: Record<string, number>;
			readonly droppedConflicts: Record<string, number>;
			readonly filledFields: string[];
	  }
	| { readonly ok: false; readonly reason: string };

export type MergePatientsInput = {
	readonly organizationId: string;
	/** Карточка, которая останется. */
	readonly primaryPatientId: string;
	/** Карточка, которая станет архивной ссылкой на основную. */
	readonly duplicatePatientId: string;
	readonly performedByUserId?: string | null;
	readonly reason?: string | null;
	/** Явная транзакция из routeFactories (0 вложенных соединений пула). */
	readonly tx?: TenantDb | undefined;
};

function extractPgErrorCode(err: unknown): string {
	if (typeof err !== "object" || err === null) return "";
	const directCode: unknown = Reflect.get(err, "code");
	if (directCode !== undefined && directCode !== null) {
		return String(directCode);
	}
	const cause: unknown = Reflect.get(err, "cause");
	if (typeof cause === "object" && cause !== null) {
		const causeCode: unknown = Reflect.get(cause, "code");
		if (causeCode !== undefined && causeCode !== null) {
			return String(causeCode);
		}
	}
	return "";
}

function extractRowCtids(result: unknown): string[] {
	const rawList = Array.isArray(result)
		? result
		: isPlainRecord(result) && Array.isArray(result.rows)
			? result.rows
			: [];
	const ctids: string[] = [];
	for (const item of rawList) {
		if (isPlainRecord(item) && typeof item.row_ctid === "string") {
			ctids.push(item.row_ctid);
		}
	}
	return ctids;
}

/**
 * Атомарное выполнение слияния двух карточек пациентов в единой транзакции (ACID).
 */
export async function mergePatients(
	input: MergePatientsInput,
): Promise<MergeResult> {
	if (input.primaryPatientId === input.duplicatePatientId) {
		return { ok: false, reason: "Указана одна и та же карточка." };
	}

	const movedRows: Record<string, number> = {};
	const droppedConflicts: Record<string, number> = {};
	const filledFields: string[] = [];

	const runMergeBody = async (tx: TenantDb) => {
			const columns = await patientReferenceColumns(tx);
			const availableReferenceColumns = new Set(
				columns.map((column) => `${column.tableName}.${column.columnName}`),
			);
			const existingConflictTables = UNIQUE_CONFLICT_TABLES.filter((conflict) =>
				availableReferenceColumns.has(`${conflict.table}.${conflict.column}`),
			);
			if (columns.length === 0) {
				return {
					ok: false as const,
					reason:
						"Не удалось определить связи карточки в базе. Слияние отменено.",
				};
			}
			// 1. Детерминированный порядок блокировки строк для предотвращения взаимных блокировок (deadlocks)
			const lockedPatientIds = [
				input.primaryPatientId,
				input.duplicatePatientId,
			].sort();

			// 2. Пессимистическая блокировка строк пациентов в порядке возрастания ID (SELECT FOR UPDATE)
			const lockedRows = await tx
				.select({
					id: patients.id,
					fullName: patients.fullName,
					phone: patients.phone,
					email: patients.email,
					birthDate: patients.birthDate,
					notes: patients.notes,
					status: patients.status,
					mergedInto: patients.mergedIntoPatientId,
					weightKg: patients.weightKg,
					familyGroupId: patients.familyGroupId,
					administrativeProfile: patients.administrativeProfile,
				})
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, input.organizationId),
						inArray(patients.id, lockedPatientIds),
					),
				)
				.orderBy(asc(patients.id))
				.for("no key update")
				.limit(2);

			const primary = lockedRows.find((row) => row.id === input.primaryPatientId);
			const duplicate = lockedRows.find(
				(row) => row.id === input.duplicatePatientId,
			);

			if (!primary || !duplicate) {
				return {
					ok: false as const,
					reason: "Одна из карточек не найдена в этой клинике.",
				};
			}
			if (duplicate.mergedInto) {
				return {
					ok: false as const,
					reason: "Эта карточка уже объединена с другой.",
				};
			}
			if (primary.mergedInto) {
				return {
					ok: false as const,
					reason:
						"Основная карточка сама объединена с другой — выберите ту, что осталась.",
				};
			}

			// 3. Защита от циклических слияний: проверяем, что primary по цепочке не ссылается на duplicate
			const cycleCheck = await tx.execute(sql`
				with recursive merge_chain as (
					select id, merged_into_patient_id
					from patients
					where organization_id = ${input.organizationId}
						and id = ${input.primaryPatientId}
					union all
					select p.id, p.merged_into_patient_id
					from patients p
					inner join merge_chain mc on p.id = mc.merged_into_patient_id
					where mc.merged_into_patient_id is not null
						and p.organization_id = ${input.organizationId}
				)
				select 1 as cycle_detected from merge_chain where id = ${input.duplicatePatientId} limit 1
			`);
			if ((cycleCheck.rows ?? []).length > 0) {
				return {
					ok: false as const,
					reason: "Обнаружена циклическая зависимость слияния карточек.",
				};
			}

			// 4. Бонусные баллы: объединяем балансы перед удалением строки дубля
			if (
				existingConflictTables.some((t) => t.table === "patient_bonus_balances")
			) {
				await mergeBonusBalances(
					tx,
					input.primaryPatientId,
					input.duplicatePatientId,
					input.organizationId,
				);
			}

			// 4б. Бережное слияние одонтограммы (`tooth_states`) без потери не-интактной клиники
			if (availableReferenceColumns.has("tooth_states.patient_id")) {
				const droppedTeeth = await reconcileToothStates(
					tx,
					input.primaryPatientId,
					input.duplicatePatientId,
					input.organizationId,
				);
				if (droppedTeeth > 0) {
					droppedConflicts.tooth_states = droppedTeeth;
				}
			}

			// 4б-2. Согласия на коммуникации: при конфликте отзыв (`revoked`) побеждает `granted` (152-ФЗ / ФЗ-38)
			if (availableReferenceColumns.has("patient_communication_consents.patient_id")) {
				const droppedConsents = await reconcileCommunicationConsents(
					tx,
					input.primaryPatientId,
					input.duplicatePatientId,
					input.organizationId,
				);
				if (droppedConsents > 0) {
					droppedConflicts.patient_communication_consents = droppedConsents;
				}
			}

			// 4б-2b. Кросс-юрлицевые согласия ЭМК: отзыв (`revoked`) побеждает `active` (152-ФЗ)
			if (availableReferenceColumns.has("cross_org_emr_consents.patient_id")) {
				const droppedCrossOrg = await reconcileCrossOrgEmrConsents(
					tx,
					input.primaryPatientId,
					input.duplicatePatientId,
					input.organizationId,
				);
				if (droppedCrossOrg > 0) {
					droppedConflicts.cross_org_emr_consents = droppedCrossOrg;
				}
			}

			// 4б-3. Фиксируем чёрный список / запрет записи / смерть на дубле ДО переноса строк в шаге 7
			const dupArchiveRows = availableReferenceColumns.has(
				"patient_archive_reasons_and_blacklists.patient_id",
			)
				? await tx
						.select({
							reasonCode: patientArchiveReasonsAndBlacklists.reasonCode,
							isBlacklisted: patientArchiveReasonsAndBlacklists.isBlacklisted,
							isBookingBlocked: patientArchiveReasonsAndBlacklists.isBookingBlocked,
						})
						.from(patientArchiveReasonsAndBlacklists)
						.where(
							and(
								eq(
									patientArchiveReasonsAndBlacklists.organizationId,
									input.organizationId,
								),
								eq(
									patientArchiveReasonsAndBlacklists.patientId,
									input.duplicatePatientId,
								),
							),
						)
				: [];
			const dupIsDeceased = dupArchiveRows.some(
				(row) => row.reasonCode === "DECEASED",
			);
			const dupIsBlacklisted = dupArchiveRows.some(
				(row) => row.isBlacklisted === true,
			);
			const dupIsBookingBlocked = dupArchiveRows.some(
				(row) =>
					row.isBookingBlocked === true &&
					row.reasonCode !== "DUPLICATE_CARD_MERGED",
			);
			const shouldBlockPrimaryInCache =
				dupIsDeceased || dupIsBlacklisted || dupIsBookingBlocked;

			// 4в. Защита partial unique index черновиков пародонтограммы
			if (availableReferenceColumns.has("periodontogram_snapshots.patient_id")) {
				await reconcilePeriodontogramDrafts(
					tx,
					input.primaryPatientId,
					input.duplicatePatientId,
					input.organizationId,
				);
			}

			// 5. Снимаем кольцевые / самореферальные и взаимные семейные связи между объединяемыми картами
			await removeSelfReferralLoops(
				tx,
				input.primaryPatientId,
				input.duplicatePatientId,
				input.organizationId,
			);

			// 5б. Консервативное слияние связей пациента (сохраняем запреты траты, представительство, лимиты, канонизацию пары)
			if (availableReferenceColumns.has("patient_relationships.patient_id")) {
				const droppedRels = await reconcilePatientRelationships(
					tx,
					input.primaryPatientId,
					input.duplicatePatientId,
					input.organizationId,
				);
				if (droppedRels > 0) {
					droppedConflicts.patient_relationships =
						(droppedConflicts.patient_relationships ?? 0) + droppedRels;
				}
			}

			// 5в. Защита главы / плательщика семейной группы от назначения несовершеннолетнего, умершего или архивного
			const allowFamilyHeadReassign = await canPatientHeadFamilyGroup(
				tx,
				input.organizationId,
				primary,
				dupIsDeceased,
			);

			// 6. Снимаем конфликты уникальности последовательно в транзакции
			const resolvedConflicts = await resolveUniqueConflicts(
				tx,
				input.primaryPatientId,
				input.duplicatePatientId,
				existingConflictTables,
				input.organizationId,
			);
			Object.assign(droppedConflicts, resolvedConflicts);

			// 7. Переносим ссылки во всех таблицах последовательно через SAVEPOINT (динамическая защита от 23505)
			for (const column of columns) {
				const refKey = `${column.tableName}.${column.columnName}`;
				if (
					column.tableName === "family_groups" &&
					(column.columnName === "head_patient_id" ||
						column.columnName === "primary_patient_id") &&
					!allowFamilyHeadReassign
				) {
					continue;
				}
				const orgClause = column.hasOrganizationId
					? sql` and organization_id = ${input.organizationId}`
					: sql``;
				try {
					const count = await withSavepoint(tx, async (sp) => {
						const updated = await sp.execute(sql`
							update ${sql.identifier(column.tableName)}
							set ${sql.identifier(column.columnName)} = ${input.primaryPatientId}
							where ${sql.identifier(column.columnName)} = ${input.duplicatePatientId}
								${orgClause}
							returning 1
						`);
						return rowCount(updated);
					});
					if (count > 0) {
						movedRows[refKey] = count;
					}
				} catch (colErr) {
					if (extractPgErrorCode(colErr) !== "23505") throw colErr;

					const dupRowsResult = await tx.execute<{ row_ctid: string }>(sql`
						select ctid::text as row_ctid
						from ${sql.identifier(column.tableName)}
						where ${sql.identifier(column.columnName)} = ${input.duplicatePatientId}
							${orgClause}
					`);
					const dupCtids = extractRowCtids(dupRowsResult);
					let moved = 0;
					let dropped = 0;
					for (const rowCtid of dupCtids) {
						try {
							await withSavepoint(tx, async (sp) => {
								await sp.execute(sql`
									update ${sql.identifier(column.tableName)}
									set ${sql.identifier(column.columnName)} = ${input.primaryPatientId}
									where ctid = ${rowCtid}::tid
										${orgClause}
								`);
							});
							moved += 1;
						} catch (rowErr) {
							if (extractPgErrorCode(rowErr) !== "23505") {
								throw rowErr;
							}
							if (!isSafe23505DropTable(column.tableName)) {
								throw new Error(
									`Невозможно безопасно объединить конфликт в таблице «${column.tableName}» (${refKey}) — слияние отменено, данные не удалены.`,
								);
							}
							await withSavepoint(tx, async (sp) => {
								await sp.execute(sql`
									delete from ${sql.identifier(column.tableName)}
									where ctid = ${rowCtid}::tid
										${orgClause}
								`);
							});
							dropped += 1;
						}
					}
					if (moved > 0) movedRows[refKey] = moved;
					if (dropped > 0) {
						droppedConflicts[refKey] = (droppedConflicts[refKey] ?? 0) + dropped;
					}
				}
			}

			// 8. Согласование профилей
			const { fill, nextNotes } = reconcilePatientProfiles(
				primary,
				duplicate,
				filledFields,
			);

			// 9. Согласование семейных групп и кошельков
			const familyGroupId = await reconcileFamilyGroups(
				tx,
				primary,
				duplicate,
				input.organizationId,
				filledFields,
			);
			if (familyGroupId) {
				fill.familyGroupId = familyGroupId;
			}

			// 10. Обновление основной карточки (при DECEASED на дубле основная карта не остаётся active)
			if (dupIsDeceased && primary.status !== "archived") {
				filledFields.push("статус (архив: смерть пациента)");
			}
			if (dupIsBlacklisted) {
				filledFields.push("чёрный список");
			} else if (dupIsBookingBlocked && !dupIsDeceased) {
				filledFields.push("запрет записи");
			}
			await tx
				.update(patients)
				.set({
					...fill,
					...(dupIsDeceased ? { status: "archived" as const } : {}),
					notes: nextNotes,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(patients.id, input.primaryPatientId),
						eq(patients.organizationId, input.organizationId),
					),
				);

			// 11. Карточка не удаляется: она становится архивной ссылкой.
			await tx
				.update(patients)
				.set({
					status: "archived",
					mergedIntoPatientId: input.primaryPatientId,
					notes: `Карточка объединена с «${primary.fullName}». Все записи, оплаты и снимки перенесены туда.`,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(patients.id, input.duplicatePatientId),
						eq(patients.organizationId, input.organizationId),
					),
				);

			// 11б. Сжатие транзитивной цепочки B -> A -> C: все прежние ссылки на A (и вглубь)
			// перенаправляются напрямую на C, чтобы 1-hop резолверы (DICOM/поиск) не вели в архив A.
			const incomingMergeRows = await tx.execute<{ id: string }>(sql`
				with recursive incoming_merges as (
					select id
					from patients
					where organization_id = ${input.organizationId}
						and merged_into_patient_id = ${input.duplicatePatientId}
						and id <> ${input.primaryPatientId}
						and id <> ${input.duplicatePatientId}
					union
					select p.id
					from patients p
					inner join incoming_merges im on p.merged_into_patient_id = im.id
					where p.organization_id = ${input.organizationId}
						and p.id <> ${input.primaryPatientId}
						and p.id <> ${input.duplicatePatientId}
				)
				select id from incoming_merges order by id asc
			`);
			const incomingIds = (incomingMergeRows.rows ?? [])
				.map((row) => (typeof row.id === "string" ? row.id : ""))
				.filter(Boolean);
			if (incomingIds.length > 0) {
				await tx
					.update(patients)
					.set({
						mergedIntoPatientId: input.primaryPatientId,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(patients.organizationId, input.organizationId),
							inArray(patients.id, incomingIds),
							ne(patients.id, input.primaryPatientId),
							ne(patients.id, input.duplicatePatientId),
						),
					);
				movedRows["patients.merged_into_patient_id"] = incomingIds.length;
			}

			// 12. Фиксация причины архивации дублирующей карты по 323-ФЗ и приказу 834н
			await tx
				.insert(patientArchiveReasonsAndBlacklists)
				.values({
					organizationId: input.organizationId,
					patientId: input.duplicatePatientId,
					patientName: duplicate.fullName,
					archiveReason: `Карточка объединена с «${primary.fullName}». Все записи перенесены.`,
					reasonCode: "DUPLICATE_CARD_MERGED",
					legalBasis:
						"Приказ Минздрава России от 15.12.2014 № 834н (архивный статус медицинской карты приёма при объединении)",
					isBookingBlocked: true,
					isBlacklisted: false,
					warningBadge: "Объединена (архив)",
					archivedBy: input.performedByUserId ?? null,
				});

			onTenantTxCommit(() => {
				inMemoryBlacklist.add(
					`${input.organizationId}:${input.duplicatePatientId}`,
				);
				if (shouldBlockPrimaryInCache) {
					inMemoryBlacklist.add(
						`${input.organizationId}:${input.primaryPatientId}`,
					);
				}
			});

			// 13. Решение о слиянии фиксируется в реестре дубликатов
			const [left, right] =
				input.primaryPatientId < input.duplicatePatientId
					? [input.primaryPatientId, input.duplicatePatientId]
					: [input.duplicatePatientId, input.primaryPatientId];

			await tx
				.insert(patientDuplicateDecisions)
				.values({
					organizationId: input.organizationId,
					leftPatientId: left,
					rightPatientId: right,
					decision: "merged",
					decidedByUserId: input.performedByUserId ?? null,
					reason: input.reason ?? null,
					movedRowsJson: JSON.stringify({
						movedRows,
						droppedConflicts,
						filledFields,
					}),
				})
				.onConflictDoUpdate({
					target: [
						patientDuplicateDecisions.organizationId,
						patientDuplicateDecisions.leftPatientId,
						patientDuplicateDecisions.rightPatientId,
					],
					set: {
						decision: "merged",
						decidedByUserId: input.performedByUserId ?? null,
						reason: input.reason ?? null,
						movedRowsJson: JSON.stringify({
							movedRows,
							droppedConflicts,
							filledFields,
						}),
						decidedAt: new Date(),
					},
				});

			// 14. Фиксация в аудит-логе клиники (audit_events)
			await tx
				.insert(auditEvents)
				.values({
					organizationId: input.organizationId,
					actorUserId: input.performedByUserId ?? null,
					entityType: "patient",
					entityId: input.primaryPatientId,
					action: "patient_merged",
					reason: `Слияние дубликата ${duplicate.fullName} (${input.duplicatePatientId}) в основную карту ${primary.fullName}. Причина: ${input.reason ?? "Не указана"}${incomingIds.length > 0 ? `. Перенаправлено ссылок предыдущих объединений: ${incomingIds.length}` : ""}`,
				});

			return { ok: true as const };
		};

	try {
		const outcome = input.tx
			? await withSavepoint(input.tx, runMergeBody)
			: await withTenantWriteCtx(input.organizationId, runMergeBody);
		if (outcome && !outcome.ok) {
			return outcome;
		}
	} catch (error) {
		mergeLogger.error(
			{
				err: safeLogError(error),
				organizationId: input.organizationId,
				primaryPatientId: input.primaryPatientId,
				duplicatePatientId: input.duplicatePatientId,
			},
			"Patient merge rolled back due to error",
		);
		const safeMessage =
			error instanceof Error &&
			error.message.startsWith("Невозможно безопасно объединить конфликт в таблице")
				? error.message
				: "Слияние отменено, карточки не изменены. Проверьте связанные записи и повторите попытку.";
		return {
			ok: false,
			reason: safeMessage,
		};
	}

	return {
		ok: true,
		primaryPatientId: input.primaryPatientId,
		mergedPatientId: input.duplicatePatientId,
		movedRows,
		droppedConflicts,
		filledFields,
	};
}

/** Алиас для соответствия конвенции слияния карточек пациентов */
export const mergePatientCards = mergePatients;

/** «Это разные люди, больше не предлагать». */
export async function dismissDuplicatePair(input: {
	readonly organizationId: string;
	readonly leftPatientId: string;
	readonly rightPatientId: string;
	readonly performedByUserId?: string | null;
	readonly reason?: string | null;
	readonly tx?: TenantDb | undefined;
}): Promise<{ ok: boolean; reason?: string }> {
	if (input.leftPatientId === input.rightPatientId) {
		return { ok: false, reason: "Указана одна и та же карточка." };
	}

	const [left, right] =
		input.leftPatientId < input.rightPatientId
			? [input.leftPatientId, input.rightPatientId]
			: [input.rightPatientId, input.leftPatientId];

	const runDismiss = async (tx: TenantDb): Promise<{ ok: boolean; reason?: string }> => {
		const existingPatients = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, input.organizationId),
					inArray(patients.id, [left, right]),
				),
			);
		if (existingPatients.length < 2) {
			return {
				ok: false,
				reason: "Одна из карточек не найдена в этой клинике.",
			};
		}

		await tx
			.insert(patientDuplicateDecisions)
			.values({
				organizationId: input.organizationId,
				leftPatientId: left,
				rightPatientId: right,
				decision: "dismissed",
				decidedByUserId: input.performedByUserId ?? null,
				reason: input.reason ?? null,
			})
			.onConflictDoUpdate({
				target: [
					patientDuplicateDecisions.organizationId,
					patientDuplicateDecisions.leftPatientId,
					patientDuplicateDecisions.rightPatientId,
				],
				set: {
					decision: "dismissed",
					decidedByUserId: input.performedByUserId ?? null,
					reason: input.reason ?? null,
					decidedAt: new Date(),
				},
			});

		return { ok: true };
	};

	return input.tx
		? runDismiss(input.tx)
		: withTenantWriteCtx(input.organizationId, runDismiss);
}

function pluralizeRu(n: number, one: string, few: string, many: string): string {
	const abs = Math.abs(n) % 100;
	const mod10 = abs % 10;
	if (abs > 10 && abs < 20) return `${n} ${many}`;
	if (mod10 === 1) return `${n} ${one}`;
	if (mod10 >= 2 && mod10 <= 4) return `${n} ${few}`;
	return `${n} ${many}`;
}

/**
 * Единый человекочитаемый текст сводки успешного слияния карточек пациентов.
 */
export function formatMergeSummary(result: {
	movedRows: Record<string, number>;
	filledFields: readonly string[];
}): string {
	const movedTotal = Object.values(result.movedRows).reduce(
		(total, count) => total + count,
		0,
	);
	const details: string[] = [];
	const visitsCount = result.movedRows["visits.patient_id"] ?? 0;
	const apptsCount = result.movedRows["appointments.patient_id"] ?? 0;
	const invoicesCount = result.movedRows["patient_invoices.patient_id"] ?? 0;
	const paymentsCount = result.movedRows["payments.patient_id"] ?? 0;
	const plansCount = result.movedRows["treatment_plans.patient_id"] ?? 0;
	const imagingCount = result.movedRows["imaging_studies.patient_id"] ?? 0;
	const labCount = result.movedRows["lab_orders.patient_id"] ?? 0;

	if (visitsCount > 0) details.push(pluralizeRu(visitsCount, "визит", "визита", "визитов"));
	if (apptsCount > 0) details.push(pluralizeRu(apptsCount, "запись", "записи", "записей"));
	if (invoicesCount > 0) details.push(pluralizeRu(invoicesCount, "счёт", "счёта", "счетов"));
	if (paymentsCount > 0) details.push(pluralizeRu(paymentsCount, "оплата", "оплаты", "оплат"));
	if (plansCount > 0) details.push(pluralizeRu(plansCount, "план лечения", "плана лечения", "планов лечения"));
	if (imagingCount > 0) details.push(pluralizeRu(imagingCount, "снимок", "снимка", "снимков"));
	if (labCount > 0) details.push(pluralizeRu(labCount, "наряд в лабораторию", "наряда в лабораторию", "нарядов в лабораторию"));

	const movedPhrase =
		details.length > 0
			? `Перенесено записей: ${movedTotal} (${details.join(", ")})`
			: `Перенесено записей: ${movedTotal}`;

	return (
		`Карточки объединены. ${movedPhrase}` +
		(result.filledFields.length > 0
			? `. Дозаполнено в основной карточке: ${result.filledFields.join(", ")}`
			: "") +
		". Вторая карточка переведена в архив с сохранением истории."
	);
}
