import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, or, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import {
	extractWallTimePartsInTimeZone,
	kopecksToNumericString,
	kopecksToRubles,
	resolveValidIanaTimeZone,
	rublesToKopecks,
	safeParseKopecks,
} from "@dental/shared";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import type { TenantDb } from "../../db/client.js";
import { onTenantTxCommit, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";
import { sanitizeConsentSignatureSvg } from "../../utils/signatureSvgSanitize.js";
import {
	auditEvents,
	organizations,
	patients,
	portalBudgetTokens,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { cancelRejectedPlanTierLedgerItems } from "../../routes/treatmentPlan/handlers/mutations/planLedgerSync.js";
import { createInvoiceForApprovedPlan } from "../../routes/treatmentPlan/handlers/mutations/statusTreatmentPlanHandler.js";
import { resolveAuthMethod } from "../portalBudget/budgetTokenManager.js";
import type {
	GenerateBudgetPortalTokenOptions,
	PortalBudgetItem,
} from "../portalBudget/types.js";
import { BUDGET_LINK_DEFAULT_TTL_MS } from "./budgetLinkLifecycle.js";
import { wsBroker } from "../websocketBroker.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import type { SignBody } from "./budgetSchemas.js";
import { buildDerived3TierSummary, resolvePlanNetKopecks } from "./budgetTiersSummary.js";

const budgetLogger = createApiLogger("budgetSigningService");

export interface CompleteBudgetSigningInput {
	budget: typeof portalBudgetTokens.$inferSelect;
	parsedSignData: SignBody;
	clientIp: string;
	clientIpHash: string;
	userAgent: string;
	log: FastifyBaseLogger;
	idempotencyKey?: string | undefined;
}

export type BudgetSignatureTrustLevel = "verified" | "anonymous_consent";

export type BudgetLegalSignatureClass = "pep_63fz_portal" | "anonymous_click_consent";

export class BudgetExpiredError extends Error {
	readonly code = "BudgetExpired" as const;
	readonly validUntilLabel: string;
	readonly attemptedAtLabel: string;

	constructor(validUntilLabel: string, attemptedAtLabel: string) {
		super(
			`Срок действия сметы истёк (${validUntilLabel}). Запросите у клиники актуальную смету. Попытка подписания: ${attemptedAtLabel}.`,
		);
		this.name = "BudgetExpiredError";
		this.validUntilLabel = validUntilLabel;
		this.attemptedAtLabel = attemptedAtLabel;
	}
}

export class BudgetInvalidSignatureSvgError extends Error {
	readonly code = "InvalidSignatureSvg" as const;

	constructor(message: string) {
		super(message);
		this.name = "BudgetInvalidSignatureSvgError";
	}
}

function normalizeSignerName(name: string): string {
	return name
		.trim()
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/[\s\u00A0-]+/g, " ");
}

/**
 * Серверный гейт срока годности сметы внутри FOR UPDATE-транзакции (zero TOCTOU).
 * Проверяет строгое истечение момента UTC (`validUntil <= now` или `status === "revoked"`),
 * а человекочитаемые метки времени в отказе форматирует в часовом поясе клиники.
 */
export async function assertBudgetNotExpiredInTx(
	budget: {
		readonly organizationId: string;
		readonly status?: string | undefined;
		readonly validUntil?: Date | null | undefined;
	},
	now: Date,
	executor?: TenantDb,
): Promise<void> {
	const isRevoked = budget.status === "revoked";
	const isPastDue =
		budget.validUntil !== null &&
		budget.validUntil !== undefined &&
		budget.validUntil.getTime() <= now.getTime();
	if (!isRevoked && !isPastDue) return;

	const tz = resolveValidIanaTimeZone(
		await clinicTimeZone(budget.organizationId, executor),
	);
	const attemptWall = extractWallTimePartsInTimeZone(now, tz);
	const attemptLabel = attemptWall
		? `${attemptWall.dateKey.split("-").reverse().join(".")} ${attemptWall.hm}`
		: now.toISOString();

	if (isRevoked || !budget.validUntil) {
		throw new BudgetExpiredError("ссылка отозвана", attemptLabel);
	}

	const validWall = extractWallTimePartsInTimeZone(budget.validUntil, tz);
	const validLabel = validWall
		? `${validWall.dateKey.split("-").reverse().join(".")} ${validWall.hm}`
		: budget.validUntil.toISOString();
	throw new BudgetExpiredError(validLabel, attemptLabel);
}

export interface CompleteBudgetSigningResult {
	signedAt: Date;
	signerName: string;
	documentHash: string;
	trustLevel: BudgetSignatureTrustLevel;
	legalSignatureClass: BudgetLegalSignatureClass;
	replayed?: boolean | undefined;
}

export async function completeBudgetSigning({
	budget,
	parsedSignData,
	clientIp,
	clientIpHash,
	userAgent,
	log,
	idempotencyKey,
}: CompleteBudgetSigningInput): Promise<CompleteBudgetSigningResult> {
	const signedAt = new Date();
	const signer = (parsedSignData.signerName || budget.patientFirstName || "").trim();

	const sanitizedSvg = sanitizeConsentSignatureSvg(parsedSignData.signatureSvg);
	if (!sanitizedSvg.ok) {
		throw new BudgetInvalidSignatureSvgError(sanitizedSvg.message);
	}

	// Уровень доверия: анонимный клик по ссылке ≠ верифицированная личность (НЕ ПЭП).
	const trustLevel: BudgetSignatureTrustLevel =
		budget.authMethod === "none" ? "anonymous_consent" : "verified";
	const legalSignatureClass: BudgetLegalSignatureClass =
		trustLevel === "anonymous_consent" ? "anonymous_click_consent" : "pep_63fz_portal";

	const normalizedExpectedName = normalizeSignerName(budget.patientFirstName ?? "");
	const signerNameMismatch =
		trustLevel === "anonymous_consent" &&
		Boolean(parsedSignData.signerName?.trim()) &&
		normalizedExpectedName.length > 0 &&
		normalizeSignerName(parsedSignData.signerName ?? "") !== normalizedExpectedName;

	const primaryNetKopecks = requireSafeKopecksNumber(
		budget.netTotalKopecks,
		"portal_budget_tokens.net_total_kopecks",
	);
	const docData = JSON.stringify({
		token: budget.token,
		planId: budget.planId,
		totalPriceKopecks: primaryNetKopecks,
		totalPriceRub: kopecksToRubles(primaryNetKopecks),
		signer,
		signedAtIso: signedAt.toISOString(),
		ipHash: clientIpHash,
		trustLevel,
	});
	const documentHash = createHash("sha256").update(docData).digest("hex");

	const signatureRecord = {
		signaturePng: parsedSignData.signaturePng,
		signatureSvg: sanitizedSvg.value,
		signedByName: signer,
		relationshipToPatient: parsedSignData.relationship || "patient",
		selectedTierId: parsedSignData.selectedTierId === "standard" ? "optimum" : parsedSignData.selectedTierId,
		ipAddress: clientIp,
		ipHash: clientIpHash,
		userAgent,
		signedAtIso: signedAt.toISOString(),
		documentHash,
		trustLevel,
		legalSignatureClass,
		...(signerNameMismatch ? { signerNameMismatch: true } : {}),
		...(idempotencyKey ? { idempotencyKey } : {}),
	};

	const normalizedSelectedTier =
		parsedSignData.selectedTierId === "standard"
			? "optimum"
			: parsedSignData.selectedTierId;

	let approvedPlanId = budget.planId;

	// Единая неделимая ACID-транзакция Postgres (tx) с FOR UPDATE против TOCTOU-гонок
	const txOutcome = await withTenantWriteCtx(budget.organizationId, async (tx) => {
		const [lockedBudget] = await tx
			.select()
			.from(portalBudgetTokens)
			.where(
				and(
					eq(portalBudgetTokens.token, budget.token),
					eq(portalBudgetTokens.organizationId, budget.organizationId),
				),
			)
			.orderBy(asc(portalBudgetTokens.token))
			.limit(1)
			.for("update");

		if (lockedBudget?.status === "accepted") {
			return {
				signedAt: lockedBudget.signedAt ?? signedAt,
				signerName: lockedBudget.signerName ?? signer,
				documentHash: lockedBudget.documentHash ?? documentHash,
				trustLevel,
				legalSignatureClass,
				replayed: true,
			};
		}

		// Гейт срока годности внутри FOR UPDATE-транзакции ДО любой записи.
		await assertBudgetNotExpiredInTx(lockedBudget ?? budget, signedAt, tx);

		// 1. Фиксация подписи в portal_budget_tokens
		await tx
			.update(portalBudgetTokens)
			.set({
				status: "accepted",
				signedAt,
				signerName: signer,
				documentHash,
				signature: signatureRecord,
				updatedAt: signedAt,
			})
			.where(
				and(
					eq(portalBudgetTokens.token, budget.token),
					eq(portalBudgetTokens.organizationId, budget.organizationId),
				),
			);

		// 2. Если смета привязана к плану лечения в БД — синхронизируем статус Approved, выбранный тариф и создаем инвойс
		if (budget.planId) {
			const [planToLock] = await tx
				.select()
				.from(treatmentPlans)
				.where(
					and(
						eq(treatmentPlans.id, budget.planId),
						eq(treatmentPlans.organizationId, budget.organizationId),
					),
				)
				.orderBy(asc(treatmentPlans.id))
				.limit(1)
				.for("update");

			if (planToLock) {
				let targetPlan = planToLock;
				if (normalizedSelectedTier && planToLock.planGroupId) {
					const siblings = await tx
						.select()
						.from(treatmentPlans)
						.where(
							and(
								eq(treatmentPlans.organizationId, budget.organizationId),
								eq(treatmentPlans.planGroupId, planToLock.planGroupId),
							),
						)
						.orderBy(asc(treatmentPlans.id))
						.for("update");
					const matchingSibling = siblings.find((sib) => {
						const tier = (sib.alternativeTier ?? "").trim().toLowerCase();
						return (
							tier === normalizedSelectedTier ||
							(normalizedSelectedTier === "optimum" && tier === "standard")
						);
					});
					if (matchingSibling) {
						targetPlan = matchingSibling;
					}
				}
				approvedPlanId = targetPlan.id;

				const anchorRawTier = (planToLock.alternativeTier ?? "").trim().toLowerCase();
				const anchorTier =
					anchorRawTier === "economy" || anchorRawTier === "premium"
						? anchorRawTier
						: "optimum";
				const baseNetKopecks = requireSafeKopecksNumber(
					budget.netTotalKopecks,
					"portal_budget_tokens.net_total_kopecks",
				);
				const baseDiscountKopecks = requireSafeKopecksNumber(
					budget.discountKopecks,
					"portal_budget_tokens.discount_kopecks",
				);

				let overrideTotalKopecks: number | undefined;
				let overrideTotalRub: string | number | undefined;
				if (normalizedSelectedTier && targetPlan.id === planToLock.id && normalizedSelectedTier !== anchorTier) {
					const derived = buildDerived3TierSummary(
						baseNetKopecks,
						baseDiscountKopecks,
						anchorTier,
					);
					const chosenSummary = derived.tiersSummary.find(
						(t) => t.tierId === normalizedSelectedTier,
					);
					if (chosenSummary) {
						overrideTotalKopecks = chosenSummary.netTotalKopecks;
						overrideTotalRub = kopecksToNumericString(chosenSummary.netTotalKopecks);
					}
				}

				const [updatedPlan] = await tx
					.update(treatmentPlans)
					.set({
						status: "Approved",
						...(normalizedSelectedTier ? { alternativeTier: normalizedSelectedTier } : {}),
						patientSignature: parsedSignData.signaturePng,
						approvedAt: signedAt,
						updatedAt: signedAt,
					})
					.where(
						and(
							eq(treatmentPlans.id, targetPlan.id),
							eq(treatmentPlans.organizationId, budget.organizationId),
						),
					)
					.returning();

				// Синхронизируем позиции плана в книге лечения (treatment_items) в статус approved
				await tx
					.update(treatmentItems)
					.set({
						status: "approved",
						treatmentPlanId: targetPlan.id,
					})
					.where(
						and(
							eq(treatmentItems.organizationId, budget.organizationId),
							eq(treatmentItems.patientId, budget.patientId),
							eq(treatmentItems.status, "proposed"),
							or(
								eq(treatmentItems.treatmentPlanId, targetPlan.id),
								sql`${treatmentItems.treatmentPlanItemId} IN (SELECT id FROM treatment_plan_items_new WHERE plan_id = ${targetPlan.id} AND organization_id = ${budget.organizationId})`,
							),
						),
					);

				// Аннулируем позиции отвергнутых альтернативных тарифов в той же группе планов
				await cancelRejectedPlanTierLedgerItems(tx, {
					organizationId: budget.organizationId,
					patientId: budget.patientId,
					approvedPlanId: targetPlan.id,
					planGroupId: targetPlan.planGroupId,
				});

				// Создаем реальный счет/наряд в кассе в целочисленных копейках
				const resolvedPlanTotalKopecks =
					overrideTotalKopecks !== undefined
						? BigInt(overrideTotalKopecks)
						: updatedPlan?.totalPriceKopecks != null
							? BigInt(updatedPlan.totalPriceKopecks)
							: BigInt(baseNetKopecks);
				const resolvedPlanDiscountKopecks =
					updatedPlan?.planDiscountKopecks != null
						? BigInt(updatedPlan.planDiscountKopecks)
						: 0n;
				const resolvedPlanTotalKopecksSafe = requireSafeKopecksNumber(
					resolvedPlanTotalKopecks,
					"treatment_plans.total_price_kopecks",
				);
				const resolvedPlanDiscountKopecksSafe = requireSafeKopecksNumber(
					resolvedPlanDiscountKopecks,
					"treatment_plans.plan_discount_kopecks",
				);
				await createInvoiceForApprovedPlan(tx, {
					organizationId: budget.organizationId,
					patientId: budget.patientId,
					planId: targetPlan.id,
					planName: updatedPlan?.name || targetPlan.name || "План лечения (подписан пациентом)",
					totalPriceKopecks: resolvedPlanTotalKopecks,
					planDiscountKopecks: resolvedPlanDiscountKopecks,
					planTotalPriceRub:
						overrideTotalRub ??
						kopecksToRubles(resolvedPlanTotalKopecksSafe),
					discountMode: updatedPlan?.discountMode ?? "plan_fixed",
					planDiscountPercent: updatedPlan?.planDiscountPercent ? Number(updatedPlan.planDiscountPercent) : 0,
					planDiscountRub: kopecksToRubles(resolvedPlanDiscountKopecksSafe),
				});

				// Журнал аудита пишется строго внутри единой ACID-транзакции tx
				await tx.insert(auditEvents).values({
					organizationId: budget.organizationId,
					actorUserId: null,
					entityType: "treatment_plan",
					entityId: targetPlan.id,
					action: "BUDGET_SIGNED_REMOTE",
					reason: `Дистанционное согласование сметы пациентом ${signer}${normalizedSelectedTier ? ` (тариф: ${normalizedSelectedTier})` : ""} (IP hash: ${clientIpHash.slice(0, 8)}...)${trustLevel === "anonymous_consent" ? " — анонимное согласие (клик по ссылке, без верификации личности; НЕ ПЭП)" : ""}`,
				});
			} else {
				log.warn({ planId: budget.planId }, "План лечения для утверждения не найден в организации");
			}
		} else {
			await tx.insert(auditEvents).values({
				organizationId: budget.organizationId,
				actorUserId: null,
				entityType: "treatment_plan",
				entityId: budget.token,
				action: "BUDGET_SIGNED_REMOTE",
				reason: `Дистанционное согласование сметы пациентом ${signer} (IP hash: ${clientIpHash.slice(0, 8)}...)${trustLevel === "anonymous_consent" ? " — анонимное согласие (клик по ссылке, без верификации личности; НЕ ПЭП)" : ""}`,
			});
		}

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(budget.organizationId, {
				type: "TREATMENT_PLAN_BUDGET_SIGNED",
				payload: {
					token: budget.token,
					planId: approvedPlanId,
					patientId: budget.patientId,
					selectedTierId: normalizedSelectedTier ?? null,
					signedAt: signedAt.toISOString(),
					signerName: signer,
					documentHash,
					trustLevel,
					legalSignatureClass,
				},
			});
		});

		return {
			signedAt,
			signerName: signer,
			documentHash,
			trustLevel,
			legalSignatureClass,
			replayed: false,
		};
	});

	return txOutcome;
}

