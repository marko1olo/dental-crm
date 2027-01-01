import crypto from "node:crypto";
import { normalizeInternationalPhoneToE164 } from "@dental/shared";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { recordAuditEvent } from "../../audit.js";
import { defineStreamRoute, defineTenantMutation } from "../../core/routeFactories.js";
import {
	getDocumentById,
	issueGeneratedDocumentInDb,
	writeStampedDocumentSnapshot,
} from "../../db/documentQuery.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import * as schema from "../../db/schema.js";
import { renderDocumentHtml } from "../../documents/renderDocument.js";
import { getRequestIdentity } from "../../security/identity.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import { sanitizeConsentSignatureSvg } from "../../utils/signatureSvgSanitize.js";
import { syncDocumentToPatientConsent } from "../consents/queries.js";
import {
	buildSignerDisplaySummary,
	getActivePepAgreementInTx,
	recordUnifiedDocumentSignatureInTx,
} from "../../services/medlegal/signingEngine/index.js";
import {
	issuePepSmsOtpInTx,
	maskPhoneForLog,
	normalizeOtpPhone,
	type VerifyPepOtpOutcome,
	verifyPepOtpInTx,
} from "./pepOtpCore.js";
import { isTrustProxyEnabled } from "../../lib/trustProxy.js";
import { clinicalDocKinds, isReceptionistAllowedPrimaryDoc } from "./query.js";
import { apiError, resolveDocumentRenderContext } from "./shared.js";

function readHeaderString(value: string | string[] | undefined): string | undefined {
	if (typeof value === "string") {
		const trimmed = value.trim();
		return trimmed.length > 0 ? trimmed : undefined;
	}
	if (Array.isArray(value) && typeof value[0] === "string") {
		const trimmed = value[0].trim();
		return trimmed.length > 0 ? trimmed : undefined;
	}
	return undefined;
}

function mapOtpFailureToHttp(outcome: Extract<VerifyPepOtpOutcome, { ok: false }>): {
	ok: false;
	statusCode: number;
	error: string;
	message: string;
} {
	if (outcome.reason === "attempts_exceeded") {
		return {
			ok: false,
			statusCode: 429,
			error: "OtpAttemptsExceeded",
			message: "Превышено число попыток ввода СМС-кода. Запросите новый код.",
		};
	}
	if (outcome.reason === "wrong_document") {
		return {
			ok: false,
			statusCode: 400,
			error: "OtpWrongDocument",
			message: "СМС-код ПЭП выдан для другого документа. Запросите код для текущего документа.",
		};
	}
	if (outcome.reason === "invalid_code") {
		return {
			ok: false,
			statusCode: 400,
			error: "InvalidOtpCode",
			message: "Неверный код подтверждения.",
		};
	}
	return {
		ok: false,
		statusCode: 400,
		error: "OtpNotFoundOrExpired",
		message: "Код не запрашивался или срок его действия истек.",
	};
}

const documentSignatureParamsSchema = z
	.object({
		id: z.string().uuid("Некорректный идентификатор документа (ожидается UUID)"),
	})
	.strict();

const submitDocumentSignatureSchema = z
	.object({
		signatureSvg: z.string().optional(),
		mode: z
			.enum([
				"simple_electronic_signature",
				"paper_signed",
				"tablet_canvas",
				"pep_sms",
			])
			.default("simple_electronic_signature"),
		signedAt: z.string().optional(),
		recipientFullName: z.string().optional(),
		recipientRole: z.string().optional(),
		signedByName: z.string().optional(),
		staffFullName: z.string().optional(),
		staffRole: z.string().optional(),
		pepCode: z.string().optional(),
		phoneNumber: z.string().optional(),
		signingChannelOrigin: z
			.enum([
				"clinic_tablet",
				"patient_sms_link",
				"patient_portal",
				"reception_kiosk",
				"doctor_desktop",
			])
			.optional(),
		auditContext: z
			.object({
				ipAddress: z.string().optional(),
				sessionId: z.string().optional(),
				userAgent: z.string().optional(),
			})
			.strict()
			.optional(),
	})
	.strict()
	.superRefine((val, ctx) => {
		if (val.mode === "pep_sms" && !val.pepCode?.trim()) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["pepCode"],
				message: "Для ПЭП по СМС обязателен одноразовый код подтверждения.",
			});
		}
		if (val.mode !== "pep_sms" && (!val.signatureSvg || val.signatureSvg.trim().length === 0)) {
			ctx.addIssue({
				code: z.ZodIssueCode.custom,
				path: ["signatureSvg"],
				message: "Подпись пациента обязательна",
			});
		}
	});

