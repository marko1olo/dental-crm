/**
 * apps/api/src/routes/loyaltyModules/loyaltyCertificateRoutes.ts
 *
 * Statutory 54-FZ & Luhn Modulo-10 Gift Certificates Router.
 * Mandate 8b Sweet Spot Architecture (<= 150 lines).
 */

import {
	validateLuhn16Certificate,
	issueCertificateSchema,
	redeemCertificateSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { extractIdempotencyKey, isValidUuid } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import {
	CertificateIssuanceError,
	executeIssueGiftCertificate,
	lookupGiftCertificateBySerial,
} from "./certificateIssuance.js";
import {
	executeRedeemGiftCertificate,
	listGiftCertificates,
} from "./certificateRedemption.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../security/financeWriteGuard.js";

const LOYALTY_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;
const LOYALTY_READ_PERMISSION = {
	anyOf: ["patients.read", "finance.read", "communications.read"],
} as const;

const validateCertificateBodySchema = z
	.object({
		serialNumber: z.string().trim().optional(),
		serial: z.string().trim().optional(),
	})
	.strict();

class CertificateIssueValidationError extends Error {
	readonly statusCode: number;
	readonly errors?: unknown;

	constructor(statusCode: number, message: string, errors?: unknown) {
		super(message);
		this.name = "CertificateIssueValidationError";
		this.statusCode = statusCode;
		if (errors !== undefined) {
			this.errors = errors;
		}
	}
}

export async function registerLoyaltyCertificateRoutes(app: FastifyInstance) {
	/**
	 * Выпуск нового подарочного сертификата клиники (16-значный Luhn-серийный номер)
	 * Фискализация аванса по 54-ФЗ (тег 1214) и предмет расчета 1212 = 10
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/certificates/issue",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: LOYALTY_AUTH,
		idempotency: "optional_header",
		onHandlerError: async (err, reply) => {
			if (err instanceof CertificateIssuanceError) {
				await reply.status(err.statusCode).send({
					error: err.code,
					message: err.message,
				});
				return true;
			}
			if (err instanceof CertificateIssueValidationError) {
				await reply.status(err.statusCode).send({
					message: err.message,
					...(err.errors !== undefined ? { errors: err.errors } : {}),
				});
				return true;
			}
			return false;
		},
		execute: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
				});
			}

			const parsed = issueCertificateSchema.safeParse(request.body);
			if (!parsed.success) {
				throw new CertificateIssueValidationError(
					400,
					"Некорректные параметры выпуска сертификата",
					parsed.error.format(),
				);
			}

			const certDto = await executeIssueGiftCertificate(
				orgId,
				parsed.data,
				idempotencyKey,
				tx,
				principal.fullName ?? null,
			);
			if (!certDto) {
				throw new CertificateIssueValidationError(500, "Не удалось выпустить сертификат");
			}

			if (idempotencyKey && certDto.replayed) {
				reply.header("idempotency-replayed", "true");
			}

			return reply.status(certDto.replayed ? 200 : 201).send({
				success: true,
				certificate: certDto,
			});
		},
	});

	/**
	 * Валидация подарочного сертификата через реальную базу (POST /api/loyalty/certificates/validate)
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/certificates/validate",
		permission: LOYALTY_READ_PERMISSION,
		authOptions: LOYALTY_AUTH,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsedBody = validateCertificateBodySchema.safeParse(request.body ?? {});
			if (!parsedBody.success) {
				return reply.status(400).send({
					valid: false,
					exists: false,
					message: "Некорректные параметры запроса валидации сертификата",
				});
			}
			const rawSerial = (parsedBody.data.serialNumber || parsedBody.data.serial || "").trim();

			if (!validateLuhn16Certificate(rawSerial)) {
				return reply.status(400).send({
					valid: false,
					exists: false,
					message: "Недействительный 16-значный номер сертификата (ошибка контрольной суммы Luhn)",
				});
			}

			const res = await lookupGiftCertificateBySerial(orgId, rawSerial, tx);
			if (!res.found || !res.certificate) {
				return reply.status(404).send({
					valid: true,
					exists: false,
					message: "Сертификат с указанным номером не найден в базе данных клиники",
				});
			}

			return reply.send({
				valid: true,
				exists: true,
				certificate: res.certificate,
			});
		},
	});

	/**
	 * Списание средств с подарочного сертификата в счет оплаты лечения
	 * Фискальный зачёт аванса по 54-ФЗ (тег 1215), метод оплаты "certificate" (SEV-1)
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/certificates/redeem",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: LOYALTY_AUTH,
		idempotency: "domain_managed",
		execute: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
				});
			}

			const parsed = redeemCertificateSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.status(400).send({
					message: "Некорректные параметры списания сертификата",
					errors: parsed.error.format(),
				});
			}

			if (!validateLuhn16Certificate(parsed.data.serialNumber)) {
				return reply.status(400).send({
					message: "Недействительный номер сертификата (ошибка контрольной суммы Luhn)",
				});
			}

			const result = await executeRedeemGiftCertificate(
				orgId,
				parsed.data,
				idempotencyKey,
				tx,
				new Date(),
				principal.fullName ?? null,
			);

			if ("notFound" in result) {
				return reply.status(404).send({ message: result.message });
			}
			if ("error" in result) {
				return reply.status(result.code ?? 400).send({ message: result.message });
			}

			if (result.replayed) {
				reply.header("idempotency-replayed", "true");
			}

			return reply.status(200).send(result);
		},
	});

	/**
	 * Журнал выпущенных подарочных сертификатов клиники
	 */
	defineTenantQuery(app, {
		path: "/api/loyalty/certificates/list",
		permission: LOYALTY_READ_PERMISSION,
		authOptions: LOYALTY_AUTH,
		handler: async ({ organizationId: orgId, tx, reply }) => {
			const certificates = await listGiftCertificates(orgId, tx);
			return reply.send({ certificates });
		},
	});
}
