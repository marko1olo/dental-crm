import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, or, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import {
	extractWallTimePartsInTimeZone,
	formatDateKeyInTimeZone,
	kopecksToNumericString,
	kopecksToRubles,
	resolveValidIanaTimeZone,
	rublesToKopecks,
} from "@dental/shared";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";
import type { TenantDb } from "../../db/client.js";
import { onTenantTxCommit, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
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
import { wsBroker } from "../websocketBroker.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import type { SignBody } from "./budgetSchemas.js";
import { buildDerived3TierSummary } from "./budgetTiersSummary.js";

const budgetLogger = createApiLogger("budgetSigningService");

/**
 * Нормализация имени подписанта для мягкой сверки с ФИО: регистр, ё/е,
 * пробелы и дефисы не должны давать ложного несовпадения.
 */
function normalizeSignerName(name: string): string {
	return name
		.trim()
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/[\s\u00A0-]+/g, " ");
}

export interface CompleteBudgetSigningInput {
	budget: typeof portalBudgetTokens.$inferSelect;
	parsedSignData: SignBody;
	clientIp: string;
	clientIpHash: string;
	userAgent: string;
	log: FastifyBaseLogger;
	idempotencyKey?: string | undefined;
}

export interface CompleteBudgetSigningResult {
	signedAt: Date;
	signerName: string;
	documentHash: string;
	replayed?: boolean | undefined;
}

/**
 * Уровень доверия дистанционной подписи сметы. Downstream (гарантия, споры,
 * претензии) обязан различать подпись верифицированного пациента и клик по
 * ссылке без какой-либо проверки личности: «анонимное согласие» — НЕ простая
 * электронная подпись (ПЭП) и не может ею называться.
 */
export type BudgetSignatureTrustLevel = "verified" | "anonymous_consent";

export class BudgetExpiredError extends Error {
	readonly code = "BudgetExpired";
	readonly validUntilLabel: string;
	readonly attemptedAtLabel: string;

	constructor(validUntilLabel: string, attemptedAtLabel: string) {
		super(
			`Срок действия сметы истёк ${validUntilLabel}. Подписание недоступно — запросите у клиники актуальную смету. (попытка подписания: ${attemptedAtLabel})`,
		);
		this.name = "BudgetExpiredError";
		this.validUntilLabel = validUntilLabel;
		this.attemptedAtLabel = attemptedAtLabel;
	}
}

/**
 * Гейт срока годности сметы — СЕРВЕРНОЕ бизнес-правило, не клиентское.
 *
 * Сравнение идёт по КАЛЕНДАРНОМУ ДНЮ в поясе клиники (единственный источник
 * пояса — clinicTimeZone; fallback — дефолт колонки clinics.timezone), а не по
 * сырым UTC-мгновениям: смета, выпущенная до полуночи, легитимно подписывается
 * в последний день срока независимо от пояса сервера. Подпись принимается,
 * если день подписи ≤ день validUntil; позже — честный отказ с датой истечения:
 * «задним числом узаконить» смету, которую пациент мог уже не видеть актуальной,
 * нельзя.
 */