const sendPepSmsSchema = z
	.object({
		patientId: z.string().uuid("Идентификатор пациента должен быть валидным UUID"),
		phone: z.string().trim().min(6).max(32),
		documentId: z.string().uuid().optional(),
	})
	.strict();

const verifyPepSmsSchema = z
	.object({
		patientId: z.string().uuid("Идентификатор пациента должен быть валидным UUID"),
		phone: z.string().trim().min(6).max(32).optional(),
		documentId: z.string().uuid().optional(),
		code: z.string().trim().min(4).max(8),
	})
	.strict();

function canonicalPhoneForMatch(
	raw: string,
	defaultCountryCode: string,
): string {
	const trimmed = raw.trim();
	if (!trimmed) return "";
	const normalized = normalizeInternationalPhoneToE164(trimmed, defaultCountryCode);
	if (normalized) return normalized;
	return trimmed.replace(/\D/g, "");
}

class PepSmsRouteError extends Error {
	constructor(
		public readonly statusCode: 400 | 403 | 404,
		public readonly body: Record<string, unknown>,
	) {
		super(String(body.message ?? "PEP SMS error"));
	}
}

export async function register(app: FastifyInstance) {
	const signatureAuthOptions = {
		allowClinicTokenWithoutStaff: false,
		requireStaffToken: true,
	} as const;
	const signaturePermission = { anyOf: ["clinical.write", "patients.write"] } as const;

	/**
	 * [DOC-06] Защищенная серверная генерация одноразового СМС-кода ПЭП (63-ФЗ)
	 * Персистентное сохранение в PostgreSQL 18 (portal_otp_codes)
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/documents/pep-sms/send",
		permission: signaturePermission,
		idempotency: "optional_header",
		authOptions: signatureAuthOptions,
		onHandlerError: (err, reply) => {
			if (err instanceof PepSmsRouteError) {
				void reply.code(err.statusCode).send(err.body);
				return true;
			}
			return false;
		},
		handler: async ({ organizationId: orgId, tx, req, reply }) => {
			const parseResult = sendPepSmsSchema.safeParse(req.body);
			if (!parseResult.success) {
				throw new PepSmsRouteError(400, apiError("Некорректные параметры запроса СМС-кода"));
			}

			const { patientId, phone, documentId } = parseResult.data;
			const cleanPhone = normalizeOtpPhone(phone);
			if (cleanPhone.replace(/\D/g, "").length < 6) {
				throw new PepSmsRouteError(400, apiError("Некорректный номер телефона пациента"));
			}

			const patient = await getPatientByIdFromDb(orgId, patientId, tx);
			if (!patient) {
				throw new PepSmsRouteError(404, apiError("Пациент не найден"));
			}
			const [orgRow] = await tx
				.select({
					name: schema.organizations.name,
					countryCode: schema.organizations.countryCode,
				})
				.from(schema.organizations)
				.where(eq(schema.organizations.id, orgId))
				.limit(1);
			const orgCountryCode = orgRow?.countryCode?.trim().toUpperCase() || "RU";

			const storedPatientPhone = patient.phone?.trim() ?? "";
			const storedPhoneCanonical = canonicalPhoneForMatch(storedPatientPhone, orgCountryCode);
			const requestedPhoneCanonical = canonicalPhoneForMatch(cleanPhone, orgCountryCode);
			if (storedPhoneCanonical.replace(/\D/g, "").length < 6) {
				throw new PepSmsRouteError(
					400,
					apiError("В карте пациента не указан номер телефона для отправки СМС-кода ПЭП."),
				);
			}
			if (requestedPhoneCanonical !== storedPhoneCanonical) {
				throw new PepSmsRouteError(403, {
					error: "PhoneMismatch",
					message: "Номер телефона не совпадает с номером в карте пациента.",
				});
			}
			const verifiedPatientPhone = normalizeOtpPhone(storedPatientPhone);
			if (documentId) {
				const doc = await getDocumentById(orgId, documentId, tx);
				if (!doc || doc.patientId !== patientId) {
					throw new PepSmsRouteError(404, apiError("Документ пациента не найден"));
				}
			}

			const clinicBrand = orgRow?.name?.trim() || "";

			const now = new Date();
			const sendOutcome = await issuePepSmsOtpInTx({
				tx,
				organizationId: orgId,
				patientId,
				phone: verifiedPatientPhone,
				clinicId: undefined,
				documentId,
				dedupeScopeKey: documentId || patientId,
				enforceCooldown: true,
				cooldownMs: 60_000,
				ttlMs: 180_000,
				now,
				smsBody: (otpCode) =>
					clinicBrand
						? `Код ПЭП ${clinicBrand} для подписания документа: ${otpCode}. Действителен 3 минуты.`
						: `Код ПЭП для подписания документа: ${otpCode}. Действителен 3 минуты.`,
			});

			if (sendOutcome.status === "rate_limited") {
				return reply.code(429).send({
					error: "RateLimitExceeded",
					message: `Повторная отправка кода возможна через ${sendOutcome.retryAfterSec} сек.`,
					cooldownSeconds: sendOutcome.retryAfterSec,
				});
			}

			req.log.info(
				{
					orgId,
					patientId,
					documentId: documentId ?? null,
					phoneMasked: sendOutcome.maskedPhone,
					outboxId: sendOutcome.outboxId,
				},
				"[PEP-SMS] Код ПЭП сохранён в portal_otp_codes и поставлен в communication_outbox",
			);

			return reply.send({
				success: true,
				smsSent: true,
				cooldownSeconds: 60,
				expiresInSeconds: 180,
				targetPhone: sendOutcome.maskedPhone,
			});
		},
	});

	/**
	 * [DOC-06] Серверная валидация одноразового СМС-кода ПЭП в PostgreSQL 18 (без преждевременного сжигания consumedAt)
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/documents/pep-sms/verify",
		permission: signaturePermission,
		idempotency: "optional_header",
		authOptions: signatureAuthOptions,
		handler: async ({ organizationId: orgId, tx, req, reply }) => {
			const parseResult = verifyPepSmsSchema.safeParse(req.body);
			if (!parseResult.success) {
				return reply.code(400).send(apiError("Некорректный формат кода"));
			}

			const { patientId, documentId, code } = parseResult.data;
			const enteredCode = code.trim();
			const now = new Date();

			const verifyOutcome = await verifyPepOtpInTx({
				tx,
				organizationId: orgId,
				patientId,
				enteredCode,
				consume: false,
				documentId,
				now,
			});

			if (!verifyOutcome.ok) {
				const mapped = mapOtpFailureToHttp(verifyOutcome);
				return reply.code(mapped.statusCode).send({
					error: mapped.error,
					message: mapped.message,
				});
			}

			return reply.send({
				verified: true,
				verifiedAt: now.toISOString(),
				otpId: verifyOutcome.otpId,
			});
		},
	});

	/**
	 * [DOC-03] & [DOC-04] Персистирование подписи пациента (Canvas / ПЭП) в generated_documents и patient_consents
	 * с обязательной фиксацией юридического следа в audit_events (63-ФЗ)
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/documents/:id/signature",
		permission: signaturePermission,
		authOptions: signatureAuthOptions,
		handler: async ({ organizationId: orgId, runReadTx, runWriteTx, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send(apiError("Некорректный заголовок Idempotency-Key (ожидается UUID)"));
			}

			const paramsParsed = documentSignatureParamsSchema.safeParse(request.params);
			if (!paramsParsed.success) {
				return reply.code(400).send(apiError("Некорректный идентификатор документа"));
			}
			const { id } = paramsParsed.data;

			const parseResult = submitDocumentSignatureSchema.safeParse(request.body);
			if (!parseResult.success) {
				return reply.code(400).send(apiError("Некорректный payload подписи документа"));
			}

			const identity = getRequestIdentity(request);
			const access = evaluateClinicalAccess(identity.role, {
				clinicalRole: identity.clinicalRole ?? null,
				canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
				specialties: identity.specialties ?? null,
			});

			const {
				signatureSvg: rawSignatureSvg,
				mode,
				signedAt,
				recipientFullName,
				recipientRole,
				signedByName,
				staffFullName,
				staffRole,
				pepCode,
				phoneNumber,
				signingChannelOrigin,
				auditContext,
			} = parseResult.data;

			const sanitizedSignatureSvg = sanitizeConsentSignatureSvg(rawSignatureSvg);
			if (!sanitizedSignatureSvg.ok) {
				return reply.code(400).send(apiError(sanitizedSignatureSvg.message));
			}
			const signatureSvg = sanitizedSignatureSvg.value;

			const trimmedPepCode = pepCode?.trim() || "";
			const requiresSmsOtp = mode === "pep_sms" || trimmedPepCode.length > 0;
			if (mode === "pep_sms" && !trimmedPepCode) {
				return reply.code(400).send(apiError("Для ПЭП по СМС обязателен одноразовый код подтверждения."));
			}

			const prep = await runReadTx(async (tx) => {
				const existing = await getDocumentById(orgId, id, tx);
				if (!existing) {
					return { ok: false as const, status: 404, body: apiError("Документ не найден") };
				}

				if (
					clinicalDocKinds.has(existing.kind) &&
					!access.hasClinicalAccess &&
					!isReceptionistAllowedPrimaryDoc(existing.kind, identity.role)
				) {
					return {
						ok: false as const,
						status: 403,
						body: {
							error: "PermissionDenied",
							permission: "clinical.document.sign",
							role: identity.role,
							message:
								"Подписание клинических медицинских документов недоступно для вашей роли (152-ФЗ / 323-ФЗ ст. 13).",
						},
					};
				}

				if (existing.status === "voided") {
					return { ok: false as const, status: 409, body: apiError("Аннулированный документ нельзя подписать") };
				}

				if (existing.signatureSvg || existing.cryptoSignaturePkcs7) {
					return {
						ok: false as const,
						status: 409,
						body: apiError("Документ уже подписан. Повторное подписание или перезапись подписи запрещены."),
					};
				}

				const patient = await getPatientByIdFromDb(orgId, existing.patientId, tx);
				if (!patient) {
					return { ok: false as const, status: 404, body: apiError("Пациент не найден") };
				}

				if (patient.status === "archived" && !access.hasClinicalAccess) {
					return {
						ok: false as const,
						status: 403,
						body: {
							error: "PermissionDenied",
							permission: "patients.archived.read",
							role: identity.role,
							message:
								"Отказ в доступе к документам архивированного пациента (152-ФЗ / 323-ФЗ ст. 13).",
						},
					};
				}

				// Неблокирующий аудит наличия соглашения о ПЭП / ПДн (ст. 6 63-ФЗ, без блокировки CTA 8e)
				const [pepAgreementConsent] = await tx
					.select({ id: schema.patientConsents.id })
					.from(schema.patientConsents)
					.where(
						and(
							eq(schema.patientConsents.organizationId, orgId),
							eq(schema.patientConsents.patientId, existing.patientId),
							isNull(schema.patientConsents.revokedAt),
							inArray(schema.patientConsents.kind, [
								"personal_data_processing_consent",
								"informed_consent",
							]),
						),
					)
					.limit(1);

				const renderContext = await resolveDocumentRenderContext(
					orgId,
					existing.patientId,
					request.log,
					tx,
				);

				return {
					ok: true as const,
					existing,
					patient,
					renderContext,
					hasPepAgreement: Boolean(pepAgreementConsent),
				};
			});

			if (!prep.ok) {
				return reply.code(prep.status).send(prep.body);
			}

			const { existing, patient, renderContext, hasPepAgreement } = prep;

			const effectiveSignedAt = signedAt || new Date().toISOString();
			const effectiveRecipientName =
				recipientFullName || signedByName || patient.fullName || "";
			const effectiveStaffName = staffFullName || identity.fullName || "";

			const effectiveSignatureSvg =
				signatureSvg && signatureSvg.trim().length > 0
					? signatureSvg
					: buildSignerDisplaySummary(
							effectiveRecipientName,
							phoneNumber || patient.phone,
							effectiveSignedAt,
							mode === "paper_signed" ? "handwritten_paper_scan" : "pep_63fz_sms",
							existing.frozenPdfSha256,
						);
			const effectiveSignatureType =
				mode === "pep_sms"
					? ("pep_sms" as const)
					: signatureSvg
						? ("pep_canvas" as const)
						: ("pep_sms" as const);

			const trustProxy = isTrustProxyEnabled(process.env, request.log);
			const serverForwardedIp = trustProxy
				? readHeaderString(request.headers["x-forwarded-for"])
						?.split(",")[0]
						?.trim()
				: undefined;
			const clientIp =
				request.ip ||
				serverForwardedIp ||
				auditContext?.ipAddress ||
				"не определён";
			const userAgent =
				readHeaderString(request.headers["user-agent"]) ||
				auditContext?.userAgent ||
				"Dente-Client";
			const sessionId =
				identity.sessionId ||
				readHeaderString(request.headers["x-session-id"]) ||
				auditContext?.sessionId ||
				null;

			const attestationLabel =
				mode === "paper_signed"
					? "Подписано собственноручно на бумажном носителе."
					: requiresSmsOtp
						? "Подписано ПЭП 63-ФЗ (подтверждено одноразовым СМС-кодом)."
						: mode === "tablet_canvas"
							? "Графическая отметка подписи на планшете (без СМС-подтверждения ПЭП)."
							: "Электронная подпись в клинике (без СМС-подтверждения).";

			const signatureAttestation = {
				mode: mode === "paper_signed" ? ("paper_signed" as const) : ("simple_electronic_signature" as const),
				signedAt: effectiveSignedAt,
				recipientFullName: effectiveRecipientName,
				recipientRole: recipientRole || "пациент",
				staffFullName: effectiveStaffName,
				staffRole: staffRole || identity.role || "сотрудник",
				// NOTE: documentIssueSignatureAttestationSchema in packages/shared currently enforces z.literal(true).
				identityChecked: true as const,
				documentOpenedAndChecked: true as const,
				recipientSigned: true as const,
				clinicRepresentativeSigned: true as const,
				note: `${attestationLabel} IP: ${clientIp}${sessionId ? `, Сессия: ${sessionId}` : ""}${signingChannelOrigin ? `, Канал: ${signingChannelOrigin}` : ""}${hasPepAgreement ? ", Соглашение ПЭП зафиксировано" : ""}`,
			};

			const txResult = await runWriteTx(async (tx) => {
				const [lockedDoc] = await tx
					.select()
					.from(schema.generatedDocuments)
					.where(
						and(
							eq(schema.generatedDocuments.organizationId, orgId),
							eq(schema.generatedDocuments.id, id),
						),
					)
					.orderBy(asc(schema.generatedDocuments.id))
					.for("update");

				if (!lockedDoc) {
					return { ok: false as const, statusCode: 404, error: "NotFound", message: "Документ не найден" };
				}
				if (lockedDoc.status === "voided") {
					return { ok: false as const, statusCode: 409, error: "Conflict", message: "Аннулированный документ нельзя подписать" };
				}
				if (lockedDoc.signatureSvg || lockedDoc.cryptoSignaturePkcs7) {
					return {
						ok: false as const,
						statusCode: 409,
						error: "Conflict",
						message: "Документ уже подписан. Повторное подписание или перезапись подписи запрещены.",
					};
				}

				let verifiedOtpPhone: string | null = null;
				let verifiedOtpHash: string | null = null;
				let verifiedOtpOutboxId: string | null = null;
				if (requiresSmsOtp) {
					const otpOutcome = await verifyPepOtpInTx({
						tx,
						organizationId: orgId,
						patientId: existing.patientId,
						enteredCode: trimmedPepCode,
						consume: true,
						documentId: existing.id,
						targetEntityType: "document",
						targetEntityId: existing.id,
						now: new Date(),
					});
					if (!otpOutcome.ok) {
						return mapOtpFailureToHttp(otpOutcome);
					}
					verifiedOtpPhone = otpOutcome.phone;
					verifiedOtpHash = otpOutcome.codeHash;
					verifiedOtpOutboxId = otpOutcome.outboxId;
				}

				const resolvedRoleNormalized =
					recipientRole === "legal_representative" ? "legal_representative" : "patient";
				const activePepAgreement = await getActivePepAgreementInTx(
					tx,
					orgId,
					existing.patientId,
					resolvedRoleNormalized,
				);
				const resolvedChannelOrigin =
					signingChannelOrigin === "patient_sms_link"
						? ("sms_link" as const)
						: signingChannelOrigin === "clinic_tablet" ||
							  signingChannelOrigin === "reception_kiosk" ||
							  signingChannelOrigin === "doctor_desktop"
							? ("in_clinic_kiosk" as const)
							: mode === "paper_signed"
								? ("paper_scan" as const)
								: ("in_clinic_kiosk" as const);
				const resolvedLegalClass =
					mode === "paper_signed"
						? ("handwritten_paper_scan" as const)
						: requiresSmsOtp
							? ("pep_63fz_sms" as const)
							: mode === "tablet_canvas"
								? ("touch_vector_advisory" as const)
								: ("pep_63fz_portal" as const);
				const resolvedVerificationLevel =
					mode === "paper_signed"
						? ("paper_archive_attested" as const)
						: requiresSmsOtp
							? ("verified_sms_otp" as const)
							: ("advisory_vector_only" as const);

				let stampedHtmlToWrite: string | null = null;
				if (lockedDoc.status === "draft") {
					const issuedDocumentCandidate = {
						...existing,
						status: "issued" as const,
						issuedAt: effectiveSignedAt,
						signatureAttestation,
						signatureSvg: effectiveSignatureSvg,
					};
					const issuedHtml = renderDocumentHtml(
						issuedDocumentCandidate,
						patient,
						renderContext,
					);

					const issuedDoc = await issueGeneratedDocumentInDb(orgId, id, {
						issuedByUserId: identity.userId ?? null,
						issuedAt: effectiveSignedAt,
						snapshotHtml: issuedHtml,
						signatureAttestation,
						signatureSvg: effectiveSignatureSvg,
						signatureType: effectiveSignatureType,
						skipSignatureInsert: true,
						tx,
					});
					if (!issuedDoc) {
						return {
							ok: false as const,
							statusCode: 409,
							error: "Conflict",
							message: "Документ уже подписан или аннулирован. Повторное подписание запрещено.",
						};
					}
					const draftDocSha256 =
						issuedDoc.issuedSnapshotSha256 ||
						crypto.createHash("sha256").update(issuedHtml, "utf8").digest("hex");
					await recordUnifiedDocumentSignatureInTx(tx, {
						organizationId: orgId,
						documentId: existing.id,
						patientId: existing.patientId,
						signerName: effectiveRecipientName || "Пациент (ПЭП 63-ФЗ)",
						signerRole: resolvedRoleNormalized,
						legalSignatureClass: resolvedLegalClass,
						verificationLevel: resolvedVerificationLevel,
						signingChannelOrigin: resolvedChannelOrigin,
						documentSha256: draftDocSha256,
						frozenPdfSha256: lockedDoc.frozenPdfSha256 ?? null,
						pepAgreementId: activePepAgreement?.id ?? null,
						smsOutboxId: verifiedOtpOutboxId,
						pepCodeHash: verifiedOtpHash,
						signatureSvg: effectiveSignatureSvg,
						actorUserId: identity.userId ?? null,
						trustedPhoneE164: verifiedOtpPhone ?? phoneNumber ?? patient.phone ?? null,
						acceptPepAgreement: false,
					});
				} else {
					const signedDocumentCandidate = {
						...existing,
						signatureAttestation,
						signatureSvg: effectiveSignatureSvg,
					};
					const signedHtml = renderDocumentHtml(
						signedDocumentCandidate,
						patient,
						renderContext,
					);
					const stampedSha256 = crypto
						.createHash("sha256")
						.update(signedHtml, "utf8")
						.digest("hex");

					const [updatedIssued] = await tx
						.update(schema.generatedDocuments)
						.set({
							signatureSvg: effectiveSignatureSvg,
							signatureAttestation,
						})
						.where(
							and(
								eq(schema.generatedDocuments.organizationId, orgId),
								eq(schema.generatedDocuments.id, id),
								isNull(schema.generatedDocuments.signatureSvg),
								isNull(schema.generatedDocuments.cryptoSignaturePkcs7),
							),
						)
						.returning({ id: schema.generatedDocuments.id });

					if (!updatedIssued) {
						return {
							ok: false as const,
							statusCode: 409,
							error: "Conflict",
							message: "Документ уже подписан. Повторное подписание или перезапись подписи запрещены.",
						};
					}

					stampedHtmlToWrite = signedHtml;
					const docSha256 = lockedDoc.issuedSnapshotSha256 || stampedSha256;
					await recordUnifiedDocumentSignatureInTx(tx, {
						organizationId: orgId,
						documentId: existing.id,
						patientId: existing.patientId,
						signerName: effectiveRecipientName || "Пациент (ПЭП 63-ФЗ)",
						signerRole: resolvedRoleNormalized,
						legalSignatureClass: resolvedLegalClass,
						verificationLevel: resolvedVerificationLevel,
						signingChannelOrigin: resolvedChannelOrigin,
						documentSha256: docSha256,
						frozenPdfSha256: lockedDoc.frozenPdfSha256 ?? null,
						pepAgreementId: activePepAgreement?.id ?? null,
						smsOutboxId: verifiedOtpOutboxId,
						pepCodeHash: verifiedOtpHash,
						signatureSvg: effectiveSignatureSvg,
						actorUserId: identity.userId ?? null,
						trustedPhoneE164: verifiedOtpPhone ?? phoneNumber ?? patient.phone ?? null,
						acceptPepAgreement: false,
					});
				}

				await syncDocumentToPatientConsent(
					orgId,
					existing.patientId,
					existing.kind,
					existing.id,
					new Date(effectiveSignedAt),
					tx,
				);

				const rawAuditPhone = verifiedOtpPhone || phoneNumber || patient.phone || null;
				await recordAuditEvent({
					organizationId: orgId,
					actorUserId: identity.userId ?? null,
					entityType: "generated_document",
					entityId: existing.id,
					action: "document_signed_pep_63fz",
					reason: JSON.stringify({
						law: "63-FZ",
						mode,
						signedAt: effectiveSignedAt,
						patientId: existing.patientId,
						patientName: effectiveRecipientName,
						phone: rawAuditPhone ? maskPhoneForLog(rawAuditPhone) : null,
						clientIp,
						userAgent,
						sessionId,
						pepCodeVerified: requiresSmsOtp,
						hasPepAgreement,
						signingChannelOrigin: signingChannelOrigin ?? null,
					}),
					tx,
				});

				return { ok: true as const, stampedHtmlToWrite };
			});

			if (!txResult.ok) {
				return reply.code(txResult.statusCode).send({
					error: txResult.error,
					message: txResult.message,
				});
			}

			let snapshotStatus: "saved" | "pending_retry" | "skipped" = "skipped";
			let snapshotWarning: string | undefined;
			if (txResult.stampedHtmlToWrite) {
				try {
					await writeStampedDocumentSnapshot(id, txResult.stampedHtmlToWrite);
					snapshotStatus = "saved";
				} catch (snapshotErr: unknown) {
					snapshotStatus = "pending_retry";
					snapshotWarning =
						"Подпись сохранена, но отметка для печати временно не записалась на диск. Повторите выгрузку позже.";
					request.log.error(
						{ err: snapshotErr, documentId: existing.id, organizationId: orgId },
						"[DOC-03/DOC-04] Failed to write stamped document snapshot after commit",
					);
				}
			}

			request.log.info(
				{ documentId: existing.id, patientId: existing.patientId, mode, clientIp },
				"[DOC-03/DOC-04] Подпись пациента сохранена в БД и зафиксирована в audit_events",
			);

			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			return reply.send({
				success: true,
				documentId: existing.id,
				status: "issued",
				signedAt: effectiveSignedAt,
				signatureSvg: effectiveSignatureSvg,
				snapshotStatus,
				...(snapshotWarning !== undefined ? { snapshotWarning } : {}),
			});
		},
	});
}
