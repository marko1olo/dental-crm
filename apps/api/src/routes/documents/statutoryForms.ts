/**
 * apps/api/src/routes/documents/statutoryForms.ts
 *
 * Wave W09 & W17:
 * - GET/POST /api/documents/statutory/pdn-consent/:patientId (152-FZ / 420-FZ standalone A4 consent)
 * - GET/POST /api/documents/statutory/egisz-refusal/:patientId (PP RF No. 852 EGISZ refusal without SNILS)
 * - GET/PUT  /api/documents/cis-fiscal-codes (country_fiscal_codes: 17-digit UZ IKPU & RF KND 1151156 Code 1/2)
 */

import { cisCountryCodeSchema } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	FiscalCodeServiceNotFoundError,
	FiscalCodeValidationError,
	listCountryFiscalCodesInTx,
	loadClinicAndPatientForStatutoryForm,
	recordEgiszRefusalInTx,
	recordStandalonePdnConsentInTx,
	renderEgiszRefusalA4,
	renderStandalonePdnConsentA4,
	upsertCountryFiscalCodeInTx,
} from "../../services/documents/statutoryLegalFormsService.js";
import { getRequestIdentity } from "../../security/identity.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";

const patientIdParamsSchema = z
	.object({
		patientId: z.string().uuid(),
	})
	.strict();

const pdnQuerySchema = z
	.object({
		allowMessengerNotifications: z
			.enum(["true", "false"])
			.optional(),
		allowClinicalPhotoBiometrics: z
			.enum(["true", "false"])
			.optional(),
	})
	.strict();

const pdnPostBodySchema = z
	.object({
		allowMessengerNotifications: z.boolean().default(false),
		allowClinicalPhotoBiometrics: z.boolean().default(false),
		issueDateRu: z.string().max(32).optional(),
	})
	.strict();

const egiszRefusalQuerySchema = z
	.object({
		reason: z
			.enum(["declined_snils", "privacy_preference", "other"])
			.optional(),
	})
	.strict();

const egiszRefusalPostBodySchema = z
	.object({
		reason: z
			.enum(["declined_snils", "privacy_preference", "other"])
			.default("declined_snils"),
		customNote: z.string().max(400).optional(),
		issueDateRu: z.string().max(32).optional(),
	})
	.strict();

const listFiscalCodesQuerySchema = z
	.object({
		countryCode: cisCountryCodeSchema.optional(),
		limit: z.coerce.number().int().min(1).max(500).optional(),
	})
	.strict();

const upsertFiscalCodeBodySchema = z
	.object({
		serviceCatalogItemId: z.string().uuid(),
		countryCode: cisCountryCodeSchema,
		fiscalCode: z.string().min(1).max(64),
		packageCode: z.string().max(64).nullable().optional(),
		taxDeductionCode: z.enum(["1", "2"]).nullable().optional(),
		metadataJson: z.record(z.unknown()).optional(),
	})
	.strict();

class StatutoryRouteError extends Error {
	constructor(
		readonly statusCode: number,
		readonly body: Record<string, unknown>,
	) {
		super(typeof body.message === "string" ? body.message : "StatutoryRouteError");
		this.name = "StatutoryRouteError";
	}
}

const statutoryAuthOptions = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