export async function assertBudgetNotExpiredInTx(
	budget: {
		readonly organizationId: string;
		readonly validUntil?: Date | null | undefined;
	},
	now: Date,
	executor?: TenantDb,
): Promise<void> {
	if (!budget.validUntil) return;
	const tz = resolveValidIanaTimeZone(
		await clinicTimeZone(budget.organizationId, executor),
	);
	const validDay = formatDateKeyInTimeZone(budget.validUntil, tz);
	const todayDay = formatDateKeyInTimeZone(now, tz);
	if (todayDay > validDay) {
		// Человекочитаемые даты в сообщении отказа — в поясе клиники.
		const validWall = extractWallTimePartsInTimeZone(budget.validUntil, tz);
		const attemptWall = extractWallTimePartsInTimeZone(now, tz);
		const validLabel = validWall
			? validWall.dateKey.split("-").reverse().join(".")
			: budget.validUntil.toISOString();
		const attemptLabel = attemptWall
			? `${attemptWall.dateKey.split("-").reverse().join(".")} ${attemptWall.hm}`
			: now.toISOString();
		throw new BudgetExpiredError(validLabel, attemptLabel);
	}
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
	const signer = (parsedSignData.signerName || budget.patientFirstName || "Пациент").trim();

	// Уровень доверия подписи: клик по ссылке без верификации личности —
	// «анонимное согласие», а не ПЭП. Downstream (гарантия, споры) обязан
	// различать подпись на устройстве пациента и клик по ссылке.
	const trustLevel: BudgetSignatureTrustLevel =
		budget.authMethod === "none" ? "anonymous_consent" : "verified";

	// Мягкая сверка signerName с ФИО пациента при известном пациенте: анонимный
	// флоу легитимен и НЕ блокируется, но несовпадение свободного текста клиента
	// с ФИО фиксируется в подписи — улика для downstream-разбирательств.
	const signerNameMismatch =
		trustLevel === "anonymous_consent" &&
		parsedSignData.signerName != null &&
		normalizeSignerName(parsedSignData.signerName) !==
			normalizeSignerName(budget.patientFirstName ?? "");

	const primaryNetKopecks = Number(budget.netTotalKopecks ?? 0);
	const docData = JSON.stringify({
		token: budget.token,
		planId: budget.planId,
		totalPriceKopecks: primaryNetKopecks,
		totalPriceRub: kopecksToRubles(primaryNetKopecks),
		signer,
		signedAtIso: signedAt.toISOString(),
		ipHash: clientIpHash,
	});
	const documentHash = createHash("sha256").update(docData).digest("hex");

	const signatureRecord = {
		signaturePng: parsedSignData.signaturePng,
		signatureSvg: parsedSignData.signatureSvg,
		signedByName: signer,
		relationshipToPatient: parsedSignData.relationship || "patient",
		selectedTierId: parsedSignData.selectedTierId === "standard" ? "optimum" : parsedSignData.selectedTierId,
		ipAddress: clientIp,
		ipHash: clientIpHash,
		userAgent,
		signedAtIso: signedAt.toISOString(),
		documentHash,
		// Честная маркировка уровня доверия в результирующем документе:
		// «анонимное согласие» — НЕ ПЭП (63-ФЗ), верифицированные пути — verified.
		trustLevel,
		legalSignatureClass:
			trustLevel === "anonymous_consent" ? "anonymous_click_consent" : "pep_63fz_portal",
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
				replayed: true,
			};
		}

		// Гейт срока годности — серверное бизнес-правило, решённое внутри
		// FOR UPDATE-транзакции ДО любой записи статуса. Протухшая смета не
		// подписывается: отказ с датой истечения, а не тихое принятие.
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
			.where(eq(portalBudgetTokens.token, budget.token));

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
				const baseNetKopecks = Number(budget.netTotalKopecks ?? 0);
				const baseDiscountKopecks = Number(budget.discountKopecks ?? 0);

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
				await createInvoiceForApprovedPlan(tx, {
					organizationId: budget.organizationId,
					patientId: budget.patientId,
					planId: targetPlan.id,
					planName: updatedPlan?.name || targetPlan.name || "План лечения (подписан пациентом)",
					totalPriceKopecks: resolvedPlanTotalKopecks,
					planDiscountKopecks: resolvedPlanDiscountKopecks,
					planTotalPriceRub:
						overrideTotalRub ??
						kopecksToRubles(resolvedPlanTotalKopecks),
					discountMode: updatedPlan?.discountMode ?? "plan_fixed",
					planDiscountPercent: updatedPlan?.planDiscountPercent ? Number(updatedPlan.planDiscountPercent) : 0,
					planDiscountRub: kopecksToRubles(resolvedPlanDiscountKopecks),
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
				},
			});
		});

		return {
			signedAt,
			signerName: signer,
			documentHash,
			replayed: false,
		};
	});

	return txOutcome;
}

/**
 * Генерация безопасного токена сметы для дистанционного согласования пациентом
 */
