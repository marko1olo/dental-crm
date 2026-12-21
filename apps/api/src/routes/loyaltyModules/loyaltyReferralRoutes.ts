import crypto from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	bonusTransactions,
	organizations,
	patientReferrals,
	patientReferralCodes,
	patients,
	payments,
	referralCampaigns,
} from "../../db/schema.js";
import {
	formatKopecksToRub,
	kopecksToRubles,
	parseKopecks,
	referralRegisterBodySchema,
	rublesToKopecks,
} from "@dental/shared";
import { executeBonusAccrual } from "./bonusBalanceService.js";

const patientIdParamsSchema = z
	.object({
		patientId: z.string().uuid(),
	})
	.strict();

const DEFAULT_TIER1_REWARD_KOPECKS = 100_000;
const DEFAULT_TIER2_REWARD_KOPECKS = 30_000;
const DEFAULT_WELCOME_REWARD_KOPECKS = 50_000;

function resolveReferralInviteBaseUrl(request: { headers: Record<string, unknown>; protocol?: string; hostname?: string }): string {
	const envUrl = process.env.APP_BASE_URL?.trim();
	if (envUrl) return envUrl.replace(/\/+$/, "");
	const originHeader = typeof request.headers.origin === "string" ? request.headers.origin.trim() : "";
	if (originHeader && /^https?:\/\//i.test(originHeader)) {
		return originHeader.replace(/\/+$/, "");
	}
	const proto = request.protocol || "https";
	const host = typeof request.headers.host === "string" && request.headers.host.trim()
		? request.headers.host.trim()
		: request.hostname || "localhost";
	return `${proto}://${host}`;
}

const creditReferralSchema = z
	.object({
		referrerPatientId: z.string().uuid(),
		refereePatientId: z.string().uuid().optional(),
		paymentId: z.string().uuid({ message: "Требуется реальный идентификатор подтвержденного платежа" }),
	})
	.strict();

const attributeReferralBodySchema = z
	.object({
		refereePatientId: z.string().uuid(),
		referralCode: z.string().min(3).max(50),
	})
	.strict();

const rewardFirstVisitBodySchema = z
	.object({
		refereePatientId: z.string().uuid(),
		paymentId: z.string().uuid({ message: "Требуется реальный идентификатор платежа — порог минимального чека по самодекларации недопустим" }),
	})
	.strict();

function generateReferralCode(fullName: string): string {
	const parts = fullName.trim().split(/\s+/);
	const firstName = parts[0] || "FRIEND";
	const sanitized = firstName
		.toUpperCase()
		.replace(/[^A-ZА-Я0-9]/gi, "")
		.slice(0, 8);
	const randomNum = crypto.randomInt(1000, 9999);
	return `DENTE-${sanitized || "FRIEND"}-${randomNum}`;
}

function rejectMalformedIdempotencyHeader(
	request: FastifyRequest,
	reply: FastifyReply,
	idempotencyKey: string | null,
): boolean {
	const raw =
		request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
	const hasNonEmpty =
		typeof raw === "string"
			? raw.trim().length > 0
			: Array.isArray(raw) && raw.length > 0;
	if (hasNonEmpty && idempotencyKey === null) {
		reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
		});
		return true;
	}
	return false;
}

export interface ReferralListRow {
	readonly id: string;
	readonly refereeFullName: string | null;
	readonly status: string;
	readonly qualifyingAmountKopecks: bigint | number | null;
	readonly createdAt: Date;
}

/**
 * Форматирует строку списка приглашённых пациентов для GET /api/loyalty/referrals/:patientId.
 * Строго разделяет реальную оплату друга (qualifyingAmountKopecks, null если оплаты ещё не было)
 * и начисленный бонус рекомендателя (rewardKopecks).
 */
export function formatReferralListItem(
	r: ReferralListRow,
	tier1RewardKopecks: number,
) {
	const isRewarded = r.status === "rewarded";
	const qualifyingAmountKopecks =
		r.qualifyingAmountKopecks != null ? Number(r.qualifyingAmountKopecks) : null;
	const rewardKopecks = isRewarded ? tier1RewardKopecks : 0;
	return {
		id: r.id,
		invitedPatientName: r.refereeFullName || "Приглашённый пациент",
		qualifyingAmountKopecks,
		qualifyingAmountRub:
			qualifyingAmountKopecks != null ? kopecksToRubles(qualifyingAmountKopecks) : null,
		rewardRub: isRewarded ? kopecksToRubles(rewardKopecks) : 0,
		rewardKopecks,
		status: isRewarded ? "completed" : "pending",
		isRewardCredited: isRewarded,
		note: isRewarded
			? `Бонус за первый визит друга (${formatKopecksToRub(rewardKopecks)})`
			: "Ожидает первой оплаты лечения",
		createdAt: r.createdAt.toISOString(),
	};
}

