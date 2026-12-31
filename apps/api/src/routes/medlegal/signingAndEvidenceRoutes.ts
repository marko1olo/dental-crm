import {
	createPepAgreementBodySchema,
	createSigningPacketBodySchema,
	dailyEvidenceDigestQuerySchema,
	publicSendOtpBodySchema,
	publicSignPacketBodySchema,
} from "@dental/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	definePublicRoute,
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	getDocumentById,
	readIssuedDocumentSnapshot,
} from "../../db/documentQuery.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	generatedDocuments,
	organizations,
	patients,
	signingPackets,
} from "../../db/schema.js";
import { renderDocumentHtml } from "../../documents/renderDocument.js";
import { resolvePublicRouteIndex } from "../../security/publicRouteIndex.js";
import {
	computeVisitClinicalEvidenceReadOnlyInTx,
	getDailyEvidenceDigestInTx,
} from "../../services/medlegal/clinicalEvidenceReadOnly.js";
import {
	buildSignerDisplaySummary,
	createOrGetPepAgreementInTx,
	createSigningPacketInTx,
	freezeDocumentPdfOffTx,
	getActivePepAgreementInTx,
	hashPublicSigningToken,
	MedLegalDomainError,
	recordUnifiedDocumentSignatureInTx,
	renderAndSaveStampedPdfOffTx,
} from "../../services/medlegal/index.js";
import {
	issuePepSmsOtpInTx,
	maskPhoneForLog,
	verifyPepOtpInTx,
} from "../documents/pepOtpCore.js";
import { resolveDocumentRenderContext } from "../documents/shared.js";
import { sanitizeConsentSignatureSvg } from "../../utils/signatureSvgSanitize.js";
import { checkDoctorVisitOwnershipInTx, MEDLEGAL_PERMISSIONS } from "./medlegalRbac.js";

const visitIdParamsSchema = z.object({ visitId: z.string().uuid() }).strict();
const documentIdParamsSchema = z.object({ id: z.string().uuid() }).strict();
const publicTokenParamsSchema = z
	.object({ token: z.string().trim().min(8).max(256) })
	.strict();

const REMOTE_OTP_REQUIRED_CHANNELS = new Set<string>([
	"sms_link",
	"vk_miniapp",
	"telegram_miniapp",
	"max_miniapp",
	"patient_portal",
]);

function handleMedLegalError(err: unknown, reply: FastifyReply): boolean {
	if (err instanceof MedLegalDomainError) {
		void reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
			...(err.details !== undefined ? { details: err.details } : {}),
		});
		return true;
	}
	return false;
}

export async function registerSigningAndEvidenceRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/medlegal/visits/:visitId/evidence-score",
		permission: MEDLEGAL_PERMISSIONS.visitEvidenceRead,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		paramsSchema: visitIdParamsSchema,
		handler: async ({ tx, organizationId, principal, params, reply }) => {
			try {
				const ownership = await checkDoctorVisitOwnershipInTx(tx, {
					organizationId,
					principal,
					visitId: params.visitId,
				});
				if (ownership.kind === "not_found") {
					return reply.code(404).send({
						error: "VisitNotFound",
						message: "Визит не найден.",
					});
				}
				if (ownership.kind === "forbidden") {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.visit.own",
						role: principal.role,
						message:
							"Доступ к оценке полноты чужого приёма ограничен лечащему врачу и руководству клиники.",
					});
				}
				return await computeVisitClinicalEvidenceReadOnlyInTx(tx, {
					organizationId,
					visitId: params.visitId,
				});
			} catch (err) {
				if (handleMedLegalError(err, reply)) return;
				throw err;
			}
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/medlegal/digest/daily",
		permission: MEDLEGAL_PERMISSIONS.dailyDigestRead,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		querySchema: dailyEvidenceDigestQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			try {
				return await getDailyEvidenceDigestInTx(tx, {
					organizationId,
					dateYmd: query.date,
					thresholdPercent: query.thresholdPercent,
				});
			} catch (err) {
				if (handleMedLegalError(err, reply)) return;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/pep-agreement",
		permission: MEDLEGAL_PERMISSIONS.signingWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: createPepAgreementBodySchema,
		onHandlerError: handleMedLegalError,
		handler: async ({ tx, organizationId, principal, body, reply }) => {
			const agreement = await createOrGetPepAgreementInTx(tx, {
				organizationId,
				actorUserId: principal.userId ?? null,
				body,
			});
			void reply.code(201);
			return { agreement };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/signing-packets",
		permission: MEDLEGAL_PERMISSIONS.signingWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: createSigningPacketBodySchema,
		onHandlerError: handleMedLegalError,
		handler: async ({ tx, organizationId, principal, body, reply }) => {
			if (body.visitId) {
				const explicitVisitOwnership = await checkDoctorVisitOwnershipInTx(tx, {
					organizationId,
					principal,
					visitId: body.visitId,
				});
				if (explicitVisitOwnership.kind === "not_found") {
					return reply.code(404).send({
						error: "VisitNotFound",
						message: "Визит не найден.",
					});
				}
				if (explicitVisitOwnership.kind === "forbidden") {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.visit.own",
						role: principal.role,
						message:
							"Создание пакета подписания по чужому приёму ограничено лечащему врачу и руководству клиники.",
					});
				}
			}
			if (body.documentIds.length > 0) {
				const docVisits = await tx
					.select({
						id: generatedDocuments.id,
						visitId: generatedDocuments.visitId,
					})
					.from(generatedDocuments)
					.where(
						and(
							eq(generatedDocuments.organizationId, organizationId),
							inArray(generatedDocuments.id, body.documentIds),
						),
					);
				const foundDocIds = new Set(docVisits.map((row) => row.id));
				const missingDocIds = body.documentIds.filter((id) => !foundDocIds.has(id));
				if (missingDocIds.length > 0) {
					return reply.code(404).send({
						error: "DocumentNotFound",
						message: "Один или несколько документов не найдены.",
					});
				}
				const derivedVisitIds = new Set<string>();
				for (const row of docVisits) {
					if (row.visitId && row.visitId !== body.visitId) {
						derivedVisitIds.add(row.visitId);
					}
				}
				for (const visitId of derivedVisitIds) {
					const ownership = await checkDoctorVisitOwnershipInTx(tx, {
						organizationId,
						principal,
						visitId,
					});
					if (ownership.kind === "not_found") {
						return reply.code(404).send({
							error: "VisitNotFound",
							message: "Визит не найден.",
						});
					}
					if (ownership.kind === "forbidden") {
						return reply.code(403).send({
							error: "PermissionDenied",
							permission: "clinical.visit.own",
							role: principal.role,
							message:
								"Создание пакета подписания по чужому приёму ограничено лечащему врачу и руководству клиники.",
						});
					}
				}
			}
			const result = await createSigningPacketInTx(tx, {
				organizationId,
				actorUserId: principal.userId ?? null,
				body,
			});
			void reply.code(201);
			return {
				packet: result.packet,
				publicToken: result.rawPublicToken,
				ageResolution: result.ageResolution,
			};
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/medlegal/documents/:id/freeze",
		permission: MEDLEGAL_PERMISSIONS.signingWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		handler: async ({
			principal,
			organizationId,
			runReadTx,
			runWriteTx,
			request,
			reply,
		}) => {
			const parsedParams = documentIdParamsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный UUID документа.",
				});
			}

			const { id } = parsedParams.data;
			const source = await runReadTx(async (tx) => {
				const doc = await getDocumentById(organizationId, id, tx);
				if (!doc) return { kind: "not_found" as const };
				if (doc.visitId) {
					const ownership = await checkDoctorVisitOwnershipInTx(tx, {
						organizationId,
						principal,
						visitId: doc.visitId,
					});
					if (ownership.kind === "not_found") {
						return { kind: "not_found" as const };
					}
					if (ownership.kind === "forbidden") {
						return { kind: "forbidden" as const };
					}
				}
				if (doc.status === "voided") return { kind: "voided" as const };
				const patient = await getPatientByIdFromDb(
					organizationId,
					doc.patientId,
					tx,
				);
				if (!patient) return { kind: "not_found" as const };
				const issuedHtml = await readIssuedDocumentSnapshot(doc);
				const context = issuedHtml
					? null
					: await resolveDocumentRenderContext(
							organizationId,
							doc.patientId,
							request.log,
							tx,
						);
				return { kind: "ok" as const, doc, patient, issuedHtml, context };
			});

			if (source.kind === "not_found") {
				return reply.code(404).send({
					error: "DocumentNotFound",
					message: "Документ не найден.",
				});
			}
			if (source.kind === "forbidden") {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.visit.own",
					role: principal.role,
					message:
						"Фиксация документа по чужому приёму ограничена лечащему врачу и руководству клиники.",
				});
			}
			if (source.kind === "voided") {
				return reply.code(409).send({
					error: "DocumentVoided",
					message: "Аннулированный документ нельзя зафиксировать.",
				});
			}

			const html =
				source.issuedHtml ??
				renderDocumentHtml(
					source.doc,
					source.patient,
					source.context ?? {},
				);

			try {
				const frozen = await freezeDocumentPdfOffTx({
					organizationId,
					documentId: source.doc.id,
					html,
					existingFrozenPdfPath: source.doc.frozenPdfPath,
					existingFrozenPdfSha256: source.doc.frozenPdfSha256,
				});

				await runWriteTx(async (tx) => {
					await tx
						.update(generatedDocuments)
						.set({
							frozenPdfPath: frozen.frozenPdfPath,
							frozenPdfSha256: frozen.frozenPdfSha256,
							frozenPdfSizeBytes: BigInt(frozen.frozenPdfSizeBytes),
						})
						.where(
							and(
								eq(generatedDocuments.organizationId, organizationId),
								eq(generatedDocuments.id, source.doc.id),
							),
						);
				});

				return reply.send({
					documentId: source.doc.id,
					frozenPdfPath: frozen.frozenPdfPath,
					frozenPdfSha256: frozen.frozenPdfSha256,
					frozenPdfSizeBytes: frozen.frozenPdfSizeBytes,
					reusedExisting: frozen.reusedExisting,
				});
			} catch (err) {
				if (handleMedLegalError(err, reply)) return;
				throw err;
			}
		},
	});

	// Public GET is strictly read-only (zero DB mutations!)
	definePublicRoute(app, {
		method: "GET",
		path: "/api/public/signing-packets/:token",
		handler: async ({ request, reply }) => {
			const parsed = publicTokenParamsSchema.safeParse(request.params);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный токен пакета подписания.",
				});
			}

			const tokenHash = hashPublicSigningToken(parsed.data.token);
			const routeRes = await resolvePublicRouteIndex(
				"signing_packet",
				tokenHash,
			);
			if (routeRes.status !== "found") {
				return reply.code(404).send({
					error: "SigningPacketNotFound",
					message: "Пакет подписания не найден или ссылка недействительна.",
				});
			}

			const payload = await withTenantReadCtx(
				routeRes.organizationId,
				async (tx) => {
					const [packet] = await tx
						.select()
						.from(signingPackets)
						.where(
							and(
								eq(signingPackets.organizationId, routeRes.organizationId),
								eq(signingPackets.publicTokenHash, tokenHash),
							),
						)
						.limit(1);
					if (!packet) return null;

					const [patient] = await tx
						.select({
							id: patients.id,
							fullName: patients.fullName,
							phone: patients.phone,
						})
						.from(patients)
						.where(
							and(
								eq(patients.organizationId, routeRes.organizationId),
								eq(patients.id, packet.patientId),
							),
						)
						.limit(1);

					const docs =
						packet.documentIdsJson.length > 0
							? await tx
									.select({
										id: generatedDocuments.id,
										kind: generatedDocuments.kind,
										title: generatedDocuments.title,
										status: generatedDocuments.status,
										frozenPdfSha256: generatedDocuments.frozenPdfSha256,
										legalSignatureClass: generatedDocuments.legalSignatureClass,
									})
									.from(generatedDocuments)
									.where(
										and(
											eq(
												generatedDocuments.organizationId,
												routeRes.organizationId,
											),
											inArray(generatedDocuments.id, packet.documentIdsJson),
										),
									)
							: [];

					return { packet, patient: patient ?? null, docs };
				},
			);

			if (!payload) {
				return reply.code(404).send({
					error: "SigningPacketNotFound",
					message: "Пакет подписания не найден.",
				});
			}

			return {
				packet: {
					id: payload.packet.id,
					status: payload.packet.status,
					channel: payload.packet.channel,
					signerRole: payload.packet.signerRole,
					signerAgeRegime: payload.packet.signerAgeRegime,
					contentVersion: payload.packet.contentVersion,
					packetSha256: payload.packet.packetSha256,
					expiresAt: payload.packet.expiresAt.toISOString(),
					completedAt: payload.packet.completedAt
						? payload.packet.completedAt.toISOString()
						: null,
				},
				patient: payload.patient
					? {
							fullName: payload.patient.fullName,
							phoneMasked: payload.patient.phone
								? maskPhoneForLog(payload.patient.phone)
								: null,
						}
					: null,
				documents: payload.docs,
			};
		},
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/public/signing-packets/:token/send-otp",
		handler: async ({ request, reply }) => {
			const parsedParams = publicTokenParamsSchema.safeParse(request.params);
			const parsedBody = publicSendOtpBodySchema.safeParse(request.body ?? {});
			if (!parsedParams.success || !parsedBody.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запроса OTP.",
				});
			}

			const tokenHash = hashPublicSigningToken(parsedParams.data.token);
			const routeRes = await resolvePublicRouteIndex(
				"signing_packet",
				tokenHash,
			);
			if (routeRes.status !== "found") {
				return reply.code(404).send({
					error: "SigningPacketNotFound",
					message: "Пакет подписания не найден.",
				});
			}

			const res = await withTenantWriteCtx(
				routeRes.organizationId,
				async (tx) => {
					const [packet] = await tx
						.select()
						.from(signingPackets)
						.where(
							and(
								eq(signingPackets.organizationId, routeRes.organizationId),
								eq(signingPackets.publicTokenHash, tokenHash),
							),
						)
						.orderBy(asc(signingPackets.id))
						.for("update")
						.limit(1);

					if (!packet) return { kind: "not_found" as const };
					if (
						packet.status === "superseded" ||
						packet.status === "voided" ||
						packet.status === "completed" ||
						packet.expiresAt.getTime() < Date.now()
					) {
						return { kind: "unavailable" as const, status: packet.status };
					}

					const [patient] = await tx
						.select({
							id: patients.id,
							phone: patients.phone,
							homeClinicId: patients.homeClinicId,
						})
						.from(patients)
						.where(
							and(
								eq(patients.organizationId, routeRes.organizationId),
								eq(patients.id, packet.patientId),
							),
						)
						.limit(1);

					if (!patient?.phone) {
						return { kind: "missing_phone" as const };
					}

					const [orgRow] = await tx
						.select({ name: organizations.name })
						.from(organizations)
						.where(eq(organizations.id, routeRes.organizationId))
						.limit(1);
					const clinicBrand = orgRow?.name?.trim() || "";

					const otpRes = await issuePepSmsOtpInTx({
						tx,
						organizationId: routeRes.organizationId,
						patientId: packet.patientId,
						phone: patient.phone,
						clinicId: patient.homeClinicId ?? undefined,
						dedupeScopeKey: `packet:${packet.id}`,
						targetEntityType: "signing_packet",
						targetEntityId: packet.id,
						purpose: "pep_sign_packet",
						enforceCooldown: true,
						smsBody: (code) =>
							clinicBrand
								? `Код подтверждения пакета документов ${clinicBrand}: ${code}. Действителен 10 минут.`
								: `Код подтверждения пакета документов: ${code}. Действителен 10 минут.`,
					});

					if (otpRes.status === "rate_limited") {
						return {
							kind: "rate_limited" as const,
							retryAfterSec: otpRes.retryAfterSec,
						};
					}

					await tx
						.update(signingPackets)
						.set({
							status: packet.status === "draft" ? "sent" : packet.status,
							sentAt: packet.sentAt ?? new Date(),
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(signingPackets.organizationId, routeRes.organizationId),
								eq(signingPackets.id, packet.id),
							),
						);

					return {
						kind: "sent" as const,
						maskedPhone: otpRes.maskedPhone,
						outboxId: otpRes.outboxId,
					};
				},
			);

			if (res.kind === "not_found") {
				return reply.code(404).send({
					error: "SigningPacketNotFound",
					message: "Пакет подписания не найден.",
				});
			}
			if (res.kind === "unavailable") {
				return reply.code(409).send({
					error: "SigningPacketUnavailable",
					message: `Пакет подписания недоступен (статус: ${res.status}).`,
				});
			}
			if (res.kind === "missing_phone") {
				return reply.code(400).send({
					error: "MissingPatientPhone",
					message: "У пациента не указан телефон для отправки SMS-кода.",
				});
			}
			if (res.kind === "rate_limited") {
				return reply.code(429).send({
					error: "RateLimitExceeded",
					retryAfterSec: res.retryAfterSec,
					message: `Повторная отправка кода возможна через ${res.retryAfterSec} сек.`,
				});
			}

			return {
				success: true,
				smsSent: true,
				targetPhone: res.maskedPhone,
				outboxId: res.outboxId,
			};
		},
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/public/signing-packets/:token/sign",
		handler: async ({ request, reply }) => {
			const parsedParams = publicTokenParamsSchema.safeParse(request.params);
			const parsedBody = publicSignPacketBodySchema.safeParse(request.body ?? {});
			if (!parsedParams.success || !parsedBody.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры подписания пакета.",
				});
			}

			const sanitizedPacketSvg = sanitizeConsentSignatureSvg(
				parsedBody.data.signatureSvg,
			);
			if (!sanitizedPacketSvg.ok) {
				return reply.code(400).send({
					error: "InvalidSignatureSvg",
					message: sanitizedPacketSvg.message,
				});
			}

			const tokenHash = hashPublicSigningToken(parsedParams.data.token);
			const routeRes = await resolvePublicRouteIndex(
				"signing_packet",
				tokenHash,
			);
			if (routeRes.status !== "found") {
				return reply.code(404).send({
					error: "SigningPacketNotFound",
					message: "Пакет подписания не найден.",
				});
			}

			const signedResult = await withTenantWriteCtx(
				routeRes.organizationId,
				async (tx) => {
					const [packet] = await tx
						.select()
						.from(signingPackets)
						.where(
							and(
								eq(signingPackets.organizationId, routeRes.organizationId),
								eq(signingPackets.publicTokenHash, tokenHash),
							),
						)
						.orderBy(asc(signingPackets.id))
						.for("update")
						.limit(1);

					if (!packet) return { kind: "not_found" as const };
					if (
						packet.status === "superseded" ||
						packet.status === "voided" ||
						packet.status === "completed" ||
						packet.expiresAt.getTime() < Date.now()
					) {
						return { kind: "unavailable" as const, status: packet.status };
					}

					const [patient] = await tx
						.select()
						.from(patients)
						.where(
							and(
								eq(patients.organizationId, routeRes.organizationId),
								eq(patients.id, packet.patientId),
							),
						)
						.limit(1);

					if (!patient) return { kind: "not_found" as const };

					const trimmedOtpCode = parsedBody.data.otpCode?.trim() || "";
					if (
						parsedBody.data.channel !== undefined &&
						parsedBody.data.channel !== packet.channel
					) {
						return { kind: "channel_mismatch" as const };
					}
					const requiresRemoteOtp = REMOTE_OTP_REQUIRED_CHANNELS.has(packet.channel);
					if (requiresRemoteOtp && !trimmedOtpCode) {
						return { kind: "otp_required" as const };
					}

					let otpId: string | null = null;
					let otpOutboxId: string | null = null;
					let otpPhone: string | null = patient.phone ?? null;
					let otpCodeHash: string | null = null;

					if (trimmedOtpCode) {
						const otpOutcome = await verifyPepOtpInTx({
							tx,
							organizationId: routeRes.organizationId,
							patientId: packet.patientId,
							enteredCode: trimmedOtpCode,
							targetEntityType: "signing_packet",
							targetEntityId: packet.id,
							consume: true,
						});
						if (!otpOutcome.ok) {
							return { kind: "otp_error" as const, outcome: otpOutcome };
						}
						otpId = otpOutcome.otpId;
						otpOutboxId = otpOutcome.outboxId;
						otpPhone = otpOutcome.phone ?? otpPhone;
						otpCodeHash = otpOutcome.codeHash;
					} else if (!sanitizedPacketSvg.value) {
						return { kind: "missing_proof" as const };
					}

					const expectedDocIds = [...new Set(packet.documentIdsJson)];
					if (expectedDocIds.length === 0) {
						return {
							kind: "invalid_documents" as const,
							message: "Пакет подписания не содержит документов.",
						};
					}
					const docs = await tx
						.select()
						.from(generatedDocuments)
						.where(
							and(
								eq(generatedDocuments.organizationId, routeRes.organizationId),
								inArray(generatedDocuments.id, expectedDocIds),
							),
						)
						.orderBy(asc(generatedDocuments.id))
						.for("update");

					if (docs.length !== expectedDocIds.length) {
						return {
							kind: "invalid_documents" as const,
							message: "Один или несколько документов пакета не найдены.",
						};
					}
					const blockedDoc = docs.find(
						(d) =>
							d.patientId !== packet.patientId ||
							d.status === "voided" ||
							d.status === "cancelled",
					);
					if (blockedDoc) {
						return {
							kind: "invalid_documents" as const,
							message:
								blockedDoc.patientId !== packet.patientId
									? "Документ в пакете относится к другому пациенту."
									: "Аннулированный или отменённый документ нельзя подписать.",
						};
					}

					const signerRole =
						packet.signerRole === "legal_representative"
							? ("legal_representative" as const)
							: ("patient" as const);
					let agreement = await getActivePepAgreementInTx(
						tx,
						routeRes.organizationId,
						packet.patientId,
						signerRole,
					);

					const isInPersonChannel =
						packet.channel === "in_clinic_kiosk" ||
						packet.channel === "paper_scan";
					const canEstablishAgreement =
						!agreement &&
						parsedBody.data.acceptPepAgreement &&
						Boolean(otpPhone) &&
						(isInPersonChannel || Boolean(otpId));
					if (canEstablishAgreement && otpPhone) {
						agreement = await createOrGetPepAgreementInTx(tx, {
							organizationId: routeRes.organizationId,
							body: {
								patientId: packet.patientId,
								representativeId: packet.representativeId ?? null,
								signerRole,
								trustedPhoneE164: otpPhone,
								establishedVia: isInPersonChannel
									? "in_clinic_passport"
									: "portal_confirmed",
								agreementVersion:
									parsedBody.data.pepAgreementVersion ?? "v1.0-63fz",
							},
						});
					}

					const now = new Date();
					const signedAtIso = now.toISOString();
					const legalClass = otpCodeHash
						? ("pep_63fz_sms" as const)
						: ("pep_63fz_portal" as const);
					const verificationLevel = otpCodeHash
						? ("verified_sms_otp" as const)
						: ("advisory_vector_only" as const);
					const channelOrigin =
						packet.channel === "patient_portal" ||
						packet.channel === "sms_link" ||
						packet.channel === "vk_miniapp" ||
						packet.channel === "max_miniapp" ||
						packet.channel === "telegram_miniapp" ||
						packet.channel === "paper_scan" ||
						packet.channel === "in_clinic_kiosk"
							? packet.channel
							: "sms_link";

					const signatureIds: string[] = [];
					for (const doc of docs) {
						const docSha =
							doc.frozenPdfSha256 ??
							doc.issuedSnapshotSha256 ??
							packet.packetSha256;
						const svg =
							sanitizedPacketSvg.value ??
							buildSignerDisplaySummary(
								patient.fullName,
								otpPhone,
								signedAtIso,
								legalClass,
								doc.frozenPdfSha256,
							);
						const sigRes = await recordUnifiedDocumentSignatureInTx(tx, {
							organizationId: routeRes.organizationId,
							documentId: doc.id,
							patientId: packet.patientId,
							signerName: patient.fullName,
							signerRole,
							representativeId: packet.representativeId ?? null,
							legalSignatureClass: legalClass,
							verificationLevel,
							signingChannelOrigin: channelOrigin,
							documentSha256: docSha,
							frozenPdfSha256: doc.frozenPdfSha256 ?? null,
							pepAgreementId: agreement?.id ?? null,
							smsOutboxId: otpOutboxId,
							pepCodeHash: otpCodeHash,
							signatureSvg: svg,
							trustedPhoneE164: otpPhone,
							acceptPepAgreement: parsedBody.data.acceptPepAgreement,
						});
						signatureIds.push(sigRes.signatureId);
					}

					const [completedPacket] = await tx
						.update(signingPackets)
						.set({
							status: "completed",
							pepAgreementId: agreement?.id ?? packet.pepAgreementId,
							otpCodeId: otpId ?? packet.otpCodeId,
							otpVerifiedAt: otpId ? now : packet.otpVerifiedAt,
							completedAt: now,
							updatedAt: now,
						})
						.where(
							and(
								eq(signingPackets.organizationId, routeRes.organizationId),
								eq(signingPackets.id, packet.id),
							),
						)
						.returning();

					return {
						kind: "ok" as const,
						packet: completedPacket ?? packet,
						signatureIds,
						pepAgreementId: agreement?.id ?? null,
					};
				},
			);

			if (signedResult.kind === "not_found") {
				return reply.code(404).send({
					error: "SigningPacketNotFound",
					message: "Пакет подписания не найден.",
				});
			}
			if (signedResult.kind === "unavailable") {
				return reply.code(409).send({
					error: "SigningPacketUnavailable",
					message: `Пакет уже обработан или истёк (статус: ${signedResult.status}).`,
				});
			}
			if (signedResult.kind === "otp_required") {
				return reply.code(400).send({
					error: "OtpRequiredForRemoteChannel",
					message: "Для дистанционного подписания пакета документов требуется подтверждение по SMS-коду ПЭП.",
				});
			}
			if (signedResult.kind === "channel_mismatch") {
				return reply.code(400).send({
					error: "SigningChannelMismatch",
					message: "Канал подписания не совпадает с каналом, для которого создан пакет документов.",
				});
			}
			if (signedResult.kind === "invalid_documents") {
				return reply.code(409).send({
					error: "InvalidSigningPacketDocuments",
					message: signedResult.message,
				});
			}
			if (signedResult.kind === "missing_proof") {
				return reply.code(400).send({
					error: "SignatureProofRequired",
					message: "Для подписания пакета требуется SMS-код ПЭП или подпись пациента.",
				});
			}
			if (signedResult.kind === "otp_error") {
				return reply
					.code(signedResult.outcome.reason === "attempts_exceeded" ? 429 : 400)
					.send({
						error: signedResult.outcome.reason,
						message: "Неверный или истёкший SMS-код ПЭП.",
					});
			}

			return {
				success: true,
				packet: signedResult.packet,
				signatureIds: signedResult.signatureIds,
				pepAgreementId: signedResult.pepAgreementId,
			};
		},
	});
}