export async function generateBudgetPortalToken(
	options: GenerateBudgetPortalTokenOptions,
): Promise<{ token: string; shareUrl: string; expiresAt: string | null }> {
	const token = options.customToken || `pbt_${randomUUID().replace(/-/g, "")}`;

	let clinicName = options.clinicName;
	let clinicPhone = options.clinicPhone;
	let clinicAddress = options.clinicAddress;
	let doctorName = options.doctorName;
	let patientFirstName = options.patientFirstName;
	let patientPhone = options.patientPhone;
	let patientBirthDate = options.patientBirthDate;

	let loadedItems: PortalBudgetItem[] = [];
	let computedTotal = options.totalPriceRub ?? 0;
	let computedDiscount = options.discountRub ?? 0;

	// 1. Если указан planId, загружаем параметры плана и пациента из БД при необходимости
	const targetPlanId = options.planId;
	if (targetPlanId) {
		try {
			await withTenantReadCtx(options.organizationId, async (tx) => {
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
					const rowTotalKop =
						planRow.totalPriceKopecks != null &&
						(Number(planRow.totalPriceKopecks) !== 0 || Number(planRow.totalPrice ?? 0) === 0)
							? Number(planRow.totalPriceKopecks)
							: rublesToKopecks(Number(planRow.totalPrice ?? 0) || 0);
					if (rowTotalKop > 0) {
						computedTotal = kopecksToRubles(rowTotalKop);
					}
					const rowDiscountKop =
						planRow.planDiscountKopecks != null ? Number(planRow.planDiscountKopecks) : 0;
					if (rowDiscountKop > 0) {
						computedDiscount = kopecksToRubles(rowDiscountKop);
					}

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
								"Пациент";
						}
					}

					// Загрузка реквизитов организации
					const [orgRow] = await tx
						.select({
							id: organizations.id,
							name: organizations.name,
							legalAddress: organizations.legalAddress,
						})
						.from(organizations)
						.where(eq(organizations.id, options.organizationId))
						.limit(1);

					if (orgRow) {
						if (!clinicName) clinicName = orgRow.name;
						if (!clinicAddress) clinicAddress = orgRow.legalAddress ?? undefined;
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
							loadedItems = itemsRows.map((it, idx) => {
								const qty = it.quantity || 1;
								const priceKop = it.priceKopecks
									? Number(it.priceKopecks)
									: rublesToKopecks(Number(it.price) || 0);
								const discKop = it.discountKopecks ? Number(it.discountKopecks) : 0;
								const totalKop = Math.max(0, qty * priceKop - discKop);
								return {
									id: it.id || `item-${idx + 1}`,
									title: it.name || "Стоматологическая услуга",
									toothNumber: it.toothNumber ? Number(it.toothNumber) : null,
									quantity: qty,
									priceRub: kopecksToRubles(priceKop),
									discountRub: kopecksToRubles(discKop),
									totalRub: kopecksToRubles(totalKop),
								};
							});
						}
					}
				}
			});
		} catch (err: unknown) {
			budgetLogger.warn(
				{ err: safeLogError(err), planId: targetPlanId, organizationId: options.organizationId },
				"[budgetSigningService] Fallback to caller options while loading treatment plan details",
			);
		}
	}

	// 2. Если позиции переданы явно — нормализуем с точностью до копейки
	if (options.items && options.items.length > 0) {
		loadedItems = options.items.map((it, idx) => {
			const qty = it.quantity || 1;
			const priceKop = rublesToKopecks(it.priceRub);
			const discKop = rublesToKopecks(it.discountRub || 0);
			const totalKop = Math.max(0, qty * priceKop - discKop);
			return {
				id: it.id || `item-${idx + 1}`,
				title: it.title,
				toothNumber: it.toothNumber ?? null,
				quantity: qty,
				priceRub: kopecksToRubles(priceKop),
				discountRub: kopecksToRubles(discKop),
				totalRub: kopecksToRubles(totalKop),
			};
		});
	}

	if (loadedItems.length > 0) {
		const totalKop = loadedItems.reduce(
			(acc, it) => acc + it.quantity * rublesToKopecks(it.priceRub),
			0,
		);
		const discKop = loadedItems.reduce((acc, it) => acc + rublesToKopecks(it.discountRub), 0);
		computedTotal = kopecksToRubles(totalKop);
		computedDiscount = kopecksToRubles(discKop);
	}

	const resolvedMethod =
		options.authMethod || resolveAuthMethod({ phone: patientPhone, birthDate: patientBirthDate });
	const netTotalKop = Math.max(
		0,
		rublesToKopecks(computedTotal) - rublesToKopecks(computedDiscount),
	);
	const netTotal = kopecksToRubles(netTotalKop);

	await withTenantWriteCtx(options.organizationId, async (tx) => {
		await tx
			.insert(portalBudgetTokens)
			.values({
				token,
				planId: options.planId || null,
				organizationId: options.organizationId,
				patientId: options.patientId,
				doctorId: options.doctorId || null,
				status: "sent",
				clinicName: clinicName || "Стоматологическая клиника ДЕНТЕ",
				clinicPhone: clinicPhone || "+7 (495) 100-20-30",
				clinicAddress: clinicAddress || "г. Москва",
				doctorName: doctorName || "Врач-стоматолог",
				patientFirstName: patientFirstName || "Пациент",
				patientPhone: patientPhone || null,
				patientBirthDate: patientBirthDate || null,
				authMethod: resolvedMethod,
				items: loadedItems,
				totalPriceKopecks: BigInt(rublesToKopecks(computedTotal)),
				discountKopecks: BigInt(rublesToKopecks(computedDiscount)),
				netTotalKopecks: BigInt(netTotalKop),
				currency: "RUB",
				failedAttempts: 0,
				totalFailures: 0,
				isLocked: false,
				validUntil: options.validUntil ? new Date(options.validUntil) : null,
			})
			.onConflictDoUpdate({
				target: portalBudgetTokens.token,
				set: {
					status: "sent",
					items: loadedItems,
					totalPriceKopecks: BigInt(rublesToKopecks(computedTotal)),
					discountKopecks: BigInt(rublesToKopecks(computedDiscount)),
					netTotalKopecks: BigInt(netTotalKop),
					updatedAt: new Date(),
				},
			});
	});

	return {
		token,
		shareUrl: `/portal/budget/${token}`,
		expiresAt: options.validUntil || null,
	};
}

export const PortalBudgetService = {
	generateBudgetPortalToken,
};
