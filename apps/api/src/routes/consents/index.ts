import { createHash } from "node:crypto";
import { type GeneratedDocument, type Patient, patientAdministrativeProfileSchema } from "@dental/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { definePublicRoute, defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { organizations, patients } from "../../db/schema.js";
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
import { authTokenSecret } from "../../security/authSecret.js";
import { resolvePatientTenantById } from "../../security/publicTokenResolver.js";
import { verifyToken } from "../../utils/cryptoHelper.js";
import { issuePepSmsOtpInTx, normalizeOtpPhone, verifyPepOtpInTx } from "../documents/pepOtpCore.js";
import {
	ConsentDocumentNotFoundError,
	fetchPatientConsentsList,
	mapConsentKindToDocumentKind,
	PatientNotFoundError,
	recordPatientConsentEntry,
} from "./queries.js";
import { generateConsentShareLink } from "./shareLink.js";
import {
	consentKindSchema,
	type ConsentKind,
	publicSignConsentSchema,
	saveConsentBodySchema,
	sendPublicConsentOtpSchema,
	shareConsentLinkSchema,
} from "./types.js";

const consentPatientParamsSchema = z
	.object({
		patientId: z.string().uuid(),
	})
	.strict();

const consentShareInfoQuerySchema = z
	.object({
		token: z.string().trim().min(1).max(4096),
	})
	.strict();

const DANGEROUS_SVG_PATTERNS: RegExp[] = [
	/<\s*script\b/i,
	/<\s*foreignObject\b/i,
	/<\s*iframe\b/i,
	/<\s*object\b/i,
	/<\s*embed\b/i,
	/<\s*animate\b/i,
	/<\s*set\b/i,
	/\bon[a-z]+\s*=/i,
	/javascript\s*:/i,
	/vbscript\s*:/i,
	/data\s*:\s*text\/html/i,
	/(?:xlink:)?href\s*=\s*["']\s*(?:https?:|\/\/|data\s*:\s*image\/svg\+xml)/i,
];

const RASTER_DATA_URI_PREFIX = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\r\n\s]+)$/i;

function sanitizeConsentSignatureSvg(
	rawSvg?: string | null,
): { ok: true; value: string | undefined } | { ok: false; message: string } {
	if (!rawSvg) {
		return { ok: true, value: undefined };
	}
	const trimmed = rawSvg.trim();
	if (!trimmed) {
		return { ok: true, value: undefined };
	}
	for (const pattern of DANGEROUS_SVG_PATTERNS) {
		if (pattern.test(trimmed)) {
			return {
				ok: false,
				message: "Недопустимое содержимое SVG-подписи (обнаружены небезопасные теги или скрипты).",
			};
		}
	}
	if (trimmed.startsWith("data:image/")) {
		const match = RASTER_DATA_URI_PREFIX.exec(trimmed);
		if (!match) {
			return {
				ok: false,
				message: "Недопустимый формат data:image подписи (разрешены только PNG/JPEG/WEBP/GIF base64).",
			};
		}
		const subtype = (match[1] ?? "png").toLowerCase();
		const base64Body = (match[2] ?? "").replace(/\s+/g, "");
		if (!base64Body) {
			return {
				ok: false,
				message: "Пустое изображение подписи.",
			};
		}
		const safeDataUri = `data:image/${subtype};base64,${base64Body}`;
		return {
			ok: true,
			value: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 155" width="360" height="155"><image href="${safeDataUri}" width="360" height="155"/></svg>`,
		};
	}
	if (!/^<svg\b[^>]*>[\s\S]*<\/svg>$/i.test(trimmed)) {
		return {
			ok: false,
			message: "Некорректная структура SVG-подписи.",
		};
	}
	return { ok: true, value: trimmed };
}

const SAFE_HOST_REGEX = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/;

