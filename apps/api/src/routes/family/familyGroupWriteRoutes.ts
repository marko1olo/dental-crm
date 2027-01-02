import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import {
	kopecksToNumericString,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	defineTenantMutation,
	type TenantMutationContext,
} from "../../core/routeFactories.js";
import type { db } from "../../db/client.js";
import { onTenantTxCommit, type TenantDb } from "../../db/rls.js";
import { familyGroups, patientRelationships, patients } from "../../db/schema.js";
import { formatKopecksDecimalString, serializeBigIntsForJson } from "../../lib/moneyBigint.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../security/financeWriteGuard.js";
import { resolveFamilyBalanceKopecks } from "../../services/familyWallet/familyWalletTypes.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import {
	addFamilyMemberSchema,
	createFamilyGroupSchema,
	updateFamilyGroupSchema,
	updateFamilyPermissionsSchema,
} from "./familyFinanceTypes.js";
import { chunkBatchRows } from "../treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.js";

function readParamString(params: unknown, key: string): string | undefined {
	if (!params || typeof params !== "object") return undefined;
	const value = Reflect.get(params, key);
	return typeof value === "string" ? value : undefined;
}

type DatabaseTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type DbOrTx = DatabaseTransaction | typeof db | TenantDb;

/**
 * ensureFamilyMemberSpendAuthorization
 *
 * Automatically creates or upserts a confirmed kinship link in `patient_relationships`
 * with `can_spend_family_wallet = true` between the family wallet owner (head)
 * and the added/updated family member.
 * This guarantees that `familySpendAuthorization.ts` does NOT reject member debits with 403 Forbidden!
 */
export async function ensureFamilyMemberSpendAuthorization(
	tx: DbOrTx,
	organizationId: string,
	walletOwnerId: string,
	memberId: string,
	canSpend = true,
	relationshipType?: string,
) {
	if (!walletOwnerId || !memberId || walletOwnerId === memberId) return;

	const [existing] = await tx
		.select({ id: patientRelationships.id })
		.from(patientRelationships)
		.where(
			and(
				eq(patientRelationships.organizationId, organizationId),
				or(
					and(
						eq(patientRelationships.patientId, walletOwnerId),
						eq(patientRelationships.relatedPatientId, memberId),
					),
					and(
						eq(patientRelationships.patientId, memberId),
						eq(patientRelationships.relatedPatientId, walletOwnerId),
					),
				),
			),
		)
		.limit(1);

	const resolvedRelationship = relationshipType?.trim() || undefined;

	if (existing) {
		await tx
			.update(patientRelationships)
			.set({
				canSpendFamilyWallet: canSpend,
				...(resolvedRelationship ? { relationshipType: resolvedRelationship } : {}),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(patientRelationships.id, existing.id),
					eq(patientRelationships.organizationId, organizationId),
				),
			);
	} else {
		await tx.insert(patientRelationships).values({
			organizationId,
			patientId: walletOwnerId,
			relatedPatientId: memberId,
			relationshipType: resolvedRelationship ?? "relative",
			isLegalRepresentative: false,
			canViewMedicalRecord: false,
			canSignConsents: false,
			canSpendFamilyWallet: canSpend,
			isPrimaryPayer: false,
			canViewRecords: false,
		});
	}
}

export interface FamilySpendAuthEntry {
	memberId: string;
	canSpend: boolean;
	relationshipType?: string | undefined;
}

/**
 * batchEnsureFamilyMemberSpendAuthorizations — пакетный upsert прав списания семейного кошелька
 * для набора участников (2N SQL -> 2..3 SQL round-trips, с чанкингом <= 200 строк и детерминированным порядком).
 */