/**
 * registerLoyaltyReferralRoutes
 *
 * Implements real database queries to PostgreSQL 18 for referral tracking ([LOY-08]).
 * Zero fake mock arrays, zero phantom bonuses without payment proofs!
 */
export async function registerLoyaltyReferralRoutes(app: FastifyInstance) {
	const referralAuthOptions = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
	};
	const referralReadPermission = {
		anyOf: ["patients.read", "finance.read", "communications.read"],
	} as const;
	const referralWritePermission = {
		anyOf: ["patients.write", "finance.write", "communications.write"],
	} as const;

	/**
	 * GET /api/loyalty/referrals/:patientId
	 * Получение реального списка приглашенных пациентов из таблицы patient_referrals.
	 */
	defineTenantQuery(app, {
		path: "/api/loyalty/referrals/:patientId",
		permission: referralReadPermission,
		authOptions: referralAuthOptions,
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const paramsParsed = patientIdParamsSchema.safeParse(request.params ?? {});
			if (!paramsParsed.success) {
				return reply.status(400).send({ message: "Некорректный идентификатор пациента" });
			}
			const { patientId } = paramsParsed.data;

			const [patient] = await tx
				.select({ id: patients.id, fullName: patients.fullName })
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)))
				.limit(1);
			if (!patient) return reply.status(404).send({ message: "Пациент не найден" });

			const realReferrals = await tx
				.select({
					id: patientReferrals.id,
					refereePatientId: patientReferrals.refereePatientId,
					refereeFullName: patients.fullName,
					status: patientReferrals.status,
					qualifyingAmountKopecks: patientReferrals.qualifyingAmountKopecks,
					rewardedAt: patientReferrals.rewardedAt,
					createdAt: patientReferrals.createdAt,
				})
				.from(patientReferrals)
				.leftJoin(patients, eq(patients.id, patientReferrals.refereePatientId))
				.where(
					and(
						eq(patientReferrals.organizationId, orgId),
						eq(patientReferrals.referrerPatientId, patientId),
					),
				);

			const [activeCampaign] = await tx
				.select({
					referrerTier1Points: referralCampaigns.referrerTier1Points,
				})
				.from(referralCampaigns)
				.where(
					and(
						eq(referralCampaigns.organizationId, orgId),
						eq(referralCampaigns.isActive, true),
					),
				)
				.limit(1);

			const tier1RewardKopecks = activeCampaign?.referrerTier1Points != null
				? parseKopecks(activeCampaign.referrerTier1Points)
				: DEFAULT_TIER1_REWARD_KOPECKS;

			const formattedReferrals = realReferrals.map((r) =>
				formatReferralListItem(r, tier1RewardKopecks),
			);

			return reply.send({
				referrerPatientId: patientId,
				referrerFullName: patient.fullName,
				referrals: formattedReferrals,
			});
		},
	});

	/**
	 * POST /api/loyalty/referrals/register
	 * Регистрация реферального кода и инвайта для пациента.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/referrals/register",
		permission: referralWritePermission,
		authOptions: referralAuthOptions,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId: orgId, idempotencyKey, request, reply }) => {
			if (rejectMalformedIdempotencyHeader(request, reply, idempotencyKey)) {
				return;
			}
			const parsed = referralRegisterBodySchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.status(400).send({
					message: "Некорректные параметры рекомендации",
					errors: parsed.error.format(),
				});
			}

			const { referrerPatientId, invitedPatientName, rewardRub, note } = parsed.data;

			const [referrer] = await tx
				.select({ id: patients.id, fullName: patients.fullName })
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), eq(patients.id, referrerPatientId)))
				.orderBy(asc(patients.id))
				.limit(1)
				.for("update");

			if (!referrer) {
				return reply.status(404).send({ message: "Приглашающий пациент не найден" });
			}

			// Ensure referral code exists for referrer
			let [refCodeRecord] = await tx
				.select()
				.from(patientReferralCodes)
				.where(
					and(
						eq(patientReferralCodes.organizationId, orgId),
						eq(patientReferralCodes.patientId, referrerPatientId),
					),
				)
				.orderBy(asc(patientReferralCodes.id))
				.limit(1)
				.for("update");

			if (!refCodeRecord) {
				const sanitizedPrefix = referrer.fullName.trim().split(/\s+/)[0]?.slice(0, 4).toUpperCase() || "PATI";
				const randSuffix = crypto.randomBytes(3).toString("hex").toUpperCase();
				const code = `DENTE-${sanitizedPrefix}-${randSuffix}`;
				const token = Buffer.from(`${referrerPatientId}-${crypto.randomUUID()}`).toString("base64url");
				[refCodeRecord] = await tx
					.insert(patientReferralCodes)
					.values({
						organizationId: orgId,
						patientId: referrerPatientId,
						referralCode: code,
						referralToken: token,
					})
					.returning();
			}

			const referralCode = refCodeRecord?.referralCode || "DENTE-REF";

			if (idempotencyKey) {
				reply.header("idempotency-key", idempotencyKey);
			}

			return reply.status(201).send({
				success: true,
				referralCode,
				invitedPatientName,
				rewardRub,
				note: note || undefined,
				message: `Рекомендация для «${invitedPatientName}» зарегистрирована с кодом ${referralCode}`,
			});
		},
	});

	/**
	 * POST /api/loyalty/referrals/credit
	 * Начисление реферального бонуса по подтвержденному кассовому платежу.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/referrals/credit",
		permission: referralWritePermission,
		authOptions: referralAuthOptions,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId: orgId, idempotencyKey, request, reply }) => {
			if (rejectMalformedIdempotencyHeader(request, reply, idempotencyKey)) {
				return;
			}
			const parsed = creditReferralSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.status(400).send({
					message: "Некорректные параметры начисления",
					errors: parsed.error.format(),
				});
			}

			const { referrerPatientId, refereePatientId, paymentId } = parsed.data;

			// [S52-P1] Размер бонуса читается ТОЛЬКО из активной кампании в БД —
			// клиентский rewardRub из тела запроса больше не принимается
			// (иначе клиент контролирует сумму начисления).

			const [campaign] = await tx
				.select()
				.from(referralCampaigns)
				.where(
					and(
						eq(referralCampaigns.organizationId, orgId),
						eq(referralCampaigns.isActive, true),
					),
				)
				.orderBy(asc(referralCampaigns.id))
				.limit(1)
				.for("update");
			if (!campaign) {
				return reply.status(404).send({
					message: "Активная реферальная кампания не найдена — начисление бонуса невозможно.",
				});
			}
			const rewardRub = Number(campaign.referrerTier1Points);

			// [LOY-07] Verify payment reality in database
			const [verifiedPayment] = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.id, paymentId),
						eq(payments.organizationId, orgId),
						eq(payments.status, "paid"),
					),
				)
				.orderBy(asc(payments.id))
				.limit(1)
				.for("update");

			if (!verifiedPayment) {
				return reply.status(404).send({
					message: "Оплаченный платеж не найден в базе данных клиники",
				});
			}

			// [LOY-08] Replay bonus exploit defense: reject if already credited for this payment
			const [alreadyCredited] = await tx
				.select({ id: bonusTransactions.id })
				.from(bonusTransactions)
				.where(
					and(
						eq(bonusTransactions.organizationId, orgId),
						eq(bonusTransactions.relatedPaymentId, paymentId),
						eq(bonusTransactions.type, "accrual_referral"),
					),
				)
				.orderBy(asc(bonusTransactions.id))
				.limit(1)
				.for("update");

			if (alreadyCredited) {
				return reply.status(409).send({
					message: "Бонусы по этому чеку уже начислены",
				});
			}

			const accrualRes = await executeBonusAccrual(
				{
					orgId,
					patientId: referrerPatientId,
					amountPoints: rewardRub,
					description: `Бонус за рекомендацию по чеку №${verifiedPayment.fiscalReceiptNumber || verifiedPayment.id.slice(0, 8)}`,
					txType: "accrual_referral",
					expiresInDays: 365,
					relatedPaymentId: paymentId,
					clientMutationId: idempotencyKey,
				},
				tx,
			);

			if ("notFound" in accrualRes) {
				return reply.status(404).send({ message: "Реферер не найден" });
			}
			if ("duplicate" in accrualRes) {
				return reply.status(409).send({
					message: "Бонусы по этому чеку уже начислены",
				});
			}

			// DEF-21-02: Synchronize status in patient_referrals so UI instantly shows rewarded status
			const targetRefereeId = refereePatientId || verifiedPayment.patientId;
			const [refRecord] = await tx
				.select()
				.from(patientReferrals)
				.where(
					and(
						eq(patientReferrals.organizationId, orgId),
						eq(patientReferrals.referrerPatientId, referrerPatientId),
						targetRefereeId ? eq(patientReferrals.refereePatientId, targetRefereeId) : undefined,
					),
				)
				.orderBy(asc(patientReferrals.id))
				.limit(1)
				.for("update");

			if (refRecord) {
				const qualifyingKop = verifiedPayment.amountKopecks;
				await tx
					.update(patientReferrals)
					.set({
						status: "rewarded",
						qualifyingPaymentId: verifiedPayment.id,
						qualifyingAmountKopecks: qualifyingKop,
						rewardedAt: new Date(),
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(patientReferrals.id, refRecord.id),
							eq(patientReferrals.organizationId, orgId),
						),
					);
			}

			if (idempotencyKey) {
				reply.header("idempotency-key", idempotencyKey);
			}

			return reply.status(200).send({
				success: true,
				creditedRub: rewardRub,
				paymentId: verifiedPayment.id,
				message: `Начислено ${rewardRub} ₽ бонусов за подтвержденную оплату рекомендателя`,
			});
		},
	});

	/**
	 * GET /api/referrals/my-code/:patientId
	 * Получение или создание персонального реферального кода пациента и ссылки.
	 * Использует defineStreamRoute + runWriteTx из-за ленивого INSERT кода при первом чтении.
	 */
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/referrals/my-code/:patientId",
		permission: referralReadPermission,
		authOptions: referralAuthOptions,
		handler: async ({ organizationId, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.status(401).send({ message: "Не указан идентификатор организации" });
			}
			const orgId = organizationId;
			const paramsParsed = patientIdParamsSchema.safeParse(request.params ?? {});
			if (!paramsParsed.success) {
				return reply.status(400).send({ message: "Некорректный идентификатор пациента" });
			}
			const { patientId } = paramsParsed.data;

			const baseInviteUrl = resolveReferralInviteBaseUrl(request);

			return runWriteTx(async (tx) => {
				const [patient] = await tx
					.select({ id: patients.id, fullName: patients.fullName, phone: patients.phone })
					.from(patients)
					.where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)))
					.limit(1);

				if (!patient) {
					return reply.status(404).send({ message: "Пациент не найден" });
				}

				const [org] = await tx
					.select({ name: organizations.name })
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.limit(1);

				const [activeCampaign] = await tx
					.select({
						refereeWelcomePoints: referralCampaigns.refereeWelcomePoints,
						shareMessageTemplate: referralCampaigns.shareMessageTemplate,
					})
					.from(referralCampaigns)
					.where(
						and(
							eq(referralCampaigns.organizationId, orgId),
							eq(referralCampaigns.isActive, true),
						),
					)
					.limit(1);

				let [refRecord] = await tx
					.select()
					.from(patientReferralCodes)
					.where(
						and(
							eq(patientReferralCodes.organizationId, orgId),
							eq(patientReferralCodes.patientId, patientId),
						),
					)
					.limit(1);

				if (!refRecord) {
					const code = generateReferralCode(patient.fullName);
					// [S52-P2] Токен — криптостойкая случайность, не выводимая из
					// patientId/timestamp (прежний base64 был предсказуем).
					const token = crypto.randomBytes(32).toString("base64url");
					[refRecord] = await tx
						.insert(patientReferralCodes)
						.values({
							organizationId: orgId,
							patientId,
							referralCode: code,
							referralToken: token,
						})
						.returning();
				}

				const refCode = refRecord?.referralCode || `DENTE-${patientId.slice(0, 6).toUpperCase()}`;
				const refToken = refRecord?.referralToken || "";
				const inviteUrl = `${baseInviteUrl}/invite/${encodeURIComponent(refCode)}`;
				const clinicName = org?.name?.trim() || "DENTE";
				const welcomeKopecks = activeCampaign?.refereeWelcomePoints != null
					? parseKopecks(activeCampaign.refereeWelcomePoints)
					: DEFAULT_WELCOME_REWARD_KOPECKS;
				const welcomeRub = kopecksToRubles(welcomeKopecks);
				const shareText = activeCampaign?.shareMessageTemplate
					? activeCampaign.shareMessageTemplate
						.replace(/\{clinicName\}/g, clinicName)
						.replace(/\{inviteLink\}/g, inviteUrl)
					: `Привет! Дарю тебе ${welcomeRub} ₽ на первый визит в стоматологию ${clinicName}. Запишись по ссылке: ${inviteUrl}`;

				return reply.send({
					patientId,
					referralCode: refCode,
					referralToken: refToken,
					inviteUrl,
					shareText,
					stats: {
						clickCount: refRecord?.clickCount ?? 0,
						signupCount: refRecord?.signupCount ?? 0,
						convertedCount: refRecord?.convertedCount ?? 0,
					},
				});
			});
		},
	});

	/**
	 * POST /api/referrals/attribute
	 * Привязка нового пациента к пригласившему (Реферальная атрибуция).
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/referrals/attribute",
		permission: referralWritePermission,
		authOptions: referralAuthOptions,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId: orgId, idempotencyKey, request, reply }) => {
			if (rejectMalformedIdempotencyHeader(request, reply, idempotencyKey)) {
				return;
			}
			if (idempotencyKey) {
				reply.header("idempotency-key", idempotencyKey);
			}

			const parsed = attributeReferralBodySchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.status(400).send({
					message: "Некорректные параметры атрибуции",
					errors: parsed.error.format(),
				});
			}

			const { refereePatientId, referralCode } = parsed.data;

			const [codeRecord] = await tx
				.select()
				.from(patientReferralCodes)
				.where(
					and(
						eq(patientReferralCodes.organizationId, orgId),
						eq(patientReferralCodes.referralCode, referralCode.trim().toUpperCase()),
					),
				)
				.limit(1);

			if (!codeRecord) {
				return reply.status(404).send({ message: "Реферальный код не найден" });
			}

			if (codeRecord.patientId === refereePatientId) {
				return reply.status(400).send({
					message: "Нельзя применить собственный реферальный код",
				});
			}

			// Check if already attributed
			const [existingReferral] = await tx
				.select()
				.from(patientReferrals)
				.where(
					and(
						eq(patientReferrals.organizationId, orgId),
						eq(patientReferrals.refereePatientId, refereePatientId),
					),
				)
				.limit(1);

			if (existingReferral) {
				return reply.status(409).send({
					message: "Пациент уже привязан к реферальной программе",
				});
			}

			// Check if referrer has a parent referrer (Tier 2)
			const [parentReferrer] = await tx
				.select()
				.from(patientReferrals)
				.where(
					and(
						eq(patientReferrals.organizationId, orgId),
						eq(patientReferrals.refereePatientId, codeRecord.patientId),
					),
				)
				.limit(1);

			const [newReferral] = await tx
				.insert(patientReferrals)
				.values({
					organizationId: orgId,
					referrerPatientId: codeRecord.patientId,
					parentReferrerPatientId: parentReferrer?.referrerPatientId || null,
					refereePatientId,
					status: "registered",
				})
				.returning();

			// Increment code signup count
			await tx
				.update(patientReferralCodes)
				.set({ signupCount: sql`${patientReferralCodes.signupCount} + 1` })
				.where(
					and(
						eq(patientReferralCodes.id, codeRecord.id),
						eq(patientReferralCodes.organizationId, orgId),
					),
				);

			return reply.status(201).send({
				success: true,
				referralId: newReferral?.id || "referral-attributed",
				referrerPatientId: codeRecord.patientId,
			});
		},
	});

	/**
	 * POST /api/referrals/reward-first-visit
	 * Начисление реферального бонуса при первой оплате приглашённого пациента.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/referrals/reward-first-visit",
		permission: referralWritePermission,
		authOptions: referralAuthOptions,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId: orgId, idempotencyKey, request, reply }) => {
			if (rejectMalformedIdempotencyHeader(request, reply, idempotencyKey)) {
				return;
			}
			const parsed = rewardFirstVisitBodySchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.status(400).send({
					message: "Некорректные параметры вознаграждения",
					errors: parsed.error.format(),
				});
			}

			const { refereePatientId, paymentId } = parsed.data;

			const [referral] = await tx
				.select()
				.from(patientReferrals)
				.where(
					and(
						eq(patientReferrals.organizationId, orgId),
						eq(patientReferrals.refereePatientId, refereePatientId),
						eq(patientReferrals.status, "registered"),
					),
				)
				.orderBy(asc(patientReferrals.id))
				.for("update")
				.limit(1);

			if (!referral) {
				return reply.status(404).send({
					message: "Активная реферальная привязка со статусом 'registered' не найдена",
				});
			}

			// [S52-P1-2] Порог минимального чека и Tier1/Tier2 бонусы — только по
			// верифицированному в БД платежу. Self-декларация paidAmountRub без
			// paymentId убрана: она позволяла начислять бонусы без реальной оплаты.
			if (!paymentId) {
				return reply.status(400).send({
					message: "Требуется paymentId реального платежа — бонус без подтверждённой оплаты не начисляется.",
				});
			}
			const [verifiedPayment] = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.id, paymentId),
						eq(payments.organizationId, orgId),
						eq(payments.patientId, refereePatientId),
					),
				)
				.limit(1);

			if (!verifiedPayment) {
				return reply.status(404).send({
					message: "Платеж не найден или принадлежит другому пациенту",
				});
			}

			if (verifiedPayment.status !== "paid") {
				return reply.status(400).send({
					message: `Начисление бонуса отклонено: платеж находится в статусе '${verifiedPayment.status}', а не 'paid'`,
				});
			}

			const verifiedAmountKop = Number(verifiedPayment.amountKopecks ?? 0);

			const [activeCampaign] = await tx
				.select({
					minFirstSpendThresholdKopecks: referralCampaigns.minFirstSpendThresholdKopecks,
					referrerTier1Points: referralCampaigns.referrerTier1Points,
					referrerTier2Points: referralCampaigns.referrerTier2Points,
				})
				.from(referralCampaigns)
				.where(
					and(
						eq(referralCampaigns.organizationId, orgId),
						eq(referralCampaigns.isActive, true),
					),
				)
				.limit(1);

			const minSpendKop = activeCampaign
				? Number(activeCampaign.minFirstSpendThresholdKopecks ?? 0)
				: 150_000;

			if (verifiedAmountKop < minSpendKop) {
				return reply.status(200).send({
					rewarded: false,
					message: `Сумма первого чека (${kopecksToRubles(verifiedAmountKop)} ₽) меньше порога активации бонуса (${kopecksToRubles(minSpendKop)} ₽)`,
				});
			}

			const tier1Kopecks = activeCampaign?.referrerTier1Points != null
				? parseKopecks(activeCampaign.referrerTier1Points)
				: DEFAULT_TIER1_REWARD_KOPECKS;
			const tier2Kopecks = activeCampaign?.referrerTier2Points != null
				? parseKopecks(activeCampaign.referrerTier2Points)
				: DEFAULT_TIER2_REWARD_KOPECKS;
			const referrerL1Points = kopecksToRubles(tier1Kopecks);
			const referrerL2Points = kopecksToRubles(tier2Kopecks);

			// Award Level 1 Referrer via canonical executeBonusAccrual (zero float math, FIFO expiry)
			await executeBonusAccrual(
				{
					orgId,
					patientId: referral.referrerPatientId,
					amountPoints: referrerL1Points,
					description: `Бонус за первую оплату лечения приглашённого друга (+${referrerL1Points} ₽)`,
					txType: "accrual_referral_l1",
					expiresInDays: 365,
					relatedPaymentId: paymentId || undefined,
					clientMutationId: idempotencyKey ? `${idempotencyKey}-l1` : undefined,
				},
				tx,
			);

			// Award Level 2 Referrer if exists
			if (referral.parentReferrerPatientId) {
				await executeBonusAccrual(
					{
						orgId,
						patientId: referral.parentReferrerPatientId,
						amountPoints: referrerL2Points,
						description: `Бонус 2-го уровня за визит друга вашего друга (+${referrerL2Points} ₽)`,
						txType: "accrual_referral_l2",
						expiresInDays: 365,
						relatedPaymentId: paymentId || undefined,
						clientMutationId: idempotencyKey ? `${idempotencyKey}-l2` : undefined,
					},
					tx,
				);
			}

			// Update referral status to rewarded
			await tx
				.update(patientReferrals)
				.set({
					status: "rewarded",
					qualifyingPaymentId: paymentId || null,
					qualifyingAmountKopecks: BigInt(verifiedAmountKop),
					rewardedAt: new Date(),
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(patientReferrals.id, referral.id),
						eq(patientReferrals.organizationId, orgId),
					),
				);

			if (idempotencyKey) {
				reply.header("idempotency-key", idempotencyKey);
			}

			return reply.status(200).send({
				success: true,
				rewarded: true,
				referrerTier1RewardedPoints: referrerL1Points,
				referrerTier1RewardedKopecks: tier1Kopecks,
				referrerTier2RewardedPoints: referral.parentReferrerPatientId ? referrerL2Points : 0,
				referrerTier2RewardedKopecks: referral.parentReferrerPatientId ? tier2Kopecks : 0,
			});
		},
	});
}
