import {
	formatKopecksToRubles,
	invertRelationshipKind,
	parseKopecks,
	patientRelationshipKindSchema,
	validateFamilyWalletSpend,
	type PatientRelationshipKind,
} from "@dental/shared";
import { and, eq, or } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { patientRelationships, patients } from "../../../db/schema.js";
import { FamilyWalletError, type FamilyGroupRow } from "../familyWalletTypes.js";

/**
 * verifyFamilySpendAuthorization
 *
 * Implements strict BOLA/IDOR protection for family wallet debits ([LOY-05]).
 * Mandatory invariants:
 * 1. If spender is the wallet owner (headPatientId / primaryPatientId), they are authorized.
 * 2. If spender is a family member (patientId !== walletOwnerId):
 *    - Члены подтверждённой семейной группы имеют право на списание по умолчанию,
 *      если нет явного запрета `canSpendFamilyWallet === false`.
 *    - Запрещено, если в `patient_relationships` явно установлен флаг `canSpendFamilyWallet === false`.
 *    - Запрещено, если пациент не входит в семейную группу и не связан подтвержденным родством в `patient_relationships`.
 *    - Запрещено, если превышен установленный индивидуальный лимит списания (`spendLimitKopecks`).
 * 3. Client parameter `payerPatientId` CANNOT bypass relationship and spend authorization checks!
 */