export async function register(app: FastifyInstance) {
	// 1. Separate PDn Consent A4 preview (152-FZ / 420-FZ, never embedded in contract)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/documents/statutory/pdn-consent/:patientId",
		permission: { anyOf: ["clinical.read", "patients.read"] },
		paramsSchema: patientIdParamsSchema,
		querySchema: pdnQuerySchema,
		authOptions: statutoryAuthOptions,
		handler: async ({ organizationId, tx, req, reply }) => {
			const params = patientIdParamsSchema.safeParse(req.params);
			if (!params.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор пациента (ожидается UUID).",
				});
			}
			const query = pdnQuerySchema.safeParse(req.query ?? {});
			const loaded = await loadClinicAndPatientForStatutoryForm(
				tx,
				organizationId,
				params.data.patientId,
			);
			if (!loaded) {
				return reply.code(404).send({
					error: "PatientNotFound",
					message: "Пациент не найден.",
				});
			}
			if (loaded.countryCode !== "RU") {
				return reply.code(422).send({
					error: "JurisdictionNotSupported",
					message: "Российская форма согласия 152-ФЗ / 420-ФЗ доступна только для клиник с юрисдикцией RU.",
				});
			}
			const doc = renderStandalonePdnConsentA4(loaded.clinic, loaded.patient, {
				allowMessengerNotifications:
					query.success && query.data.allowMessengerNotifications === "true",
				allowClinicalPhotoBiometrics:
					query.success && query.data.allowClinicalPhotoBiometrics === "true",
			});
			return reply.send(doc);
		},
	});

	// 2. Record standalone PDn Consent in patient_consents + return A4 HTML
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/documents/statutory/pdn-consent/:patientId",
		permission: { anyOf: ["clinical.write", "patients.write"] },
		idempotency: "optional_header",
		paramsSchema: patientIdParamsSchema,
		bodySchema: pdnPostBodySchema,
		authOptions: statutoryAuthOptions,
		onHandlerError: (err, reply) => {
			if (err instanceof StatutoryRouteError) {
				void reply.code(err.statusCode).send(err.body);
				return true;
			}
			return false;
		},
		handler: async ({ organizationId, tx, req, reply }) => {
			const params = patientIdParamsSchema.safeParse(req.params);
			const body = pdnPostBodySchema.safeParse(req.body ?? {});
			if (!params.success || !body.success) {
				throw new StatutoryRouteError(400, {
					error: "ValidationError",
					message: "Проверьте параметры оформления согласия на обработку персональных данных.",
				});
			}
			const loaded = await loadClinicAndPatientForStatutoryForm(
				tx,
				organizationId,
				params.data.patientId,
			);
			if (!loaded) {
				throw new StatutoryRouteError(404, {
					error: "PatientNotFound",
					message: "Пациент не найден.",
				});
			}
			if (loaded.countryCode !== "RU") {
				throw new StatutoryRouteError(422, {
					error: "JurisdictionNotSupported",
					message: "Российская форма согласия 152-ФЗ / 420-ФЗ доступна только для клиник с юрисдикцией RU.",
				});
			}
			const identity = getRequestIdentity(req);
			const access = evaluateClinicalAccess(identity.role, {
				clinicalRole: identity.clinicalRole ?? null,
				canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
				specialties: identity.specialties ?? null,
			});
			if (loaded.patientStatus === "archived" && !access.hasClinicalAccess) {
				throw new StatutoryRouteError(403, {
					error: "PermissionDenied",
					permission: "patients.archived.read",
					message: "Оформление согласия для архивированного пациента доступно только клиническому персоналу.",
				});
			}
			const consent = await recordStandalonePdnConsentInTx(
				tx,
				organizationId,
				params.data.patientId,
				{
					allowMessengerNotifications: body.data.allowMessengerNotifications,
					allowClinicalPhotoBiometrics: body.data.allowClinicalPhotoBiometrics,
					issueDateRu: body.data.issueDateRu,
				},
			);
			const document = renderStandalonePdnConsentA4(
				loaded.clinic,
				loaded.patient,
				{
					allowMessengerNotifications: body.data.allowMessengerNotifications,
					allowClinicalPhotoBiometrics: body.data.allowClinicalPhotoBiometrics,
					issueDateRu: body.data.issueDateRu,
				},
			);
			return reply.code(201).send({ consent, document });
		},
	});

	// 3. Official EGISZ Refusal A4 preview (when patient declines SNILS — never blocks per 8e)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/documents/statutory/egisz-refusal/:patientId",
		permission: { anyOf: ["clinical.read", "patients.read"] },
		paramsSchema: patientIdParamsSchema,
		querySchema: egiszRefusalQuerySchema,
		authOptions: statutoryAuthOptions,
		handler: async ({ organizationId, tx, req, reply }) => {
			const params = patientIdParamsSchema.safeParse(req.params);
			if (!params.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор пациента (ожидается UUID).",
				});
			}
			const query = egiszRefusalQuerySchema.safeParse(req.query ?? {});
			const loaded = await loadClinicAndPatientForStatutoryForm(
				tx,
				organizationId,
				params.data.patientId,
			);
			if (!loaded) {
				return reply.code(404).send({
					error: "PatientNotFound",
					message: "Пациент не найден.",
				});
			}
			if (loaded.countryCode !== "RU") {
				return reply.code(422).send({
					error: "JurisdictionNotSupported",
					message: "Форма отказа от передачи данных в ЕГИСЗ доступна только для клиник с юрисдикцией RU.",
				});
			}
			const doc = renderEgiszRefusalA4(loaded.clinic, loaded.patient, {
				reason: query.success ? query.data.reason : "declined_snils",
			});
			return reply.send(doc);
		},
	});

	// 4. Record Official EGISZ Refusal (`egisz_opt_out`) in patient_consents + return A4 HTML
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/documents/statutory/egisz-refusal/:patientId",
		permission: { anyOf: ["clinical.write", "patients.write"] },
		idempotency: "optional_header",
		paramsSchema: patientIdParamsSchema,
		bodySchema: egiszRefusalPostBodySchema,
		authOptions: statutoryAuthOptions,
		onHandlerError: (err, reply) => {
			if (err instanceof StatutoryRouteError) {
				void reply.code(err.statusCode).send(err.body);
				return true;
			}
			return false;
		},
		handler: async ({ organizationId, tx, req, reply }) => {
			const params = patientIdParamsSchema.safeParse(req.params);
			const body = egiszRefusalPostBodySchema.safeParse(req.body ?? {});
			if (!params.success || !body.success) {
				throw new StatutoryRouteError(400, {
					error: "ValidationError",
					message: "Проверьте параметры оформления отказа от передачи данных в ЕГИСЗ.",
				});
			}
			const loaded = await loadClinicAndPatientForStatutoryForm(
				tx,
				organizationId,
				params.data.patientId,
			);
			if (!loaded) {
				throw new StatutoryRouteError(404, {
					error: "PatientNotFound",
					message: "Пациент не найден.",
				});
			}
			if (loaded.countryCode !== "RU") {
				throw new StatutoryRouteError(422, {
					error: "JurisdictionNotSupported",
					message: "Форма отказа от передачи данных в ЕГИСЗ доступна только для клиник с юрисдикцией RU.",
				});
			}
			const identity = getRequestIdentity(req);
			const access = evaluateClinicalAccess(identity.role, {
				clinicalRole: identity.clinicalRole ?? null,
				canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
				specialties: identity.specialties ?? null,
			});
			if (loaded.patientStatus === "archived" && !access.hasClinicalAccess) {
				throw new StatutoryRouteError(403, {
					error: "PermissionDenied",
					permission: "patients.archived.read",
					message: "Оформление отказа ЕГИСЗ для архивированного пациента доступно только клиническому персоналу.",
				});
			}
			const refusal = await recordEgiszRefusalInTx(
				tx,
				organizationId,
				params.data.patientId,
				{
					reason: body.data.reason,
					customNote: body.data.customNote,
					issueDateRu: body.data.issueDateRu,
				},
			);
			const document = renderEgiszRefusalA4(loaded.clinic, loaded.patient, {
				reason: body.data.reason,
				customNote: body.data.customNote,
				issueDateRu: body.data.issueDateRu,
			});
			return reply.code(201).send({ refusal, document });
		},
	});

	// 5. List country_fiscal_codes (W17: 17-digit UZ IKPU & RF KND 1151156 Code 1/2)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/documents/cis-fiscal-codes",
		permission: { anyOf: ["clinical.read", "finance.read", "settings.read"] },
		querySchema: listFiscalCodesQuerySchema,
		authOptions: statutoryAuthOptions,
		handler: async ({ organizationId, tx, req, reply }) => {
			const query = listFiscalCodesQuerySchema.safeParse(req.query ?? {});
			if (!query.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные фильтры фискальных кодов СНГ.",
				});
			}
			const items = await listCountryFiscalCodesInTx(
				tx,
				organizationId,
				query.data.countryCode,
				query.data.limit ?? 200,
			);
			return reply.send({ items });
		},
	});

	// 6. Upsert country_fiscal_codes entry (validates 17-digit UZ IKPU & KND 1151156 Code 1/2)
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/documents/cis-fiscal-codes",
		permission: { anyOf: ["finance.write", "settings.write"] },
		idempotency: "optional_header",
		bodySchema: upsertFiscalCodeBodySchema,
		authOptions: statutoryAuthOptions,
		onHandlerError: (err, reply) => {
			if (err instanceof FiscalCodeServiceNotFoundError) {
				reply.code(404).send({
					error: "ServiceCatalogItemNotFound",
					message: err.message,
				});
				return true;
			}
			if (err instanceof FiscalCodeValidationError) {
				reply.code(422).send({
					error: "FiscalCodeValidationError",
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ organizationId, tx, req, reply }) => {
			const body = upsertFiscalCodeBodySchema.safeParse(req.body);
			if (!body.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные данные фискального кода услуги.",
					issues: body.error.issues,
				});
			}
			const record = await upsertCountryFiscalCodeInTx(tx, organizationId, {
				serviceCatalogItemId: body.data.serviceCatalogItemId,
				countryCode: body.data.countryCode,
				fiscalCode: body.data.fiscalCode,
				packageCode: body.data.packageCode,
				taxDeductionCode: body.data.taxDeductionCode,
				metadataJson: body.data.metadataJson,
			});
			return reply.send({ item: record });
		},
	});
}