export async function batchEnsureFamilyMemberSpendAuthorizations(
	tx: DbOrTx,
	organizationId: string,
	walletOwnerId: string,
	entries: readonly FamilySpendAuthEntry[],
): Promise<void> {
	if (!walletOwnerId || entries.length === 0) return;

	// Дедуплицируем по memberId (последняя запись побеждает), исключаем self-link
	const byMember = new Map<string, FamilySpendAuthEntry>();
	for (const entry of entries) {
		if (!entry.memberId || entry.memberId === walletOwnerId) continue;
		byMember.set(entry.memberId, entry);
	}
	const sortedEntries = Array.from(byMember.values()).sort((a, b) =>
		a.memberId.localeCompare(b.memberId),
	);
	if (sortedEntries.length === 0) return;

	const memberIds = sortedEntries.map((e) => e.memberId);
	const existingRels: Array<{
		id: string;
		patientId: string;
		relatedPatientId: string;
	}> = [];
	for (const chunkIds of chunkBatchRows(memberIds)) {
		const chunkRows = await tx
			.select({
				id: patientRelationships.id,
				patientId: patientRelationships.patientId,
				relatedPatientId: patientRelationships.relatedPatientId,
			})
			.from(patientRelationships)
			.where(
				and(
					eq(patientRelationships.organizationId, organizationId),
					or(
						and(
							eq(patientRelationships.patientId, walletOwnerId),
							inArray(patientRelationships.relatedPatientId, chunkIds),
						),
						and(
							inArray(patientRelationships.patientId, chunkIds),
							eq(patientRelationships.relatedPatientId, walletOwnerId),
						),
					),
				),
			)
			.orderBy(asc(patientRelationships.id))
			.for("update");
		existingRels.push(...chunkRows);
	}

	const existingIdByMember = new Map<string, string>();
	for (const rel of existingRels) {
		const otherId =
			rel.patientId === walletOwnerId ? rel.relatedPatientId : rel.patientId;
		if (!existingIdByMember.has(otherId)) {
			existingIdByMember.set(otherId, rel.id);
		}
	}

	const now = new Date();
	const rowsToUpdate: Array<{
		id: string;
		canSpend: boolean;
		relationshipType: string | null;
	}> = [];
	const rowsToInsert: Array<typeof patientRelationships.$inferInsert> = [];

	for (const entry of sortedEntries) {
		const existingId = existingIdByMember.get(entry.memberId);
		const resolvedRelationship = entry.relationshipType?.trim() || null;
		if (existingId) {
			rowsToUpdate.push({
				id: existingId,
				canSpend: entry.canSpend,
				relationshipType: resolvedRelationship,
			});
		} else {
			rowsToInsert.push({
				organizationId,
				patientId: walletOwnerId,
				relatedPatientId: entry.memberId,
				relationshipType: resolvedRelationship ?? "relative",
				isLegalRepresentative: false,
				canViewMedicalRecord: false,
				canSignConsents: false,
				canSpendFamilyWallet: entry.canSpend,
				isPrimaryPayer: false,
				canViewRecords: false,
			});
		}
	}

	if (rowsToUpdate.length === 1 && rowsToUpdate[0]) {
		const u = rowsToUpdate[0];
		await tx
			.update(patientRelationships)
			.set({
				canSpendFamilyWallet: u.canSpend,
				...(u.relationshipType ? { relationshipType: u.relationshipType } : {}),
				updatedAt: now,
			})
			.where(
				and(
					eq(patientRelationships.id, u.id),
					eq(patientRelationships.organizationId, organizationId),
				),
			);
	} else if (rowsToUpdate.length > 1) {
		rowsToUpdate.sort((a, b) => a.id.localeCompare(b.id));
		for (const chunk of chunkBatchRows(rowsToUpdate)) {
			const valuesSql = sql.join(
				chunk.map(
					(u) =>
						sql`(${u.id}::uuid, ${u.canSpend}::boolean, ${u.relationshipType}::text)`,
				),
				sql`, `,
			);
			await tx.execute(sql`
				UPDATE patient_relationships AS pr
				SET
					can_spend_family_wallet = v.can_spend,
					relationship_type = COALESCE(v.relationship_type, pr.relationship_type),
					updated_at = ${now}
				FROM (VALUES ${valuesSql}) AS v(id, can_spend, relationship_type)
				WHERE pr.id = v.id
					AND pr.organization_id = ${organizationId}::uuid
			`);
		}
	}

	if (rowsToInsert.length > 0) {
		for (const chunk of chunkBatchRows(rowsToInsert)) {
			await tx.insert(patientRelationships).values(chunk);
		}
	}
}

export interface CreateFamilyGroupData {
	name: string;
	headPatientId?: string | null | undefined;
	memberPatientIds?: string[] | undefined;
}

export type ExecuteCreateFamilyGroupResult =
	| { success: true; status: 200; family: typeof familyGroups.$inferSelect }
	| { success: false; status: 400 | 403 | 409 | 500; error: string; message: string };

