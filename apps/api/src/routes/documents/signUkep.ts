import { createHash } from "node:crypto";
import {
	extractGostCmsMetadata,
	injectVisualSignatureStampIntoHtml,
	renderDigitalSignatureStampHtml,
	validateCertificateStatus,
	validateGostCmsPkcs7Signature,
} from "@dental/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { defineStreamRoute } from "../../core/routeFactories.js";
import {
	readIssuedDocumentSnapshot,
	writeStampedDocumentSnapshot,
} from "../../db/documentQuery.js";
import { documentSignatures, generatedDocuments } from "../../db/schema.js";
import { getRequestIdentity } from "../../security/identity.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { roleHasPermissionWithOverrides } from "../../security/permissions.js";
import { fetchRoleMatrixOverrides } from "../../security/permissionsModules/permissionGuards.js";
import {
	ACCOUNTANT_ALLOWED_DOC_KINDS,
	clinicalDocKinds,
	isAccountantDocumentRole,
	isCallCenterDocumentRole,
	isMarketerDocumentRole,
} from "./query.js";

/**
 * Честно отображает роль подписанта в document_signatures.signer_role.
 * Запрещено сводить owner / senior_admin / head_doctor / administrator к "doctor".
 */
export function resolveUkepSignerRole(
	staffRole: string | null | undefined,
): string {
	if (isAccountantDocumentRole(staffRole)) return "accountant";
	const normalized = staffRole?.trim().toLowerCase();
	if (!normalized) return "clinic_staff";
	return normalized;
}

/**
 * УКЭП-подпись документа. Валидирует отсоединенную подпись CMS (PKCS#7)
 * по ГОСТ Р 34.10-2012 / 34.11-2012. Запрещает прием любых произвольных строк.
 */
const documentUkepSignParamsSchema = z
	.object({
		id: z.string().uuid({
			message: "Не указан идентификатор документа или электронная подпись.",
		}),
	})
	.strict();

const documentUkepSignBodySchema = z
	.object({
		pkcs7Signature: z
			.string({
				required_error: "Не указан идентификатор документа или электронная подпись.",
				invalid_type_error: "Не указан идентификатор документа или электронная подпись.",
			})
			.min(1, { message: "Не указан идентификатор документа или электронная подпись." }),
		certificateSerialNumber: z.string().trim().optional(),
		certificateSubject: z.string().trim().optional(),
		certificateIssuer: z.string().trim().optional(),
		validFrom: z.string().trim().optional(),
		validTo: z.string().trim().optional(),
		signedAt: z.string().trim().optional(),
		signatureType: z.enum(["ukep", "unep"]).optional().default("ukep"),
	})
	.strict();

export interface UkepSigningGuardError {
	statusCode: 400 | 409;
	error: "Conflict" | "AlreadySigned" | "DocumentNotIssued" | "SignatureVerificationFailed" | "SignatureReplay";
	errorCode?: string;
	tamperDetected?: boolean;
	message: string;
}

/**
 * Чистая проверка инвариантов неизменяемости при УКЭП-подписании документа (63-ФЗ / анти-replay / анти-подмена).
 */
export function evaluateUkepDocumentSigningGuards(
	doc: {
		status: string;
		cryptoSignaturePkcs7: string | null;
		issuedSnapshotSha256: string | null;
	},
	pkcs7Signature: string,
	isSignatureReplayed: boolean,
): UkepSigningGuardError | null {
	if (doc.status === "voided") {
		return {
			statusCode: 409,
			error: "Conflict",
			message: "Невозможно подписать аннулированный документ электронной подписью.",
		};
	}
	if (doc.cryptoSignaturePkcs7) {
		return {
			statusCode: 409,
			error: "AlreadySigned",
			message:
				"Документ уже подписан электронной подписью. Замена подписи запрещена: аннулируйте документ и выпустите исправляющий.",
		};
	}
	if (!doc.issuedSnapshotSha256) {
		return {
			statusCode: 400,
			error: "DocumentNotIssued",
			message: "Документ должен быть сформирован (выпущен) перед подписанием УКЭП.",
		};
	}
	const tamperCheck = validateGostCmsPkcs7Signature(
		pkcs7Signature,
		doc.issuedSnapshotSha256,
	);
	if (!tamperCheck.valid) {
		return {
			statusCode: 400,
			error: "SignatureVerificationFailed",
			errorCode: tamperCheck.errorCode ?? "TamperDetected",
			tamperDetected: tamperCheck.tamperDetected ?? true,
			message:
				"Хэш документа не совпадает с хэшем в электронной подписи (целостность нарушена: обнаружена модификация документа).",
		};
	}
	if (isSignatureReplayed) {
		return {
			statusCode: 409,
			error: "SignatureReplay",
			message: "Эта крипто-подпись уже использована для другого документа.",
		};
	}
	return null;
}

