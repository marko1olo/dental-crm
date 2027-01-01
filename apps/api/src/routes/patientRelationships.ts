/**
 * ═══════════════════════════════════════════════════════════════════════════
 * PATIENT RELATIONSHIPS, RF LEGAL GUARDIANSHIP & FAMILY WALLET API ROUTES
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Implements endpoints:
 * - GET    /api/patients/:patientId/relationships
 * - POST   /api/patients/:patientId/relationships
 * - PATCH  /api/patients/:patientId/relationships/:id
 * - DELETE /api/patients/:patientId/relationships/:id
 *
 * Implements:
 * - Dynamic mutual inversion:
 *   when querying for P, if P == related_patient_id:
 *   'parent' <-> 'child', 'guardian' <-> 'ward', 'trustee' -> 'ward', 'spouse' <-> 'spouse'
 * - RF Legal representative fields (Art. 64 Family Code RF, FZ-323, Art. 185 Civil Code RF):
 *   is_legal_representative, can_view_medical_record, can_sign_consents, can_spend_family_wallet, document_proof_number
 * - Duplicate guard & self-linking ban (patient_id != related_patient_id)
 */

import {
	createPatientRelationshipDtoSchema,
	getRelationshipKindLabelRu,
	invertRelationshipKind,
	patchPatientRelationshipDtoSchema,
	patientRelationshipKindSchema,
	type PatientRelationshipKind,
	validateRelationshipLink,
} from "@dental/shared";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { recordAuditEvent } from "../audit.js";
import {
	defineTenantMutation,
	defineTenantQuery,
	type TenantMutationContext,
	type TenantQueryContext,
} from "../core/routeFactories.js";
import { requireSafeKopecksNumber } from "../core/safeJson.js";
import { familyGroups, patientRelationships, patients } from "../db/schema.js";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import { clinicTimeZone } from "../services/reports/managerReports/timezone.js";
import { extractIdempotencyKey, isValidUuid } from "../utils/httpIdempotency.js";

function calculateCalendarAgeInTz(
	birthDate: string | null | undefined,
	tz: string,
	now: Date = new Date(),
): number | null {
	if (!birthDate) return null;
	const trimmed = birthDate.trim();
	const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
	const ruMatch = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(trimmed);
	let bYear = 0;
	let bMonth = 0;
	let bDay = 0;
	if (isoMatch) {
		bYear = Number.parseInt(isoMatch[1] ?? "0", 10);
		bMonth = Number.parseInt(isoMatch[2] ?? "0", 10);
		bDay = Number.parseInt(isoMatch[3] ?? "0", 10);
	} else if (ruMatch) {
		bDay = Number.parseInt(ruMatch[1] ?? "0", 10);
		bMonth = Number.parseInt(ruMatch[2] ?? "0", 10);
		bYear = Number.parseInt(ruMatch[3] ?? "0", 10);
	} else {
		return null;
	}
	if (bYear < 1900 || bMonth < 1 || bMonth > 12 || bDay < 1 || bDay > 31) {
		return null;
	}
	const today = getClinicWallClockParts(now, tz);
	let age = today.year - bYear;
	if (today.month < bMonth || (today.month === bMonth && today.day < bDay)) {
		age -= 1;
	}
	return age < 0 ? 0 : age;
}

function readExplicitCanSpendFlag(rawBody: unknown): boolean | undefined {
	if (!isPlainRecord(rawBody)) return undefined;
	const val = Reflect.get(rawBody, "canSpendFamilyWallet");
	return typeof val === "boolean" ? val : undefined;
}

function toRelationshipKind(raw: string): PatientRelationshipKind {
	const parsed = patientRelationshipKindSchema.safeParse(raw);
	return parsed.success ? parsed.data : "other";
}

const patientRouteParamsSchema = z
	.object({
		patientId: z.string().uuid("Некорректный UUID пациента").optional(),
		id: z.string().uuid("Некорректный UUID пациента").optional(),
	})
	.strict();