export async function executeCreateFamilyGroup(params: {
	organizationId: string;
	data: CreateFamilyGroupData;
	txClient: TenantDb;
}): Promise<ExecuteCreateFamilyGroupResult> {
	const { organizationId, data, txClient: tx } = params;
	const trimmedName = data.name.trim();
	if (trimmedName.length === 0) {
		return {
			success: false,
			status: 400,
			error: "ValidationError",
			message: "Проверьте данные: нужно непустое имя.",
		};
	}
	if (data.headPatientId) {
		const [head] = await tx
			.select({ id: patients.id, familyGroupId: patients.familyGroupId })
			.from(patients)
			.where(and(eq(patients.id, data.headPatientId), eq(patients.organizationId, organizationId)))
			.limit(1);
		if (!head) return { success: false, status: 403, error: "Forbidden", message: "Пациент не найден в клинике" };
		if (head.familyGroupId) return { success: false, status: 409, error: "PatientAlreadyInFamily", message: "Пациент уже в другой семье" };
	}

	if (Array.isArray(data.memberPatientIds) && data.memberPatientIds.length > 0) {
		const memberIds = Array.from(new Set(data.memberPatientIds.filter((m): m is string => Boolean(m) && m !== data.headPatientId)));
		if (memberIds.length > 0) {
			const orgMembers = await tx
				.select({ id: patients.id, familyGroupId: patients.familyGroupId })
				.from(patients)
				.where(and(inArray(patients.id, memberIds), eq(patients.organizationId, organizationId)));
			if (orgMembers.length !== memberIds.length) {
				return {
					success: false,
					status: 400,
					error: "InvalidMemberPatientId",
					message: "Один или несколько пациентов не найдены в клинике (IDOR защита)",
				};
			}
			const conflicting = orgMembers.find((m) => Boolean(m.familyGroupId));
			if (conflicting) {
				return {
					success: false,
					status: 409,
					error: "PatientAlreadyInFamily",
					message: "Один или несколько выбранных пациентов уже состоят в другой семье",
				};
			}
		}
	}

	const [created] = await tx.insert(familyGroups).values({
		organizationId,
		name: trimmedName,
		headPatientId: data.headPatientId || null,
		balance: kopecksToNumericString(0),
		balanceKopecks: 0n,
	}).returning();

	if (!created) {
		return { success: false, status: 500, error: "InsertFailed", message: "Не удалось создать семейную группу" };
	}

	if (data.headPatientId) {
		await tx.update(patients).set({ familyGroupId: created.id, updatedAt: new Date() })
			.where(and(eq(patients.id, data.headPatientId), eq(patients.organizationId, organizationId)));
	}

	if (data.headPatientId && Array.isArray(data.memberPatientIds) && data.memberPatientIds.length > 0) {
		const uniqueMemberIds = Array.from(
			new Set(data.memberPatientIds.filter((m): m is string => Boolean(m) && m !== data.headPatientId)),
		).sort((a, b) => a.localeCompare(b));
		if (uniqueMemberIds.length > 0) {
			const nowLink = new Date();
			for (const chunkIds of chunkBatchRows(uniqueMemberIds)) {
				await tx
					.update(patients)
					.set({ familyGroupId: created.id, updatedAt: nowLink })
					.where(
						and(
							inArray(patients.id, chunkIds),
							eq(patients.organizationId, organizationId),
						),
					);
			}
			await batchEnsureFamilyMemberSpendAuthorizations(
				tx,
				organizationId,
				data.headPatientId,
				uniqueMemberIds.map((memberId) => ({ memberId, canSpend: false })),
			);
		}
	}

	return { success: true, status: 200, family: created };
}

export type ExecuteAddFamilyMemberResult =
	| { success: true; status: 200; body: { success: true; patientId: string; familyGroupId: string; canSpendFamilyWallet: boolean } }
	| { success: false; status: 400 | 404 | 409; body: { error: string; message: string } };