export async function verifyFamilySpendAuthorization(params: {
	readonly tx: TenantDb;
	readonly organizationId: string;
	readonly family: FamilyGroupRow;
	readonly patientId: string;
	readonly payerPatientId?: string | undefined;
	readonly debitKopecks: number;
}): Promise<void> {
	const { tx, organizationId, family, patientId, debitKopecks } = params;
	const walletOwnerId = family.headPatientId || family.primaryPatientId;

	if (!walletOwnerId) {
		throw new FamilyWalletError(
			"Не определен владелец семейного счета (headPatientId)",
			403,
			"UNAUTHORIZED_FAMILY_SPEND",
		);
	}

	const currentBalKop =
		family.balanceKopecks != null &&
		(Number(family.balanceKopecks) !== 0 ||
			!family.balance ||
			parseKopecks(family.balance) === 0)
			? Number(family.balanceKopecks)
			: family.balance
				? parseKopecks(family.balance)
				: 0;

	// Case 1: Wallet owner is spending for themselves
	if (patientId === walletOwnerId) {
		if (currentBalKop < debitKopecks) {
			throw new FamilyWalletError(
				`Недостаточно средств на семейном кошельке (доступно ${formatKopecksToRubles(currentBalKop)} ₽, требуется ${formatKopecksToRubles(debitKopecks)} ₽)`,
				402,
				"INSUFFICIENT_FAMILY_BALANCE",
			);
		}
		return;
	}

	const [patientRow] = await tx
		.select({ id: patients.id, familyGroupId: patients.familyGroupId })
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
		.limit(1);

	const isDirectFamilyMember = Boolean(
		patientRow?.familyGroupId && family.id && patientRow.familyGroupId === family.id,
	);

	const [rel] = await tx
		.select()
		.from(patientRelationships)
		.where(
			and(
				eq(patientRelationships.organizationId, organizationId),
				or(
					and(
						eq(patientRelationships.patientId, walletOwnerId),
						eq(patientRelationships.relatedPatientId, patientId),
					),
					and(
						eq(patientRelationships.patientId, patientId),
						eq(patientRelationships.relatedPatientId, walletOwnerId),
					),
				),
			),
		)
		.limit(1);

	// 1. Проверка полномочий списания семейного депозита:
	// Если нет подтвержденного родства и пациент не входит в семейную группу — блокируем
	if (!rel && !isDirectFamilyMember) {
		throw new FamilyWalletError(
			"Пациент не связан подтвержденным родством или семейной группой с владельцем семейного депозита",
			403,
			"NOT_AUTHORIZED_KINSHIP",
		);
	}

	// Явный запрет в patient_relationships (canSpendFamilyWallet === false) блокирует списание
	if (rel && rel.canSpendFamilyWallet === false) {
		throw new FamilyWalletError(
			"Пациент не имеет полномочий на списание средств с семейного кошелька (canSpendFamilyWallet = false)",
			403,
			"UNAUTHORIZED_FAMILY_SPEND",
		);
	}

	// Защита от BOLA/IDOR [LOY-05]: Списание средств со счета другого лица (patientId !== walletOwnerId)
	// Если есть запись в patient_relationships, проверяем полномочия (canSpendFamilyWallet === true или isLegalRepresentative === true).
	// Если записи в patient_relationships нет, но пациент является прямым членом семейной группы (isDirectFamilyMember === true)
	// и нет явного запрета — списание разрешено по умолчанию.
	// Поддельный payerPatientId в теле запроса не может обходить проверку прав реального пациента.
	if (rel) {
		if (rel.canSpendFamilyWallet !== true && rel.isLegalRepresentative !== true) {
			throw new FamilyWalletError(
				"Пациент не имеет полномочий на списание средств с семейного кошелька (canSpendFamilyWallet = false)",
				403,
				"UNAUTHORIZED_FAMILY_SPEND",
			);
		}
	} else if (!isDirectFamilyMember) {
		throw new FamilyWalletError(
			"Пациент не имеет полномочий на списание средств с семейного кошелька (canSpendFamilyWallet = false)",
			403,
			"UNAUTHORIZED_FAMILY_SPEND",
		);
	}

	// 2. Check individual spend limit if configured on the relationship (Mandates 8ap, 8bm)
	const spendLimitKop =
		rel?.spendLimitKopecks != null ? Number(rel.spendLimitKopecks) : undefined;
	if (spendLimitKop !== undefined && spendLimitKop >= 0 && debitKopecks > spendLimitKop) {
		throw new FamilyWalletError(
			`Превышен установленный лимит списания с семейного кошелька (лимит: ${formatKopecksToRubles(spendLimitKop)} ₽, запрошено: ${formatKopecksToRubles(debitKopecks)} ₽)`,
			403,
			"SPEND_LIMIT_EXCEEDED",
		);
	}

	// 3. Validate spend with shared logic
	const parsedRelKind = rel
		? patientRelationshipKindSchema.safeParse(rel.relationshipType)
		: null;
	const baseRelKind: PatientRelationshipKind =
		parsedRelKind && parsedRelKind.success ? parsedRelKind.data : "other";
	const resolvedRelKind: PatientRelationshipKind = rel
		? rel.patientId === patientId
			? baseRelKind
			: invertRelationshipKind(baseRelKind)
		: "other";
	const effectiveRel = rel
		? {
			canSpendFamilyWallet: rel.canSpendFamilyWallet !== false,
			isLegalRepresentative: rel.isLegalRepresentative === true,
			relationshipType: resolvedRelKind,
			spendLimitKopecks: spendLimitKop,
		}
		: {
			canSpendFamilyWallet: isDirectFamilyMember,
			isLegalRepresentative: false,
			relationshipType: resolvedRelKind,
			spendLimitKopecks: spendLimitKop,
		};

	const spendValidation = validateFamilyWalletSpend({
		spenderPatientId: patientId,
		walletOwnerPatientId: walletOwnerId,
		requiredAmountKopecks: debitKopecks,
		currentBalanceKopecks: currentBalKop,
		relationship: effectiveRel,
	});

	if (!spendValidation.isAuthorized) {
		const statusCode =
			currentBalKop < debitKopecks &&
			spendValidation.failureReason?.includes("Недостаточно средств")
				? 402
				: 403;
		const errorCode =
			statusCode === 402
				? "INSUFFICIENT_FAMILY_BALANCE"
				: "UNAUTHORIZED_FAMILY_SPEND";
		throw new FamilyWalletError(
			spendValidation.failureReason ||
				"Пациент не имеет полномочий на списание средств с семейного кошелька (canSpendFamilyWallet = false)",
			statusCode,
			errorCode,
		);
	}
}
