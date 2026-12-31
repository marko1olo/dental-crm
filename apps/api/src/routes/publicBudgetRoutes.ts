import { createHash, timingSafeEqual } from "node:crypto";
import { kopecksToRubles, safeParseKopecks } from "@dental/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { definePublicRoute } from "../core/routeFactories.js";
import { requireSafeKopecksNumber } from "../core/safeJson.js";
import { onTenantTxCommit, withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import { portalBudgetTokens } from "../db/schema.js";
import {
	isOriginOrHostAllowed,
	parseAllowedPublicOrigins,
	parseHttpOrigin,
	readFirstHeaderValue,
} from "../lib/publicOrigin.js";
import { isTrustProxyEnabled } from "../lib/trustProxy.js";
import { namedDevelopmentModeActive } from "../security/bypass.js";
import { resolveBudgetTokenTenant } from "../security/publicTokenResolver.js";
import {
	LOCKOUT_DURATION_MS,
	MAX_VERIFY_ATTEMPTS,
	createSessionToken,
	hashIp,
	maskPhone,
	validateSessionToken,
} from "../services/budget/budgetSecurityService.js";
import {
	signBodySchema,
	verifyBodySchema,
} from "../services/budget/budgetSchemas.js";
import {
	BudgetExpiredError,
	BudgetInvalidSignatureSvgError,
	completeBudgetSigning,
} from "../services/budget/budgetSigningService.js";
import { TreatmentPlanRouteError } from "./treatmentPlan/treatmentPlanRouteError.js";
import { sanitizeConsentSignatureSvg } from "../utils/signatureSvgSanitize.js";
import {
	evaluateBudgetLinkLifecycle,
	LEGACY_BUDGET_LINK_TTL_MS,
} from "../services/budget/budgetLinkLifecycle.js";
import { loadPublicBudgetShowcaseData } from "../services/budget/publicBudgetShowcaseService.js";
import { loadPublicBudgetTiersSummary } from "../services/budget/budgetTiersSummary.js";
import {
	resolveClinicBrandingInTx,
	toPublicBrandingSummary,
} from "../services/settings/clinicBrandingService.js";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import { wsBroker } from "../services/websocketBroker.js";

export { maskPhone };

// F41 (R21 P2): TTL легаси-ссылок — окно даётся с момента первого использования
// (значение и решение — в budgetLinkLifecycle.ts).
type BudgetRow = typeof portalBudgetTokens.$inferSelect;

/**
 * Мягкая деградация легаси-токена: при первом использовании бессрочной ссылке (validUntil = NULL)
 * назначается срок от текущего момента. Однократная запись; статус сметы не меняется.
 */
async function applyLegacyBudgetLinkTtl(budget: BudgetRow): Promise<BudgetRow> {
	if (budget.validUntil !== null) return budget;
	const grantedUntil = new Date(Date.now() + LEGACY_BUDGET_LINK_TTL_MS);
	await withTenantWriteCtx(budget.organizationId, async (tx) =>
		tx
			.update(portalBudgetTokens)
			.set({ validUntil: grantedUntil, updatedAt: new Date() })
			.where(
				and(
					eq(portalBudgetTokens.token, budget.token),
					eq(portalBudgetTokens.organizationId, budget.organizationId),
					isNull(portalBudgetTokens.validUntil),
				),
			),
	);
	return { ...budget, validUntil: grantedUntil };
}

/** Единый гейт срока жизни ссылки для всех публичных budget-хендлеров. Возвращает reply-ответ или null. */
function budgetLinkLifecycleGuard(budget: BudgetRow, reply: FastifyReply, now: number): { statusCode: 410 } | null {
	if (evaluateBudgetLinkLifecycle(budget, now).expired) {
		reply.code(410).send({
			error: "BudgetLinkExpired",
			message: "Срок действия ссылки на смету истёк. Запросите новую ссылку у клиники.",
		});
		return { statusCode: 410 };
	}
	return null;
}

function budgetSessionCookieName(token: string): string {
	const digest = createHash("sha256").update(token).digest("hex").slice(0, 16);
	return `pub_bdg_session_${digest}`;
}

function isCookieOriginAllowed(request: FastifyRequest): boolean {
	const rawOrigin = readFirstHeaderValue(request.headers.origin);
	const rawReferer = readFirstHeaderValue(request.headers.referer);
	const candidateRaw = rawOrigin ?? rawReferer;
	if (!candidateRaw) {
		return false;
	}
	const candidateOrigin = parseHttpOrigin(candidateRaw);
	if (!candidateOrigin) {
		return false;
	}
	const trustProxy = isTrustProxyEnabled(process.env, request.log);
	const reqProtoRaw = trustProxy
		? readFirstHeaderValue(request.headers["x-forwarded-proto"])
		: request.protocol;
	const reqProto = reqProtoRaw?.trim().toLowerCase() === "https" ? "https" : "http";
	const reqHost =
		(trustProxy ? readFirstHeaderValue(request.headers["x-forwarded-host"]) : undefined) ??
		readFirstHeaderValue(request.headers.host);
	const reqOrigin = reqHost
		? parseHttpOrigin(`${reqProto}://${reqHost}`, { requireNoPath: true })
		: null;
	const allowlist = parseAllowedPublicOrigins([
		process.env.DENTE_ALLOWED_PUBLIC_ORIGINS,
		process.env.WEB_ORIGIN,
		process.env.DENTE_PUBLIC_ORIGIN,
		process.env.PUBLIC_APP_ORIGIN,
		process.env.PUBLIC_APP_URL,
		reqOrigin ?? undefined,
	]);
	return isOriginOrHostAllowed(candidateOrigin, allowlist);
}

function extractCookieValue(cookieHeader: string | undefined, cookieName: string): string | undefined {
	if (!cookieHeader) return undefined;
	const prefix = `${cookieName}=`;
	for (const rawPart of cookieHeader.split(";")) {
		const part = rawPart.trim();
		if (part.startsWith(prefix)) {
			const val = part.slice(prefix.length).trim();
			return val || undefined;
		}
	}
	return undefined;
}

export const publicBudgetRoutes: FastifyPluginAsync = async (server) => {
	const budgetTokenParamsSchema = z.object({
		token: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/, "InvalidBudgetToken"),
	});

	// 1. GET /api/v1/public/budgets/:token & /api/portal/budget/:token — публичные данные сметы
	// ИНВАРИАНТ БЕЗОПАСНОСТИ: ZERO DATA LEAKS prior to phone verification.
	// Без подтверждения номера НЕ отдаются услуги, цены, скидки, ФИО врача и пациента!
	const getBudgetHandler = async (
		request: FastifyRequest,
		reply: FastifyReply,
		tokenParam: string,
	) => {
			const token = tokenParam.trim();
			if (!token) {
				return reply.code(400).send({ error: "TokenRequired", message: "Укажите токен сметы." });
			}

			const resolved = await resolveBudgetTokenTenant(token, { includeExpired: true });
			const budget = resolved
				? await withTenantReadCtx(resolved.organizationId, async (tx) => {
						const [row] = await tx
							.select()
							.from(portalBudgetTokens)
							.where(
								and(
									eq(portalBudgetTokens.token, token),
									eq(portalBudgetTokens.organizationId, resolved.organizationId),
								),
							)
							.limit(1);
						return row ?? null;
					})
				: null;

			if (!budget) {
				return reply.code(404).send({
					error: "BudgetNotFound",
					message: "Смета не найдена или срок действия ссылки истёк.",
				});
			}

			// F41 (R21 P2): мягкая деградация легаси-ссылки (первое использование назначает TTL) + гейт срока
			const lifecycleBudget = await applyLegacyBudgetLinkTtl(budget);
			const now = Date.now();
			if (budgetLinkLifecycleGuard(lifecycleBudget, reply, now)) return;

			// Проверка активного таймаута блокировки (15 минут)
			const isLocked =
				budget.isLocked && budget.lockedUntil && budget.lockedUntil.getTime() > now;

			// Проверка сессионного токена (Bearer token или cookie)
			const authHeader = request.headers.authorization;
			let sessionToken = authHeader?.startsWith("Bearer ")
				? authHeader.slice("Bearer ".length).trim()
				: undefined;

			if (!sessionToken) {
				sessionToken = extractCookieValue(
					request.headers.cookie,
					budgetSessionCookieName(token),
				);
			}

			const identityVerified = sessionToken
				? validateSessionToken(sessionToken, budget.patientId, budget.token)
				: false;
			const isAnonymousAccess = budget.authMethod === "none";
			const canViewBudget = identityVerified || isAnonymousAccess;

			const masked = maskPhone(budget.patientPhone);

			// ЕСЛИ ЛИЧНОСТЬ НЕ ВЕРИФИЦИРОВАНА — НОЛЬ УТЕЧЕК! (отдаём только не-PII брендинг клиники)
			if (!canViewBudget) {
				const publicBranding = await withTenantReadCtx(budget.organizationId, async (tx) =>
					toPublicBrandingSummary(await resolveClinicBrandingInTx(tx, budget.organizationId)),
				);
				return reply.code(200).send({
					token: budget.token,
					status: budget.status,
					clinicName: budget.clinicName,
					clinicPhone: budget.clinicPhone,
					clinicAddress: budget.clinicAddress,
					branding: publicBranding,
					requiresVerification: true,
					isVerified: false,
					maskedPhone: masked,
					authMethod: budget.authMethod,
					failedAttempts: budget.failedAttempts,
					isLocked,
					lockedUntil: isLocked && budget.lockedUntil ? budget.lockedUntil.toISOString() : null,
					linkExpiresAt: lifecycleBudget.validUntil ? lifecycleBudget.validUntil.toISOString() : null,
				});
			}

			// ВЕРИФИЦИРОВАННЫЙ ДОСТУП — ПОЛНАЯ РАСШИФРОВКА СМЕТЫ И ВИТРИНЫ
			const rawItems: Array<Record<string, unknown>> = [];
			if (Array.isArray(budget.items)) {
				for (const rawEntry of budget.items) {
					if (!isPlainRecord(rawEntry)) continue;
					const rawPriceRub =
						typeof rawEntry.priceRub === "string" || typeof rawEntry.priceRub === "number"
							? rawEntry.priceRub
							: null;
					const priceKopecks =
						typeof rawEntry.priceKopecks === "number" || typeof rawEntry.priceKopecks === "bigint"
							? requireSafeKopecksNumber(rawEntry.priceKopecks, "portalBudgetTokens.items.priceKopecks")
							: (safeParseKopecks(rawPriceRub) ?? 0);
					const rawDiscountRub =
						typeof rawEntry.discountRub === "string" || typeof rawEntry.discountRub === "number"
							? rawEntry.discountRub
							: null;
					const discountKopecks =
						typeof rawEntry.discountKopecks === "number" || typeof rawEntry.discountKopecks === "bigint"
							? requireSafeKopecksNumber(rawEntry.discountKopecks, "portalBudgetTokens.items.discountKopecks")
							: (safeParseKopecks(rawDiscountRub) ?? 0);
					rawItems.push({
						...rawEntry,
						...(typeof rawEntry.toothNumber === "number" && Number.isFinite(rawEntry.toothNumber)
							? { fdiZone: Math.trunc(rawEntry.toothNumber) }
							: {}),
						priceKopecks,
						discountKopecks,
					});
				}
			}

			const totalPriceKopecks = requireSafeKopecksNumber(
				budget.totalPriceKopecks,
				"portalBudgetTokens.totalPriceKopecks",
			);
			const discountKopecks = requireSafeKopecksNumber(
				budget.discountKopecks,
				"portalBudgetTokens.discountKopecks",
			);
			const netTotalKopecks = requireSafeKopecksNumber(
				budget.netTotalKopecks,
				"portalBudgetTokens.netTotalKopecks",
			);

			const [{ tiersSummary, selectedTierId }, showcase] = await withTenantReadCtx(
				budget.organizationId,
				async (tx) => {
					const tiers = await loadPublicBudgetTiersSummary({
						organizationId: budget.organizationId,
						planId: budget.planId,
						baseNetTotalKopecks: netTotalKopecks,
						baseDiscountKopecks: discountKopecks,
						tx,
					});
					const showcaseData = await loadPublicBudgetShowcaseData(tx, {
						organizationId: budget.organizationId,
						patientId: budget.patientId,
						planId: budget.planId,
						rawBudgetItems: rawItems,
					});
					return [tiers, showcaseData] as const;
				},
			);

			return reply.code(200).send({
				token: budget.token,
				planId: budget.planId,
				status: budget.status,
				clinicName: budget.clinicName,
				clinicPhone: budget.clinicPhone,
				clinicAddress: budget.clinicAddress,
				branding: showcase.branding,
				doctorName: budget.doctorName,
				patientFirstName: budget.patientFirstName,
				maskedPhone: masked,
				items: rawItems,
				beforeAfterPhotos: showcase.beforeAfterPhotos,
				timelineVisits: showcase.timelineVisits,
				timelineSummary: showcase.timelineSummary,
				guarantees: showcase.guarantees,
				priceFrozenUntil: showcase.priceFrozenUntil,
				totalPriceRub: kopecksToRubles(totalPriceKopecks),
				discountRub: kopecksToRubles(discountKopecks),
				netTotalRub: kopecksToRubles(netTotalKopecks),
				totalPriceKopecks,
				discountKopecks,
				netTotalKopecks,
				tiersSummary,
				selectedTierId,
				currency: budget.currency || "RUB",
				requiresVerification: false,
				isVerified: identityVerified,
				trustLevel: identityVerified ? "verified" : "anonymous_consent",
				legalSignatureClass: identityVerified
					? "pep_63fz_portal"
					: "anonymous_click_consent",
				signedAt: budget.signedAt ? budget.signedAt.toISOString() : null,
				signerName: budget.signerName,
				documentHash: budget.documentHash,
				validUntil: budget.validUntil ? budget.validUntil.toISOString() : null,
			});
	};

	definePublicRoute(server, {
		method: "GET",
		path: "/api/v1/public/budgets/:token",
		paramsSchema: budgetTokenParamsSchema,
		handler: async ({ request, reply, params }) =>
			getBudgetHandler(request, reply, params.token),
	});
	definePublicRoute(server, {
		method: "GET",
		path: "/api/portal/budget/:token",
		paramsSchema: budgetTokenParamsSchema,
		handler: async ({ request, reply, params }) =>
			getBudgetHandler(request, reply, params.token),
	});

	// 1b. POST /api/v1/public/budgets/:token/view & /api/portal/budget/:token/view — явная фиксация первого просмотра сметы
	const markBudgetViewedHandler = async (
		reply: FastifyReply,
		tokenParam: string,
	) => {
		const token = tokenParam.trim();
		if (!token) {
			return reply.code(400).send({ error: "TokenRequired", message: "Укажите токен сметы." });
		}

		const resolved = await resolveBudgetTokenTenant(token, { includeExpired: true });
		const budget = resolved
			? await withTenantReadCtx(resolved.organizationId, async (tx) => {
					const [row] = await tx
						.select()
						.from(portalBudgetTokens)
						.where(
							and(
								eq(portalBudgetTokens.token, token),
								eq(portalBudgetTokens.organizationId, resolved.organizationId),
							),
						)
						.limit(1);
					return row ?? null;
				})
			: null;

		if (!budget) {
			return reply.code(404).send({
				error: "BudgetNotFound",
				message: "Смета не найдена или срок действия ссылки истёк.",
			});
		}

		// F41 (R21 P2): гейт срока жизни ссылки (легаси-NULL получает TTL при первом использовании)
		const viewLifecycleBudget = await applyLegacyBudgetLinkTtl(budget);
		if (budgetLinkLifecycleGuard(viewLifecycleBudget, reply, Date.now())) return;

		if (budget.status === "accepted") {
			return reply.code(409).send({
				error: "AlreadyAccepted",
				message: "Смета уже согласована и подписана.",
			});
		}

		const viewedAt = budget.viewedAt ?? new Date();
		const nextStatus = budget.status === "sent" ? "viewed" : budget.status;
		if (!budget.viewedAt) {
			const viewedNetTotalKopecks = requireSafeKopecksNumber(
				budget.netTotalKopecks,
				"portalBudgetTokens.netTotalKopecks",
			);
			await withTenantWriteCtx(budget.organizationId, async (tx) => {
				const updated = await tx
					.update(portalBudgetTokens)
					.set({
						viewedAt,
						status: nextStatus,
						updatedAt: viewedAt,
					})
					.where(
						and(
							eq(portalBudgetTokens.token, token),
							eq(portalBudgetTokens.organizationId, budget.organizationId),
							isNull(portalBudgetTokens.viewedAt),
						),
					)
					.returning({ token: portalBudgetTokens.token });

				if (updated.length > 0) {
					onTenantTxCommit(() => {
						wsBroker.broadcastToOrganization(budget.organizationId, {
							type: "TREATMENT_PLAN_VIEWED",
							payload: {
								token: budget.token,
								planId: budget.planId,
								patientId: budget.patientId,
								patientFirstName: budget.patientFirstName,
								clinicName: budget.clinicName,
								viewedAt: viewedAt.toISOString(),
								netTotalKopecks: viewedNetTotalKopecks,
							},
						});
					});
				}
			});
		}

		return reply.code(200).send({
			success: true,
			token: budget.token,
			status: nextStatus,
			viewedAt: viewedAt.toISOString(),
		});
	};

	// door-validation: none — Фиксация первого просмотра сметы использует только параметр :token в URL без тела запроса
	definePublicRoute(server, {
		method: "POST",
		path: "/api/v1/public/budgets/:token/view",
		paramsSchema: budgetTokenParamsSchema,
		handler: async ({ reply, params }) =>
			markBudgetViewedHandler(reply, params.token),
	});
	// door-validation: none — Фиксация первого просмотра сметы использует только параметр :token в URL без тела запроса
	definePublicRoute(server, {
		method: "POST",
		path: "/api/portal/budget/:token/view",
		paramsSchema: budgetTokenParamsSchema,
		handler: async ({ reply, params }) =>
			markBudgetViewedHandler(reply, params.token),
	});

	// 2. POST /api/v1/public/budgets/:token/verify & /verify-pin — 2FA подтверждение по последним 4 цифрам телефона или PIN
	const verifyHandler = async (
		request: FastifyRequest,
		reply: FastifyReply,
		tokenParam: string,
	) => {
		const token = tokenParam.trim();
		if (!token) {
			return reply.code(400).send({ error: "TokenRequired", message: "Укажите токен сметы." });
		}

		const parsed = verifyBodySchema.safeParse(request.body || {});
		if (!parsed.success) {
			return reply.code(400).send({
				error: "InvalidVerificationPayload",
				message: "Некорректный формат ввода цифр телефона или PIN-кода.",
			});
		}

		const resolved = await resolveBudgetTokenTenant(token, { includeExpired: true });
		const budget = resolved
			? await withTenantReadCtx(resolved.organizationId, async (tx) => {
					const [row] = await tx
						.select()
						.from(portalBudgetTokens)
						.where(
							and(
								eq(portalBudgetTokens.token, token),
								eq(portalBudgetTokens.organizationId, resolved.organizationId),
							),
						)
						.limit(1);
					return row ?? null;
				})
			: null;

		if (!budget) {
			return reply.code(404).send({
				error: "BudgetNotFound",
				message: "Смета не найдена или срок действия ссылки истёк.",
			});
		}

		if (budget.status === "accepted") {
			return reply.code(409).send({
				error: "AlreadyAccepted",
				message: "Смета уже согласована и подписана.",
			});
		}

		// F41 (R21 P2): гейт срока жизни ссылки (легаси-NULL получает TTL при первом использовании)
		const verifyLifecycleBudget = await applyLegacyBudgetLinkTtl(budget);
		if (budgetLinkLifecycleGuard(verifyLifecycleBudget, reply, Date.now())) return;

		const clientIp = request.ip || request.socket?.remoteAddress || "127.0.0.1";
		const clientIpHash = hashIp(clientIp);

		const now = Date.now();
		if (budget.isLocked && budget.lockedUntil && budget.lockedUntil.getTime() > now) {
			return reply.code(429).send({
				error: "RateLimited",
				message: `Превышено число попыток ввода (максимум ${MAX_VERIFY_ATTEMPTS}). Доступ временно заблокирован на 15 минут.`,
				isLocked: true,
				remainingAttempts: 0,
				ipHash: clientIpHash,
			});
		}

		const inputDigits = (
			parsed.data.pin ??
			parsed.data.code ??
			parsed.data.phoneDigits ??
			parsed.data.phone_last4 ??
			parsed.data.value ??
			""
		)
			.replace(/\D/g, "")
			.trim();

		if (!inputDigits || inputDigits.length < 4) {
			return reply.code(400).send({
				error: "InvalidVerificationPayload",
				message: "Необходимо указать последние 4 цифры номера телефона или 4-значный PIN-код.",
			});
		}

		if (budget.authMethod === "none") {
			return reply.code(400).send({
				error: "VerificationNotAvailableForAnonymousLink",
				message:
					"Эта ссылка на смету открыта без подтверждения по номеру телефона. Проверка кода не требуется.",
				isVerified: false,
				trustLevel: "anonymous_consent",
			});
		}

		const cleanPatientPhone = (budget.patientPhone || "").replace(/\D/g, "");
		const expectedLast4 = cleanPatientPhone.slice(-4);

		let isMatch = false;
		if (cleanPatientPhone.length >= 4 && inputDigits.length === 4) {
			const inputBuf = Buffer.from(inputDigits);
			const expectedBuf = Buffer.from(expectedLast4);
			isMatch =
				inputBuf.length === expectedBuf.length &&
				timingSafeEqual(inputBuf, expectedBuf);
		}

		if (!isMatch) {
			const lockSeconds = Math.floor(LOCKOUT_DURATION_MS / 1000);
			const [updatedFailure] = await withTenantWriteCtx(budget.organizationId, async (tx) =>
				tx
					.update(portalBudgetTokens)
					.set({
						failedAttempts: sql`${portalBudgetTokens.failedAttempts} + 1`,
						totalFailures: sql`${portalBudgetTokens.totalFailures} + 1`,
						isLocked: sql`(${portalBudgetTokens.failedAttempts} + 1) >= ${MAX_VERIFY_ATTEMPTS}`,
						lockedUntil: sql`CASE WHEN (${portalBudgetTokens.failedAttempts} + 1) >= ${MAX_VERIFY_ATTEMPTS} THEN NOW() + (${lockSeconds} * interval '1 second') ELSE ${portalBudgetTokens.lockedUntil} END`,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(portalBudgetTokens.token, token),
							eq(portalBudgetTokens.organizationId, budget.organizationId),
						),
					)
					.returning({
						failedAttempts: portalBudgetTokens.failedAttempts,
						isLocked: portalBudgetTokens.isLocked,
					}),
			);
			const nextFailures = updatedFailure?.failedAttempts ?? (budget.failedAttempts || 0) + 1;
			const remaining = Math.max(0, MAX_VERIFY_ATTEMPTS - nextFailures);
			const willLock = Boolean(updatedFailure?.isLocked) || nextFailures >= MAX_VERIFY_ATTEMPTS;

			if (willLock) {
				return reply.code(429).send({
					error: "RateLimited",
					message: `Превышено число попыток ввода (максимум ${MAX_VERIFY_ATTEMPTS}). Доступ заблокирован на 15 минут.`,
					isLocked: true,
					remainingAttempts: 0,
					ipHash: clientIpHash,
				});
			}

			return reply.code(401).send({
				error: "VerificationFailed",
				message: `Неверные последние 4 цифры номера телефона или PIN. Осталось попыток: ${remaining}`,
				remainingAttempts: remaining,
				ipHash: clientIpHash,
			});
		}

		// УСПЕШНОЕ ПОДТВЕРЖДЕНИЕ
		await withTenantWriteCtx(budget.organizationId, async (tx) =>
			tx
				.update(portalBudgetTokens)
				.set({
					failedAttempts: 0,
					isLocked: false,
					lockedUntil: null,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(portalBudgetTokens.token, token),
						eq(portalBudgetTokens.organizationId, budget.organizationId),
					),
				),
		);

		const sessionToken = createSessionToken(budget.patientId, budget.token);
		const trustProxy = isTrustProxyEnabled(process.env, request.log);
		const forwardedProto = trustProxy
			? readFirstHeaderValue(request.headers["x-forwarded-proto"])?.trim().toLowerCase()
			: undefined;
		const isSecureCookie =
			request.protocol === "https" ||
			forwardedProto === "https" ||
			!namedDevelopmentModeActive();
		reply.header(
			"Set-Cookie",
			`${budgetSessionCookieName(token)}=${sessionToken}; Path=/; HttpOnly; SameSite=Strict${isSecureCookie ? "; Secure" : ""}; Max-Age=1800`,
		);

		return reply.code(200).send({
			success: true,
			sessionToken,
			isVerified: true,
			ipHash: clientIpHash,
		});
	};

	definePublicRoute(server, {
		method: "POST",
		path: "/api/v1/public/budgets/:token/verify",
		paramsSchema: budgetTokenParamsSchema,
		rateLimit: { max: 10, timeWindow: "1 minute" },
		handler: async ({ request, reply, params }) =>
			verifyHandler(request, reply, params.token),
	});
	definePublicRoute(server, {
		method: "POST",
		path: "/api/v1/public/budgets/:token/verify-pin",
		paramsSchema: budgetTokenParamsSchema,
		rateLimit: { max: 10, timeWindow: "1 minute" },
		handler: async ({ request, reply, params }) =>
			verifyHandler(request, reply, params.token),
	});
	definePublicRoute(server, {
		method: "POST",
		path: "/api/portal/budget/:token/verify",
		paramsSchema: budgetTokenParamsSchema,
		rateLimit: { max: 10, timeWindow: "1 minute" },
		handler: async ({ request, reply, params }) =>
			verifyHandler(request, reply, params.token),
	});

	// 3. POST /api/v1/public/budgets/:token/sign & /api/portal/budget/:token/sign — сохранение цифровой подписи пациента (Canvas PNG, хеш IP, аудит)
	const signHandler = async (
		request: FastifyRequest,
		reply: FastifyReply,
		tokenParam: string,
	) => {
			const token = tokenParam.trim();
			if (!token) {
				return reply.code(400).send({ error: "TokenRequired", message: "Укажите токен сметы." });
			}

			const rawIdemKey =
				request.headers["idempotency-key"] ||
				request.headers["x-idempotency-key"];
			const idempotencyKey =
				typeof rawIdemKey === "string" ? rawIdemKey.trim() : undefined;
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
				reply.header("X-Idempotency-Key", idempotencyKey);
			}

			const parsed = signBodySchema.safeParse(request.body || {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "InvalidSignatureData",
					message: "Необходимо передать графическую подпись пациента (Canvas PNG Base64).",
				});
			}

			const sanitizedSvg = sanitizeConsentSignatureSvg(parsed.data.signatureSvg);
			if (!sanitizedSvg.ok) {
				return reply.code(400).send({
					error: "InvalidSignatureSvg",
					message: sanitizedSvg.message,
				});
			}

			const resolved = await resolveBudgetTokenTenant(token, { includeExpired: true });
			const budget = resolved
				? await withTenantReadCtx(resolved.organizationId, async (tx) => {
						const [row] = await tx
							.select()
							.from(portalBudgetTokens)
							.where(
								and(
									eq(portalBudgetTokens.token, token),
									eq(portalBudgetTokens.organizationId, resolved.organizationId),
								),
							)
							.limit(1);
						return row ?? null;
					})
				: null;

			if (!budget) {
				return reply.code(404).send({
					error: "BudgetNotFound",
					message: "Смета не найдена.",
				});
			}

			// F41 (R21 P2): гейт срока жизни ссылки (легаси-NULL получает TTL при первом использовании)
			const signLifecycleBudget = await applyLegacyBudgetLinkTtl(budget);
			if (budgetLinkLifecycleGuard(signLifecycleBudget, reply, Date.now())) return;

			// Проверка сессии при требовании верификации
			if (budget.authMethod !== "none") {
				const authHeader = request.headers.authorization;
				const bearerSessionToken = authHeader?.startsWith("Bearer ")
					? authHeader.slice("Bearer ".length).trim()
					: undefined;
				let sessionToken = bearerSessionToken;
				let usedCookieAuth = false;

				if (!sessionToken) {
					sessionToken = extractCookieValue(
						request.headers.cookie,
						budgetSessionCookieName(token),
					);
					usedCookieAuth = Boolean(sessionToken);
				}

				const isAuthed = sessionToken
					? validateSessionToken(sessionToken, budget.patientId, budget.token)
					: false;

				if (!isAuthed) {
					return reply.code(401).send({
						error: "VerificationRequired",
						message: "Необходимо подтвердить номер телефона перед подписанием сметы.",
					});
				}

				if (usedCookieAuth && !isCookieOriginAllowed(request)) {
					return reply.code(403).send({
						error: "OriginForbidden",
						message: "Запрос на подписание отклонён проверкой источника.",
					});
				}
			}

			const storedSigIdemKey =
				isPlainRecord(budget.signature) &&
				typeof budget.signature.idempotencyKey === "string"
					? budget.signature.idempotencyKey
					: undefined;
			if (
				budget.status === "accepted" &&
				!(idempotencyKey && storedSigIdemKey && idempotencyKey === storedSigIdemKey)
			) {
				return reply.code(409).send({
					error: "AlreadyAccepted",
					message: "Смета уже согласована и подписана.",
				});
			}

			const clientIp = request.ip || request.socket?.remoteAddress || "127.0.0.1";
			const clientIpHash = hashIp(clientIp);
			const rawUserAgent = request.headers["user-agent"];
			const userAgent = typeof rawUserAgent === "string" ? rawUserAgent : "unknown";

			let signingResult: Awaited<ReturnType<typeof completeBudgetSigning>>;
			try {
				signingResult = await completeBudgetSigning({
					budget,
					parsedSignData: {
						...parsed.data,
						...(sanitizedSvg.value !== undefined
							? { signatureSvg: sanitizedSvg.value }
							: {}),
					},
					clientIp,
					clientIpHash,
					userAgent,
					log: request.log,
					idempotencyKey,
				});
			} catch (err: unknown) {
				if (err instanceof BudgetExpiredError) {
					return reply.code(410).send({
						error: "BudgetExpired",
						message: err.message,
						validUntil: err.validUntilLabel,
						attemptedAt: err.attemptedAtLabel,
					});
				}
				if (err instanceof BudgetInvalidSignatureSvgError) {
					return reply.code(400).send({
						error: "InvalidSignatureSvg",
						message: err.message,
					});
				}
				if (err instanceof TreatmentPlanRouteError) {
					return reply.code(err.statusCode).send({
						error: err.errorCode,
						message: err.message,
					});
				}
				throw err;
			}

			if (signingResult.replayed) {
				reply.header("idempotency-replayed", "true");
			}

			return reply.code(200).send({
				success: true,
				status: "accepted",
				signedAt: signingResult.signedAt.toISOString(),
				documentHash: signingResult.documentHash,
				signerName: signingResult.signerName,
				trustLevel: signingResult.trustLevel,
				legalSignatureClass: signingResult.legalSignatureClass,
				ipHash: clientIpHash,
			});
	};

	definePublicRoute(server, {
		method: "POST",
		path: "/api/v1/public/budgets/:token/sign",
		paramsSchema: budgetTokenParamsSchema,
		handler: async ({ request, reply, params }) =>
			signHandler(request, reply, params.token),
	});
	definePublicRoute(server, {
		method: "POST",
		path: "/api/portal/budget/:token/sign",
		paramsSchema: budgetTokenParamsSchema,
		handler: async ({ request, reply, params }) =>
			signHandler(request, reply, params.token),
	});
};
