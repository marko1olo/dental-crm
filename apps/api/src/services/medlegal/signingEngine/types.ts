import type {
	LegalSignatureClass,
	PepSignerRole,
	SigningAgeRegime,
	SigningChannel,
	VerificationLevel,
} from "@dental/shared";

export class MedLegalDomainError extends Error {
	readonly statusCode: number;
	readonly code: string;
	readonly details?: Record<string, unknown> | undefined;

	constructor(
		statusCode: number,
		code: string,
		message: string,
		details?: Record<string, unknown> | undefined,
	) {
		super(message);
		this.name = "MedLegalDomainError";
		this.statusCode = statusCode;
		this.code = code;
		if (details !== undefined) {
			this.details = details;
		}
	}
}

export interface AgeRegimeResolution {
	readonly ageYears: number | null;
	readonly ageRegime: SigningAgeRegime;
	readonly isMinor: boolean;
	readonly requiresRepresentativeSigner: boolean;
	readonly representativeSignAvailable: boolean;
}

export interface SigningEvidenceEnvelope {
	readonly frozenPdfSha256: string | null;
	readonly pepAgreementId: string | null;
	readonly smsOutboxId: string | null;
	readonly smsDeliveryReceiptJson: Record<string, unknown> | null;
	readonly tsaTokenBase64: string | null;
	readonly patientCmsPkcs7: string | null;
	readonly esiaOid: string | null;
	readonly legalSignatureClass: LegalSignatureClass;
	readonly verificationLevel: VerificationLevel;
	readonly signingChannelOrigin: SigningChannel;
	readonly auditEventId: string | null;
}

/**
 * Resolves RF statutory age scissors (323-FZ art. 20, 54 & GK RF art. 26, 28):
 * - <15: minor_under_15 (representative signs IDS and contracts)
 * - 15..17: minor_15_to_17 (patient signs own IDS; representative signs paid contracts/plans)
 * - 18+: adult_18_plus (patient signs autonomously)
 */
export function resolvePatientAgeRegime(
	birthDateRaw: string | Date | null | undefined,
	hasRepresentative: boolean,
	asOf: Date = new Date(),
): AgeRegimeResolution {
	if (!birthDateRaw) {
		return {
			ageYears: null,
			ageRegime: "adult_18_plus",
			isMinor: false,
			requiresRepresentativeSigner: false,
			representativeSignAvailable: hasRepresentative,
		};
	}

	const parsed =
		birthDateRaw instanceof Date ? birthDateRaw : new Date(birthDateRaw);
	if (Number.isNaN(parsed.getTime())) {
		return {
			ageYears: null,
			ageRegime: "adult_18_plus",
			isMinor: false,
			requiresRepresentativeSigner: false,
			representativeSignAvailable: hasRepresentative,
		};
	}

	let age = asOf.getUTCFullYear() - parsed.getUTCFullYear();
	const monthDiff = asOf.getUTCMonth() - parsed.getUTCMonth();
	if (
		monthDiff < 0 ||
		(monthDiff === 0 && asOf.getUTCDate() < parsed.getUTCDate())
	) {
		age -= 1;
	}
	if (age < 0) age = 0;

	if (age < 15) {
		return {
			ageYears: age,
			ageRegime: "minor_under_15",
			isMinor: true,
			requiresRepresentativeSigner: true,
			representativeSignAvailable: hasRepresentative,
		};
	}
	if (age < 18) {
		return {
			ageYears: age,
			ageRegime: "minor_15_to_17",
			isMinor: true,
			requiresRepresentativeSigner: false,
			representativeSignAvailable: hasRepresentative,
		};
	}
	return {
		ageYears: age,
		ageRegime: "adult_18_plus",
		isMinor: false,
		requiresRepresentativeSigner: false,
		representativeSignAvailable: hasRepresentative,
	};
}

const PAID_CONTRACT_DOC_KINDS = new Set([
	"treatment_contract",
	"paid_services_contract",
	"paid_medical_services_contract",
	"treatment_plan",
	"treatment_cost_estimate",
	"price_estimate",
	"tax_deduction_certificate",
]);

/**
 * Enforces legal representative vs minor signing rights by document kind & age regime.
 */
export function assertSignerAllowedForAgeRegime(params: {
	ageResolution: AgeRegimeResolution;
	requestedSignerRole: PepSignerRole;
	representativeId?: string | null | undefined;
	documentKinds: readonly string[];
}): void {
	const { ageResolution, requestedSignerRole, representativeId, documentKinds } =
		params;

	if (
		ageResolution.ageRegime === "minor_under_15" &&
		requestedSignerRole !== "legal_representative"
	) {
		throw new MedLegalDomainError(
			422,
			"MinorUnder15RequiresRepresentative",
			"Пациент младше 15 лет: по ст. 20, 54 323-ФЗ и ст. 28 ГК РФ подписание всех документов выполняет законный представитель.",
			{ ageYears: ageResolution.ageYears, ageRegime: ageResolution.ageRegime },
		);
	}

	const hasPaidContract = documentKinds.some((k) =>
		PAID_CONTRACT_DOC_KINDS.has(k),
	);
	if (
		ageResolution.ageRegime === "minor_15_to_17" &&
		hasPaidContract &&
		requestedSignerRole !== "legal_representative"
	) {
		throw new MedLegalDomainError(
			422,
			"Minor15To17ContractRequiresRepresentative",
			"Пациент 15–17 лет может самостоятельно подписать ИДС, но договор платных медуслуг и финансовый план требуют подписи/согласия законного представителя (ст. 26 ГК РФ).",
			{ ageYears: ageResolution.ageYears, ageRegime: ageResolution.ageRegime },
		);
	}

	if (
		requestedSignerRole === "legal_representative" &&
		!ageResolution.representativeSignAvailable &&
		!representativeId
	) {
		throw new MedLegalDomainError(
			422,
			"LegalRepresentativeNotLinked",
			"В карте пациента не зарегистрирован законный представитель для подписания.",
		);
	}
}
