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
	listCountryFiscalCodesInTx,
	loadClinicAndPatientForStatutoryForm,
	recordEgiszRefusalInTx,
	recordStandalonePdnConsentInTx,
	renderEgiszRefusalA4,
	renderStandalonePdnConsentA4,
	upsertCountryFiscalCodeInTx,
} from "../../services/documents/statutoryLegalFormsService.js";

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
		allowClinicalPhotoBiometrics: z.boolean().default(true),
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

const statutoryAuthOptions = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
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
			const doc = renderStandalonePdnConsentA4(loaded.clinic, loaded.patient, {
				allowMessengerNotifications:
					query.success && query.data.allowMessengerNotifications === "true",
				allowClinicalPhotoBiometrics:
					!(query.success && query.data.allowClinicalPhotoBiometrics === "false"),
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
		handler: async ({ organizationId, tx, req, reply }) => {
			const params = patientIdParamsSchema.safeParse(req.params);
			const body = pdnPostBodySchema.safeParse(req.body ?? {});
			if (!params.success || !body.success) {
				return reply.code(400).send({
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
				return reply.code(404).send({
					error: "PatientNotFound",
					message: "Пациент не найден.",
				});
			}
			const consent = await recordStandalonePdnConsentInTx(
				tx,
				organizationId,
				params.data.patientId,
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
		handler: async ({ organizationId, tx, req, reply }) => {
			const params = patientIdParamsSchema.safeParse(req.params);
			const body = egiszRefusalPostBodySchema.safeParse(req.body ?? {});
			if (!params.success || !body.success) {
				return reply.code(400).send({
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
				return reply.code(404).send({
					error: "PatientNotFound",
					message: "Пациент не найден.",
				});
			}
			const refusal = await recordEgiszRefusalInTx(
				tx,
				organizationId,
				params.data.patientId,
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
		handler: async ({ organizationId, tx, req, reply }) => {
			const body = upsertFiscalCodeBodySchema.safeParse(req.body);
			if (!body.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные данные фискального кода услуги.",
					issues: body.error.issues,
				});
			}
			try {
				const record = await upsertCountryFiscalCodeInTx(tx, organizationId, {
					serviceCatalogItemId: body.data.serviceCatalogItemId,
					countryCode: body.data.countryCode,
					fiscalCode: body.data.fiscalCode,
					packageCode: body.data.packageCode,
					taxDeductionCode: body.data.taxDeductionCode,
					metadataJson: body.data.metadataJson,
				});
				return reply.send({ item: record });
			} catch (err: unknown) {
				const msg =
					err instanceof Error
						? err.message
						: "Не удалось сохранить фискальный код услуги.";
				return reply.code(422).send({
					error: "FiscalCodeValidationError",
					message: msg,
				});
			}
		},
	});
}