function resolveSafeConsentOrigin(request: FastifyRequest): string {
	const configuredOrigin = process.env.PUBLIC_APP_ORIGIN?.trim();
	if (configuredOrigin) {
		return configuredOrigin.replace(/\/+$/, "");
	}
	const rawHost = Array.isArray(request.headers.host)
		? request.headers.host[0]
		: request.headers.host;
	const host =
		typeof rawHost === "string" && SAFE_HOST_REGEX.test(rawHost.trim())
			? rawHost.trim()
			: "127.0.0.1:5173";
	const rawProto = Array.isArray(request.headers["x-forwarded-proto"])
		? request.headers["x-forwarded-proto"][0]
		: request.headers["x-forwarded-proto"];
	const proto = rawProto === "https" ? "https" : "http";
	return `${proto}://${host}`;
}

const CONSENTS_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

export async function register(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/consents",
		permission: { anyOf: ["clinical.read", "patients.read"] },
		authOptions: CONSENTS_AUTH,
		handler: async ({ organizationId: orgId, tx, request, reply }) => {
			const parsedParams = consentPatientParamsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор пациента (ожидается UUID)",
				});
			}
			const consents = await fetchPatientConsentsList(orgId, parsedParams.data.patientId, tx);
			return reply.send({ consents });
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/patients/:patientId/consents",
		permission: { anyOf: ["clinical.write", "patients.write"] },
		authOptions: CONSENTS_AUTH,
		idempotency: "optional_header",
		onHandlerError: (error, reply) => {
			if (error instanceof PatientNotFoundError) {
				reply.code(404).send({
					error: "PatientNotFound",
					message: error.message,
				});
				return true;
			}
			if (error instanceof ConsentDocumentNotFoundError) {
				reply.code(404).send({
					error: "DocumentNotFound",
					message: error.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ organizationId: orgId, tx, request, reply }) => {
			const parsedParams = consentPatientParamsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор пациента (ожидается UUID)",
				});
			}
			const { patientId } = parsedParams.data;
			const parsed = saveConsentBodySchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные данные согласия",
					details: parsed.error.issues,
				});
			}

			const safeSvg = sanitizeConsentSignatureSvg(parsed.data.signatureSvg);
			if (!safeSvg.ok) {
				return reply.code(400).send({
					error: "ValidationError",
					message: safeSvg.message,
				});
			}

			const result = await recordPatientConsentEntry(
				orgId,
				patientId,
				{
					...parsed.data,
					signatureSvg: safeSvg.value,
				},
				tx,
			);
			return reply.code(201).send(result);
		},
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/patients/:patientId/consents/share-link",
		permission: { anyOf: ["clinical.write", "patients.write"] },
		authOptions: CONSENTS_AUTH,
		handler: async ({ organizationId: orgId, request, reply }) => {
			const parsedParams = consentPatientParamsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор пациента (ожидается UUID)",
				});
			}
			const { patientId } = parsedParams.data;
			const parsed = shareConsentLinkSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры ссылки",
					details: parsed.error.issues,
				});
			}

			const origin = resolveSafeConsentOrigin(request);

			const result = generateConsentShareLink(origin, orgId, patientId, parsed.data, request.log);
			return reply.send(result);
		},
	});

	// Публичный шлюз верификации ссылки подписания согласия
	definePublicRoute(app, {
		method: "GET",
		path: "/api/public/consents/share-info",
		handler: async ({ request, reply }) => {
			const parsedQuery = consentShareInfoQuerySchema.safeParse(request.query ?? {});
			if (!parsedQuery.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Токен подписания обязателен",
				});
			}
			const { token } = parsedQuery.data;

			const payload = verifyToken(token, authTokenSecret());
			const isValidScope = payload && (payload.scope === "cs" || payload.scope === "consent_share");
			const patientId = payload ? String(payload.pid || payload.patientId || "") : "";
			if (!payload || !isValidScope || !patientId) {
				return reply.code(401).send({
					error: "InvalidOrExpiredToken",
					message: "Ссылка для подписания согласия недействительна или срок её действия истёк.",
				});
			}

			const orgId = (payload.oid || payload.orgId) ? String(payload.oid || payload.orgId) : undefined;
			const parsedKind = consentKindSchema.safeParse(payload.k || payload.kind);
			const consentKind: ConsentKind = parsedKind.success ? parsedKind.data : "informed_consent";
			const visitId = (payload.vid || payload.visitId) ? String(payload.vid || payload.visitId) : null;

			let patientName = "Пациент";
			let clinicName = "Стоматологическая клиника";

			try {
				if (orgId) {
					const [pRow, oRow] = await withTenantReadCtx(orgId, async (tx) => {
						const [patient] = await tx
							.select({ fullName: patients.fullName })
							.from(patients)
							.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
							.limit(1);
						const [organization] = await tx
							.select({ name: organizations.name })
							.from(organizations)
							.where(eq(organizations.id, orgId))
							.limit(1);
						return [patient, organization];
					});
					if (pRow?.fullName) patientName = pRow.fullName;
					if (oRow?.name) clinicName = oRow.name;
				}
			} catch (lookupErr) {
				request.log.warn(
					{ err: lookupErr, orgId, patientId },
					"[consents] Не удалось загрузить метаданные для публичной ссылки согласия",
				);
			}

			return reply.send({
				valid: true,
				patientName,
				clinicName,
				title: payload.title || "Информированное добровольное согласие",
				kind: consentKind,
				patientId,
				visitId,
			});
		},
	});

	// Публичная отправка одноразового SMS-кода для усиления ПЭП при подписании согласия
	definePublicRoute(app, {
		method: "POST",
		path: "/api/public/consents/send-otp",
		handler: async ({ request, reply }) => {
			const parsed = sendPublicConsentOtpSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запроса SMS-кода",
					details: parsed.error.issues,
				});
			}

			const payload = verifyToken(parsed.data.token, authTokenSecret());
			const isValidScope = payload && (payload.scope === "cs" || payload.scope === "consent_share");
			const patientId = payload ? String(payload.pid || payload.patientId || "") : "";
			if (!payload || !isValidScope || !patientId) {
				return reply.code(401).send({
					error: "InvalidOrExpiredToken",
					message: "Ссылка для подписания согласия недействительна или срок её действия истёк.",
				});
			}

			let orgId = (payload.oid || payload.orgId) ? String(payload.oid || payload.orgId) : undefined;
			if (!orgId) {
				const resolvedOrg = await resolvePatientTenantById(patientId);
				if (resolvedOrg) orgId = resolvedOrg;
			}
			if (!orgId) {
				return reply.code(400).send({
					error: "MissingTenant",
					message: "Не удалось определить клинику для отправки SMS-кода",
				});
			}

			const patientRow = await withTenantReadCtx(orgId, async (tx) => {
				const [row] = await tx
					.select({ phone: patients.phone, homeClinicId: patients.homeClinicId })
					.from(patients)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
					.limit(1);
				return row ?? null;
			});
			if (!patientRow) {
				return reply.code(404).send({
					error: "PatientNotFound",
					message: "Пациент не найден в клинике",
				});
			}

			const targetPhone = normalizeOtpPhone(parsed.data.phone ?? patientRow.phone ?? "");
			if (targetPhone.replace(/\D/g, "").length < 6) {
				return reply.code(400).send({
					error: "MissingPatientPhone",
					message: "Для отправки одноразового SMS-кода укажите корректный номер телефона пациента.",
				});
			}

			const sendOutcome = await withTenantWriteCtx(orgId, (tx) =>
				issuePepSmsOtpInTx({
					tx,
					organizationId: orgId,
					patientId,
					phone: targetPhone,
					clinicId: patientRow.homeClinicId ?? undefined,
					dedupeScopeKey: `consent:${patientId}`,
					targetEntityType: "consent",
					targetEntityId: patientId,
					purpose: "pep_sign_consent",
					enforceCooldown: true,
					cooldownMs: 30_000,
					smsBody: (otpCode) =>
						`Код подтверждения согласия DENTE: ${otpCode}. Действителен 10 минут.`,
				}),
			);

			if (sendOutcome.status === "rate_limited") {
				return reply.code(429).send({
					error: "RateLimitExceeded",
					message: `Повторная отправка кода возможна через ${sendOutcome.retryAfterSec} сек.`,
					cooldownSeconds: sendOutcome.retryAfterSec,
				});
			}

			return reply.send({
				success: true,
				smsSent: true,
				targetPhone: sendOutcome.maskedPhone,
				expiresInSeconds: 600,
			});
		},
	});

	// Публичный шлюз фиксации подписи согласия пациентом
	definePublicRoute(app, {
		method: "POST",
		path: "/api/public/consents/sign",
		handler: async ({ request, reply }) => {
			const rawIdemKey =
				request.headers["idempotency-key"] ||
				request.headers["x-idempotency-key"];
			const idempotencyKey =
				typeof rawIdemKey === "string" ? rawIdemKey.trim() : undefined;
			if (idempotencyKey) {
				reply.header("X-Idempotency-Key", idempotencyKey);
			}

			const parsed = publicSignConsentSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры подписи",
					details: parsed.error.issues,
				});
			}

			const payload = verifyToken(parsed.data.token, authTokenSecret());
			const isValidScope = payload && (payload.scope === "cs" || payload.scope === "consent_share");
			const patientId = payload ? String(payload.pid || payload.patientId || "") : "";
			if (!payload || !isValidScope || !patientId) {
				return reply.code(401).send({
					error: "InvalidOrExpiredToken",
					message: "Ссылка для подписания согласия недействительна или срок её действия истёк.",
				});
			}

			let orgId = (payload.oid || payload.orgId) ? String(payload.oid || payload.orgId) : undefined;

			if (!orgId) {
				const resolvedPatientOrgId = await resolvePatientTenantById(patientId);
				if (resolvedPatientOrgId) {
					orgId = resolvedPatientOrgId;
				}
			}

			if (!orgId) {
				return reply.code(400).send({
					error: "MissingTenant",
					message: "Не удалось определить клинику для регистрации согласия",
				});
			}

			const parsedKind = consentKindSchema.safeParse(payload.k || payload.kind);
			const consentKind: ConsentKind = parsedKind.success ? parsedKind.data : "informed_consent";
			const consentTitle =
				typeof payload.title === "string" && payload.title.trim()
					? payload.title.trim()
					: "Информированное добровольное согласие";
			const visitId = (payload.vid || payload.visitId) ? String(payload.vid || payload.visitId) : undefined;

			const safeSvg = sanitizeConsentSignatureSvg(parsed.data.signatureSvg);
			if (!safeSvg.ok) {
				return reply.code(400).send({
					error: "ValidationError",
					message: safeSvg.message,
				});
			}

			let verificationLevel: "pep_sms_verified" | "qr_link_advisory" = "qr_link_advisory";
			let verifiedPhoneMasked: string | undefined;
			const trimmedPepCode = parsed.data.pepCode?.trim();
			if (trimmedPepCode) {
				const resolvedOrgId = orgId;
				const otpOutcome = await withTenantWriteCtx(resolvedOrgId, (tx) =>
					verifyPepOtpInTx({
						tx,
						organizationId: resolvedOrgId,
						patientId,
						enteredCode: trimmedPepCode,
						targetEntityType: "consent",
						targetEntityId: patientId,
						consume: true,
					}),
				);
				if (!otpOutcome.ok) {
					return reply.code(otpOutcome.reason === "attempts_exceeded" ? 429 : 400).send({
						error:
							otpOutcome.reason === "attempts_exceeded"
								? "OtpAttemptsExceeded"
								: otpOutcome.reason === "invalid_code"
									? "InvalidOtpCode"
									: "OtpNotFoundOrExpired",
						message:
							otpOutcome.reason === "attempts_exceeded"
								? "Превышено число попыток ввода SMS-кода. Запросите новый код."
								: otpOutcome.reason === "invalid_code"
									? "Неверный одноразовый SMS-код подтверждения."
									: "Срок действия SMS-кода истёк или код не запрашивался.",
					});
				}
				verificationLevel = "pep_sms_verified";
				if (otpOutcome.phone) {
					const digits = otpOutcome.phone.replace(/\D/g, "");
					verifiedPhoneMasked = digits.length >= 4 ? `***${digits.slice(-4)}` : "***";
				}
			}

			// DEF-DOM-Q-01 / 63-ФЗ: Фиксация SHA-256 хеша целостности реального нормативного текста согласия
			const rawHash = parsed.data.integrityHash?.trim();
			const isValidHash = rawHash && /^[0-9a-f]{64}$/i.test(rawHash);
			let effectiveHash: string;
			if (isValidHash) {
				effectiveHash = rawHash.toLowerCase();
			} else {
				const resolvedOrgId = orgId;
				const [patientRow, orgRow] = await withTenantReadCtx(resolvedOrgId, async (tx) => {
					const [p] = await tx
						.select({
							fullName: patients.fullName,
							birthDate: patients.birthDate,
							phone: patients.phone,
							email: patients.email,
						})
						.from(patients)
						.where(and(eq(patients.id, patientId), eq(patients.organizationId, resolvedOrgId)))
						.limit(1);
					const [o] = await tx
						.select({ name: organizations.name })
						.from(organizations)
						.where(eq(organizations.id, resolvedOrgId))
						.limit(1);
					return [p ?? null, o ?? null] as const;
				});

				const syntheticPatient: Patient = {
					id: patientId,
					organizationId: resolvedOrgId,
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
					organizationId: resolvedOrgId,
					patientId,
					visitId: visitId ?? null,
					kind: mapConsentKindToDocumentKind(consentKind),
					status: "draft",
					title: consentTitle,
					totalAmountRub: null,
					issuedAt: null,
					payload: {
						personalDataProcessingConsent: {
							operatorLegalName: orgRow?.name || "Стоматологическая клиника",
							operatorInn: "",
							operatorAddress: "",
							processingPurposes: [
								"оказание стоматологической помощи и ведение медицинской карты",
							],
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

				effectiveHash = createHash("sha256")
					.update(
						JSON.stringify({
							orgId: resolvedOrgId,
							patientId,
							kind: consentKind,
							title: consentTitle,
							clinicName: orgRow?.name || "Стоматологическая клиника",
							patientName: syntheticPatient.fullName,
							statutoryBodyHtml: canonicalConsentBodyHtml,
						}),
					)
					.digest("hex");
			}

			const baseNote =
				parsed.data.notes ||
				(verificationLevel === "pep_sms_verified"
					? `Подписано пациентом онлайн с подтверждением по SMS ПЭП${verifiedPhoneMasked ? ` (${verifiedPhoneMasked})` : ""}`
					: "Подписано пациентом онлайн по ссылке дистанционного подписания (без SMS-подтверждения)");

			try {
				const result = await recordPatientConsentEntry(orgId, patientId, {
					kind: consentKind,
					consentType: consentKind,
					title: consentTitle,
					isSigned: true,
					signedAt: new Date().toISOString(),
					signatureType:
						parsed.data.signatureType ||
						(verificationLevel === "pep_sms_verified" ? "sms_otp" : "digital_canvas"),
					verificationMethod:
						verificationLevel === "pep_sms_verified" ? "sms_otp" : "patient_portal",
					signatureSvg: safeSvg.value,
					integrityHash: effectiveHash,
					visitId: visitId,
					notes: baseNote,
				});

				return reply.code(201).send({
					success: true,
					verificationLevel,
					integrityHash: effectiveHash,
					message: "Согласие успешно подписано и зарегистрировано в медицинской карте.",
					consent: result,
				});
			} catch (error) {
				if (error instanceof PatientNotFoundError) {
					return reply.code(404).send({
						error: "PatientNotFound",
						message: error.message,
					});
				}
				if (error instanceof ConsentDocumentNotFoundError) {
					return reply.code(404).send({
						error: "DocumentNotFound",
						message: error.message,
					});
				}
				throw error;
			}
		},
	});
}

export const registerConsentRoutes = register;

