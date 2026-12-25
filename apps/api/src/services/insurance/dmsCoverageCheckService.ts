import {
	type DmsCoverageCheckItemOutcome,
	type DmsCoverageCheckRequest,
} from "@dental/shared";
import {
	getClinicTodayYmd,
	isExpiredInClinicTimeZone,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { and, asc, desc, eq, gte, lte, or } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import { dmsCoverageRules, dmsGuaranteeLetters } from "../../db/schema.js";
import { toBigIntKopecks, toSafeKopecksNumber } from "../../lib/moneyBigint.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";

export interface DmsCoverageCheckResponse {
	hasActiveLetter: boolean;
	isBlocking: false;
	guaranteeLetterId: string | null;
	letterNumber: string | null;
	insurerName: string | null;
	maxCoverageKopecks: number;
	usedAmountKopecks: number;
	remainingLimitKopecks: number;
	totalRequestedKopecks: number;
	totalInsurerShareKopecks: number;
	totalPatientCoPayKopecks: number;
	advisoryNotice: string;
	items: DmsCoverageCheckItemOutcome[];
}

function matchesPrefix(code: string | null | undefined, pattern: string | null): boolean {
	if (!code || !pattern) return false;
	const cleanCode = code.trim().toUpperCase();
	const cleanPattern = pattern.trim().toUpperCase();
	if (cleanPattern === "*") return true;
	return cleanCode.startsWith(cleanPattern);
}

function emptyLetterResponse(
	input: DmsCoverageCheckRequest,
	advisoryNotice: string,
	reason: string,
): DmsCoverageCheckResponse {
	let totalReqBig = 0n;
	const items: DmsCoverageCheckItemOutcome[] = input.items.map((item) => {
		const lineTotalBig = toBigIntKopecks(item.unitPriceKopecks) * BigInt(item.quantity);
		totalReqBig += lineTotalBig;
		const lineTotal = toSafeKopecksNumber(lineTotalBig);
		return {
			serviceCode804n: item.serviceCode804n ?? null,
			icd10Code: item.icd10Code ?? null,
			serviceTitle: item.serviceTitle,
			covered: false,
			reason,
			insurerShareKopecks: 0,
			patientCoPayKopecks: lineTotal,
			coPayBpsApplied: 10000,
		};
	});
	const totalReq = toSafeKopecksNumber(totalReqBig);
	return {
		hasActiveLetter: false,
		isBlocking: false,
		guaranteeLetterId: null,
		letterNumber: null,
		insurerName: null,
		maxCoverageKopecks: 0,
		usedAmountKopecks: 0,
		remainingLimitKopecks: 0,
		totalRequestedKopecks: totalReq,
		totalInsurerShareKopecks: 0,
		totalPatientCoPayKopecks: totalReq,
		advisoryNotice,
		items,
	};
}

function pickMostSpecificCopayRule(
	copayRules: ReadonlyArray<typeof dmsCoverageRules.$inferSelect>,
	code804n: string | null,
	icd10: string | null,
): typeof dmsCoverageRules.$inferSelect | undefined {
	let bestSpecific: typeof dmsCoverageRules.$inferSelect | undefined;
	let bestLen = -1;
	let wildcard: typeof dmsCoverageRules.$inferSelect | undefined;

	for (const rule of copayRules) {
		const pat = rule.codePattern?.trim() ?? "";
		if (!pat) continue;
		if (pat === "*") {
			if (!wildcard) wildcard = rule;
			continue;
		}
		if (matchesPrefix(code804n, pat) || matchesPrefix(icd10, pat)) {
			if (pat.length > bestLen) {
				bestLen = pat.length;
				bestSpecific = rule;
			}
		}
	}

	return bestSpecific ?? wildcard;
}

/**
 * Быстрая READ ONLY (< 15 мс) проверка покрытия услуг по ДМС и правил `dms_coverage_rules`.
 * Возвращает только подсказки по лимиту/исключениям и никогда не блокирует клинический CTA (8e).
 */
export async function checkDmsCoverageInTx(
	tx: TenantDb,
	organizationId: string,
	input: DmsCoverageCheckRequest,
): Promise<DmsCoverageCheckResponse> {
	const tz = resolveClinicTimeZone(await clinicTimeZone(organizationId, tx));
	const today = getClinicTodayYmd(tz);

	const activeStatusCondition = or(
		eq(dmsGuaranteeLetters.status, "active"),
		eq(dmsGuaranteeLetters.status, "approved"),
	);
	const letterConditions = [
		eq(dmsGuaranteeLetters.organizationId, organizationId),
		eq(dmsGuaranteeLetters.patientId, input.patientId),
		...(activeStatusCondition ? [activeStatusCondition] : []),
	];
	if (input.guaranteeLetterId) {
		letterConditions.push(eq(dmsGuaranteeLetters.id, input.guaranteeLetterId));
	} else {
		letterConditions.push(lte(dmsGuaranteeLetters.validFrom, today));
		letterConditions.push(gte(dmsGuaranteeLetters.validUntil, today));
	}

	const [letter] = await tx
		.select()
		.from(dmsGuaranteeLetters)
		.where(and(...letterConditions))
		.orderBy(desc(dmsGuaranteeLetters.createdAt), asc(dmsGuaranteeLetters.id))
		.limit(1);

	if (!letter) {
		return emptyLetterResponse(
			input,
			"Активное гарантийное письмо ДМС не найдено — врач может продолжить приём без ограничений.",
			"Нет активного гарантийного письма",
		);
	}

	if (letter.validFrom && letter.validFrom > today) {
		return emptyLetterResponse(
			input,
			`Срок действия гарантийного письма ещё не начался (с ${letter.validFrom}).`,
			"Срок действия письма ещё не начался",
		);
	}

	if (letter.validUntil && isExpiredInClinicTimeZone(letter.validUntil, tz)) {
		return emptyLetterResponse(
			input,
			`Срок действия гарантийного письма истёк (${letter.validUntil}).`,
			"Срок действия письма истёк",
		);
	}

	const rules = await tx
		.select()
		.from(dmsCoverageRules)
		.where(
			and(
				eq(dmsCoverageRules.organizationId, organizationId),
				eq(dmsCoverageRules.guaranteeLetterId, letter.id),
			),
		);

	const allow804n = rules.filter((r) => r.ruleKind === "allow_804n_prefix");
	const exclude804n = rules.filter((r) => r.ruleKind === "exclude_804n_prefix");
	const allowIcd = rules.filter((r) => r.ruleKind === "allow_icd10_prefix");
	const excludeIcd = rules.filter((r) => r.ruleKind === "exclude_icd10_prefix");
	const copayRules = rules.filter((r) => r.ruleKind === "co_pay_bps");

	const defaultCopayRule = copayRules.find((r) => r.codePattern?.trim() === "*");
	const defaultCoPayBps =
		defaultCopayRule?.coPayBps ??
		Math.max(0, Math.min(10000, Math.round(Number(letter.franchisePct || 0) * 100)));

	const maxCoverageKopBig = toBigIntKopecks(letter.maxCoverageKopecks);
	const usedAmountKopBig = toBigIntKopecks(letter.usedAmountKopecks);
	const rawRemainingBig = maxCoverageKopBig - usedAmountKopBig;
	let availableLimitBig = rawRemainingBig > 0n ? rawRemainingBig : 0n;
	let remainingFixedFranchiseBig =
		letter.franchiseType === "fixed_rub"
			? toBigIntKopecks(letter.franchiseFixedKopecks)
			: 0n;
	if (remainingFixedFranchiseBig < 0n) remainingFixedFranchiseBig = 0n;

	let totalRequestedBig = 0n;
	let totalInsurerShareBig = 0n;
	let totalPatientCoPayBig = 0n;

	const itemOutcomes: DmsCoverageCheckItemOutcome[] = [];

	for (const item of input.items) {
		const unitPriceKopBig = toBigIntKopecks(item.unitPriceKopecks);
		const lineTotalBig = unitPriceKopBig * BigInt(item.quantity);
		totalRequestedBig += lineTotalBig;
		const code804n = item.serviceCode804n?.trim() || null;
		const icd10 = item.icd10Code?.trim() || null;

		const excludedBy804n = exclude804n.some((r) =>
			matchesPrefix(code804n, r.codePattern),
		);
		const excludedByIcd = excludeIcd.some((r) =>
			matchesPrefix(icd10, r.codePattern),
		);
		const legacyExcluded = letter.programExclusions.some((ex) =>
			matchesPrefix(code804n, ex),
		);

		if (excludedBy804n || excludedByIcd || legacyExcluded) {
			totalPatientCoPayBig += lineTotalBig;
			itemOutcomes.push({
				serviceCode804n: code804n,
				icd10Code: icd10,
				serviceTitle: item.serviceTitle,
				covered: false,
				reason: excludedByIcd
					? "Диагноз входит в исключения программы ДМС"
					: "Услуга исключена правилом гарантийного письма",
				insurerShareKopecks: 0,
				patientCoPayKopecks: toSafeKopecksNumber(lineTotalBig),
				coPayBpsApplied: 10000,
			});
			continue;
		}

		const matchingAllow804n =
			allow804n.length > 0
				? allow804n.find((r) => matchesPrefix(code804n, r.codePattern))
				: undefined;
		if (allow804n.length > 0 && (!code804n || !matchingAllow804n)) {
			totalPatientCoPayBig += lineTotalBig;
			itemOutcomes.push({
				serviceCode804n: code804n,
				icd10Code: icd10,
				serviceTitle: item.serviceTitle,
				covered: false,
				reason: !code804n
					? "Не указан код услуги, требуемый гарантийным письмом"
					: "Код услуги не входит в разрешённый перечень гарантийного письма",
				insurerShareKopecks: 0,
				patientCoPayKopecks: toSafeKopecksNumber(lineTotalBig),
				coPayBpsApplied: 10000,
			});
			continue;
		}

		const matchingAllowIcd =
			allowIcd.length > 0
				? allowIcd.find((r) => matchesPrefix(icd10, r.codePattern))
				: undefined;
		if (allowIcd.length > 0 && (!icd10 || !matchingAllowIcd)) {
			totalPatientCoPayBig += lineTotalBig;
			itemOutcomes.push({
				serviceCode804n: code804n,
				icd10Code: icd10,
				serviceTitle: item.serviceTitle,
				covered: false,
				reason: !icd10
					? "Не указан диагноз, требуемый гарантийным письмом"
					: "Диагноз не входит в разрешённый перечень гарантийного письма",
				insurerShareKopecks: 0,
				patientCoPayKopecks: toSafeKopecksNumber(lineTotalBig),
				coPayBpsApplied: 10000,
			});
			continue;
		}

		const matchingCopay = pickMostSpecificCopayRule(copayRules, code804n, icd10);
		const coPayBps = matchingCopay?.coPayBps ?? defaultCoPayBps;

		const qtyLimitCandidates = [
			matchingAllow804n?.maxQty,
			matchingAllowIcd?.maxQty,
			matchingCopay?.maxQty,
		].filter((q): q is number => typeof q === "number" && q > 0);
		const maxQtyAllowed =
			qtyLimitCandidates.length > 0 ? Math.min(...qtyLimitCandidates) : null;
		const eligibleQty =
			maxQtyAllowed !== null ? Math.min(item.quantity, maxQtyAllowed) : item.quantity;
		const eligibleLineBig = unitPriceKopBig * BigInt(eligibleQty);

		const theoreticalPatientPctBig =
			(eligibleLineBig * BigInt(coPayBps) + 5_000n) / 10_000n;
		const afterPctInsurerBig =
			eligibleLineBig > theoreticalPatientPctBig
				? eligibleLineBig - theoreticalPatientPctBig
				: 0n;

		const fixedFranchiseAppliedBig =
			remainingFixedFranchiseBig > afterPctInsurerBig
				? afterPctInsurerBig
				: remainingFixedFranchiseBig;
		remainingFixedFranchiseBig -= fixedFranchiseAppliedBig;
		const theoreticalInsurerBig = afterPctInsurerBig - fixedFranchiseAppliedBig;

		const coveredByLimitBig =
			availableLimitBig < theoreticalInsurerBig
				? availableLimitBig
				: theoreticalInsurerBig;
		availableLimitBig -= coveredByLimitBig;
		const patientShareBig = lineTotalBig - coveredByLimitBig;

		totalInsurerShareBig += coveredByLimitBig;
		totalPatientCoPayBig += patientShareBig;

		const qtyCapped = maxQtyAllowed !== null && item.quantity > maxQtyAllowed;
		const reason =
			coveredByLimitBig < theoreticalInsurerBig
				? "Частичное покрытие: превышен остаток лимита по гарантийному письму"
				: qtyCapped
					? `Покрытие ограничено количеством: максимум ${maxQtyAllowed} ед.`
					: fixedFranchiseAppliedBig > 0n
						? "Покрывается ДМС с учётом фиксированной франшизы"
						: coPayBps > 0
							? `Покрывается ДМС с сооплатой пациента ${Math.round(coPayBps / 100)}%`
							: "Полностью покрывается гарантийным письмом ДМС";

		itemOutcomes.push({
			serviceCode804n: code804n,
			icd10Code: icd10,
			serviceTitle: item.serviceTitle,
			covered: coveredByLimitBig > 0n,
			reason,
			insurerShareKopecks: toSafeKopecksNumber(coveredByLimitBig),
			patientCoPayKopecks: toSafeKopecksNumber(patientShareBig),
			coPayBpsApplied: coPayBps,
		});
	}

	const remainingLimitKopecks = toSafeKopecksNumber(
		rawRemainingBig > 0n ? rawRemainingBig : 0n,
	);

	return {
		hasActiveLetter: true,
		isBlocking: false,
		guaranteeLetterId: letter.id,
		letterNumber: letter.letterNumber,
		insurerName: letter.insurerName,
		maxCoverageKopecks: toSafeKopecksNumber(maxCoverageKopBig),
		usedAmountKopecks: toSafeKopecksNumber(usedAmountKopBig),
		remainingLimitKopecks,
		totalRequestedKopecks: toSafeKopecksNumber(totalRequestedBig),
		totalInsurerShareKopecks: toSafeKopecksNumber(totalInsurerShareBig),
		totalPatientCoPayKopecks: toSafeKopecksNumber(totalPatientCoPayBig),
		advisoryNotice:
			totalInsurerShareBig < totalRequestedBig
				? "Выявлены исключения или нехватка лимита ДМС; возможна доплата пациентом."
				: "Услуги укладываются в активный лимит гарантийного письма ДМС.",
		items: itemOutcomes,
	};
}