export async function executeAddFamilyMember(params: {
	organizationId: string;
	familyGroupId: string;
	patientId: string;
	canSpendFamilyWallet?: boolean | undefined;
	relationshipType?: string | undefined;
	txClient: TenantDb;
}): Promise<ExecuteAddFamilyMemberResult> {
	const { organizationId, familyGroupId, patientId, canSpendFamilyWallet = false, relationshipType, txClient: tx } = params;

	const [family] = await tx.select().from(familyGroups)
		.where(and(eq(familyGroups.id, familyGroupId), eq(familyGroups.organizationId, organizationId)))
		.orderBy(asc(familyGroups.id)).for("update").limit(1);
	if (!family) return { success: false, status: 404, body: { error: "FamilyNotFound", message: "Семейная группа не найдена" } };

	const [patient] = await tx.select().from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId))).limit(1);
	if (!patient) return { success: false, status: 404, body: { error: "PatientNotFound", message: "Пациент не найден в клинике" } };

	if (patient.familyGroupId && patient.familyGroupId !== familyGroupId) {
		return { success: false, status: 409, body: { error: "PatientAlreadyInFamily", message: "Пациент уже состоит в другой семейной группе" } };
	}

	await tx.update(patients).set({ familyGroupId, updatedAt: new Date() })
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)));

	const headId = family.headPatientId || family.primaryPatientId;
	if (headId && headId !== patientId) {
		await ensureFamilyMemberSpendAuthorization(tx, organizationId, headId, patientId, canSpendFamilyWallet, relationshipType);
	}

	return { success: true, status: 200, body: { success: true, patientId, familyGroupId, canSpendFamilyWallet } };
}

export function isPatientAdultInClinicTz(
	birthDate: Date | string | null | undefined,
	ianaTz: string,
	now: Date = new Date(),
): boolean {
	// Fail-closed: unknown or invalid birth date must NOT be treated as adult.
	if (!birthDate) return false;
	const tz = resolveValidIanaTimeZone(ianaTz);
	const todayParts = getClinicWallClockParts(now, tz);
	const rawBirth = typeof birthDate === "string" ? birthDate.trim() : "";
	const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(rawBirth);
	let birthYear: number;
	let birthMonth: number;
	let birthDay: number;
	if (ymdMatch) {
		birthYear = Number(ymdMatch[1]);
		birthMonth = Number(ymdMatch[2]);
		birthDay = Number(ymdMatch[3]);
		const probeUtc = new Date(Date.UTC(birthYear, birthMonth - 1, birthDay));
		if (
			Number.isNaN(probeUtc.getTime()) ||
			probeUtc.getUTCFullYear() !== birthYear ||
			probeUtc.getUTCMonth() !== birthMonth - 1 ||
			probeUtc.getUTCDate() !== birthDay
		) {
			return false;
		}
	} else {
		const b = new Date(birthDate);
		if (Number.isNaN(b.getTime())) return false;
		const bParts = getClinicWallClockParts(b, tz);
		birthYear = bParts.year;
		birthMonth = bParts.month;
		birthDay = bParts.day;
	}
	let age = todayParts.year - birthYear;
	const mDiff = todayParts.month - birthMonth;
	if (mDiff < 0 || (mDiff === 0 && todayParts.day < birthDay)) {
		age--;
	}
	return age >= 18;
}