// F41 (R21 P2): реэкспорт для обратной совместимости — константа живёт в чистом модуле.
export { BUDGET_LINK_DEFAULT_TTL_MS } from "./budgetLinkLifecycle.js";

/**
 * Генерация безопасного токена сметы для дистанционного согласования пациентом
 */
export async function generateBudgetPortalToken(
	options: GenerateBudgetPortalTokenOptions,
): Promise<{ token: string; shareUrl: string; expiresAt: string | null }> {
	const token = options.customToken || `pbt_${randomUUID().replace(/-/g, "")}`;

	// F41 (R21 P2): ссылка без срока больше не создаётся — дефолтный TTL 14 дней.
	const parsedValidUntil = options.validUntil ? new Date(options.validUntil) : null;
	if (parsedValidUntil && Number.isNaN(parsedValidUntil.getTime())) {
		throw new RangeError("Некорректная дата окончания срока действия ссылки сметы.");
	}
	const resolvedValidUntil =
		parsedValidUntil ?? new Date(Date.now() + BUDGET_LINK_DEFAULT_TTL_MS);

	const runRead = <T>(fn: (executor: TenantDb) => Promise<T>): Promise<T> =>
		options.tx ? fn(options.tx) : withTenantReadCtx(options.organizationId, fn);
	const runWrite = <T>(fn: (executor: TenantDb) => Promise<T>): Promise<T> =>
		options.tx ? fn(options.tx) : withTenantWriteCtx(options.organizationId, fn);

	let clinicName = options.clinicName;
	let clinicPhone = options.clinicPhone;
	let clinicAddress = options.clinicAddress;
	let doctorName = options.doctorName;
	let patientFirstName = options.patientFirstName;
	let patientPhone = options.patientPhone;
	let patientBirthDate = options.patientBirthDate;
	let currency = options.currency?.trim().toUpperCase() || "";

	let loadedItems: PortalBudgetItem[] = [];
	let totalKopBig = BigInt(rublesToKopecks(options.totalPriceRub ?? 0));
	let discKopBig = BigInt(rublesToKopecks(options.discountRub ?? 0));
	if (options.totalPriceKopecks !== undefined) {
		const rawTotalKop = BigInt(options.totalPriceKopecks);
		if (rawTotalKop < 0n) {
			throw new RangeError("Сумма сметы не может быть отрицательной.");
		}
		totalKopBig = rawTotalKop;
	}
	if (totalKopBig < 0n || discKopBig < 0n) {
		throw new RangeError("Сумма и скидка сметы не могут быть отрицательными.");
	}
	let loadedItemsTotalKopBig: bigint | null = null;
	let loadedItemsDiscKopBig: bigint | null = null;

	// 1. Если указан planId или не передана валюта, загружаем данные в переданной TX (0 вложенных TX)
	const targetPlanId = options.planId;
	if (targetPlanId) {
		try {
			await runRead(async (tx) => {
				const [planRow] = await tx
					.select({
						id: treatmentPlans.id,
						name: treatmentPlans.name,
						status: treatmentPlans.status,
						totalPrice: treatmentPlans.totalPrice,
						totalPriceKopecks: treatmentPlans.totalPriceKopecks,
						planDiscountKopecks: treatmentPlans.planDiscountKopecks,
						doctorId: treatmentPlans.doctorId,
						patientId: treatmentPlans.patientId,
						organizationId: treatmentPlans.organizationId,
					})
					.from(treatmentPlans)
					.where(
						and(
							eq(treatmentPlans.id, targetPlanId),
							eq(treatmentPlans.organizationId, options.organizationId),
							eq(treatmentPlans.patientId, options.patientId),
						),
					)
					.limit(1);

				if (planRow) {
					const resolved = resolvePlanNetKopecks({
						totalPriceKopecks: planRow.totalPriceKopecks,
						totalPrice: planRow.totalPrice,
						planDiscountKopecks: planRow.planDiscountKopecks,
					});
					const rowGrossKop = BigInt(resolved.netKopecks) + BigInt(resolved.discountKopecks);
					totalKopBig = rowGrossKop;
					discKopBig = BigInt(resolved.discountKopecks);

					// Загрузка пациента с изоляцией тенанта
					const [patientRow] = await tx
						.select({
							id: patients.id,
							fullName: patients.fullName,
							phone: patients.phone,
							birthDate: patients.birthDate,
						})
						.from(patients)
						.where(
							and(
								eq(patients.id, planRow.patientId),
								eq(patients.organizationId, options.organizationId),
							),
						)
						.limit(1);

					if (patientRow) {
						if (!patientPhone) patientPhone = patientRow.phone;
						if (!patientBirthDate) patientBirthDate = patientRow.birthDate;
						if (!patientFirstName) {
							patientFirstName =
								patientRow.fullName.split(" ")[1] ||
								patientRow.fullName.split(" ")[0] ||
								"";
						}
					}

					// Загрузка реквизитов организации и валюты клиники
					const [orgRow] = await tx
						.select({
							id: organizations.id,
							name: organizations.name,
							legalAddress: organizations.legalAddress,
							currencyCode: organizations.currencyCode,
						})
						.from(organizations)
						.where(eq(organizations.id, options.organizationId))
						.limit(1);

					if (orgRow) {
						if (!clinicName) clinicName = orgRow.name;
						if (!clinicAddress) clinicAddress = orgRow.legalAddress ?? undefined;
						if (!currency && orgRow.currencyCode?.trim()) {
							currency = orgRow.currencyCode.trim().toUpperCase();
						}
					}

					// Загрузка врача
					if (planRow.doctorId) {
						const [docRow] = await tx
							.select({ id: users.id, fullName: users.fullName })
							.from(users)
							.where(
								and(
									eq(users.id, planRow.doctorId),
									eq(users.organizationId, options.organizationId),
								),
							)
							.limit(1);
						if (docRow && !doctorName) {
							doctorName = docRow.fullName;
						}
					}

					// Загрузка позиций плана лечения из treatment_plan_items_new
					if (!options.items || options.items.length === 0) {
						const itemsRows = await tx
							.select()
							.from(treatmentPlanItemsNew)
							.where(
								and(
									eq(treatmentPlanItemsNew.planId, targetPlanId),
									eq(treatmentPlanItemsNew.organizationId, options.organizationId),
								),
							);

						if (itemsRows && itemsRows.length > 0) {
							let accTotal = 0n;
							let accDisc = 0n;
							loadedItems = itemsRows.map((it, idx) => {
								const rawQty = it.quantity == null ? 1 : Number(it.quantity);
								if (!Number.isFinite(rawQty) || rawQty <= 0) {
									throw new RangeError("Количество позиции сметы должно быть положительным числом.");
								}
								const qty = Math.round(rawQty);
								const fallbackPriceKop = safeParseKopecks(it.price) ?? 0;
								const priceKopBig =
									it.priceKopecks != null &&
									(BigInt(it.priceKopecks) !== 0n || fallbackPriceKop === 0)
										? BigInt(it.priceKopecks)
										: BigInt(fallbackPriceKop);
								const discItemKopBig =
									it.discountKopecks != null ? BigInt(it.discountKopecks) : 0n;
								if (priceKopBig < 0n || discItemKopBig < 0n) {
									throw new RangeError("Цена и скидка позиции плана не могут быть отрицательными.");
								}
								const grossItemKopBig = BigInt(qty) * priceKopBig;
								const totalItemKopBig =
									grossItemKopBig > discItemKopBig ? grossItemKopBig - discItemKopBig : 0n;
								accTotal += grossItemKopBig;
								accDisc += discItemKopBig > grossItemKopBig ? grossItemKopBig : discItemKopBig;
								return {
									id: it.id || `item-${idx + 1}`,
									title: it.name || "Стоматологическая услуга",
									toothNumber: it.toothNumber ? Number(it.toothNumber) : null,
									quantity: qty,
									priceRub: kopecksToRubles(
										requireSafeKopecksNumber(
											priceKopBig,
											"treatment_plan_items_new.price_kopecks",
										),
									),
									discountRub: kopecksToRubles(
										requireSafeKopecksNumber(
											discItemKopBig,
											"treatment_plan_items_new.discount_kopecks",
										),
									),
									totalRub: kopecksToRubles(
										requireSafeKopecksNumber(
											totalItemKopBig,
											"treatment_plan_items_new.line_total_kopecks",
										),
									),
								};
							});
							loadedItemsTotalKopBig = accTotal;
							loadedItemsDiscKopBig = accDisc;
						}
					}
				}
			});
		} catch (err: unknown) {
			budgetLogger.error(
				{ err: safeLogError(err), planId: targetPlanId, organizationId: options.organizationId },
				"[budgetSigningService] Failed to load treatment plan details from database; refusing unverified fallback amount",
			);
			throw err;
		}
	}

	// 2. Если позиции переданы явно — нормализуем с точностью до копейки (без float round-trip)
	if (options.items && options.items.length > 0) {
		let accTotal = 0n;
		let accDisc = 0n;
		loadedItems = options.items.map((it, idx) => {
			const rawQty = it.quantity === undefined ? 1 : it.quantity;
			if (!Number.isFinite(rawQty) || !Number.isInteger(rawQty) || rawQty <= 0) {
				throw new RangeError("Количество позиции сметы должно быть положительным целым числом.");
			}
			if (!Number.isFinite(it.priceRub) || it.priceRub < 0) {
				throw new RangeError("Цена позиции сметы не может быть отрицательной.");
			}
			const rawDiscRub = it.discountRub ?? 0;
			if (!Number.isFinite(rawDiscRub) || rawDiscRub < 0) {
				throw new RangeError("Скидка позиции сметы не может быть отрицательной.");
			}
			const priceKopBig = BigInt(rublesToKopecks(it.priceRub));
			const discItemKopBig = BigInt(rublesToKopecks(rawDiscRub));
			const grossItemKopBig = BigInt(rawQty) * priceKopBig;
			const cappedDiscKopBig = discItemKopBig > grossItemKopBig ? grossItemKopBig : discItemKopBig;
			const totalItemKopBig = grossItemKopBig - cappedDiscKopBig;
			accTotal += grossItemKopBig;
			accDisc += cappedDiscKopBig;
			return {
				id: it.id || `item-${idx + 1}`,
				title: it.title,
				toothNumber: it.toothNumber ?? null,
				quantity: rawQty,
				priceRub: kopecksToRubles(
					requireSafeKopecksNumber(priceKopBig, "budget_item.price_kopecks"),
				),
				discountRub: kopecksToRubles(
					requireSafeKopecksNumber(discItemKopBig, "budget_item.discount_kopecks"),
				),
				totalRub: kopecksToRubles(
					requireSafeKopecksNumber(totalItemKopBig, "budget_item.line_total_kopecks"),
				),
			};
		});
		loadedItemsTotalKopBig = accTotal;
		loadedItemsDiscKopBig = accDisc;
	}

	if (loadedItemsTotalKopBig !== null && loadedItemsDiscKopBig !== null) {
		totalKopBig = loadedItemsTotalKopBig;
		discKopBig = loadedItemsDiscKopBig;
	}

	const resolvedMethod =
		options.authMethod || resolveAuthMethod({ phone: patientPhone, birthDate: patientBirthDate });
	const netTotalKopBig = totalKopBig > discKopBig ? totalKopBig - discKopBig : 0n;

	if (!currency) {
		await runRead(async (tx) => {
			const [orgRow] = await tx
				.select({ currencyCode: organizations.currencyCode })
				.from(organizations)
				.where(eq(organizations.id, options.organizationId))
				.limit(1);
			if (orgRow?.currencyCode?.trim()) {
				currency = orgRow.currencyCode.trim().toUpperCase();
			}
		});
	}
	const resolvedCurrency = currency || "RUB";

	await runWrite(async (tx) => {
		await tx
			.insert(portalBudgetTokens)
			.values({
				token,
				planId: options.planId || null,
				organizationId: options.organizationId,
				patientId: options.patientId,
				doctorId: options.doctorId || null,
				status: "sent",
				clinicName: clinicName?.trim() || "",
				clinicPhone: clinicPhone?.trim() || null,
				clinicAddress: clinicAddress?.trim() || null,
				doctorName: doctorName?.trim() || "",
				patientFirstName: patientFirstName || "",
				patientPhone: patientPhone || null,
				patientBirthDate: patientBirthDate || null,
				authMethod: resolvedMethod,
				items: loadedItems,
				totalPriceKopecks: totalKopBig,
				discountKopecks: discKopBig,
				netTotalKopecks: netTotalKopBig,
				currency: resolvedCurrency,
				failedAttempts: 0,
				totalFailures: 0,
				isLocked: false,
				validUntil: resolvedValidUntil,
			})
			.onConflictDoUpdate({
				target: portalBudgetTokens.token,
				set: {
					status: "sent",
					items: loadedItems,
					totalPriceKopecks: totalKopBig,
					discountKopecks: discKopBig,
					netTotalKopecks: netTotalKopBig,
					currency: resolvedCurrency,
					validUntil: resolvedValidUntil,
					updatedAt: new Date(),
				},
			});
	});

	return {
		token,
		shareUrl: `/portal/budget/${token}`,
		expiresAt: resolvedValidUntil.toISOString(),
	};
}

export const PortalBudgetService = {
	generateBudgetPortalToken,
};
