/**
 * DENTE Dental CRM — Канонический каталог лояльности, семейного баланса и сертификатов
 * Консолидированный каталог и расчетный движок (Мандаты 8b 280–350 строк, 8e, 8n, 8wy)
 * Целочисленный расчет в копейках, RFC 4180 UTF-8 BOM, zero-mocks, deterministic.
 */

import {
	escapeCsvCell,
	generateLuhn16Certificate,
	validateLuhn16Certificate,
	generateLuhn16Certificate as generateGiftCertificateSerial,
	validateLuhn16Certificate as validateGiftCertificateSerial,
	formatKopecksHumanRu,
	kopecksToRubles,
	rublesToKopecks,
	kopecksToNumericString,
	calculatePercentDiscountKopecks,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	getClinicTodayYmd,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";

export {
	generateLuhn16Certificate,
	validateLuhn16Certificate,
	generateGiftCertificateSerial,
	validateGiftCertificateSerial,
	formatKopecksHumanRu,
	kopecksToRubles,
	rublesToKopecks,
	kopecksToNumericString,
};

export type LoyaltyTierId = "basic" | "silver" | "gold" | "platinum" | "family" | "standard";

export interface LoyaltyTierDefinition {
	readonly id: LoyaltyTierId; readonly nameRu: string; readonly badgeLabelRu: string; readonly cashbackPercent: number; readonly maxInvoiceCoveragePercent: number; readonly minLifetimeSpentKop: number; readonly pointRateRub: number; readonly descriptionRu: string; readonly privilegesRu: readonly string[]; readonly accentColor: string;
}

export const DENTAL_LOYALTY_STANDARDS = {
	cashbackPercentBase: 3, cashbackPercentFamily: 5, cashbackPercentPremium: 5, maxInvoiceCoveragePercent: 30, maxStandardCoveragePercent: 30, pointRateRub: 1.0, descriptionRu: "Стоматологическая программа: кэшбэк 3–10% бонусами, оплата бонусами до 30–50% чека.",
} as const;

export const LOYALTY_TIER_PRESETS: readonly LoyaltyTierDefinition[] = [
	{
		id: "silver", nameRu: "Серебряный (Базовый)", badgeLabelRu: "Базовый 3%", cashbackPercent: 3, maxInvoiceCoveragePercent: 30, minLifetimeSpentKop: 0, pointRateRub: 1.0,
		descriptionRu: "3% кэшбэк бонусами за терапию и гигиену. Оплата бонусами до 30% счёта.",
		privilegesRu: ["3% начисление бонусов за каждый визит", "Оплата бонусами до 30% стоимости услуг", "Срок действия бонусов — 365 дней", "Уведомления о плановой гигиене"], accentColor: "var(--muted)",
	},
	{
		id: "gold", nameRu: "Золотой (Постоянный)", badgeLabelRu: "Постоянный 5%", cashbackPercent: 5, maxInvoiceCoveragePercent: 50, minLifetimeSpentKop: 15000000, pointRateRub: 1.0,
		descriptionRu: `5% кэшбэк бонусами от ${formatKopecksHumanRu(15000000)}. Оплата бонусами до 50% чека.`,
		privilegesRu: ["Повышенный кэшбэк 5% со всех услуг", "Оплата бонусами до 50% стоимости чека", "Бесплатная ежегодная 3D-диагностика", "Приоритетная запись к ведущим специалистам"], accentColor: "var(--warn-fg)",
	},
	{
		id: "platinum", nameRu: "Платиновый (VIP)", badgeLabelRu: "VIP 10%", cashbackPercent: 10, maxInvoiceCoveragePercent: 70, minLifetimeSpentKop: 40000000, pointRateRub: 1.0,
		descriptionRu: `10% кэшбэк бонусами от ${formatKopecksHumanRu(40000000)}. Списание до 70% чека и приоритетная связь с лечащим врачом.`,
		privilegesRu: ["Максимальный кэшбэк 10% на весь чек", "Оплата бонусами до 70% стоимости лечения", "Приоритетная связь с лечащим врачом", "Бесплатный радиовизиографический контроль"], accentColor: "var(--primary-text)",
	},
	{
		id: "family", nameRu: "Семейный (Единый пул)", badgeLabelRu: "Семейный 7%", cashbackPercent: 7, maxInvoiceCoveragePercent: 50, minLifetimeSpentKop: 0, pointRateRub: 1.0,
		descriptionRu: "Единый семейный баланс для родителей и детей с кэшбэком 7% со всех визитов.",
		privilegesRu: ["Единый семейный кошелёк бонусов без комиссии", "Повышенный кэшбэк 7% за визиты всей семьи", "Оплата до 50% стоимости детского и взрослого лечения", "Списание бонусов детьми и пожилыми родителями"], accentColor: "var(--ok-fg)",
	},
];

export function getTierDefinition(tierId: string): LoyaltyTierDefinition {
	const defaultTier = LOYALTY_TIER_PRESETS[0];
	if (!defaultTier) {
		throw new Error("LOYALTY_TIER_PRESETS is empty");
	}
	return LOYALTY_TIER_PRESETS.find((t) => t.id === tierId) ?? defaultTier;
}

export interface TierProgressionResult {
	readonly currentTier: LoyaltyTierDefinition; readonly nextTier: LoyaltyTierDefinition | null; readonly lifetimeSpentKop: number; readonly lifetimeSpentRub: number; readonly progressPercent: number; readonly remainingToNextTierKop: number; readonly remainingToNextTierRub: number;
}

function computeProgressPercentage(numerator: number, denominator: number): number {
	if (denominator <= 0) return 100;
	const ratio = Math.max(0, Math.min(1, numerator / denominator));
	return Math.round(ratio * 100);
}

export function calculateTierProgression(lifetimeSpentKop: number, isFamilyGroup = false): TierProgressionResult {
	if (isFamilyGroup) {
		const familyTier = getTierDefinition("family");
		const remainingKop = Math.max(0, 40000000 - lifetimeSpentKop);
		return {
			currentTier: familyTier,
			nextTier: getTierDefinition("platinum"),
			lifetimeSpentKop,
			lifetimeSpentRub: kopecksToRubles(lifetimeSpentKop),
			progressPercent: computeProgressPercentage(lifetimeSpentKop, 40000000),
			remainingToNextTierKop: remainingKop,
			remainingToNextTierRub: kopecksToRubles(remainingKop),
		};
	}
	const [silver, gold, platinum] = [getTierDefinition("silver"), getTierDefinition("gold"), getTierDefinition("platinum")];
	if (lifetimeSpentKop >= platinum.minLifetimeSpentKop) {
		return {
			currentTier: platinum,
			nextTier: null,
			lifetimeSpentKop,
			lifetimeSpentRub: kopecksToRubles(lifetimeSpentKop),
			progressPercent: 100,
			remainingToNextTierKop: 0,
			remainingToNextTierRub: 0,
		};
	}
	if (lifetimeSpentKop >= gold.minLifetimeSpentKop) {
		const span = platinum.minLifetimeSpentKop - gold.minLifetimeSpentKop;
		const progress = lifetimeSpentKop - gold.minLifetimeSpentKop;
		const remainingKop = platinum.minLifetimeSpentKop - lifetimeSpentKop;
		return {
			currentTier: gold,
			nextTier: platinum,
			lifetimeSpentKop,
			lifetimeSpentRub: kopecksToRubles(lifetimeSpentKop),
			progressPercent: computeProgressPercentage(progress, span),
			remainingToNextTierKop: remainingKop,
			remainingToNextTierRub: kopecksToRubles(remainingKop),
		};
	}
	const span = gold.minLifetimeSpentKop;
	const remainingKop = gold.minLifetimeSpentKop - lifetimeSpentKop;
	return {
		currentTier: silver,
		nextTier: gold,
		lifetimeSpentKop,
		lifetimeSpentRub: kopecksToRubles(lifetimeSpentKop),
		progressPercent: computeProgressPercentage(lifetimeSpentKop, span),
		remainingToNextTierKop: remainingKop,
		remainingToNextTierRub: kopecksToRubles(remainingKop),
	};
}

export interface CashboxFiscalSplitResult {
	readonly tag1031CashKop: number; readonly tag1081ElectronicCardKop: number; readonly tag1215AdvancePrepaymentBonusKop: number; readonly tag1043DiscountKop: number; readonly totalGrossKop: number; readonly totalNetPayableKop: number;
}
export type Fiscal54FzSplitResult = CashboxFiscalSplitResult;

export interface LoyaltyAccrualInput {
	readonly grossInvoiceKop: number; readonly discountKop?: number; readonly pointsRedeemedKop?: number; readonly certificateRedeemedKop?: number; readonly excludedFromAccrualKop?: number; readonly tierId: string; readonly customCashbackPercent?: number;
}
export interface LoyaltyAccrualResult {
	readonly grossInvoiceKop: number; readonly totalDeductionsKop: number; readonly paidOutOfPocketKop: number; readonly excludedFromAccrualKop: number; readonly eligibleBaseKop: number; readonly cashbackPercent: number; readonly accruedPointsKop: number; readonly accruedPointsRub: number; readonly tierId: string; readonly tierNameRu: string;
}

export function calculateLoyaltyAccrual(input: LoyaltyAccrualInput): LoyaltyAccrualResult {
	const discountKop = Math.max(0, input.discountKop ?? 0), pointsRedeemedKop = Math.max(0, input.pointsRedeemedKop ?? 0), certRedeemedKop = Math.max(0, input.certificateRedeemedKop ?? 0), excludedKop = Math.max(0, input.excludedFromAccrualKop ?? 0);
	const totalDeductionsKop = discountKop + pointsRedeemedKop + certRedeemedKop;
	const paidOutOfPocketKop = Math.max(0, input.grossInvoiceKop - totalDeductionsKop), eligibleBaseKop = Math.max(0, paidOutOfPocketKop - excludedKop);
	const tier = getTierDefinition(input.tierId), cashbackPercent = input.customCashbackPercent ?? tier.cashbackPercent;
	const accruedPointsKop = calculatePercentDiscountKopecks(eligibleBaseKop, cashbackPercent);
	return { grossInvoiceKop: input.grossInvoiceKop, totalDeductionsKop, paidOutOfPocketKop, excludedFromAccrualKop: excludedKop, eligibleBaseKop, cashbackPercent, accruedPointsKop, accruedPointsRub: Math.round(kopecksToRubles(accruedPointsKop)), tierId: tier.id, tierNameRu: tier.nameRu };
}

export interface LoyaltyRedemptionInput {
	readonly grossInvoiceKop: number; readonly discountKop?: number; readonly excludedFromRedemptionKop?: number; readonly availablePointsBalanceRub: number; readonly requestedPointsRub: number; readonly tierId: string; readonly isDoctorOverride?: boolean; readonly customMaxCoveragePercent?: number;
}
export interface LoyaltyRedemptionResult {
	readonly grossInvoiceKop: number; readonly discountKop: number; readonly excludedFromRedemptionKop: number; readonly redeemableBaseKop: number; readonly maxCoveragePercent: number; readonly maxAllowedRedemptionKop: number; readonly maxAllowedRedemptionRub: number; readonly requestedPointsRub: number; readonly requestedPointsKop: number; readonly actualRedeemedPointsRub: number; readonly actualRedeemedPointsKop: number; readonly remainingPointsBalanceRub: number; readonly remainingPayableKop: number; readonly remainingPayableRub: number; readonly isMaxLimitReached: boolean; readonly isDoctorOverride?: boolean | undefined; readonly isExcludedItemsPresent: boolean; readonly fiscal54FzSplit: CashboxFiscalSplitResult;
}
export type LoyaltyRedemptionCalculation = LoyaltyRedemptionResult;

export function calculateLoyaltyRedemption(input: LoyaltyRedemptionInput): LoyaltyRedemptionResult {
	const discountKop = Math.max(0, input.discountKop ?? 0), excludedKop = Math.max(0, input.excludedFromRedemptionKop ?? 0);
	const totalAfterDiscountKop = Math.max(0, input.grossInvoiceKop - discountKop), redeemableBaseKop = Math.max(0, totalAfterDiscountKop - excludedKop);
	const tier = getTierDefinition(input.tierId), maxCoveragePercent = input.isDoctorOverride ? 100 : (input.customMaxCoveragePercent ?? tier.maxInvoiceCoveragePercent);
	const maxAllowedRedemptionKop = Math.min(redeemableBaseKop, calculatePercentDiscountKopecks(redeemableBaseKop, maxCoveragePercent)), maxAllowedRedemptionRub = Math.floor(kopecksToRubles(maxAllowedRedemptionKop));
	const availablePointsKop = Math.max(0, rublesToKopecks(input.availablePointsBalanceRub)), requestedPointsKop = Math.max(0, rublesToKopecks(input.requestedPointsRub));
	const actualRedeemedPointsKop = Math.min(availablePointsKop, requestedPointsKop, maxAllowedRedemptionKop), actualRedeemedPointsRub = kopecksToRubles(actualRedeemedPointsKop);
	const remainingPointsBalanceRub = Math.max(0, input.availablePointsBalanceRub - actualRedeemedPointsRub), remainingPayableKop = Math.max(0, totalAfterDiscountKop - actualRedeemedPointsKop);
	const fiscal54FzSplit: CashboxFiscalSplitResult = { tag1031CashKop: 0, tag1081ElectronicCardKop: remainingPayableKop, tag1215AdvancePrepaymentBonusKop: actualRedeemedPointsKop, tag1043DiscountKop: discountKop, totalGrossKop: input.grossInvoiceKop, totalNetPayableKop: remainingPayableKop };
	return {
		grossInvoiceKop: input.grossInvoiceKop, discountKop, excludedFromRedemptionKop: excludedKop, redeemableBaseKop, maxCoveragePercent, maxAllowedRedemptionKop, maxAllowedRedemptionRub, requestedPointsRub: input.requestedPointsRub, requestedPointsKop, actualRedeemedPointsRub, actualRedeemedPointsKop, remainingPointsBalanceRub, remainingPayableKop, remainingPayableRub: kopecksToRubles(remainingPayableKop), isMaxLimitReached: requestedPointsKop > actualRedeemedPointsKop && actualRedeemedPointsKop === maxAllowedRedemptionKop, isDoctorOverride: input.isDoctorOverride, isExcludedItemsPresent: excludedKop > 0, fiscal54FzSplit,
	};
}

export interface FamilyMember {
	readonly patientId: string; readonly fullName: string; readonly roleRu: string; readonly individualPointsBalance: number; readonly lifetimeSpentKop: number; readonly isBonusSpendingAllowed: boolean;
}
export interface FamilyPoolBalanceResult {
	readonly familyGroupId: string; readonly familyName: string; readonly memberCount: number; readonly totalPooledPoints: number; readonly totalFamilyLifetimeSpentKop: number; readonly totalFamilyLifetimeSpentRub: number; readonly effectiveTier: LoyaltyTierDefinition; readonly members: readonly FamilyMember[];
}
export type FamilyPool = FamilyPoolBalanceResult;

export function calculateFamilyPoolBalance(familyGroupId: string, familyName: string, members: readonly FamilyMember[]): FamilyPoolBalanceResult {
	let totalPooledPoints = 0, totalFamilyLifetimeSpentKop = 0;
	for (const m of members) { totalPooledPoints += m.individualPointsBalance; totalFamilyLifetimeSpentKop += m.lifetimeSpentKop; }
	const effectiveTier = totalFamilyLifetimeSpentKop >= 40000000 ? getTierDefinition("platinum") : getTierDefinition("family");
	return { familyGroupId, familyName, memberCount: members.length, totalPooledPoints, totalFamilyLifetimeSpentKop, totalFamilyLifetimeSpentRub: kopecksToRubles(totalFamilyLifetimeSpentKop), effectiveTier, members };
}

export interface DebitFamilySharedBalanceInput {
	readonly familyGroupId: string; readonly familyName: string; readonly sponsorPatientId: string; readonly sponsorFullName: string; readonly targetPatientId: string; readonly targetPatientName: string; readonly targetRoleRu: string; readonly invoiceAmountKop: number; readonly availableFamilyPointsRub: number; readonly requestedPointsRub?: number; readonly maxCoveragePercent?: number; readonly allowFullCoverage?: boolean; readonly staffNameRu?: string; readonly timestampIso?: string; readonly clinicTimezone?: string | undefined; readonly now?: Date | undefined;
}
export interface DebitFamilySharedBalanceResult {
	readonly success: boolean; readonly familyGroupId: string; readonly sponsorPatientId: string; readonly sponsorFullName: string; readonly targetPatientId: string; readonly targetPatientName: string; readonly targetRoleRu: string; readonly invoiceAmountKop: number; readonly invoiceAmountRub: number; readonly maxAllowedRedemptionRub: number; readonly debitedPointsRub: number; readonly debitedPointsKop: number; readonly remainingFamilyBalanceRub: number; readonly remainingInvoiceDueKop: number; readonly remainingInvoiceDueRub: number; readonly isOneWalletTransferFree: true; readonly fiscal54FzSplit: CashboxFiscalSplitResult; readonly ledgerEntry: LoyaltyLedgerEntry; readonly messageRu: string; readonly errorMessageRu?: string;
}

export function debitFamilySharedBalance(input: DebitFamilySharedBalanceInput): DebitFamilySharedBalanceResult {
	const invoiceAmountKop = Math.max(0, input.invoiceAmountKop), invoiceAmountRub = kopecksToRubles(invoiceAmountKop), availablePointsRub = Math.max(0, input.availableFamilyPointsRub);
	const coveragePercent = input.allowFullCoverage ? 100 : (input.maxCoveragePercent ?? 30);
	const maxCoverageKop = calculatePercentDiscountKopecks(invoiceAmountKop, coveragePercent);
	const maxCoverageRub = Math.floor(kopecksToRubles(maxCoverageKop));
	const maxAllowedRedemptionRub = Math.min(availablePointsRub, maxCoverageRub), requestedRub = input.requestedPointsRub !== undefined ? Math.max(0, input.requestedPointsRub) : maxAllowedRedemptionRub;
	const debitedPointsRub = Math.min(requestedRub, maxAllowedRedemptionRub), debitedPointsKop = rublesToKopecks(debitedPointsRub);
	const remainingFamilyBalanceRub = Math.max(0, availablePointsRub - debitedPointsRub), remainingInvoiceDueKop = Math.max(0, invoiceAmountKop - debitedPointsKop);
	const resolvedTz = resolveClinicTimeZone(input.clinicTimezone ?? DEFAULT_CLINIC_TIMEZONE);
	const timestampIso = input.timestampIso ?? formatInClinicTz(input.now ?? new Date(), resolvedTz, "DD.MM.YYYY HH:mm");
	const fiscal54FzSplit: CashboxFiscalSplitResult = { tag1031CashKop: 0, tag1081ElectronicCardKop: remainingInvoiceDueKop, tag1215AdvancePrepaymentBonusKop: debitedPointsKop, tag1043DiscountKop: 0, totalGrossKop: invoiceAmountKop, totalNetPayableKop: remainingInvoiceDueKop };
	const ledgerEntry: LoyaltyLedgerEntry = {
		id: `fam-tx-${crypto.randomUUID().slice(0, 8)}`, timestampIso, patientId: input.targetPatientId, patientName: input.targetPatientName, medicalCardNumber: "", operationType: "redemption", operationTypeRu: "Оплата с семейного баланса", invoiceAmountKop, pointsDeltaRub: -debitedPointsRub, balanceAfterRub: remainingFamilyBalanceRub, paymentMethodRu: "Семейный баланс (1 кошелек)", ...(input.staffNameRu?.trim() ? { staffNameRu: input.staffNameRu.trim() } : {}), noteRu: `Оплата лечения за: ${input.targetPatientName} (${input.targetRoleRu}) из семейного кошелька «${input.familyName}» (Плательщик: ${input.sponsorFullName})`,
	};
	const messageRu = debitedPointsRub > 0 ? `Списано ${debitedPointsRub} бонусов с семейного баланса за пациента «${input.targetPatientName}». К доплате: ${formatKopecksHumanRu(remainingInvoiceDueKop)}` : `Семейный баланс не списан (доступно ${formatKopecksHumanRu(0)} или счет оплачен).`;
	return { success: debitedPointsRub > 0 || invoiceAmountKop === 0, familyGroupId: input.familyGroupId, sponsorPatientId: input.sponsorPatientId, sponsorFullName: input.sponsorFullName, targetPatientId: input.targetPatientId, targetPatientName: input.targetPatientName, targetRoleRu: input.targetRoleRu, invoiceAmountKop, invoiceAmountRub, maxAllowedRedemptionRub, debitedPointsRub, debitedPointsKop, remainingFamilyBalanceRub, remainingInvoiceDueKop, remainingInvoiceDueRub: kopecksToRubles(remainingInvoiceDueKop), isOneWalletTransferFree: true, fiscal54FzSplit, ledgerEntry, messageRu };
}

export interface CreditFamilySharedBalanceInput {
	readonly familyGroupId: string; readonly familyName: string; readonly payerPatientId: string; readonly payerFullName: string; readonly currentFamilyBalanceRub: number; readonly amountToAddRub: number; readonly reasonRu?: string; readonly staffNameRu?: string; readonly clinicTimezone?: string | undefined; readonly now?: Date | undefined;
}
export interface CreditFamilySharedBalanceResult {
	readonly familyGroupId: string; readonly payerPatientId: string; readonly payerFullName: string; readonly creditedPointsRub: number; readonly newFamilyBalanceRub: number; readonly ledgerEntry: LoyaltyLedgerEntry; readonly messageRu: string;
}

export function creditFamilySharedBalance(input: CreditFamilySharedBalanceInput): CreditFamilySharedBalanceResult {
	const amountToAddRub = Math.max(0, input.amountToAddRub), newFamilyBalanceRub = input.currentFamilyBalanceRub + amountToAddRub;
	const resolvedTz = resolveClinicTimeZone(input.clinicTimezone ?? DEFAULT_CLINIC_TIMEZONE);
	const timestampIso = formatInClinicTz(input.now ?? new Date(), resolvedTz, "DD.MM.YYYY HH:mm");
	const ledgerEntry: LoyaltyLedgerEntry = {
		id: `fam-cr-${crypto.randomUUID().slice(0, 8)}`, timestampIso, patientId: input.payerPatientId, patientName: input.payerFullName, medicalCardNumber: "", operationType: "accrual", operationTypeRu: "Пополнение семейного баланса", invoiceAmountKop: 0, pointsDeltaRub: amountToAddRub, balanceAfterRub: newFamilyBalanceRub, paymentMethodRu: "Пополнение семейного кошелька", ...(input.staffNameRu?.trim() ? { staffNameRu: input.staffNameRu.trim() } : {}), noteRu: input.reasonRu ?? `Пополнение общего семейного счета «${input.familyName}» плательщиком ${input.payerFullName}`,
	};
	return { familyGroupId: input.familyGroupId, payerPatientId: input.payerPatientId, payerFullName: input.payerFullName, creditedPointsRub: amountToAddRub, newFamilyBalanceRub, ledgerEntry, messageRu: `Семейный баланс «${input.familyName}» пополнен на ${formatKopecksHumanRu(rublesToKopecks(amountToAddRub))}. Доступно: ${formatKopecksHumanRu(rublesToKopecks(newFamilyBalanceRub))}` };
}

export interface GiftCertificate {
	readonly id: string; readonly serialNumber: string; readonly nominalRub?: number; readonly nominalKop?: number; readonly initialBalanceKop: number; readonly currentBalanceKop: number; readonly currentBalanceRub?: number; readonly status: "active" | "depleted" | "expired" | "cancelled"; readonly issuedAtIso: string; readonly expiresAtIso: string; readonly recipientName?: string; readonly noteRu?: string;
}
export interface GiftCertificatePreset {
	readonly id: string; readonly nominalKop: number; readonly nominalRub: number; readonly titleRu: string; readonly validityDays: number; readonly isCustomNominal: boolean; readonly badgeRu: string; readonly descriptionRu: string;
}

export const GIFT_CERTIFICATE_CATALOG: readonly GiftCertificatePreset[] = [
	{ id: "cert_3k", nominalKop: 300000, nominalRub: 3000, titleRu: `Подарочный сертификат ${formatKopecksHumanRu(300000)}`, validityDays: 365, isCustomNominal: false, badgeRu: "Стартовый подарок", descriptionRu: "Для первичного осмотра и профессиональной чистки." },
	{ id: "cert_5k", nominalKop: 500000, nominalRub: 5000, titleRu: `Подарочный сертификат ${formatKopecksHumanRu(500000)}`, validityDays: 365, isCustomNominal: false, badgeRu: "Популярный подарок", descriptionRu: "Для профессиональной гигиены или отбеливания." },
	{ id: "cert_10k", nominalKop: 1000000, nominalRub: 10000, titleRu: `Подарочный сертификат ${formatKopecksHumanRu(1000000)}`, validityDays: 365, isCustomNominal: false, badgeRu: "Терапия и эстетика", descriptionRu: "Терапевтическое лечение кариеса и реставрация." },
	{ id: "cert_25k", nominalKop: 2500000, nominalRub: 25000, titleRu: `Подарочный сертификат ${formatKopecksHumanRu(2500000)}`, validityDays: 365, isCustomNominal: false, badgeRu: "Премиум уход", descriptionRu: "Комплексная санация, керамические коронки или ортодонтия." },
	{ id: "cert_50k", nominalKop: 5000000, nominalRub: 50000, titleRu: `Подарочный сертификат ${formatKopecksHumanRu(5000000)}`, validityDays: 365, isCustomNominal: false, badgeRu: "VIP / Комплекс", descriptionRu: "Для дентальной имплантации и элайнеров." },
	{ id: "cert_custom", nominalKop: 0, nominalRub: 0, titleRu: "Сертификат со свободным номиналом", validityDays: 365, isCustomNominal: true, badgeRu: "Индивидуальный", descriptionRu: "Сумма сертификата указывается на кассе." },
];

export interface GiftCertificateRedemptionResult {
	readonly success: boolean; readonly certificateId: string; readonly serialNumber: string; readonly previousBalanceKop: number; readonly redeemedAmountKop: number; readonly newBalanceKop: number; readonly coveredInvoiceAmountKop: number; readonly remainingInvoiceAmountKop: number; readonly newStatus: "active" | "depleted" | "expired" | "cancelled"; readonly errorMessageRu?: string;
}

export function redeemGiftCertificate(
	certificate: GiftCertificate,
	invoiceAmountKop: number,
	currentDateIso?: string | undefined,
	clinicTimezone: string = DEFAULT_CLINIC_TIMEZONE,
	now: Date = new Date(),
): GiftCertificateRedemptionResult {
	const resolvedTz = resolveClinicTimeZone(clinicTimezone);
	const effectiveDateIso = currentDateIso ?? getClinicTodayYmd(resolvedTz, now);
	if (!validateGiftCertificateSerial(certificate.serialNumber)) return { success: false, certificateId: certificate.id, serialNumber: certificate.serialNumber, previousBalanceKop: certificate.currentBalanceKop, redeemedAmountKop: 0, newBalanceKop: certificate.currentBalanceKop, coveredInvoiceAmountKop: 0, remainingInvoiceAmountKop: invoiceAmountKop, newStatus: certificate.status, errorMessageRu: "Недействительный номер сертификата (ошибка контрольной суммы)" };
	if (certificate.status === "depleted") return { success: false, certificateId: certificate.id, serialNumber: certificate.serialNumber, previousBalanceKop: 0, redeemedAmountKop: 0, newBalanceKop: 0, coveredInvoiceAmountKop: 0, remainingInvoiceAmountKop: invoiceAmountKop, newStatus: "depleted", errorMessageRu: "Баланс сертификата полностью исчерпан" };
	if (certificate.status === "cancelled") return { success: false, certificateId: certificate.id, serialNumber: certificate.serialNumber, previousBalanceKop: certificate.currentBalanceKop, redeemedAmountKop: 0, newBalanceKop: certificate.currentBalanceKop, coveredInvoiceAmountKop: 0, remainingInvoiceAmountKop: invoiceAmountKop, newStatus: "cancelled", errorMessageRu: "Сертификат аннулирован администрацией клиники" };
	if (effectiveDateIso > certificate.expiresAtIso) return { success: false, certificateId: certificate.id, serialNumber: certificate.serialNumber, previousBalanceKop: certificate.currentBalanceKop, redeemedAmountKop: 0, newBalanceKop: certificate.currentBalanceKop, coveredInvoiceAmountKop: 0, remainingInvoiceAmountKop: invoiceAmountKop, newStatus: "expired", errorMessageRu: `Срок действия сертификата истек ${certificate.expiresAtIso}` };
	const redeemedAmountKop = Math.min(certificate.currentBalanceKop, Math.max(0, invoiceAmountKop));
	const newBalanceKop = certificate.currentBalanceKop - redeemedAmountKop;
	return { success: true, certificateId: certificate.id, serialNumber: certificate.serialNumber, previousBalanceKop: certificate.currentBalanceKop, redeemedAmountKop, newBalanceKop, coveredInvoiceAmountKop: redeemedAmountKop, remainingInvoiceAmountKop: Math.max(0, invoiceAmountKop - redeemedAmountKop), newStatus: newBalanceKop === 0 ? "depleted" : "active" };
}

export interface ReferralRewardPreset {
	readonly id: string; readonly titleRu: string; readonly referrerRewardKop: number; readonly referrerRewardRub: number; readonly referredFriendDiscountKop: number; readonly referredFriendDiscountRub: number; readonly minFriendSpendKop: number; readonly descriptionRu: string; readonly minInvoiceSpendKop?: number; readonly referrerBonusKop?: number; readonly invitedDiscountKop?: number;
}

export const REFERRAL_HYGIENE_1000_PRESET: ReferralRewardPreset = {
	id: "ref_friend_hygiene_1000", titleRu: "Приведи друга — обоим по 1000 бонусов на чистку", referrerRewardKop: 100000, referrerRewardRub: 1000, referrerBonusKop: 100000, referredFriendDiscountKop: 100000, referredFriendDiscountRub: 1000, invitedDiscountKop: 100000, minFriendSpendKop: 250000, minInvoiceSpendKop: 250000, descriptionRu: "«Приведи друга — обоим по 1000 бонусов на чистку»: начисление 1 000 бонусов рекомендателю и 1 000 бонусов приглашенному другу на комплексную гигиену полости рта.",
};
export const DEFAULT_REFERRAL_PRESET: ReferralRewardPreset = {
	id: "ref_friend_standard", titleRu: "Привёл друга / Члена семьи", referrerRewardKop: 50000, referrerRewardRub: 500, referrerBonusKop: 50000, referredFriendDiscountKop: 50000, referredFriendDiscountRub: 500, invitedDiscountKop: 50000, minFriendSpendKop: 250000, minInvoiceSpendKop: 250000, descriptionRu: `Начисление 500 бонусов пациенту за приведённого первичного друга или родственника + ${formatKopecksHumanRu(50000)} скидка другу на первый приём.`,
};
export const REFERRAL_PROGRAM_PRESETS: readonly ReferralRewardPreset[] = [
	REFERRAL_HYGIENE_1000_PRESET, DEFAULT_REFERRAL_PRESET,
	{ id: "ref_family_premium", titleRu: "Семейная рекомендация (Имплантация / Ортопедия)", referrerRewardKop: 150000, referrerRewardRub: 1500, referredFriendDiscountKop: 150000, referredFriendDiscountRub: 1500, minFriendSpendKop: 1000000, descriptionRu: "Премиальное вознаграждение 1 500 бонусов при рекомендации комплексного хирургического или ортопедического лечения." },
];

export interface PatientReferralRecord {
	readonly id: string; readonly referrerPatientId: string; readonly referrerPatientName?: string; readonly referredPatientName?: string; readonly referredPatientPhone?: string; readonly invitedPatientName?: string; readonly invitedPhone?: string; readonly createdAtIso?: string; readonly status: "invited" | "visited" | "reward_credited" | "completed"; readonly statusRu?: string; readonly isRewardCredited?: boolean; readonly rewardedAtIso?: string; readonly rewardRub?: number; readonly rewardPreset?: ReferralRewardPreset; readonly firstVisitInvoiceKop?: number;
}

export function calculateReferralReward(inputOrKop: { friendInvoicePaidKop: number; minSpendKop?: number; customRewardKop?: number } | number, presetOverride?: ReferralRewardPreset) {
	const friendInvoicePaidKop = typeof inputOrKop === "number" ? inputOrKop : inputOrKop.friendInvoicePaidKop;
	const preset = presetOverride ?? DEFAULT_REFERRAL_PRESET, minSpend = typeof inputOrKop === "object" && inputOrKop.minSpendKop !== undefined ? inputOrKop.minSpendKop : preset.minFriendSpendKop;
	const referrerRewardKop = typeof inputOrKop === "object" && inputOrKop.customRewardKop !== undefined ? inputOrKop.customRewardKop : preset.referrerRewardKop;
	const invitedDiscountKop = preset.referredFriendDiscountKop, referrerBonusRub = Math.round(kopecksToRubles(referrerRewardKop)), invitedDiscountRub = Math.round(kopecksToRubles(invitedDiscountKop));

	if (friendInvoicePaidKop < minSpend) {
		const missingSpendKop = minSpend - friendInvoicePaidKop;
		const explanationRu = `Сумма первого чека друга (${formatKopecksHumanRu(friendInvoicePaidKop)}) не достигла порога (${formatKopecksHumanRu(minSpend)}). Не хватает ${formatKopecksHumanRu(missingSpendKop)}.`;
		return { isEligible: false, rewardKop: 0, rewardRub: 0, referrerBonusKop: 0, referrerBonusRub: 0, invitedDiscountKop: 0, invitedDiscountRub: 0, missingSpendKop, explanationRu, messageRu: explanationRu };
	}
	const explanationRu = `Условия рекомендации выполнены: начислено ${formatKopecksHumanRu(referrerRewardKop)} бонусов рекомендателю и ${formatKopecksHumanRu(invitedDiscountKop)} скидки другу.`;
	return { isEligible: true, rewardKop: referrerRewardKop, rewardRub: referrerBonusRub, referrerBonusKop: referrerRewardKop, referrerBonusRub, invitedDiscountKop, invitedDiscountRub, missingSpendKop: 0, explanationRu, messageRu: explanationRu };
}

export function creditReferralBonus(
	paramsOrReferral: { readonly currentBalanceRub: number; readonly referral: PatientReferralRecord; readonly staffNameRu?: string; readonly clinicTimezone?: string | undefined; readonly now?: Date | undefined } | PatientReferralRecord,
	optionalBalanceRub?: number,
	optionalClinicTimezone?: string | undefined,
	optionalNow?: Date | undefined,
) {
	const isObjectParam = "referral" in paramsOrReferral, referral = isObjectParam ? paramsOrReferral.referral : paramsOrReferral;
	const currentBalanceRub = isObjectParam ? paramsOrReferral.currentBalanceRub : (optionalBalanceRub ?? 0);
	const bonusRub = referral.rewardRub ?? (referral.rewardPreset?.referrerRewardRub ?? 500), updatedBalanceRub = currentBalanceRub + bonusRub;
	const resolvedTz = resolveClinicTimeZone((isObjectParam ? paramsOrReferral.clinicTimezone : optionalClinicTimezone) ?? DEFAULT_CLINIC_TIMEZONE);
	const now = (isObjectParam ? paramsOrReferral.now : optionalNow) ?? new Date();
	const timestampIso = formatInClinicTz(now, resolvedTz, "DD.MM.YYYY HH:mm"), friendName = referral.referredPatientName || referral.invitedPatientName || "Приглашенный пациент";
	const updatedReferral: PatientReferralRecord = { ...referral, status: "reward_credited", statusRu: "Бонус начислен", isRewardCredited: true, rewardedAtIso: timestampIso };
	const resolvedStaffNameRu = isObjectParam ? (paramsOrReferral.staffNameRu?.trim() || "") : "";
	const ledgerEntry: LoyaltyLedgerEntry = {
		id: `ref-tx-${crypto.randomUUID().slice(0, 8)}`, timestampIso, patientId: referral.referrerPatientId, patientName: referral.referrerPatientName?.trim() || "", medicalCardNumber: "", operationType: "referral_reward", operationTypeRu: "Бонус «Привёл друга»", invoiceAmountKop: referral.firstVisitInvoiceKop ?? 0, pointsDeltaRub: bonusRub, balanceAfterRub: updatedBalanceRub, paymentMethodRu: "Реферальная программа", ...(resolvedStaffNameRu ? { staffNameRu: resolvedStaffNameRu } : {}), noteRu: `Вознаграждение за рекомендацию: ${friendName}`,
	};
	return { updatedBalanceRub, newBalanceRub: updatedBalanceRub, updatedReferral, ledgerEntry, bonusRub };
}

export interface PromoCodePreset {
	readonly code: string; readonly titleRu: string; readonly discountType: "percentage" | "fixed_rub" | "welcome_bonus_points"; readonly value: number; readonly minInvoiceAmountKop: number; readonly applicableCategories: readonly string[]; readonly excludedServiceCodes: readonly string[]; readonly descriptionRu: string; readonly validityLabelRu: string;
}

export const PROMO_CODE_PRESETS: readonly PromoCodePreset[] = [
	{ code: "HYGIENE3500", titleRu: `Комплексная профгигиена (воздушно-абразивная чистка, ${formatKopecksHumanRu(350000)})`, discountType: "fixed_rub", value: 1500, minInvoiceAmountKop: 350000, applicableCategories: ["hygiene", "therapy", "all"], excludedServiceCodes: [], descriptionRu: `Акционная цена ${formatKopecksHumanRu(350000)} на комплексную профгигиену с воздушно-абразивной чисткой (скидка ${formatKopecksHumanRu(150000)} от базовых ${formatKopecksHumanRu(500000)}).`, validityLabelRu: "Сезонная акция" },
	{ code: "CHECKUP19", titleRu: `Первичный чекап + 3D КТ (${formatKopecksHumanRu(190000)})`, discountType: "fixed_rub", value: 2600, minInvoiceAmountKop: 190000, applicableCategories: ["diagnostics", "therapy", "consultation", "all"], excludedServiceCodes: [], descriptionRu: `Диагностический чекап врача-стоматолога и 3D КЛКТ обеих челюстей за ${formatKopecksHumanRu(190000)} (скидка ${formatKopecksHumanRu(260000)} от ${formatKopecksHumanRu(450000)}).`, validityLabelRu: "Только для новых пациентов" },
	{ code: "BIRTHDAY10", titleRu: "Скидка на день рождения 10%", discountType: "percentage", value: 10, minInvoiceAmountKop: 200000, applicableCategories: ["therapy", "hygiene", "all"], excludedServiceCodes: [], descriptionRu: "Персональная скидка 10% именинникам на терапию и эстетику.", validityLabelRu: "7 дней до и 14 дней после ДР" },
	{ code: "FAMILY5000", titleRu: `Семейный сертификат ${formatKopecksHumanRu(500000)}`, discountType: "fixed_rub", value: 5000, minInvoiceAmountKop: 1500000, applicableCategories: ["therapy", "hygiene", "pediatric", "family", "all"], excludedServiceCodes: [], descriptionRu: `Бонусный сертификат на ${formatKopecksHumanRu(500000)} при совместном лечении членов семьи (счет от ${formatKopecksHumanRu(1500000)}).`, validityLabelRu: "Семейная программа" },
	{ code: "HYGIENE15", titleRu: "Сезонная гигиена -15%", discountType: "percentage", value: 15, minInvoiceAmountKop: 400000, applicableCategories: ["hygiene"], excludedServiceCodes: ["A16.07.051"], descriptionRu: "Скидка 15% на комплексную чистку зубов ультразвуком и воздушно-абразивным аппаратом.", validityLabelRu: "Действует до конца текущего месяца" },
	{ code: "FIRST20", titleRu: "Первичный прием терапевта -20%", discountType: "percentage", value: 20, minInvoiceAmountKop: 300000, applicableCategories: ["therapy", "consultation"], excludedServiceCodes: [], descriptionRu: "Скидка 20% на первичную консультацию и первое лечение кариеса новому пациенту.", validityLabelRu: "Только для новых пациентов клиники" },
	{ code: "BIRTHDAY1000", titleRu: "День рождения (+1 000 бонусов)", discountType: "welcome_bonus_points", value: 1000, minInvoiceAmountKop: 0, applicableCategories: ["all"], excludedServiceCodes: [], descriptionRu: "Подарок 1 000 бонусных рублей к дню рождения пациента (активны 30 дней).", validityLabelRu: "Начисляется за 7 дней до ДР, действует 30 дней" },
	{ code: "IMPLANT5000", titleRu: `Дентальная имплантация (−${formatKopecksHumanRu(500000)})`, discountType: "fixed_rub", value: 5000, minInvoiceAmountKop: 4500000, applicableCategories: ["surgery", "implantology"], excludedServiceCodes: [], descriptionRu: `Фиксированная скидка ${formatKopecksHumanRu(500000)} при установке дентального имплантата.`, validityLabelRu: "При установке от 1 имплантата" },
];

export function evaluatePromoCode(
	code: string,
	invoiceAmountKop: number,
	serviceCategories: readonly string[] = ["therapy"],
	serviceCodes: readonly string[] = [],
	customPresets: readonly PromoCodePreset[] = PROMO_CODE_PRESETS,
) {
	const normalizedCode = code.trim().toUpperCase(),
		preset = customPresets.find((p) => p.code.toUpperCase() === normalizedCode);
	if (!preset) return { isValid: false, code: normalizedCode, titleRu: "Промокод не найден", discountKop: 0, discountRub: 0, bonusPointsToAddRub: 0, finalPayableKop: invoiceAmountKop, messageRu: "Указанный промокод не зарегистрирован в маркетинговой системе клиники." };
	if (invoiceAmountKop < preset.minInvoiceAmountKop) return { isValid: false, code: preset.code, titleRu: preset.titleRu, discountKop: 0, discountRub: 0, bonusPointsToAddRub: 0, finalPayableKop: invoiceAmountKop, messageRu: `Минимальная сумма чека для применения акции: ${formatKopecksHumanRu(preset.minInvoiceAmountKop)}.`, promoCodePreset: preset };
	if (!preset.applicableCategories.includes("all") && !preset.applicableCategories.some((c) => serviceCategories.includes(c))) return { isValid: false, code: preset.code, titleRu: preset.titleRu, discountKop: 0, discountRub: 0, bonusPointsToAddRub: 0, finalPayableKop: invoiceAmountKop, messageRu: `Промокод «${preset.code}» применим только к услугам категорий: ${preset.applicableCategories.join(", ")}.`, promoCodePreset: preset };
	if (preset.excludedServiceCodes.some((ex) => serviceCodes.includes(ex))) return { isValid: false, code: preset.code, titleRu: preset.titleRu, discountKop: 0, discountRub: 0, bonusPointsToAddRub: 0, finalPayableKop: invoiceAmountKop, messageRu: "В счёте есть позиции, не входящие в эту акцию.", promoCodePreset: preset };
	let discountKop = 0, bonusPointsToAddRub = 0;
	if (preset.discountType === "percentage") discountKop = calculatePercentDiscountKopecks(invoiceAmountKop, preset.value);
	else if (preset.discountType === "fixed_rub") discountKop = Math.min(invoiceAmountKop, rublesToKopecks(preset.value));
	else if (preset.discountType === "welcome_bonus_points") bonusPointsToAddRub = preset.value;
	return { isValid: true, code: preset.code, titleRu: preset.titleRu, discountKop, discountRub: kopecksToRubles(discountKop), bonusPointsToAddRub, finalPayableKop: Math.max(0, invoiceAmountKop - discountKop), messageRu: preset.descriptionRu, promoCodePreset: preset };
}

export interface LoyaltyExclusionRule {
	readonly id: string; readonly categoryNameRu: string; readonly isExcludedFromBonusRedemption: boolean; readonly isExcludedFromBonusAccrual: boolean; readonly reasonRu: string;
}

export const LOYALTY_EXCLUSION_RULES: readonly LoyaltyExclusionRule[] = [
	{ id: "excl_lab", categoryNameRu: "Лабораторные расходы зуботехника (CAD/CAM, цирконий, керамика)", isExcludedFromBonusRedemption: true, isExcludedFromBonusAccrual: false, reasonRu: "Прямые затраты на стороннюю лабораторию не могут компенсироваться бонусами клиники." },
	{ id: "excl_implant_hardware", categoryNameRu: "Титановые имплантаты и формирователи десны", isExcludedFromBonusRedemption: true, isExcludedFromBonusAccrual: false, reasonRu: "Стоимость закупки титанового винта и формирователя десны исключается из базы списания баллов." },
	{ id: "excl_promo_bundle", categoryNameRu: "Услуги по спецпредложениям и акционным пакетам", isExcludedFromBonusRedemption: true, isExcludedFromBonusAccrual: false, reasonRu: "Скидка по акции и оплата бонусами не суммируются на одну и ту же позицию прейскуранта." },
	{ id: "excl_retail_oral_care", categoryNameRu: "Аптечная витрина и товары для домашней гигиены", isExcludedFromBonusRedemption: false, isExcludedFromBonusAccrual: true, reasonRu: "За покупку зубных щеток и паст бонусы не начисляются ввиду минимальной торговой наценки." },
];

export const QUICK_REDEMPTION_PRESETS_RUB: readonly number[] = [500, 1000, 2000, 5000];

export interface LoyaltyLedgerEntry {
	readonly id: string; readonly timestampIso: string; readonly patientId: string; readonly patientName: string; readonly medicalCardNumber?: string; readonly operationType: string; readonly operationTypeRu: string; readonly invoiceAmountKop: number; readonly pointsDeltaRub: number; readonly balanceAfterRub: number; readonly paymentMethodRu?: string; readonly fiscalReceiptNumber?: string; readonly staffNameRu?: string; readonly noteRu?: string;
}

export function exportLoyaltyLedgerToCsv(entries: readonly LoyaltyLedgerEntry[]): string {
	const BOM = "\uFEFF", headers = ["ID операции", "Дата и время", "Пациент", "Номер медкарты", "Тип операции", "Сумма счета (руб)", "Изменение баллов (+/-)", "Баланс баллов после", "Способ оплаты", "Кассовый чек", "Сотрудник / Кассир", "Примечание"];
	const escapeCsv = (value: string | number | undefined | null): string =>
		escapeCsvCell(value, { delimiter: ";" });
	const rows: string[] = [headers.map((h) => escapeCsv(h)).join(";")];
	for (const entry of entries) {
		const invoiceRub = kopecksToNumericString(entry.invoiceAmountKop), deltaStr = entry.pointsDeltaRub > 0 ? `+${entry.pointsDeltaRub}` : `${entry.pointsDeltaRub}`;
		rows.push([escapeCsv(entry.id), escapeCsv(entry.timestampIso), escapeCsv(entry.patientName), escapeCsv(entry.medicalCardNumber), escapeCsv(entry.operationTypeRu), escapeCsv(invoiceRub), escapeCsv(deltaStr), escapeCsv(entry.balanceAfterRub.toFixed(0)), escapeCsv(entry.paymentMethodRu), escapeCsv(entry.fiscalReceiptNumber ?? "—"), escapeCsv(entry.staffNameRu), escapeCsv(entry.noteRu)].join(";"));
	}
	return BOM + rows.join("\r\n");
}