export function registerFamilyGroupWriteRoutes(app: FastifyInstance) {
	// POST /api/finance/family — create a family group
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/finance/family",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request: req, reply }) => {
			const idempotencyKey = extractIdempotencyKey(req);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.code(400);
				return { error: "InvalidIdempotencyKey", message: "Некорректный заголовок Idempotency-Key (ожидается UUID)" };
			}

			const createParsed = createFamilyGroupSchema.safeParse(req.body);
			if (!createParsed.success || createParsed.data.name.trim().length === 0) {
				reply.code(400);
				return { error: "ValidationError", message: "Проверьте данные: нужно непустое имя." };
			}

			const result = await executeCreateFamilyGroup({
				organizationId,
				data: {
					...createParsed.data,
					name: createParsed.data.name.trim(),
				},
				txClient: tx,
			});
			if (!result.success) {
				reply.code(result.status);
				return { error: result.error, message: result.message };
			}

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "FAMILY_GROUP_CREATED",
					payload: serializeBigIntsForJson(result.family),
				});
			});
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}
			return result.family;
		},
	});

	// PUT /api/finance/family/:id — update a family group
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/finance/family/:id",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request: req, reply }) => {
			const idempotencyKey = extractIdempotencyKey(req);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.code(400);
				return { error: "InvalidIdempotencyKey", message: "Некорректный заголовок Idempotency-Key (ожидается UUID)" };
			}

			const id = readParamString(req.params, "id");
			if (!id || !isValidUuid(id)) {
				reply.code(400);
				return { error: "ValidationError", message: "Некорректный идентификатор семейной группы (ожидается UUID)" };
			}
			const updateParsed = updateFamilyGroupSchema.safeParse(req.body);
			if (
				!updateParsed.success ||
				(updateParsed.data.name !== undefined && updateParsed.data.name.trim().length === 0)
			) {
				reply.code(400);
				return { error: "ValidationError", message: "Проверьте данные семейной группы." };
			}
			const data = updateParsed.data;

			if (data.headPatientId) {
				const [head] = await tx
					.select({ id: patients.id, familyGroupId: patients.familyGroupId })
					.from(patients)
					.where(and(eq(patients.id, data.headPatientId), eq(patients.organizationId, organizationId)))
					.limit(1);
				if (!head) {
					reply.code(403);
					return { error: "Forbidden", message: "Пациент не найден в клинике" };
				}
				if (head.familyGroupId && head.familyGroupId !== id) {
					reply.code(409);
					return { error: "PatientAlreadyInFamily", message: "Пациент уже в другой семье" };
				}
			}

			if (Array.isArray(data.memberPatientIds) && data.memberPatientIds.length > 0) {
				const memberIds = Array.from(new Set(data.memberPatientIds.filter((m): m is string => Boolean(m) && m !== data.headPatientId)));
				if (memberIds.length > 0) {
					const orgMembers = await tx
						.select({ id: patients.id, familyGroupId: patients.familyGroupId })
						.from(patients)
						.where(and(inArray(patients.id, memberIds), eq(patients.organizationId, organizationId)));
					if (orgMembers.length !== memberIds.length) {
						reply.code(400);
						return {
							error: "InvalidMemberPatientId",
							message: "Один или несколько пациентов не найдены в клинике (IDOR защита)",
						};
					}
					const conflicting = orgMembers.find((m) => m.familyGroupId && m.familyGroupId !== id);
					if (conflicting) {
						reply.code(409);
						return {
							error: "PatientAlreadyInFamily",
							message: "Один или несколько пациентов уже состоят в другой семье",
						};
					}
				}
			}

			const familyUpdates: Partial<typeof familyGroups.$inferInsert> = {
				updatedAt: new Date(),
			};
			if (data.name !== undefined) familyUpdates.name = data.name.trim();
			if (data.headPatientId !== undefined) familyUpdates.headPatientId = data.headPatientId;

			const [updated] = await tx
				.update(familyGroups)
				.set(familyUpdates)
				.where(and(eq(familyGroups.id, id), eq(familyGroups.organizationId, organizationId)))
				.returning();
			if (!updated) {
				reply.code(404);
				return { error: "Family group not found" };
			}

			const effectiveHeadId = data.headPatientId || updated.headPatientId;

			if (data.headPatientId) {
				await tx.update(patients).set({ familyGroupId: id, updatedAt: new Date() })
					.where(and(eq(patients.id, data.headPatientId), eq(patients.organizationId, organizationId)));
			}

			if (effectiveHeadId) {
				// Автоматический пакетный upsert прав списания для всех существующих и добавленных членов группы
				const existingMembers = await tx.select({ id: patients.id }).from(patients)
					.where(and(eq(patients.familyGroupId, id), eq(patients.organizationId, organizationId)));

				const newMemberIds =
					Array.isArray(data.memberPatientIds) && data.memberPatientIds.length > 0
						? Array.from(
								new Set(
									data.memberPatientIds.filter(
										(memberId): memberId is string =>
											Boolean(memberId) && memberId !== effectiveHeadId,
									),
								),
							).sort((a, b) => a.localeCompare(b))
						: [];

				if (newMemberIds.length > 0) {
					const nowLink = new Date();
					for (const chunkIds of chunkBatchRows(newMemberIds)) {
						await tx
							.update(patients)
							.set({ familyGroupId: id, updatedAt: nowLink })
							.where(
								and(
									inArray(patients.id, chunkIds),
									eq(patients.organizationId, organizationId),
								),
							);
					}
				}

				const allAuthMemberIds = Array.from(
					new Set([
						...existingMembers
							.map((m) => m.id)
							.filter((memberId) => memberId !== effectiveHeadId),
						...newMemberIds,
					]),
				).sort((a, b) => a.localeCompare(b));
				if (allAuthMemberIds.length > 0) {
					// Preserve explicit canSpendFamilyWallet flags on existing links;
					// only insert missing links with default canSpendFamilyWallet = false.
					const existingLinkMemberIds = new Set<string>();
					for (const chunkIds of chunkBatchRows(allAuthMemberIds)) {
						const existingRows = await tx
							.select({
								patientId: patientRelationships.patientId,
								relatedPatientId: patientRelationships.relatedPatientId,
							})
							.from(patientRelationships)
							.where(
								and(
									eq(patientRelationships.organizationId, organizationId),
									or(
										and(
											eq(patientRelationships.patientId, effectiveHeadId),
											inArray(patientRelationships.relatedPatientId, chunkIds),
										),
										and(
											inArray(patientRelationships.patientId, chunkIds),
											eq(patientRelationships.relatedPatientId, effectiveHeadId),
										),
									),
								),
							);
						for (const rel of existingRows) {
							const otherId =
								rel.patientId === effectiveHeadId ? rel.relatedPatientId : rel.patientId;
							existingLinkMemberIds.add(otherId);
						}
					}
					const missingMemberIds = allAuthMemberIds.filter(
						(memberId) => !existingLinkMemberIds.has(memberId),
					);
					if (missingMemberIds.length > 0) {
						await batchEnsureFamilyMemberSpendAuthorizations(
							tx,
							organizationId,
							effectiveHeadId,
							missingMemberIds.map((memberId) => ({ memberId, canSpend: false })),
						);
					}
				}
			}

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "FAMILY_GROUP_UPDATED",
					payload: serializeBigIntsForJson(updated),
				});
			});
			return updated;
		},
	});

	// POST /api/finance/family/:id/members — добавить пациента в семью с правами списания
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/finance/family/:id/members",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request: req, reply }) => {
			const idempotencyKey = extractIdempotencyKey(req);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.code(400);
				return { error: "InvalidIdempotencyKey", message: "Некорректный заголовок Idempotency-Key (ожидается UUID)" };
			}

			const id = readParamString(req.params, "id");
			if (!id || !isValidUuid(id)) {
				reply.code(400);
				return { error: "ValidationError", message: "Некорректный идентификатор семейной группы (ожидается UUID)" };
			}
			const parsed = addFamilyMemberSchema.safeParse(req.body);
			if (!parsed.success) {
				reply.code(400);
				return { error: "ValidationError", message: "Некорректный ID пациента для добавления в семью" };
			}
			const { patientId, canSpendFamilyWallet, relationshipType } = parsed.data;

			const result = await executeAddFamilyMember({
				organizationId,
				familyGroupId: id,
				patientId,
				canSpendFamilyWallet,
				relationshipType,
				txClient: tx,
			});

			if (result.status === 200) {
				onTenantTxCommit(() => {
					wsBroker.broadcastToOrganization(organizationId, { type: "FAMILY_GROUP_UPDATED", payload: { id } });
				});
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}
			reply.code(result.status);
			return result.body;
		},
	});

	// DELETE /api/finance/family/:id/members/:patientId — исключить пациента из семьи
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/finance/family/:id/members/:patientId",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request: req, reply }) => {
			const id = readParamString(req.params, "id");
			const patientId = readParamString(req.params, "patientId");
			if (!id || !patientId || !isValidUuid(id) || !isValidUuid(patientId)) {
				reply.code(400);
				return { error: "ValidationError", message: "Некорректный UUID семейной группы или пациента" };
			}
			const [family] = await tx.select().from(familyGroups)
				.where(and(eq(familyGroups.id, id), eq(familyGroups.organizationId, organizationId)))
				.orderBy(asc(familyGroups.id)).for("update").limit(1);
			if (!family) {
				reply.code(404);
				return { error: "FamilyNotFound", message: "Семейная группа не найдена" };
			}

			const [removed] = await tx
				.update(patients)
				.set({ familyGroupId: null, updatedAt: new Date() })
				.where(
					and(
						eq(patients.id, patientId),
						eq(patients.organizationId, organizationId),
						eq(patients.familyGroupId, id),
					),
				)
				.returning({ id: patients.id });
			if (!removed) {
				reply.code(404);
				return { error: "FamilyMemberNotFound", message: "Пациент не состоит в указанной семейной группе" };
			}

			const headId = family.headPatientId || family.primaryPatientId;
			const isHead = family.headPatientId === patientId || family.primaryPatientId === patientId;
			if (headId && !isHead) {
				// wallet != payer: leaving the family wallet revokes wallet spend only, never primary payer status.
				await tx
					.update(patientRelationships)
					.set({
						canSpendFamilyWallet: false,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(patientRelationships.organizationId, organizationId),
							or(
								and(
									eq(patientRelationships.patientId, headId),
									eq(patientRelationships.relatedPatientId, patientId),
								),
								and(
									eq(patientRelationships.patientId, patientId),
									eq(patientRelationships.relatedPatientId, headId),
								),
							),
						),
					);
			}

			if (isHead) {
				// wallet != payer: scope wallet spend revocation strictly to remaining members of this family group,
				// never touching isPrimaryPayer or relationships outside this group.
				const remainingMembers = await tx
					.select({
						id: patients.id,
						birthDate: patients.birthDate,
						createdAt: patients.createdAt,
					})
					.from(patients)
					.where(
						and(
							eq(patients.familyGroupId, id),
							eq(patients.organizationId, organizationId),
						),
					)
					.orderBy(asc(patients.createdAt), asc(patients.id))
					.limit(200);

				const remainingMemberIds = remainingMembers.map((m) => m.id);
				if (remainingMemberIds.length > 0) {
					await tx
						.update(patientRelationships)
						.set({
							canSpendFamilyWallet: false,
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(patientRelationships.organizationId, organizationId),
								or(
									and(
										eq(patientRelationships.patientId, patientId),
										inArray(patientRelationships.relatedPatientId, remainingMemberIds),
									),
									and(
										inArray(patientRelationships.patientId, remainingMemberIds),
										eq(patientRelationships.relatedPatientId, patientId),
									),
								),
							),
						);
				}

				// При удалении главы семьи переносим роль главы только на следующего
				// совершеннолетнего члена группы — несовершеннолетнего не назначаем автоматически.
				let nextHeadId: string | null = null;
				if (remainingMembers.length > 0) {
					const tz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
					const now = new Date();
					const adults = remainingMembers.filter((m) =>
						isPatientAdultInClinicTz(m.birthDate, tz, now),
					);

					nextHeadId = adults[0]?.id ?? null;
				}

				await tx
					.update(familyGroups)
					.set({
						headPatientId: nextHeadId,
						primaryPatientId: nextHeadId,
						updatedAt: new Date(),
					})
					.where(and(eq(familyGroups.id, id), eq(familyGroups.organizationId, organizationId)));

				// wallet != payer: do NOT auto-grant canSpendFamilyWallet=true to remaining members
				// (minors or previously revoked members) when reassigning headPatientId to nextHeadId.
				// Any existing explicit relationships for nextHeadId remain untouched; all others stay false.
			}

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, { type: "FAMILY_GROUP_UPDATED", payload: { id, removedMemberId: patientId } });
			});
			return { success: true, removedPatientId: patientId, familyGroupId: id };
		},
	});

	// PATCH /api/finance/family/permissions — сохранение прав списания семейного аванса
	const updatePermissionsHandler = async ({
		tx,
		organizationId,
		request: req,
		reply,
	}: TenantMutationContext<undefined, undefined, undefined>) => {
		const paramFamilyId = readParamString(req.params, "id");
		if (paramFamilyId && !isValidUuid(paramFamilyId)) {
			reply.code(400);
			return { error: "ValidationError", message: "Некорректный идентификатор семейной группы (ожидается UUID)" };
		}
		const parsed = updateFamilyPermissionsSchema.safeParse(req.body);
		if (!parsed.success) {
			reply.code(400);
			return { error: "ValidationError", message: "Некорректные параметры прав доступа", details: parsed.error.issues };
		}
		const data = parsed.data;
		const targetFamilyId = paramFamilyId || data.familyGroupId;

		let family: typeof familyGroups.$inferSelect | undefined;
		if (targetFamilyId) {
			const [found] = await tx.select().from(familyGroups)
				.where(and(eq(familyGroups.id, targetFamilyId), eq(familyGroups.organizationId, organizationId)))
				.orderBy(asc(familyGroups.id)).for("update").limit(1);
			family = found;
		} else if (data.patientId) {
			const [pat] = await tx.select({ familyGroupId: patients.familyGroupId }).from(patients)
				.where(and(eq(patients.id, data.patientId), eq(patients.organizationId, organizationId))).limit(1);
			if (pat?.familyGroupId) {
				const [found] = await tx.select().from(familyGroups)
					.where(and(eq(familyGroups.id, pat.familyGroupId), eq(familyGroups.organizationId, organizationId)))
					.orderBy(asc(familyGroups.id)).for("update").limit(1);
				family = found;
			}
		}

		if (!family) {
			reply.code(404);
			return { error: "FamilyNotFound", message: "Семейная группа не найдена" };
		}

		const headId = family.headPatientId || family.primaryPatientId;
		if (!headId) {
			reply.code(400);
			return { error: "MissingHead", message: "В семье не назначен владелец кошелька" };
		}

		const targetMemberIds = new Set<string>();
		if (Array.isArray(data.permissions) && data.permissions.length > 0) {
			for (const item of data.permissions) {
				if (item.memberId && item.memberId !== headId) targetMemberIds.add(item.memberId);
			}
		} else if (data.memberId && typeof data.canSpendFamilyWallet === "boolean" && data.memberId !== headId) {
			targetMemberIds.add(data.memberId);
		}
		if (targetMemberIds.size > 0) {
			const ownedMembers = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, organizationId),
						eq(patients.familyGroupId, family.id),
						inArray(patients.id, Array.from(targetMemberIds)),
					),
				);
			if (ownedMembers.length !== targetMemberIds.size) {
				reply.code(404);
				return {
					error: "FamilyMemberNotFound",
					message: "Один или несколько участников не принадлежат этой семейной группе",
				};
			}
		}

		if (Array.isArray(data.permissions) && data.permissions.length > 0) {
			await batchEnsureFamilyMemberSpendAuthorizations(
				tx,
				organizationId,
				headId,
				data.permissions
					.filter((item) => Boolean(item.memberId) && item.memberId !== headId)
					.map((item) => ({
						memberId: item.memberId,
						canSpend: item.canSpendFamilyWallet,
					})),
			);
		} else if (data.memberId && typeof data.canSpendFamilyWallet === "boolean") {
			if (data.memberId !== headId) {
				await ensureFamilyMemberSpendAuthorization(tx, organizationId, headId, data.memberId, data.canSpendFamilyWallet);
			}
		}

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(organizationId, { type: "FAMILY_BALANCE_UPDATED", payload: { organizationId, familyGroupId: targetFamilyId } });
		});
		return { success: true, familyGroupId: family.id, message: "Права распоряжения семейным авансом сохранены" };
	};

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/finance/family/permissions",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "optional_header",
		handler: updatePermissionsHandler,
	});

	// DELETE /api/finance/family/:id — delete a family group
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/finance/family/:id",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request: req, reply }) => {
			const idempotencyKey = extractIdempotencyKey(req);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.code(400);
				return { error: "InvalidIdempotencyKey", message: "Некорректный заголовок Idempotency-Key (ожидается UUID)" };
			}

			const id = readParamString(req.params, "id");
			if (!id || !isValidUuid(id)) {
				reply.code(400);
				return { error: "ValidationError", message: "Некорректный идентификатор семейной группы (ожидается UUID)" };
			}
			const [family] = await tx
				.select()
				.from(familyGroups)
				.where(and(eq(familyGroups.id, id), eq(familyGroups.organizationId, organizationId)))
				.orderBy(asc(familyGroups.id))
				.for("update");
			if (!family) {
				reply.code(404);
				return { error: "Family group not found" };
			}

			const members = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(and(eq(patients.familyGroupId, id), eq(patients.organizationId, organizationId)))
				.limit(1);
			if (members.length > 0) {
				reply.code(400);
				return { error: "Cannot delete family group with members" };
			}

			const balanceKopecks = resolveFamilyBalanceKopecks(family);
			if (balanceKopecks !== 0n) {
				reply.code(409);
				return { error: "FamilyWalletNotEmpty", message: `На кошельке ${formatKopecksDecimalString(balanceKopecks)} ₽. Удалить нельзя.` };
			}
			const [deleted] = await tx.delete(familyGroups).where(and(eq(familyGroups.id, id), eq(familyGroups.organizationId, organizationId))).returning({ id: familyGroups.id });
			if (!deleted) {
				reply.code(404);
				return { error: "Family group not found" };
			}

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, { type: "FAMILY_GROUP_DELETED", payload: { id } });
			});
			return { success: true };
		},
	});
}