const relationRouteParamsSchema = z
	.object({
		patientId: z.string().uuid("Некорректный UUID пациента").optional(),
		id: z.string().uuid("Некорректный UUID связи или пациента").optional(),
		relationId: z.string().uuid("Некорректный UUID связи").optional(),
	})
	.strict();

function resolvePatientId(params: {
	patientId?: string | undefined;
	id?: string | undefined;
}): string | null {
	return params.patientId ?? params.id ?? null;
}

function resolveRelationRouteParams(params: {
	patientId?: string | undefined;
	id?: string | undefined;
	relationId?: string | undefined;
}): { patientId: string | null; relationId: string | null } {
	if (params.patientId) {
		return {
			patientId: params.patientId,
			relationId: params.relationId ?? params.id ?? null,
		};
	}
	if (params.relationId) {
		return {
			patientId: params.id ?? null,
			relationId: params.relationId,
		};
	}
	return {
		patientId: params.id ?? null,
		relationId: null,
	};
}

export async function registerPatientRelationshipsRoutes(app: FastifyInstance) {
	/**
	 * Handler: GET relationships with dynamic mutual inversion & legal rights
	 */
	const getRelationshipsHandler = async ({
		tx,
		organizationId,
		request,
		reply,
	}: TenantQueryContext<undefined, undefined>) => {
		const paramsParsed = patientRouteParamsSchema.safeParse(request.params);
		const patientId = paramsParsed.success
			? resolvePatientId(paramsParsed.data)
			: null;

		if (!patientId) {
			reply.code(400);
			return {
				error: "Bad Request",
				message: "Некорректный ID пациента",
			};
		}

		// Verify subject patient exists in organization
		const [subjectPatient] = await tx
			.select({
				id: patients.id,
				fullName: patients.fullName,
				birthDate: patients.birthDate,
			})
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, patientId),
				),
			)
			.limit(1);

		if (!subjectPatient) {
			reply.code(404);
			return {
				error: "Not Found",
				message: `Пациент с ID ${patientId} не найден`,
			};
		}

		// Query all relations where patient is either side
		const rows = await tx
			.select()
			.from(patientRelationships)
			.where(
				and(
					eq(patientRelationships.organizationId, organizationId),
					or(
						eq(patientRelationships.patientId, patientId),
						eq(patientRelationships.relatedPatientId, patientId),
					),
				),
			);

		if (rows.length === 0) {
			reply.code(200);
			return {
				patientId,
				patientFullName: subjectPatient.fullName,
				count: 0,
				relationships: [],
			};
		}

		const counterPartyIds = new Set<string>();
		for (const r of rows) {
			const counterId =
				r.patientId === patientId ? r.relatedPatientId : r.patientId;
			counterPartyIds.add(counterId);
		}

		const counterPatients = await tx
			.select({
				id: patients.id,
				fullName: patients.fullName,
				phone: patients.phone,
				birthDate: patients.birthDate,
				status: patients.status,
			})
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					or(
						...Array.from(counterPartyIds).map((cid) => eq(patients.id, cid)),
					),
				),
			);

		const patientMap = new Map(counterPatients.map((p) => [p.id, p]));
		const tz = await clinicTimeZone(organizationId, tx);
		const now = new Date();

		const results = rows.map((r) => {
			const isDirect = r.patientId === patientId;
			const counterId = isDirect ? r.relatedPatientId : r.patientId;
			const counterPatient = patientMap.get(counterId);

			const rawType = toRelationshipKind(r.relationshipType);
			const effectiveType: PatientRelationshipKind = isDirect
				? rawType
				: invertRelationshipKind(rawType);

			const ageYears = calculateCalendarAgeInTz(counterPatient?.birthDate, tz, now);
			const isMinor = ageYears !== null && ageYears < 18;

			return {
				id: r.id,
				patientId,
				relatedPatientId: counterId,
				relatedPatientName: counterPatient?.fullName || "—",
				relatedPatientPhone: counterPatient?.phone ?? null,
				relatedPatientBirthDate: counterPatient?.birthDate ?? null,
				isMinor,
				relationshipType: effectiveType,
				relationshipLabelRu: getRelationshipKindLabelRu(
					effectiveType,
					isDirect ? "direct" : "inverse",
				),
				originalRelationshipType: rawType,
				isInverse: !isDirect,
				isLegalRepresentative: r.isLegalRepresentative,
				canViewMedicalRecord: r.canViewMedicalRecord || r.canViewRecords,
				canSignConsents: r.canSignConsents,
				canSpendFamilyWallet: r.canSpendFamilyWallet,
				spendLimitKopecks:
					r.spendLimitKopecks != null
						? requireSafeKopecksNumber(r.spendLimitKopecks, "patientRelationship.spendLimitKopecks")
						: undefined,
				documentProofNumber: r.documentProofNumber ?? null,
				isPrimaryPayer: r.isPrimaryPayer,
				canViewRecords: r.canViewRecords || r.canViewMedicalRecord,
				notes: r.notes ?? null,
				createdAt: r.createdAt.toISOString(),
				updatedAt: r.updatedAt.toISOString(),
			};
		});

		reply.code(200);
		return {
			patientId,
			patientFullName: subjectPatient.fullName,
			count: results.length,
			relationships: results,
		};
	};

	/**
	 * Handler: POST create relationship
	 */
	const postRelationshipHandler = async ({
		tx,
		principal,
		organizationId,
		request,
		reply,
	}: TenantMutationContext<undefined, undefined, undefined>) => {
		const idempotencyKey = extractIdempotencyKey(request);
		if (idempotencyKey && !isValidUuid(idempotencyKey)) {
			reply.code(400);
			return {
				error: "ValidationError",
				message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
			};
		}
		if (idempotencyKey) {
			reply.header("Idempotency-Key", idempotencyKey);
		}

		const paramsParsed = patientRouteParamsSchema.safeParse(request.params);
		const patientId = paramsParsed.success
			? resolvePatientId(paramsParsed.data)
			: null;

		if (!patientId) {
			reply.code(400);
			return {
				error: "Bad Request",
				message: "Некорректный ID пациента",
			};
		}

		const bodyParsed = createPatientRelationshipDtoSchema.safeParse(
			request.body,
		);
		if (!bodyParsed.success) {
			reply.code(400);
			return {
				error: "Validation Error",
				message: "Некорректные параметры создания связи",
				details: bodyParsed.error.issues,
			};
		}

		const {
			relatedPatientId,
			relationshipType,
			isLegalRepresentative,
			canViewMedicalRecord,
			canSignConsents,
			isPrimaryPayer,
			spendLimitKopecks,
			documentProofNumber,
			notes,
		} = bodyParsed.data;

		if (patientId === relatedPatientId) {
			reply.code(400);
			return {
				error: "Bad Request",
				message: "Пациент не может быть связан сам с собой",
			};
		}

		// По умолчанию доступ к семейному кошельку закрыт (wallet != payer / fail-closed).
		// Читаем явный флаг из сырого тела, чтобы старый transform в dist не включал его автоматически.
		const explicitCanSpend = readExplicitCanSpendFlag(request.body);
		const effectiveCanSpend = explicitCanSpend ?? false;
		const tz = await clinicTimeZone(organizationId, tx);

		const outcome = await (async () => {
			// Verify both patients belong to this organization inside tenant TX
			const existingPatients = await tx
				.select({
					id: patients.id,
					fullName: patients.fullName,
					birthDate: patients.birthDate,
					familyGroupId: patients.familyGroupId,
				})
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, organizationId),
						or(eq(patients.id, patientId), eq(patients.id, relatedPatientId)),
					),
				)
				.orderBy(asc(patients.id))
				.for("no key update");

			if (existingPatients.length < 2) {
				return { kind: "missing_patients" as const };
			}

			const p1 = existingPatients.find((p) => p.id === patientId);
			const p2 = existingPatients.find((p) => p.id === relatedPatientId);
			const subjectAge = calculateCalendarAgeInTz(p1?.birthDate, tz);
			if (
				subjectAge !== null &&
				subjectAge < 18 &&
				(isPrimaryPayer === true || isLegalRepresentative === true || canSignConsents === true)
			) {
				return { kind: "minor_forbidden" as const };
			}

			// Check for existing relationship edge inside the same ACID TX
			const existingLinks = await tx
				.select({
					patientId: patientRelationships.patientId,
					relatedPatientId: patientRelationships.relatedPatientId,
					relationshipType: patientRelationships.relationshipType,
				})
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, organizationId),
						or(
							eq(patientRelationships.patientId, patientId),
							eq(patientRelationships.relatedPatientId, patientId),
							eq(patientRelationships.patientId, relatedPatientId),
							eq(patientRelationships.relatedPatientId, relatedPatientId),
						),
					),
				)
				.orderBy(asc(patientRelationships.id))
				.for("update");

			const validation = validateRelationshipLink(
				patientId,
				relatedPatientId,
				existingLinks,
				relationshipType,
			);

			if (!validation.isValid) {
				return {
					kind: "conflict" as const,
					error: validation.error,
				};
			}

			const [inserted] = await tx
				.insert(patientRelationships)
				.values({
					organizationId,
					patientId,
					relatedPatientId,
					relationshipType,
					isLegalRepresentative: isLegalRepresentative ?? false,
					canViewMedicalRecord: canViewMedicalRecord ?? false,
					canSignConsents: canSignConsents ?? false,
					canSpendFamilyWallet: effectiveCanSpend,
					spendLimitKopecks:
						spendLimitKopecks != null ? BigInt(spendLimitKopecks) : null,
					documentProofNumber: documentProofNumber ?? null,
					isPrimaryPayer: isPrimaryPayer ?? false,
					canViewRecords: canViewMedicalRecord ?? false,
					notes: notes ?? null,
				})
				.returning();

			if (!inserted) {
				throw new Error("Failed to insert relationship");
			}

			// Mandate 8bf: Synchronize familyGroupId between related patients
			const sharedFamilyGroupId = p1?.familyGroupId || p2?.familyGroupId;
			if (sharedFamilyGroupId) {
				if (!p1?.familyGroupId) {
					await tx
						.update(patients)
						.set({ familyGroupId: sharedFamilyGroupId })
						.where(
							and(
								eq(patients.organizationId, organizationId),
								eq(patients.id, patientId),
							),
						);
				}
				if (!p2?.familyGroupId) {
					await tx
						.update(patients)
						.set({ familyGroupId: sharedFamilyGroupId })
						.where(
							and(
								eq(patients.organizationId, organizationId),
								eq(patients.id, relatedPatientId),
							),
						);
				}
			}

			await recordAuditEvent({
				organizationId,
				actorUserId: principal.userId ?? null,
				entityType: "patient_relationship",
				entityId: inserted.id,
				action: "relationship_created",
				reason: `Установлена связь: ${inserted.relationshipType}. Законный представитель: ${inserted.isLegalRepresentative ? "Да" : "Нет"}, Семейный баланс: ${inserted.canSpendFamilyWallet ? "Да" : "Нет"}`,
				tx,
			});

			return {
				kind: "created" as const,
				created: inserted,
				relatedPatient: p2,
			};
		})();

		if (outcome.kind === "missing_patients") {
			reply.code(400);
			return {
				error: "Bad Request",
				message: "Один или оба пациента не найдены в базе данных клиники",
			};
		}
		if (outcome.kind === "minor_forbidden") {
			reply.code(422);
			return {
				error: "MinorCannotHoldLegalOrPayerRights",
				message:
					"Несовершеннолетний пациент не может быть назначен законным представителем, основным плательщиком или лицом с правом подписи согласий.",
			};
		}
		if (outcome.kind === "conflict") {
			reply.code(409);
			return {
				error: "Conflict",
				message: outcome.error,
			};
		}

		const { created, relatedPatient } = outcome;

		reply.code(201);
		return {
			success: true,
			relationship: {
				id: created.id,
				patientId: created.patientId,
				relatedPatientId: created.relatedPatientId,
				relatedPatientName: relatedPatient?.fullName || "—",
				relationshipType: created.relationshipType,
				relationshipLabelRu: getRelationshipKindLabelRu(
					toRelationshipKind(created.relationshipType),
					"direct",
				),
				originalRelationshipType: created.relationshipType,
				isInverse: false,
				isLegalRepresentative: created.isLegalRepresentative,
				canViewMedicalRecord: created.canViewMedicalRecord,
				canSignConsents: created.canSignConsents,
				canSpendFamilyWallet: created.canSpendFamilyWallet,
				spendLimitKopecks:
					created.spendLimitKopecks != null
						? requireSafeKopecksNumber(created.spendLimitKopecks, "patientRelationship.spendLimitKopecks")
						: undefined,
				documentProofNumber: created.documentProofNumber,
				isPrimaryPayer: created.isPrimaryPayer,
				canViewRecords: created.canViewRecords,
				notes: created.notes,
				createdAt: created.createdAt.toISOString(),
				updatedAt: created.updatedAt.toISOString(),
			},
		};
	};

	/**
	 * Handler: PATCH update relationship rights
	 */
	const patchRelationshipHandler = async ({
		tx,
		principal,
		organizationId,
		request,
		reply,
	}: TenantMutationContext<undefined, undefined, undefined>) => {
		const idempotencyKey = extractIdempotencyKey(request);
		if (idempotencyKey && !isValidUuid(idempotencyKey)) {
			reply.code(400);
			return {
				error: "ValidationError",
				message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
			};
		}
		if (idempotencyKey) {
			reply.header("Idempotency-Key", idempotencyKey);
		}

		const paramsParsed = relationRouteParamsSchema.safeParse(request.params);
		if (!paramsParsed.success) {
			reply.code(400);
			return {
				error: "Bad Request",
				message: "Некорректный ID пациента или связи",
			};
		}

		const { patientId, relationId } = resolveRelationRouteParams(paramsParsed.data);

		if (!patientId || !relationId) {
			reply.code(400);
			return {
				error: "Bad Request",
				message: "ID пациента и ID связи обязательны",
			};
		}

		const bodyParsed = patchPatientRelationshipDtoSchema.safeParse(
			request.body,
		);
		if (!bodyParsed.success) {
			reply.code(400);
			return {
				error: "Validation Error",
				message: "Некорректные параметры обновления связи",
				details: bodyParsed.error.issues,
			};
		}

		const updates = bodyParsed.data;
		const explicitCanSpend = readExplicitCanSpendFlag(request.body);
		const tz = await clinicTimeZone(organizationId, tx);

		const patchOutcome = await (async () => {
			const [existing] = await tx
				.select()
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, organizationId),
						eq(patientRelationships.id, relationId),
						or(
							eq(patientRelationships.patientId, patientId),
							eq(patientRelationships.relatedPatientId, patientId),
						),
					),
				)
				.orderBy(asc(patientRelationships.id))
				.for("update")
				.limit(1);

			if (!existing) {
				return { kind: "not_found" as const };
			}

			if (
				updates.isPrimaryPayer === true ||
				updates.isLegalRepresentative === true ||
				updates.canSignConsents === true
			) {
				const holderPatientId = existing.patientId;
				const [holderPatient] = await tx
					.select({ birthDate: patients.birthDate })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, organizationId),
							eq(patients.id, holderPatientId),
						),
					)
					.limit(1);
				const holderAge = calculateCalendarAgeInTz(holderPatient?.birthDate, tz);
				if (holderAge !== null && holderAge < 18) {
					return { kind: "minor_forbidden" as const };
				}
			}

			const isDirect = existing.patientId === patientId;
			const updatePayload: Partial<typeof patientRelationships.$inferInsert> = {
				updatedAt: new Date(),
			};

			if (updates.relationshipType !== undefined) {
				// Defect 1.4: Direction check ensures relationshipType is not inverted in DB
				const effectiveType = isDirect
					? updates.relationshipType
					: invertRelationshipKind(updates.relationshipType);
				updatePayload.relationshipType = effectiveType;
			}
			if (updates.isLegalRepresentative !== undefined) {
				updatePayload.isLegalRepresentative = updates.isLegalRepresentative;
			}
			if (updates.canViewMedicalRecord !== undefined) {
				updatePayload.canViewMedicalRecord = updates.canViewMedicalRecord;
				updatePayload.canViewRecords = updates.canViewMedicalRecord;
			}
			if (updates.canSignConsents !== undefined) {
				updatePayload.canSignConsents = updates.canSignConsents;
			}
			// Не позволяем transform в shared/dist пробрасывать isPrimaryPayer в canSpendFamilyWallet.
			if (explicitCanSpend !== undefined) {
				updatePayload.canSpendFamilyWallet = explicitCanSpend;
			}
			if (updates.isPrimaryPayer !== undefined) {
				updatePayload.isPrimaryPayer = updates.isPrimaryPayer;
			}
			if (updates.documentProofNumber !== undefined) {
				updatePayload.documentProofNumber = updates.documentProofNumber;
			}
			if (updates.spendLimitKopecks !== undefined) {
				updatePayload.spendLimitKopecks =
					updates.spendLimitKopecks != null
						? BigInt(updates.spendLimitKopecks)
						: null;
			}
			if (updates.notes !== undefined) {
				updatePayload.notes = updates.notes;
			}

			const [res] = await tx
				.update(patientRelationships)
				.set(updatePayload)
				.where(
					and(
						eq(patientRelationships.organizationId, organizationId),
						eq(patientRelationships.id, relationId),
					),
				)
				.returning();

			if (!res) {
				throw new Error("Failed to update relationship");
			}

			await recordAuditEvent({
				organizationId,
				actorUserId: principal.userId ?? null,
				entityType: "patient_relationship",
				entityId: res.id,
				action: "relationship_updated",
				reason: `Обновлены права связи: тип=${res.relationshipType}, представитель=${res.isLegalRepresentative}, плательщик=${res.isPrimaryPayer}, кошелек=${res.canSpendFamilyWallet}, лимитКоп=${res.spendLimitKopecks?.toString() ?? "null"}, медзаписи=${res.canViewMedicalRecord}, согласия=${res.canSignConsents}`,
				tx,
			});

			return { kind: "updated" as const, updated: res };
		})();

		if (patchOutcome.kind === "not_found") {
			reply.code(404);
			return {
				error: "Not Found",
				message: "Связь родства не найдена",
			};
		}
		if (patchOutcome.kind === "minor_forbidden") {
			reply.code(422);
			return {
				error: "MinorCannotHoldLegalOrPayerRights",
				message:
					"Несовершеннолетний пациент не может быть назначен законным представителем, основным плательщиком или лицом с правом подписи согласий.",
			};
		}
		const updated = patchOutcome.updated;

		reply.code(200);
		return {
			success: true,
			relationship: {
				id: updated.id,
				patientId: updated.patientId,
				relatedPatientId: updated.relatedPatientId,
				relationshipType: updated.relationshipType,
				isLegalRepresentative: updated.isLegalRepresentative,
				canViewMedicalRecord: updated.canViewMedicalRecord,
				canSignConsents: updated.canSignConsents,
				canSpendFamilyWallet: updated.canSpendFamilyWallet,
				spendLimitKopecks:
					updated.spendLimitKopecks != null
						? requireSafeKopecksNumber(updated.spendLimitKopecks, "patientRelationship.spendLimitKopecks")
						: undefined,
				documentProofNumber: updated.documentProofNumber,
				isPrimaryPayer: updated.isPrimaryPayer,
				canViewRecords: updated.canViewRecords,
				notes: updated.notes,
				updatedAt: updated.updatedAt.toISOString(),
			},
		};
	};

	/**
	 * Handler: DELETE relationship
	 */
	const deleteRelationshipHandler = async ({
		tx,
		principal,
		organizationId,
		request,
		reply,
	}: TenantMutationContext<undefined, undefined, undefined>) => {
		const idempotencyKey = extractIdempotencyKey(request);
		if (idempotencyKey && !isValidUuid(idempotencyKey)) {
			reply.code(400);
			return {
				error: "ValidationError",
				message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
			};
		}
		if (idempotencyKey) {
			reply.header("Idempotency-Key", idempotencyKey);
		}

		const paramsParsed = relationRouteParamsSchema.safeParse(request.params);
		if (!paramsParsed.success) {
			reply.code(400);
			return {
				error: "Bad Request",
				message: "Некорректный ID пациента или связи",
			};
		}

		const { patientId, relationId } = resolveRelationRouteParams(paramsParsed.data);

		if (!patientId || !relationId) {
			reply.code(400);
			return {
				error: "Bad Request",
				message: "ID пациента и ID связи обязательны",
			};
		}

		const deleteOutcome = await (async () => {
			const [existing] = await tx
				.select()
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, organizationId),
						eq(patientRelationships.id, relationId),
						or(
							eq(patientRelationships.patientId, patientId),
							eq(patientRelationships.relatedPatientId, patientId),
						),
					),
				)
				.orderBy(asc(patientRelationships.id))
				.for("update")
				.limit(1);

			if (!existing) {
				return { kind: "not_found" as const };
			}

			// Защита familyGroups.headPatientId / primaryPatientId и очистка сиротского familyGroupId
			const lockedMembers = await tx
				.select({ id: patients.id, familyGroupId: patients.familyGroupId })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, organizationId),
						inArray(patients.id, [existing.patientId, existing.relatedPatientId]),
					),
				)
				.orderBy(asc(patients.id))
				.limit(2)
				.for("no key update");

			const memberGroupIds = Array.from(
				new Set(
					lockedMembers
						.map((m) => m.familyGroupId)
						.filter((gid): gid is string => typeof gid === "string" && gid.length > 0),
				),
			);

			const relatedGroups = await tx
				.select({
					id: familyGroups.id,
					headPatientId: familyGroups.headPatientId,
					primaryPatientId: familyGroups.primaryPatientId,
				})
				.from(familyGroups)
				.where(
					and(
						eq(familyGroups.organizationId, organizationId),
						memberGroupIds.length > 0
							? or(
									inArray(familyGroups.id, memberGroupIds),
									inArray(familyGroups.headPatientId, [existing.patientId, existing.relatedPatientId]),
									inArray(familyGroups.primaryPatientId, [existing.patientId, existing.relatedPatientId]),
								)
							: or(
									inArray(familyGroups.headPatientId, [existing.patientId, existing.relatedPatientId]),
									inArray(familyGroups.primaryPatientId, [existing.patientId, existing.relatedPatientId]),
								),
					),
				)
				.orderBy(asc(familyGroups.id))
				.for("no key update");

			const remainingLinks = await tx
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
							inArray(patientRelationships.patientId, [existing.patientId, existing.relatedPatientId]),
							inArray(patientRelationships.relatedPatientId, [existing.patientId, existing.relatedPatientId]),
						),
					),
				)
				.orderBy(asc(patientRelationships.id));

			const otherLinks = remainingLinks.filter((l) => l.id !== relationId);
			const headIdsInGroups = new Set<string>();
			for (const grp of relatedGroups) {
				if (grp.headPatientId) headIdsInGroups.add(grp.headPatientId);
				if (grp.primaryPatientId) headIdsInGroups.add(grp.primaryPatientId);
			}

			for (const grp of relatedGroups) {
				const otherGroupMembers = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, organizationId),
							eq(patients.familyGroupId, grp.id),
						),
					)
					.limit(2);
				const groupHeadId = grp.headPatientId ?? grp.primaryPatientId;
				const touchesHead =
					groupHeadId === existing.patientId || groupHeadId === existing.relatedPatientId;
				if (touchesHead && otherGroupMembers.length > 1) {
					const headStillHasAnyLink = otherLinks.some(
						(l) => l.patientId === groupHeadId || l.relatedPatientId === groupHeadId,
					);
					if (!headStillHasAnyLink) {
						return { kind: "head_protected" as const };
					}
				}
			}

			await tx
				.delete(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, organizationId),
						eq(patientRelationships.id, relationId),
					),
				);

			// Очищаем сиротский familyGroupId у не-главы семьи, если у него не осталось связей
			const detachedNonHeads = lockedMembers
				.filter((m) => {
					if (!m.familyGroupId || headIdsInGroups.has(m.id)) return false;
					return !otherLinks.some((l) => l.patientId === m.id || l.relatedPatientId === m.id);
				})
				.map((m) => m.id);
			if (detachedNonHeads.length > 0) {
				await tx
					.update(patients)
					.set({ familyGroupId: null, updatedAt: new Date() })
					.where(
						and(
							eq(patients.organizationId, organizationId),
							inArray(patients.id, detachedNonHeads),
						),
					);
			}

			await recordAuditEvent({
				organizationId,
				actorUserId: principal.userId ?? null,
				entityType: "patient_relationship",
				entityId: relationId,
				action: "relationship_deleted",
				reason: `Удалена связь ${existing.relationshipType} между пациентами ${existing.patientId} и ${existing.relatedPatientId}`,
				tx,
			});

			return { kind: "deleted" as const };
		})();

		if (deleteOutcome.kind === "not_found") {
			reply.code(404);
			return {
				error: "Not Found",
				message: "Связь родства не найдена",
			};
		}
		if (deleteOutcome.kind === "head_protected") {
			reply.code(409);
			return {
				error: "FamilyGroupHeadProtected",
				message:
					"Нельзя удалить последнюю связь главы семейной группы, пока в группе есть другие участники. Сначала переназначьте главу семьи.",
			};
		}

		reply.code(200);
		return {
			success: true,
			deletedRelationId: relationId,
		};
	};

	// ─── Route Registrations (canonical /api) ───

	const relationshipAuthOptions = {
		requireStaffToken: true,
		allowClinicTokenWithoutStaff: false,
	} as const;

	// GET
	for (const path of [
		"/api/patients/:patientId/relationships",
	] as const) {
		defineTenantQuery(app, {
			method: "GET",
			path,
			permission: "patients.read",
			authOptions: relationshipAuthOptions,
			handler: getRelationshipsHandler,
		});
	}

	// POST
	for (const path of [
		"/api/patients/:patientId/relationships",
	] as const) {
		defineTenantMutation(app, {
			method: "POST",
			path,
			permission: "patients.write",
			authOptions: relationshipAuthOptions,
			idempotency: "optional_header",
			handler: postRelationshipHandler,
		});
	}

	// PATCH
	for (const path of [
		"/api/patients/:patientId/relationships/:id",
	] as const) {
		defineTenantMutation(app, {
			method: "PATCH",
			path,
			permission: "patients.write",
			authOptions: relationshipAuthOptions,
			idempotency: "optional_header",
			handler: patchRelationshipHandler,
		});
	}

	// DELETE
	for (const path of [
		"/api/patients/:patientId/relationships/:id",
	] as const) {
		defineTenantMutation(app, {
			method: "DELETE",
			path,
			permission: "patients.write",
			authOptions: relationshipAuthOptions,
			idempotency: "optional_header",
			handler: deleteRelationshipHandler,
		});
	}
}
