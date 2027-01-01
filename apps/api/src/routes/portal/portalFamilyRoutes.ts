import { randomUUID } from "node:crypto";
import { and, asc, eq, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { definePublicRoute } from "../../core/routeFactories.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { familyGroups, organizations, patientRelationships, patients } from "../../db/schema.js";
import { extractPortalPatient, normalizePortalPhoneToE164 } from "./portalAuthStore.js";

const addPortalFamilyMemberSchema = z
	.object({
		fullName: z.string().min(1, "ФИО обязательно"),
		relationship: z.string().min(1, "Степень родства обязательна"),
		phone: z.string().optional(),
		birthDate: z.string().optional(),
		cardNumber: z.string().optional(),
		allowSpendFamilyBalance: z.boolean().optional(),
		allowBooking: z.boolean().optional(),
	})
	.strict();

const updatePortalFamilyPermissionsSchema = z
	.object({
		memberId: z.string().uuid("Некорректный идентификатор члена семьи"),
		canSpendFamilyWallet: z.boolean(),
	})
	.strict();

export async function registerPortalFamilyRoutes(server: FastifyInstance): Promise<void> {
	// Добавление члена семьи через личный кабинет пациента
	definePublicRoute(server, {
		method: "POST",
		path: "/family/members",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				reply.status(401);
				return { error: "Unauthorized", message: "Требуется авторизация в личном кабинете." };
			}

			const bodyParse = addPortalFamilyMemberSchema.safeParse(request.body);
			if (!bodyParse.success) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Некорректные параметры члена семьи.",
					details: bodyParse.error.issues,
				};
			}

			const body = bodyParse.data;

			return withTenantWriteCtx(auth.organizationId, async (tx) => {
			const [primaryPatient] = await tx
				.select({
					id: patients.id,
					fullName: patients.fullName,
					familyGroupId: patients.familyGroupId,
				})
				.from(patients)
				.where(
					and(
						eq(patients.id, auth.patientId),
						eq(patients.organizationId, auth.organizationId),
					),
				)
				.orderBy(asc(patients.id))
				.limit(1)
				.for("no key update");

			if (!primaryPatient) {
				reply.status(404);
				return { error: "PatientNotFound", message: "Основной пациент не найден." };
			}

			let relatedPatientId: string | null = null;


			// Безопасность привязки (досье S05-D6): молчаливый линк по последним
			// 10 цифрам телефона — это перечисление чужих медкарт и захват доступа
			// (canViewRecords/кошелёк) без согласия владельца. Присоединение
			// СУЩЕСТВУЮЩЕЙ карты — только через администратора клиники; здесь
			// создаётся исключительно новая карта нового члена семьи.
			if (body.phone?.trim()) {
				const rawPhone = body.phone.trim();
				const digits = rawPhone.replace(/\D/g, "");
				if (digits.length >= 7) {
					const [orgRow] = await tx
						.select({ countryCode: organizations.countryCode })
						.from(organizations)
						.where(eq(organizations.id, auth.organizationId))
						.limit(1);
					const orgCountryCode = orgRow?.countryCode?.trim() || "RU";
					const targetE164 = normalizePortalPhoneToE164(rawPhone, orgCountryCode);
					const targetDigits = targetE164 ? targetE164.replace(/\D/g, "") : digits;
					const suffix = targetDigits.length >= 10 ? targetDigits.slice(-10) : targetDigits;
					const candidates = await tx
						.select({ id: patients.id, phone: patients.phone })
						.from(patients)
						.where(
							and(
								eq(patients.organizationId, auth.organizationId),
								or(
									eq(patients.phone, rawPhone),
									...(targetE164 ? [eq(patients.phone, targetE164)] : []),
									sql`regexp_replace(${patients.phone}, '\\D', '', 'g') = ${targetDigits}`,
									sql`regexp_replace(${patients.phone}, '\\D', '', 'g') LIKE ${`%${suffix}`}`,
								),
							),
						)
						.orderBy(
							sql`CASE WHEN ${patients.phone} = ${targetE164 ?? rawPhone} THEN 0 WHEN regexp_replace(${patients.phone}, '\\D', '', 'g') = ${targetDigits} THEN 1 ELSE 2 END`,
						)
						.limit(25);
					const existing = candidates.find((row) => {
						if (!row.phone) return false;
						if (targetE164) {
							return normalizePortalPhoneToE164(row.phone, orgCountryCode) === targetE164;
						}
						return row.phone.replace(/\D/g, "") === digits;
					});

					if (existing && existing.id !== auth.patientId) {
						reply.status(409);
						return {
							error: "LinkVerificationRequired",
							message:
								"Не удалось добавить карту с этим номером. Если пациент уже наблюдается в клинике, попросите администратора привязать карту.",
						};
					}
				}
			}

			// Если пациента нет — создаём новую карту пациента в клинике
			if (!relatedPatientId) {
				const newId = randomUUID();
				await tx.insert(patients).values({
					id: newId,
					organizationId: auth.organizationId,
					fullName: body.fullName.trim(),
					phone: body.phone?.trim() || null,
					birthDate: body.birthDate?.trim() || null,
				});
				relatedPatientId = newId;
			}

			// Привязка к семейной группе
			let targetFamilyGroupId = primaryPatient.familyGroupId;
			if (!targetFamilyGroupId) {
				const newFgId = randomUUID();
				await tx.insert(familyGroups).values({
					id: newFgId,
					organizationId: auth.organizationId,
					name: `Семья (${primaryPatient.fullName})`,
					groupName: `Семья (${primaryPatient.fullName})`,
					headPatientId: auth.patientId,
					primaryPatientId: auth.patientId,
					balance: "0.00",
					balanceKopecks: 0n,
				});
				await tx
					.update(patients)
					.set({ familyGroupId: newFgId })
					.where(
						and(
							eq(patients.id, auth.patientId),
							eq(patients.organizationId, auth.organizationId),
						),
					);
				targetFamilyGroupId = newFgId;
			}

			await tx
				.update(patients)
				.set({ familyGroupId: targetFamilyGroupId })
				.where(
					and(
						eq(patients.id, relatedPatientId),
						eq(patients.organizationId, auth.organizationId),
					),
				);

			// Проверка и создание связи в patientRelationships
			const [existingRel] = await tx
				.select({ id: patientRelationships.id })
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, auth.organizationId),
						or(
							and(
								eq(patientRelationships.patientId, auth.patientId),
								eq(patientRelationships.relatedPatientId, relatedPatientId),
							),
							and(
								eq(patientRelationships.patientId, relatedPatientId),
								eq(patientRelationships.relatedPatientId, auth.patientId),
							),
						),
					),
				)
				.limit(1);

			if (existingRel) {
				await tx
					.update(patientRelationships)
					.set({
						relationshipType: body.relationship,
						canSpendFamilyWallet: Boolean(body.allowSpendFamilyBalance),
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(patientRelationships.id, existingRel.id),
							eq(patientRelationships.organizationId, auth.organizationId),
						),
					);
			} else {
				await tx.insert(patientRelationships).values({
					organizationId: auth.organizationId,
					patientId: auth.patientId,
					relatedPatientId,
					relationshipType: body.relationship,
					isLegalRepresentative: false,
					canViewMedicalRecord: false,
					canSignConsents: false,
					canSpendFamilyWallet: Boolean(body.allowSpendFamilyBalance),
					isPrimaryPayer: false,
					canViewRecords: false,
				});
			}

			return {
				success: true,
				memberId: relatedPatientId,
				fullName: body.fullName.trim(),
				relationship: body.relationship,
				allowSpendFamilyBalance: Boolean(body.allowSpendFamilyBalance),
			};
		});
	},
});

	// Обновление прав семейного баланса через личный кабинет пациента
	definePublicRoute(server, {
		method: "PATCH",
		path: "/family/permissions",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				reply.status(401);
				return { error: "Unauthorized", message: "Требуется авторизация в личном кабинете." };
			}

			const bodyParse = updatePortalFamilyPermissionsSchema.safeParse(request.body);
			if (!bodyParse.success) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Некорректные параметры прав доступа.",
					details: bodyParse.error.issues,
				};
			}

			const body = bodyParse.data;

			return withTenantWriteCtx(auth.organizationId, async (tx) => {
				const [callerPatient] = await tx
					.select({
						id: patients.id,
						familyGroupId: patients.familyGroupId,
					})
					.from(patients)
					.where(
						and(
							eq(patients.id, auth.patientId),
							eq(patients.organizationId, auth.organizationId),
						),
					)
					.limit(1);

				if (!callerPatient?.familyGroupId) {
					reply.status(403);
					return {
						error: "Forbidden",
						message: "Управление правами семейного кошелька доступно только главе семьи.",
					};
				}

				const [fg] = await tx
					.select({
						id: familyGroups.id,
						headPatientId: familyGroups.headPatientId,
						primaryPatientId: familyGroups.primaryPatientId,
					})
					.from(familyGroups)
					.where(
						and(
							eq(familyGroups.id, callerPatient.familyGroupId),
							eq(familyGroups.organizationId, auth.organizationId),
						),
					)
					.limit(1);

				if (!fg) {
					reply.status(403);
					return {
						error: "Forbidden",
						message: "Только глава семейной группы может изменять права расходования семейного баланса.",
					};
				}

				const isFamilyHead =
					fg.headPatientId === auth.patientId || fg.primaryPatientId === auth.patientId;
				if (!isFamilyHead) {
					reply.status(403);
					return {
						error: "Forbidden",
						message: "Только глава семейной группы может изменять права расходования семейного баланса.",
					};
				}

				const [targetMember] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(
						and(
							eq(patients.id, body.memberId),
							eq(patients.organizationId, auth.organizationId),
							eq(patients.familyGroupId, callerPatient.familyGroupId),
						),
					)
					.limit(1);

				if (!targetMember) {
					reply.status(404);
					return { error: "RelationshipNotFound", message: "Член семьи не найден в вашей семейной группе." };
				}

				const updated = await tx
					.update(patientRelationships)
					.set({
						canSpendFamilyWallet: body.canSpendFamilyWallet,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(patientRelationships.organizationId, auth.organizationId),
							or(
								and(
									eq(patientRelationships.patientId, auth.patientId),
									eq(patientRelationships.relatedPatientId, body.memberId),
								),
								and(
									eq(patientRelationships.patientId, body.memberId),
									eq(patientRelationships.relatedPatientId, auth.patientId),
								),
							),
						),
					)
					.returning({ id: patientRelationships.id });

				if (!updated.length) {
					reply.status(404);
					return { error: "RelationshipNotFound", message: "Связь с членом семьи не найдена." };
				}

				return {
					success: true,
					memberId: body.memberId,
					canSpendFamilyWallet: body.canSpendFamilyWallet,
				};
			});
		},
	});
}
