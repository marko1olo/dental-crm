/**
 * ═══════════════════════════════════════════════════════════════════════════
 * PATIENT RELATIONSHIPS, RF LEGAL GUARDIANSHIP & FAMILY WALLET API ROUTES
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Implements endpoints:
 * - GET    /api/patients/:patientId/relationships (and /api/v1/patients/:id/relationships)
 * - POST   /api/patients/:patientId/relationships (and /api/v1/patients/:id/relationships)
 * - PATCH  /api/patients/:patientId/relationships/:id (and /api/v1/patients/:id/relationships/:relationId)
 * - DELETE /api/patients/:patientId/relationships/:id (and /api/v1/patients/:id/relationships/:relationId)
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
import { and, asc, eq, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { recordAuditEvent } from "../audit.js";
import {
	defineTenantMutation,
	defineTenantQuery,
	type TenantMutationContext,
	type TenantQueryContext,
} from "../core/routeFactories.js";
import { patientRelationships, patients } from "../db/schema.js";
import { extractIdempotencyKey, isValidUuid } from "../utils/httpIdempotency.js";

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

function resolveRelationId(params: {
	patientId?: string | undefined;
	id?: string | undefined;
	relationId?: string | undefined;
}): string | null {
	return resolveRelationRouteParams(params).relationId;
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
		const now = new Date();

		const results = rows.map((r) => {
			const isDirect = r.patientId === patientId;
			const counterId = isDirect ? r.relatedPatientId : r.patientId;
			const counterPatient = patientMap.get(counterId);

			const rawType = toRelationshipKind(r.relationshipType);
			const effectiveType: PatientRelationshipKind = isDirect
				? rawType
				: invertRelationshipKind(rawType);

			let isMinor = false;
			if (counterPatient?.birthDate) {
				const bDate = new Date(counterPatient.birthDate);
				if (!Number.isNaN(bDate.getTime())) {
					const ageYears =
						(now.getTime() - bDate.getTime()) /
						(365.25 * 24 * 60 * 60 * 1000);
					isMinor = ageYears < 18;
				}
			}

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
				canSpendFamilyWallet: r.canSpendFamilyWallet || r.isPrimaryPayer,
				spendLimitKopecks: r.spendLimitKopecks != null ? Number(r.spendLimitKopecks) : undefined,
				documentProofNumber: r.documentProofNumber ?? null,
				isPrimaryPayer: r.isPrimaryPayer || r.canSpendFamilyWallet,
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
			canSpendFamilyWallet,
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

		const isCloseRelative = ["parent", "child", "spouse", "guardian", "ward"].includes(relationshipType);
		const defaultCanSpend = isCloseRelative;
		const effectiveCanSpend = canSpendFamilyWallet ?? defaultCanSpend;

		const outcome = await (async () => {
			// Verify both patients belong to this organization inside tenant TX
			const existingPatients = await tx
				.select({
					id: patients.id,
					fullName: patients.fullName,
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
				.for("update");

			if (existingPatients.length < 2) {
				return { kind: "missing_patients" as const };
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
					isPrimaryPayer: effectiveCanSpend,
					canViewRecords: canViewMedicalRecord ?? false,
					notes: notes ?? null,
				})
				.returning();

			if (!inserted) {
				throw new Error("Failed to insert relationship");
			}

			// Mandate 8bf: Synchronize familyGroupId between related patients
			const p1 = existingPatients.find((p) => p.id === patientId);
			const p2 = existingPatients.find((p) => p.id === relatedPatientId);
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
				spendLimitKopecks: created.spendLimitKopecks != null ? Number(created.spendLimitKopecks) : undefined,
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

		const updated = await (async () => {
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
				return null;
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
			if (updates.canSpendFamilyWallet !== undefined) {
				updatePayload.canSpendFamilyWallet = updates.canSpendFamilyWallet;
				updatePayload.isPrimaryPayer = updates.canSpendFamilyWallet;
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
				reason: `Обновлены права связи: представитель=${res.isLegalRepresentative}, кошелек=${res.canSpendFamilyWallet}, медзаписи=${res.canViewMedicalRecord}, согласия=${res.canSignConsents}`,
				tx,
			});

			return res;
		})();

		if (!updated) {
			reply.code(404);
			return {
				error: "Not Found",
				message: "Связь родства не найдена",
			};
		}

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
				spendLimitKopecks: updated.spendLimitKopecks != null ? Number(updated.spendLimitKopecks) : undefined,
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

		const deleted = await (async () => {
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
				return null;
			}

			await tx
				.delete(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, organizationId),
						eq(patientRelationships.id, relationId),
					),
				);

			await recordAuditEvent({
				organizationId,
				actorUserId: principal.userId ?? null,
				entityType: "patient_relationship",
				entityId: relationId,
				action: "relationship_deleted",
				reason: `Удалена связь ${existing.relationshipType} между пациентами ${existing.patientId} и ${existing.relatedPatientId}`,
				tx,
			});

			return existing;
		})();

		if (!deleted) {
			reply.code(404);
			return {
				error: "Not Found",
				message: "Связь родства не найдена",
			};
		}

		reply.code(200);
		return {
			success: true,
			deletedRelationId: relationId,
		};
	};

	// ─── Route Registrations (both canonical /api and backward-compatible /api/v1) ───

	const relationshipAuthOptions = {
		allowClinicTokenWithoutStaff: true,
	} as const;

	const relationshipMutationSchema = {
		description: "Patient relationship mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
		headers: {
			type: "object",
			properties: {
				"idempotency-key": { type: "string" },
				"x-idempotency-key": { type: "string" },
				organizationid: { type: "string" },
				"x-organization-id": { type: "string" },
			},
		},
	} as const;

	// GET
	for (const path of [
		"/api/patients/:patientId/relationships",
		"/api/v1/patients/:id/relationships",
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
		"/api/v1/patients/:id/relationships",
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
		"/api/v1/patients/:id/relationships/:relationId",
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
		"/api/v1/patients/:id/relationships/:relationId",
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
