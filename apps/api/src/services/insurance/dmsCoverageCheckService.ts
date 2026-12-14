import type {
	DmsCoverageCheckItemOutcome,
	DmsCoverageCheckRequest,
} from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import { dmsCoverageRules, dmsGuaranteeLetters } from "../../db/schema.js";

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

/**
 * Быстрая READ ONLY (< 15 мс) проверка покрытия услуг по ДМС и правил `dms_coverage_rules`.
 * Возвращает только подсказки по лимиту/исключениям и никогда не блокирует клинический CTA (8e).
 */
export async function checkDmsCoverageInTx(
	tx: TenantDb,
	organizationId: string,
	input: DmsCoverageCheckRequest,
): Promise<DmsCoverageCheckResponse> {
	const letterConditions = [
		eq(dmsGuaranteeLetters.organizationId, organizationId),
		eq(dmsGuaranteeLetters.patientId, input.patientId),
		eq(dmsGuaranteeLetters.status, "active"),
	];
	if (input.guaranteeLetterId) {
		letterConditions.push(eq(dmsGuaranteeLetters.id, input.guaranteeLetterId));
	}

	const [letter] = await tx
		.select()
		.from(dmsGuaranteeLetters)
		.where(and(...letterConditions))
		.orderBy(desc(dmsGuaranteeLetters.createdAt))
		.limit(1);

	if (!letter) {
		const totalReq = input.items.reduce(
			(acc, item) => acc + item.unitPriceKopecks * item.quantity,
			0,
		);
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
			advisoryNotice:
				"Активное гарантийное письмо ДМС не найдено — врач может продолжить приём без ограничений.",
			items: input.items.map((item) => ({
				serviceCode804n: item.serviceCode804n ?? null,
				icd10Code: item.icd10Code ?? null,
				serviceTitle: item.serviceTitle,
				covered: false,
				reason: "Нет активного гарантийного письма",
				insurerShareKopecks: 0,
				patientCoPayKopecks: item.unitPriceKopecks * item.quantity,
				coPayBpsApplied: 10000,
			})),
		};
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
	const copayRule = rules.find((r) => r.ruleKind === "co_pay_bps");

	const defaultCoPayBps =
		copayRule?.coPayBps ??
		Math.max(0, Math.min(10000, Math.round(Number(letter.franchisePct || 0) * 100)));

	let availableLimit = Math.max(
		0,
		Number(letter.maxCoverageKopecks - letter.usedAmountKopecks),
	);
	let totalRequestedKopecks = 0;
	let totalInsurerShareKopecks = 0;
	let totalPatientCoPayKopecks = 0;

	const itemOutcomes: DmsCoverageCheckItemOutcome[] = [];

	for (const item of input.items) {
		const lineTotal = item.unitPriceKopecks * item.quantity;
		totalRequestedKopecks += lineTotal;
		const code804n = item.serviceCode804n ?? null;
		const icd10 = item.icd10Code ?? null;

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
			totalPatientCoPayKopecks += lineTotal;
			itemOutcomes.push({
				serviceCode804n: code804n,
				icd10Code: icd10,
				serviceTitle: item.serviceTitle,
				covered: false,
				reason: excludedByIcd
					? "Диагноз входит в исключения программы ДМС"
					: "Услуга исключена правилом гарантийного письма",
				insurerShareKopecks: 0,
				patientCoPayKopecks: lineTotal,
				coPayBpsApplied: 10000,
			});
			continue;
		}

		if (
			allow804n.length > 0 &&
			code804n &&
			!allow804n.some((r) => matchesPrefix(code804n, r.codePattern))
		) {
			totalPatientCoPayKopecks += lineTotal;
			itemOutcomes.push({
				serviceCode804n: code804n,
				icd10Code: icd10,
				serviceTitle: item.serviceTitle,
				covered: false,
				reason: "Код услуги не входит в разрешённый перечень гарантийного письма",
				insurerShareKopecks: 0,
				patientCoPayKopecks: lineTotal,
				coPayBpsApplied: 10000,
			});
			continue;
		}

		if (
			allowIcd.length > 0 &&
			icd10 &&
			!allowIcd.some((r) => matchesPrefix(icd10, r.codePattern))
		) {
			totalPatientCoPayKopecks += lineTotal;
			itemOutcomes.push({
				serviceCode804n: code804n,
				icd10Code: icd10,
				serviceTitle: item.serviceTitle,
				covered: false,
				reason: "Диагноз не входит в разрешённый перечень гарантийного письма",
				insurerShareKopecks: 0,
				patientCoPayKopecks: lineTotal,
				coPayBpsApplied: 10000,
			});
			continue;
		}

		const matchingCopay = rules.find(
			(r) =>
				r.ruleKind === "co_pay_bps" &&
				(r.codePattern === "*" ||
					matchesPrefix(code804n, r.codePattern) ||
					matchesPrefix(icd10, r.codePattern)),
		);
		const coPayBps = matchingCopay?.coPayBps ?? defaultCoPayBps;
		const theoreticalPatientShare = Number(
			(BigInt(lineTotal) * BigInt(coPayBps) + 5_000n) / 10_000n,
		);
		const theoreticalInsurerShare = Math.max(0, lineTotal - theoreticalPatientShare);
		const coveredByLimit = Math.min(availableLimit, theoreticalInsurerShare);
		availableLimit -= coveredByLimit;
		const patientShare = lineTotal - coveredByLimit;

		totalInsurerShareKopecks += coveredByLimit;
		totalPatientCoPayKopecks += patientShare;

		const reason =
			coveredByLimit < theoreticalInsurerShare
				? "Частичное покрытие: превышен остаток лимита по гарантийному письму"
				: coPayBps > 0
					? `Покрывается ДМС с сооплатой пациента ${Math.round(coPayBps / 100)}%`
					: "Полностью покрывается гарантийным письмом ДМС";

		itemOutcomes.push({
			serviceCode804n: code804n,
			icd10Code: icd10,
			serviceTitle: item.serviceTitle,
			covered: coveredByLimit > 0,
			reason,
			insurerShareKopecks: coveredByLimit,
			patientCoPayKopecks: patientShare,
			coPayBpsApplied: coPayBps,
		});
	}

	const remainingLimitKopecks = Math.max(
		0,
		Number(letter.maxCoverageKopecks - letter.usedAmountKopecks),
	);

	return {
		hasActiveLetter: true,
		isBlocking: false,
		guaranteeLetterId: letter.id,
		letterNumber: letter.letterNumber,
		insurerName: letter.insurerName,
		maxCoverageKopecks: Number(letter.maxCoverageKopecks),
		usedAmountKopecks: Number(letter.usedAmountKopecks),
		remainingLimitKopecks,
		totalRequestedKopecks,
		totalInsurerShareKopecks,
		totalPatientCoPayKopecks,
		advisoryNotice:
			totalInsurerShareKopecks < totalRequestedKopecks
				? "Выявлены исключения или нехватка лимита ДМС; возможна доплата пациентом."
				: "Услуги укладываются в активный лимит гарантийного письма ДМС.",
		items: itemOutcomes,
	};
}
