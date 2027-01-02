import { and, eq, ilike, inArray, or } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { familyDebitBodySchema } from "@dental/shared";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { familyGroups, organizations, patientBonusBalances, patientRelationships, patients } from "../../db/schema.js";
import { normalizePhoneE164 } from "../../services/patients/duplicateFuzzyMetrics.js";
import { executeFamilyBonusRedeem } from "./bonusRedemptionService.js";
import { executeCreateFamilyGroup, executeAddFamilyMember } from "../family/familyGroupWriteRoutes.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../security/financeWriteGuard.js";

class LoyaltyFamilyHttpError extends Error {
	readonly statusCode: number;
	readonly payload: Record<string, unknown>;

	constructor(statusCode: number, payload: Record<string, unknown>) {
		super(
			typeof payload.message === "string"
				? payload.message
				: String(payload.error ?? "LoyaltyFamilyError"),
		);
		this.name = "LoyaltyFamilyHttpError";
		this.statusCode = statusCode;
		this.payload = payload;
	}
}

async function handleLoyaltyFamilyMutationError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	if (err instanceof LoyaltyFamilyHttpError) {
		await reply.status(err.statusCode).send(err.payload);
		return true;
	}
	return false;
}

const LOYALTY_READ_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;
const LOYALTY_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;
const LOYALTY_READ_PERMISSION = {
	anyOf: ["patients.read", "finance.read", "communications.read"],
} as const;
const LOYALTY_WRITE_PERMISSION = {
	anyOf: ["patients.write", "finance.write"],
} as const;

const familyLinkSchema = z
	.object({
		primaryPatientId: z.string().uuid(),
		relativePatientId: z.string().min(1),
		relationRole: z.string().default("член семьи"),
		canSpendFamilyWallet: z.boolean().optional().default(false),
	})
	.strict();

const familyPatientParamSchema = z
	.object({
		patientId: z.string().uuid("Идентификатор пациента должен быть корректным UUID"),
	})
	.strict();

export async function registerLoyaltyFamilyRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		path: "/api/loyalty/family/:patientId",
		permission: LOYALTY_READ_PERMISSION,
		authOptions: LOYALTY_READ_AUTH,
		handler: async ({ organizationId: orgId, tx, request, reply }) => {
			const paramsParsed = familyPatientParamSchema.safeParse(request.params ?? {});
			if (!paramsParsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор пациента (ожидается UUID)",
				});
			}
			const cleanPatientId = paramsParsed.data.patientId;

			const [patient] = await tx
				.select({ id: patients.id, fullName: patients.fullName, familyGroupId: patients.familyGroupId })
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), eq(patients.id, cleanPatientId)))
				.limit(1);
			if (!patient) return reply.status(404).send({ message: "Пациент не найден" });

			if (!patient.familyGroupId) {
				return reply.status(200).send({
					hasFamilyGroup: false,
					group: null,
					familyGroupId: null,
					familyName: null,
					totalPooledPoints: 0,
					members: [],
				});
			}

			const [family] = await tx
				.select()
				.from(familyGroups)
				.where(and(eq(familyGroups.organizationId, orgId), eq(familyGroups.id, patient.familyGroupId)))
				.limit(1);

			if (!family) {
				return reply.status(200).send({
					hasFamilyGroup: false,
					group: null,
					familyGroupId: null,
					familyName: null,
					totalPooledPoints: 0,
					members: [],
				});
			}

			const membersList = await tx
				.select({
					id: patients.id,
					fullName: patients.fullName,
				})
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), eq(patients.familyGroupId, patient.familyGroupId)));

			const memberIds = membersList.map((m) => m.id);
			const balances = memberIds.length > 0
				? await tx
						.select()
						.from(patientBonusBalances)
						.where(and(eq(patientBonusBalances.organizationId, orgId), inArray(patientBonusBalances.patientId, memberIds)))
				: [];

			const balanceMap = new Map<string, number>();
			for (const b of balances) {
				balanceMap.set(b.patientId, Number(b.activePoints ?? 0));
			}

			const explicitDenySet = new Set<string>();
			if (family.headPatientId && memberIds.length > 0) {
				const headId = family.headPatientId;
				const relRows = await tx
					.select({
						patientId: patientRelationships.patientId,
						relatedPatientId: patientRelationships.relatedPatientId,
						canSpendFamilyWallet: patientRelationships.canSpendFamilyWallet,
					})
					.from(patientRelationships)
					.where(
						and(
							eq(patientRelationships.organizationId, orgId),
							eq(patientRelationships.canSpendFamilyWallet, false),
							or(
								and(
									eq(patientRelationships.patientId, headId),
									inArray(patientRelationships.relatedPatientId, memberIds),
								),
								and(
									eq(patientRelationships.relatedPatientId, headId),
									inArray(patientRelationships.patientId, memberIds),
								),
							),
						),
					);
				for (const rel of relRows) {
					if (rel.patientId === headId) explicitDenySet.add(rel.relatedPatientId);
					else explicitDenySet.add(rel.patientId);
				}
			}

			let totalPoints = 0;
			const members = membersList.map((m) => {
				const pts = balanceMap.get(m.id) ?? 0;
				totalPoints += pts;
				const isHead = m.id === family.headPatientId;
				return {
					patientId: m.id,
					fullName: m.fullName,
					roleRu: isHead ? "Глава семьи" : "Член семьи",
					individualPointsBalance: pts,
					canSpendSharedPool: isHead ? true : !explicitDenySet.has(m.id),
				};
			});

			const headMember = family.headPatientId
				? membersList.find((m) => m.id === family.headPatientId)
				: undefined;
			const sponsorPatientId = family.headPatientId ?? cleanPatientId;
			const sponsorFullName = headMember?.fullName ?? (sponsorPatientId === cleanPatientId ? patient.fullName : null);

			return reply.send({
				hasFamilyGroup: true,
				group: {
					id: family.id,
					name: family.name,
					headPatientId: family.headPatientId,
				},
				familyGroupId: family.id,
				familyName: family.name ?? (sponsorFullName ? `Семья (${sponsorFullName})` : "Семейная группа"),
				totalPooledPoints: totalPoints,
				sponsorPatientId,
				sponsorFullName,
				members,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/family/debit",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: LOYALTY_WRITE_AUTH,
		idempotency: "optional_header",
		onHandlerError: handleLoyaltyFamilyMutationError,
		execute: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				throw new LoyaltyFamilyHttpError(400, {
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
				});
			}

			const parsed = familyDebitBodySchema.safeParse(request.body);
			if (!parsed.success) {
				throw new LoyaltyFamilyHttpError(400, {
					message: "Некорректные параметры списания семьи",
					errors: parsed.error.format(),
				});
			}

			const { sponsorPatientId, targetPatientId, pointsToDebit, description } = parsed.data;

			// BOLA/IDOR Defense: verify kinship & family group authorization
			if (sponsorPatientId !== targetPatientId) {
				const [sponsor] = await tx
					.select({ id: patients.id, familyGroupId: patients.familyGroupId })
					.from(patients)
					.where(and(eq(patients.organizationId, orgId), eq(patients.id, sponsorPatientId)))
					.limit(1);
				if (!sponsor) {
					throw new LoyaltyFamilyHttpError(404, { message: "Спонсор не найден" });
				}

				const [target] = await tx
					.select({ id: patients.id, familyGroupId: patients.familyGroupId })
					.from(patients)
					.where(and(eq(patients.organizationId, orgId), eq(patients.id, targetPatientId)))
					.limit(1);
				if (!target) {
					throw new LoyaltyFamilyHttpError(404, { message: "Целевой пациент не найден" });
				}

				const sameFamily = Boolean(
					sponsor.familyGroupId &&
					target.familyGroupId &&
					sponsor.familyGroupId === target.familyGroupId,
				);

				const relRows = await tx
					.select({
						canSpendFamilyWallet: patientRelationships.canSpendFamilyWallet,
					})
					.from(patientRelationships)
					.where(
						and(
							eq(patientRelationships.organizationId, orgId),
							or(
								and(
									eq(patientRelationships.patientId, sponsorPatientId),
									eq(patientRelationships.relatedPatientId, targetPatientId),
								),
								and(
									eq(patientRelationships.patientId, targetPatientId),
									eq(patientRelationships.relatedPatientId, sponsorPatientId),
								),
							),
						),
					)
					.limit(2);

				const explicitlyDenied = relRows.some((r) => r.canSpendFamilyWallet === false);
				const explicitlyAllowed = relRows.some((r) => r.canSpendFamilyWallet === true);
				// isPrimaryPayer ≠ canSpendFamilyWallet: оплата счёта за пациента не даёт права списывать семейные бонусы.
				if (explicitlyDenied || (!sameFamily && !explicitlyAllowed)) {
					throw new LoyaltyFamilyHttpError(403, {
						message: "Пациенты не состоят в одной семейной группе и не имеют подтвержденных прав на списание баллов",
						code: "UNAUTHORIZED_FAMILY_SPEND",
					});
				}
			}

			const res = await executeFamilyBonusRedeem({
				orgId,
				sponsorPatientId,
				targetPatientId,
				pointsToRedeem: pointsToDebit,
				clientMutationId: idempotencyKey ?? undefined,
				description: `${description} (семейный пул в пользу ${targetPatientId})`,
				createdById: principal.userId ?? null,
				txClient: tx,
			});
			if ("notFound" in res) {
				throw new LoyaltyFamilyHttpError(404, { message: "Участники семейной группы не найдены" });
			}
			if ("invalidInvoice" in res) {
				throw new LoyaltyFamilyHttpError(res.code ?? 400, { message: res.message });
			}
			if ("insufficientPoints" in res) {
				throw new LoyaltyFamilyHttpError(400, { message: "Недостаточно бонусов в семейном кошельке" });
			}

			if ("replayed" in res && res.replayed) {
				reply.header("idempotency-replayed", "true");
			}
			if (idempotencyKey) {
				reply.header("idempotency-key", idempotencyKey);
			}

			return reply.status(200).send(res);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/family/link",
		permission: LOYALTY_WRITE_PERMISSION,
		authOptions: LOYALTY_WRITE_AUTH,
		idempotency: "optional_header",
		onHandlerError: handleLoyaltyFamilyMutationError,
		execute: async ({ organizationId: orgId, tx, request, reply }) => {
			const parsed = familyLinkSchema.safeParse(request.body);
			if (!parsed.success) {
				throw new LoyaltyFamilyHttpError(400, {
					message: "Некорректные параметры связывания",
					errors: parsed.error.format(),
				});
			}

			const { primaryPatientId, relativePatientId } = parsed.data;

			const [primary] = await tx
				.select({ id: patients.id, fullName: patients.fullName, familyGroupId: patients.familyGroupId })
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), eq(patients.id, primaryPatientId)))
				.limit(1);
			if (!primary) {
				throw new LoyaltyFamilyHttpError(404, { message: "Основной пациент не найден" });
			}

			const cleanRelativeInput = relativePatientId.trim();
			const isUuid = isValidUuid(cleanRelativeInput);

			let relative: { id: string; fullName: string; familyGroupId: string | null } | undefined;

			if (isUuid) {
				const [found] = await tx
					.select({ id: patients.id, fullName: patients.fullName, familyGroupId: patients.familyGroupId })
					.from(patients)
					.where(and(eq(patients.organizationId, orgId), eq(patients.id, cleanRelativeInput)))
					.limit(1);
				relative = found;
			}

			if (!relative) {
				const [orgRow] = await tx
					.select({ countryCode: organizations.countryCode })
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.limit(1);
				const orgCountryCode = orgRow?.countryCode?.trim().toUpperCase() || undefined;
				const normalizedE164 = normalizePhoneE164(cleanRelativeInput, orgCountryCode);
				const escapedInput = cleanRelativeInput.replace(/[\\%_]/g, "\\$&");
				const searchConditions = [ilike(patients.fullName, `%${escapedInput}%`)];
				if (normalizedE164) {
					searchConditions.push(eq(patients.phone, normalizedE164));
				}
				const foundList = await tx
					.select({ id: patients.id, fullName: patients.fullName, familyGroupId: patients.familyGroupId, phone: patients.phone })
					.from(patients)
					.where(and(eq(patients.organizationId, orgId), or(...searchConditions)))
					.limit(3);
				let matches = foundList;
				if (matches.length === 0 && normalizedE164) {
					// Fallback: match stored phone variants strictly by full normalized E.164 equality.
					const phoneCandidates = await tx
						.select({ id: patients.id, fullName: patients.fullName, familyGroupId: patients.familyGroupId, phone: patients.phone })
						.from(patients)
						.where(and(eq(patients.organizationId, orgId), ilike(patients.phone, `%${normalizedE164.slice(-7)}%`)))
						.limit(25);
					matches = phoneCandidates.filter((p) => normalizePhoneE164(p.phone, orgCountryCode) === normalizedE164);
				}
				const nonSelfMatches = matches.filter((p) => p.id !== primary.id);
				if (nonSelfMatches.length > 1) {
					throw new LoyaltyFamilyHttpError(409, {
						error: "AmbiguousRelativeMatch",
						message: "Найдено несколько пациентов с похожими данными — укажите точный номер телефона.",
					});
				}
				relative = nonSelfMatches[0] ?? matches[0];
			}

			if (!relative) {
				throw new LoyaltyFamilyHttpError(404, {
					message: "Родственник с указанным идентификатором, именем или телефоном не найден в картотеке клиники",
				});
			}
			if (primary.id === relative.id) {
				throw new LoyaltyFamilyHttpError(400, {
					message: "Нельзя привязать пациента к самому себе в качестве родственника",
				});
			}

			let targetGroupId = primary.familyGroupId;
			if (!targetGroupId) {
				const createRes = await executeCreateFamilyGroup({
					organizationId: orgId,
					data: {
						name: `Семья ${primary.fullName.split(" ")[0]}`,
						headPatientId: primary.id,
					},
					txClient: tx,
				});
				if (!createRes.success) {
					throw new LoyaltyFamilyHttpError(createRes.status, { message: createRes.message });
				}
				targetGroupId = createRes.family.id;
			}

			const addRes = await executeAddFamilyMember({
				organizationId: orgId,
				familyGroupId: targetGroupId,
				patientId: relative.id,
				canSpendFamilyWallet: parsed.data.canSpendFamilyWallet,
				txClient: tx,
			});

			if (!addRes.success) {
				throw new LoyaltyFamilyHttpError(addRes.status, { message: addRes.body.message });
			}

			const [balance] = await tx
				.select()
				.from(patientBonusBalances)
				.where(and(eq(patientBonusBalances.organizationId, orgId), eq(patientBonusBalances.patientId, relative.id)))
				.limit(1);
			const individualPointsBalance = Number(balance?.activePoints ?? 0);

			return reply.status(200).send({
				success: true,
				familyGroupId: targetGroupId,
				relative: {
					id: relative.id,
					fullName: relative.fullName,
					individualPointsBalance,
				},
				message: `Пациент ${relative.fullName} привязан к семейному счёту`,
			});
		},
	});
}
