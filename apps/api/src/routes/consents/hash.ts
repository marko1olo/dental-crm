import { createHash } from "node:crypto";
import { type GeneratedDocument, type Patient, patientAdministrativeProfileSchema } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { organizations, patients } from "../../db/schema.js";
import type { TenantDb } from "../../db/rls.js";
import {
	anesthesiaConsentLog,
	informedConsent,
	marketingCommunicationsConsent,
	medicalInterventionRefusal,
	personalDataConsent,
	personalDataDisseminationConsent,
	photoVideoConsent,
	procedureSpecificConsentPacket,
} from "../../documents/templates/consentModules/index.js";
import { mapConsentKindToDocumentKind } from "./queries.js";

/**
 * Единственный источник истины для integrityHash согласия.
 *
 * Хеш считает СЕРВЕР из канонического нормативного текста согласия
 * (серверные шаблоны consentModules) + контекста пациента/клиники.
 * Клиентский integrityHash никогда не попадает в БД: он игнорируется.
 * Формат — строгий 64-hex SHA-256.
 */
export const CONSENT_HASH_FORMAT = /^[0-9a-f]{64}$/i;

export class ConsentClinicNameRequiredError extends Error {
	readonly statusCode = 409;
	readonly code = "ClinicNameRequired";

	constructor() {
		super("Укажите наименование клиники в настройках организации.");
		this.name = "ConsentClinicNameRequiredError";
	}
}

export function isConsentHashFormat(value: string | null | undefined): value is string {
	return typeof value === "string" && CONSENT_HASH_FORMAT.test(value);
}

/**
 * Серверный хеш канонического текста согласия.
 *
 * Логика перенесена 1:1 из публичного контура подписания (consents/index.ts,
 * fallback-ветка генерации): те же серверные шаблоны, тот же канонический JSON,
 * тот же SHA-256 — чтобы хеши обоих контуров были сравнимы между собой.
 *
 * @param executor — соединение/транзакция под корректным тенант-контекстом
 * (транзакция обработчика или withTenantReadCtx).
 */
export async function computeCanonicalConsentHash(params: {
	organizationId: string;
	patientId: string;
	consentKind: string;
	consentTitle: string;
	visitId?: string | null;
	executor: TenantDb;
}): Promise<string> {
	const { organizationId: orgId, patientId, consentKind, consentTitle, visitId, executor } = params;

	const [patientRow] = await executor
		.select({
			fullName: patients.fullName,
			birthDate: patients.birthDate,
			phone: patients.phone,
			email: patients.email,
		})
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
		.limit(1);
	const [orgRow] = await executor
		.select({ name: organizations.name })
		.from(organizations)
		.where(eq(organizations.id, orgId))
		.limit(1);
	const clinicName = orgRow?.name?.trim() ?? "";
	if (!clinicName) {
		throw new ConsentClinicNameRequiredError();
	}

	const syntheticPatient: Patient = {
		id: patientId,
		organizationId: orgId,
		fullName: patientRow?.fullName || "Пациент клиники",
		phone: patientRow?.phone || "",
		email: patientRow?.email ?? null,
		birthDate: patientRow?.birthDate ?? null,
		gender: null,
		notes: null,
		weightKg: null,
		isAnonymous: false,
		anonymousCode: null,
		administrativeProfile: patientAdministrativeProfileSchema.parse({}),
		balanceRub: 0,
		balanceKopecks: 0,
		status: "active",
		createdAt: "1970-01-01T00:00:00.000Z",
		updatedAt: "1970-01-01T00:00:00.000Z",
	};

	const syntheticDoc: GeneratedDocument = {
		id: patientId,
		organizationId: orgId,
		patientId,
		visitId: visitId ?? null,
		kind: mapConsentKindToDocumentKind(consentKind),
		status: "draft",
		title: consentTitle,
		totalAmountRub: null,
		issuedAt: null,
		payload: {
			personalDataProcessingConsent: {
				operatorLegalName: clinicName,
				operatorInn: "",
				operatorAddress: "",
				processingPurposes: ["оказание стоматологической помощи и ведение медицинской карты"],
				personalDataCategories: ["ФИО, контакты, медицинские сведения"],
				processingActions: ["сбор, систематизация, хранение, использование"],
				thirdPartyTransferRules:
					"Передача третьим лицам только в случаях, предусмотренных законодательством РФ или отдельным согласием пациента.",
				crossBorderTransferAllowed: false,
				automatedDecisionMakingAllowed: false,
				retentionPeriod: "в сроки хранения медицинской документации по закону",
				revocationChannel: "письменное заявление в клинику",
				consentGivenAt: "при подписании",
				patientConfirmedVoluntaryConsent: true,
				medicalDataProcessingAcknowledged: true,
			},
		},
	};

	let canonicalConsentBodyHtml: string;
	switch (consentKind) {
		case "marketing_communications_consent":
			canonicalConsentBodyHtml = marketingCommunicationsConsent(syntheticDoc, syntheticPatient);
			break;
		case "personal_data_dissemination_consent":
			canonicalConsentBodyHtml = personalDataDisseminationConsent(syntheticDoc, syntheticPatient);
			break;
		case "personal_data_processing_consent":
			canonicalConsentBodyHtml = personalDataConsent(syntheticDoc, syntheticPatient);
			break;
		case "photo_video_consent":
			canonicalConsentBodyHtml = photoVideoConsent(syntheticDoc);
			break;
		case "anesthesia_consent_log":
		case "sedation":
			canonicalConsentBodyHtml = anesthesiaConsentLog(syntheticDoc);
			break;
		case "medical_intervention_refusal":
			canonicalConsentBodyHtml = medicalInterventionRefusal(syntheticDoc);
			break;
		case "procedure_specific_consent_packet":
		case "implantology":
		case "orthodontics":
		case "pediatric":
		case "radiation_xray":
			canonicalConsentBodyHtml = procedureSpecificConsentPacket(syntheticDoc);
			break;
		default:
			canonicalConsentBodyHtml = informedConsent(syntheticDoc);
			break;
	}

	return createHash("sha256")
		.update(
			JSON.stringify({
				orgId,
				patientId,
				kind: consentKind,
				title: consentTitle,
				clinicName,
				patientName: syntheticPatient.fullName,
				statutoryBodyHtml: canonicalConsentBodyHtml,
			}),
		)
		.digest("hex");
}