export async function register(app: FastifyInstance) {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/documents/:id/sign-ukep",
		permission: { anyOf: ["clinical.write", "patients.write", "finance.write"] },
		authOptions: {
			allowClinicTokenWithoutStaff: false,
			requireStaffToken: true,
		},
		handler: async ({ principal, organizationId: orgId, runReadTx, runWriteTx, request: req, reply }) => {
			const parsedParams = documentUkepSignParamsSchema.safeParse(req.params);
			const parsedBody = documentUkepSignBodySchema.safeParse(req.body);
			if (!parsedParams.success || !parsedBody.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Не указан идентификатор документа или электронная подпись.",
				});
			}

			const { id } = parsedParams.data;
			const { pkcs7Signature } = parsedBody.data;

			const invalidDateFields: string[] = [];
			for (const [field, value] of [
				["signedAt", parsedBody.data.signedAt],
				["validFrom", parsedBody.data.validFrom],
				["validTo", parsedBody.data.validTo],
			] as const) {
				if (value !== undefined && Number.isNaN(new Date(value).getTime())) {
					invalidDateFields.push(field);
				}
			}
			if (invalidDateFields.length > 0) {
				return reply.code(400).send({
					error: "ValidationError",
					message: `Некорректная дата в полях сертификата или подписания: ${invalidDateFields.join(", ")}.`,
				});
			}

			try {
				const readCheck = await runReadTx(async (tx) => {
					const [doc] = await tx
						.select({
							id: generatedDocuments.id,
							patientId: generatedDocuments.patientId,
							kind: generatedDocuments.kind,
							status: generatedDocuments.status,
							cryptoSignaturePkcs7: generatedDocuments.cryptoSignaturePkcs7,
							issuedSnapshotSha256: generatedDocuments.issuedSnapshotSha256,
							frozenPdfSha256: generatedDocuments.frozenPdfSha256,
							storagePath: generatedDocuments.storagePath,
							issuedAt: generatedDocuments.issuedAt,
							signatureAttestation: generatedDocuments.signatureAttestation,
							doctorCertSerial: generatedDocuments.doctorCertSerial,
							doctorCertSubject: generatedDocuments.doctorCertSubject,
						})
						.from(generatedDocuments)
						.where(
							and(
								eq(generatedDocuments.id, id),
								eq(generatedDocuments.organizationId, orgId),
							),
						)
						.limit(1);

					if (!doc) {
						return {
							kind: "error" as const,
							statusCode: 404,
							body: { error: "DocumentNotFound", message: "Документ не найден." },
						};
					}

					const identity = getRequestIdentity(req);
					const staffRole = principal?.role ?? identity.role ?? req.user?.role ?? null;
					const isStaffScoped = Boolean(principal?.userId || identity.userId);
					if (isMarketerDocumentRole(staffRole) || isCallCenterDocumentRole(staffRole)) {
						return {
							kind: "error" as const,
							statusCode: 403,
							body: {
								error: "PermissionDenied",
								permission: "documents.sign_ukep",
								role: staffRole,
								message:
									"У вашей роли нет прав на подписание документов пациента электронной подписью.",
							},
						};
					}

					const evalAccess = evaluateClinicalAccess(staffRole, {
						clinicalRole: principal?.clinicalRole ?? identity.clinicalRole ?? null,
						canSignMedicalRecords:
							principal?.canSignMedicalRecords ?? identity.canSignMedicalRecords ?? false,
						isMedicalWorker: principal?.isMedicalWorker ?? identity.isMedicalWorker,
						specialties: identity.specialties ?? null,
					});
					if (clinicalDocKinds.has(doc.kind) && !evalAccess.hasClinicalAccess) {
						return {
							kind: "error" as const,
							statusCode: 403,
							body: {
								error: "PermissionDenied",
								permission: "clinical.document.sign_ukep",
								role: staffRole,
								message:
									"Подписание клинических медицинских документов электронной подписью доступно только врачу или главному врачу.",
							},
						};
					}

					if (isStaffScoped && staffRole) {
						const overrides = await fetchRoleMatrixOverrides(orgId, tx);
						const clinicalContext = {
							clinicalRole: principal?.clinicalRole ?? identity.clinicalRole ?? null,
							canSignMedicalRecords:
								principal?.canSignMedicalRecords ?? identity.canSignMedicalRecords ?? false,
							isMedicalWorker: principal?.isMedicalWorker ?? identity.isMedicalWorker,
							specialties: identity.specialties ?? null,
						};
						const hasClinicalOrPatientsWrite =
							roleHasPermissionWithOverrides(
								staffRole,
								"clinical.write",
								overrides,
								clinicalContext,
							) ||
							roleHasPermissionWithOverrides(
								staffRole,
								"patients.write",
								overrides,
								clinicalContext,
							);
						if (
							(isAccountantDocumentRole(staffRole) || !hasClinicalOrPatientsWrite) &&
							!ACCOUNTANT_ALLOWED_DOC_KINDS.has(doc.kind)
						) {
							return {
								kind: "error" as const,
								statusCode: 403,
								body: {
									error: "PermissionDenied",
									permission: "clinical.write",
									role: staffRole,
									message:
										"Бухгалтер может подписывать УКЭП только финансовые и налоговые документы (справки НДФЛ, акты, счета, чеки, договоры).",
								},
							};
						}
					}

					const [replayed] = await tx
						.select({ id: generatedDocuments.id })
						.from(generatedDocuments)
						.where(
							and(
								eq(generatedDocuments.organizationId, orgId),
								eq(generatedDocuments.cryptoSignaturePkcs7, pkcs7Signature),
							),
						)
						.limit(1);

					const clinicTz = await clinicTimeZone(orgId, tx);

					return {
						kind: "ok" as const,
						doc,
						isSignatureReplayed: Boolean(replayed),
						actorUserId: identity.userId ?? null,
						staffRole,
						clinicTz,
					};
				});

				if (readCheck.kind === "error") {
					return reply.code(readCheck.statusCode).send(readCheck.body);
				}

				const { doc, isSignatureReplayed, actorUserId, staffRole, clinicTz } = readCheck;

				const signatureValidation = validateGostCmsPkcs7Signature(pkcs7Signature);
				if (!signatureValidation.valid) {
					return reply.code(400).send({
						error: "SignatureVerificationFailed",
						errorCode: signatureValidation.errorCode ?? "SignatureVerificationFailed",
						message: `Файл электронной подписи поврежден или имеет неверный формат. ${signatureValidation.error ?? ""}`.trim(),
					});
				}

				const replayGuardError = evaluateUkepDocumentSigningGuards(
					doc,
					pkcs7Signature,
					isSignatureReplayed,
				);
				if (replayGuardError) {
					return reply.code(replayGuardError.statusCode).send({
						error: replayGuardError.error,
						...(replayGuardError.errorCode !== undefined
							? { errorCode: replayGuardError.errorCode }
							: {}),
						...(replayGuardError.tamperDetected !== undefined
							? { tamperDetected: replayGuardError.tamperDetected }
							: {}),
						message: replayGuardError.message,
					});
				}

				// DER-first & fail-closed: всегда извлекаем метаданные сертификата из самого контейнера CMS (PKCS#7).
				// При ошибке разбора DER или отсутствии серийного номера / срока действия НЕ доверяем клиентским полям тела.
				let cmsSerial: string | undefined;
				let cmsSubject: string | undefined;
				let cmsValidFrom: string | undefined;
				let cmsValidTo: string | undefined;
				try {
					const derBuffer = Buffer.from(pkcs7Signature, "base64");
					const meta = extractGostCmsMetadata(derBuffer);
					cmsSerial = meta.certificateSerialNumber?.trim() || undefined;
					cmsSubject = meta.certificateSubject?.trim() || undefined;
					cmsValidFrom = meta.validFromIso?.trim() || undefined;
					cmsValidTo = meta.validToIso?.trim() || undefined;
				} catch (derErr) {
					req.log.warn(
						{ err: derErr, documentId: id },
						"[DocumentSignUkep] Не удалось извлечь метаданные сертификата из DER CMS",
					);
					return reply.code(400).send({
						error: "SignatureVerificationFailed",
						errorCode: "InvalidCmsMetadata",
						message:
							"Не удалось разобрать метаданные сертификата в контейнере электронной подписи (DER CMS).",
					});
				}

				if (!cmsSerial || !cmsValidFrom || !cmsValidTo) {
					return reply.code(400).send({
						error: "SignatureVerificationFailed",
						errorCode: "InvalidCmsMetadata",
						message:
							"В контейнере электронной подписи (DER CMS) отсутствуют серийный номер или срок действия сертификата.",
					});
				}

				const cmsCertStatus = validateCertificateStatus({
					validFrom: cmsValidFrom,
					validTo: cmsValidTo,
					signedAt: parsedBody.data.signedAt,
					certificateSerialNumber: cmsSerial,
				});
				if (!cmsCertStatus.valid) {
					return reply.code(400).send({
						error: cmsCertStatus.errorCode ?? "InvalidCertificateStatus",
						message: cmsCertStatus.error,
					});
				}

				// Дополнительно проверяем клиентские поля, если они переданы (более строгая проверка и защита CRL-отзыва)
				if (
					parsedBody.data.validFrom ||
					parsedBody.data.validTo ||
					(parsedBody.data.certificateSerialNumber &&
						parsedBody.data.certificateSerialNumber !== cmsSerial)
				) {
					const bodyCertStatus = validateCertificateStatus({
						validFrom: parsedBody.data.validFrom,
						validTo: parsedBody.data.validTo,
						signedAt: parsedBody.data.signedAt,
						certificateSerialNumber: parsedBody.data.certificateSerialNumber,
					});
					if (!bodyCertStatus.valid) {
						return reply.code(400).send({
							error: bodyCertStatus.errorCode ?? "InvalidCertificateStatus",
							message: bodyCertStatus.error,
						});
					}
				}

				const now = new Date();
				const certSerial = cmsSerial;
				let certSubject =
					cmsSubject ||
					parsedBody.data.certificateSubject?.trim() ||
					doc.doctorCertSubject?.trim();

				if (!certSubject) {
					certSubject = doc.signatureAttestation?.staffFullName?.trim() || undefined;
				}
				if (!certSubject) {
					return reply.code(400).send({
						error: "MissingCertificateSubject",
						message:
							"Не удалось определить владельца сертификата электронной подписи (CN). Выберите действующий сертификат с ФИО и повторите подписание.",
					});
				}
				const signedAtDate = parsedBody.data.signedAt
					? new Date(parsedBody.data.signedAt)
					: now;

				// Off-TX disk snapshot read (Mandate 8bo: zero sync file I/O inside PG TX)
				let stampedHtmlToWrite: string | null = null;
				if (doc.status === "issued" && doc.issuedSnapshotSha256) {
					const snapshotHtml = await readIssuedDocumentSnapshot(doc);
					if (snapshotHtml) {
						const effectiveIssuer = parsedBody.data.certificateIssuer?.trim();
						const effectiveValidFrom = cmsValidFrom;
						const effectiveValidTo = cmsValidTo;
						const effectiveTimeZone = clinicTz?.trim() || undefined;

						const stampHtml = renderDigitalSignatureStampHtml({
							certificateSerialNumber: certSerial,
							certificateSubject: certSubject,
							...(effectiveIssuer ? { certificateIssuer: effectiveIssuer } : {}),
							...(effectiveValidFrom ? { validFrom: effectiveValidFrom } : {}),
							...(effectiveValidTo ? { validTo: effectiveValidTo } : {}),
							...(effectiveTimeZone ? { timeZone: effectiveTimeZone } : {}),
							signedAt: signedAtDate.toISOString(),
							signatureType: parsedBody.data.signatureType ?? "ukep",
							documentId: doc.id,
						});

						stampedHtmlToWrite = injectVisualSignatureStampIntoHtml(
							snapshotHtml,
							stampHtml,
						);
					}
				}

				const pkcs7Sha256 = createHash("sha256").update(pkcs7Signature).digest("hex");
				const writeResult = await runWriteTx(async (tx) => {
					await tx.execute(
						sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${orgId}:ukep:${pkcs7Sha256}`}, 0))`,
					);
					const [replayedInTx] = await tx
						.select({ id: generatedDocuments.id })
						.from(generatedDocuments)
						.where(
							and(
								eq(generatedDocuments.organizationId, orgId),
								eq(generatedDocuments.cryptoSignaturePkcs7, pkcs7Signature),
							),
						)
						.limit(1);
					if (replayedInTx) {
						return { ok: false as const, error: "SignatureReplay" as const };
					}

					const updated = await tx
						.update(generatedDocuments)
						.set({
							cryptoSignaturePkcs7: pkcs7Signature,
							doctorSignaturePkcs7: pkcs7Signature,
							doctorCertSerial: certSerial,
							doctorCertSubject: certSubject,
							doctorSignedAt: signedAtDate,
							legalSignatureClass: "ukep_63fz_crypto",
						})
						.where(
							and(
								eq(generatedDocuments.id, id),
								eq(generatedDocuments.organizationId, orgId),
								eq(generatedDocuments.status, "issued"),
								isNull(generatedDocuments.cryptoSignaturePkcs7),
							),
						)
						.returning();

					if (!updated.length) {
						return { ok: false as const, error: "AlreadySigned" as const };
					}

					const auditEvt = await recordAuditEventInDb(
						orgId,
						{
							actorUserId,
							entityType: "generated_document",
							entityId: doc.id,
							action: "document_signed_ukep_63fz",
							reason: JSON.stringify({
								law: "63-FZ",
								signatureType: parsedBody.data.signatureType ?? "ukep",
								certSerial,
								certSubject,
								signedAt: signedAtDate.toISOString(),
							}),
						},
						tx,
					);

					await tx.insert(documentSignatures).values({
						organizationId: orgId,
						documentId: doc.id,
						patientId: doc.patientId,
						signerRole: resolveUkepSignerRole(staffRole),
						signerName: certSubject,
						signatureType: "ukep_pkcs7",
						documentSha256:
							doc.frozenPdfSha256 ??
							doc.issuedSnapshotSha256 ??
							pkcs7Sha256,
						frozenPdfSha256: doc.frozenPdfSha256 ?? null,
						legalSignatureClass: "ukep_63fz_crypto",
						verificationLevel: "verified_ukep_pkcs7",
						signingChannelOrigin: "doctor_desktop",
						auditEventId: auditEvt.id,
						signedAt: signedAtDate,
					});

					return { ok: true as const, id: updated[0]?.id };
				});

				if (!writeResult.ok) {
					if (writeResult.error === "SignatureReplay") {
						return reply.code(409).send({
							error: "SignatureReplay",
							message: "Эта крипто-подпись уже использована для другого документа.",
						});
					}
					return reply.code(409).send({
						error: "AlreadySigned",
						message: "Документ уже подписан электронной подписью или недоступен.",
					});
				}

				let snapshotStatus: "saved" | "pending_retry" | "skipped" = "skipped";
				let snapshotWarning: string | undefined;
				if (stampedHtmlToWrite) {
					try {
						await writeStampedDocumentSnapshot(doc.id, stampedHtmlToWrite);
						snapshotStatus = "saved";
					} catch (snapshotErr: unknown) {
						snapshotStatus = "pending_retry";
						snapshotWarning =
							"Документ подписан электронной подписью, но отметка для печати временно не сохранилась. Повторите выгрузку позже.";
						req.log.error(
							{ err: snapshotErr, documentId: doc.id, organizationId: orgId },
							"[DocumentSignUkep] Failed to write stamped document snapshot after commit",
						);
					}
				}

				return reply.send({
					success: true,
					id: writeResult.id,
					isSigned: true,
					snapshotStatus,
					...(snapshotWarning !== undefined ? { snapshotWarning } : {}),
				});
			} catch (e: unknown) {
				req.log.error(e, "[DocumentSignUkep] Error");
				return reply.code(500).send({
					error: "DatabaseError",
					message: "Не удалось сохранить электронную подпись документа. Повторите попытку.",
				});
			}
		},
	});
}
