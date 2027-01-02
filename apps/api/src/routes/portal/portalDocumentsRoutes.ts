import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { definePublicRoute } from "../../core/routeFactories.js";
import {
	getDocumentById,
	readIssuedDocumentSnapshot,
	writeIssuedDocumentSnapshot,
} from "../../db/documentQuery.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	generatedDocuments,
	organizations,
	patientConsents,
	patients,
	treatmentPlanItemsNew,
	treatmentPlans,
} from "../../db/schema.js";
import { safeLogError } from "../../observability/logger.js";
import { issuePepSmsOtpInTx } from "../documents/pepOtpCore.js";
import { verifyOtpCode, verifyOtpCodeDetailed } from "../treatmentPlan/pep/pepOtpService.js";
import { approveTreatmentPlanTx } from "../treatmentPlan/handlers/mutations/treatmentPlanStatusMachine.js";
import { TreatmentPlanRouteError } from "../treatmentPlan/treatmentPlanRouteError.js";
import { buildOfficialPepAttestationSvg } from "../../services/medlegal/signingEngine/signingEngine.js";
import { extractPortalPatient } from "./portalAuthStore.js";
import { DEFAULT_PORTAL_CONSENTS_CATALOG } from "./portalConsentsData.js";
import {
	buildPortalThreeTierPlansPayload,
	generateSha256Hex,
	mapConsentKindToDocMeta,
} from "./portalUtils.js";
import {
	approveTreatmentPlanBodySchema,
	selectTierBodySchema,
	signConsentBodySchema,
	validateSafeSignatureSvg,
} from "./types.js";
import {
	DEFAULT_CLINIC_TIMEZONE,
	escapeHtml,
	isValidUuid,
	resolveValidIanaTimeZone,
} from "@dental/shared";

const PORTAL_CONSENTS_ALLOWLIST = new Map(
	DEFAULT_PORTAL_CONSENTS_CATALOG.map((item) => [item.id, item]),
);

function buildPortalConsentSnapshotHtml(params: {
	readonly consent: (typeof DEFAULT_PORTAL_CONSENTS_CATALOG)[number];
	readonly patientFullName: string;
	readonly maskedPhone: string;
	readonly clinicName: string;
	readonly clinicInn: string | null;
	readonly clinicAddress: string | null;
	readonly clinicPhone: string | null;
	readonly clinicTimezone: string;
	readonly signedAt: Date;
	readonly signatureMethod: string;
	readonly clientIp: string | null;
	readonly evidenceIntegrityHash: string;
	readonly signatureSvg: string;
}): string {
	const signedAtLabel = params.signedAt.toLocaleString("ru-RU", {
		timeZone: params.clinicTimezone,
	});
	const requisites = [
		params.clinicInn ? `ИНН ${params.clinicInn}` : "",
		params.clinicAddress ?? "",
		params.clinicPhone ?? "",
	]
		.filter(Boolean)
		.join(" · ");
	const methodLabel =
		params.signatureMethod === "sms_otp"
			? "Код из SMS (ПЭП 63-ФЗ)"
			: "Электронное подтверждение (ПЭП 63-ФЗ)";
	const safeSvg = validateSafeSignatureSvg(params.signatureSvg).valid
		? params.signatureSvg
		: "";
	return `<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8"><title>${escapeHtml(params.consent.titleRu)}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:13px;line-height:1.5;color:#0f172a;margin:0;padding:24px;background:#fff}.doc{max-width:760px;margin:0 auto;border:1px solid #cbd5e1;border-radius:8px;padding:24px}.hdr{border-bottom:2px solid #0f172a;padding-bottom:12px;margin-bottom:16px}.meta{background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:12px;margin-bottom:16px}.stamp{margin-top:20px;border:1.5px solid #0f766e;border-radius:8px;padding:12px;background:#f0fdfa}.hash{font-family:monospace;font-size:10px;word-break:break-all;color:#0f766e;margin-top:8px}</style></head><body><div class="doc"><div class="hdr">${params.clinicName ? `<h1 style="margin:0 0 4px;font-size:16px">${escapeHtml(params.clinicName)}</h1>` : ""}${requisites ? `<p style="margin:0;font-size:11px;color:#475569">${escapeHtml(requisites)}</p>` : ""}<h2 style="margin:10px 0 4px;font-size:15px;color:#0f766e">${escapeHtml(params.consent.titleRu)}</h2><p style="margin:0;font-size:11px;color:#475569">Основание: ${escapeHtml(params.consent.statutoryBasis)} · Код: ${escapeHtml(params.consent.code)}</p></div><div class="meta"><div><strong>Пациент:</strong> ${escapeHtml(params.patientFullName)}</div><div><strong>Телефон подтверждения:</strong> ${escapeHtml(params.maskedPhone)}</div><div><strong>Дата и время подписания:</strong> ${escapeHtml(signedAtLabel)}</div></div><p>${escapeHtml(params.consent.summaryTextRu)}</p><p>${escapeHtml(params.consent.fullTextContent)}</p><div class="stamp"><div><strong>Способ подписания:</strong> ${escapeHtml(methodLabel)}</div>${params.clientIp ? `<div><strong>IP-адрес:</strong> ${escapeHtml(params.clientIp)}</div>` : ""}${safeSvg ? `<div style="margin-top:10px">${safeSvg}</div>` : ""}<div class="hash"><strong>Контрольный хэш подтверждения:</strong> ${escapeHtml(params.evidenceIntegrityHash)}</div></div></div></body></html>`;
}

function readObjectProp(source: unknown, key: string): Record<string, unknown> | undefined {
	if (!source || typeof source !== "object") return undefined;
	const val = Reflect.get(source, key);
	if (!val || typeof val !== "object" || Array.isArray(val)) return undefined;
	const entries = Object.entries(val);
	const out: Record<string, unknown> = {};
	for (const [k, v] of entries) out[k] = v;
	return out;
}

function readStringProp(source: unknown, key: string): string | undefined {
	if (!source || typeof source !== "object") return undefined;
	const val = Reflect.get(source, key);
	return typeof val === "string" ? val : undefined;
}

export async function registerPortalDocumentsRoutes(server: FastifyInstance): Promise<void> {
	// 4. View Document HTML (Protected)
	definePublicRoute(server, {
		method: "GET",
		path: "/documents/:documentId/html",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				reply.status(401);
				return { error: "Unauthorized" };
			}
			const patientId = auth.patientId;
			const organizationId = auth.organizationId;

			const documentId = readStringProp(request.params, "documentId")?.trim();
			if (!documentId || !isValidUuid(documentId)) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Идентификатор документа должен быть валидным UUID.",
				};
			}

			const document = await withTenantReadCtx(organizationId, (tx) =>
				getDocumentById(organizationId, documentId, tx),
			);

			if (
				!document ||
				document.patientId !== patientId ||
				document.status !== "issued"
			) {
				reply.status(404);
				return { error: "Not found" };
			}

			const issuedSnapshot = await readIssuedDocumentSnapshot(document);
			if (!issuedSnapshot) {
				reply.status(409);
				return { error: "Архивная копия документа отсутствует" };
			}

			return reply.type("text/html; charset=utf-8").send(issuedSnapshot);
		},
	});

	// 5. Get Statutory Consents (Protected)
	definePublicRoute(server, {
		method: "GET",
		path: "/consents",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				reply.status(401);
				return { error: "Unauthorized" };
			}

			return withTenantReadCtx(auth.organizationId, async (tx) => {
			const [patientRow] = await tx
				.select({
					id: patients.id,
					fullName: patients.fullName,
					administrativeProfile: patients.administrativeProfile,
				})
				.from(patients)
				.where(
					and(
						eq(patients.id, auth.patientId),
						eq(patients.organizationId, auth.organizationId),
					),
				)
				.limit(1);

			if (!patientRow) {
				reply.status(404);
				return { error: "Not found" };
			}

			const dbConsents = await tx
				.select()
				.from(patientConsents)
				.where(
					and(
						eq(patientConsents.patientId, auth.patientId),
						eq(patientConsents.organizationId, auth.organizationId),
					),
				);

			const profileAudit = readObjectProp(patientRow.administrativeProfile, "consentSignatures");

			const mergedConsents = DEFAULT_PORTAL_CONSENTS_CATALOG.map((cat) => {
				const foundDb = dbConsents.find((c) => c.kind === cat.id);
				const auditRecord = readObjectProp(profileAudit, cat.id);
				const auditSignedAt = readStringProp(auditRecord, "signedAtIso");
				const isSigned = Boolean(foundDb?.grantedAt || auditSignedAt);

				const rawAuditSvg = readStringProp(auditRecord, "signatureSvg");
				const safeAuditSvg =
					rawAuditSvg && validateSafeSignatureSvg(rawAuditSvg).valid ? rawAuditSvg : undefined;

				return {
					...cat,
					status: isSigned ? ("signed" as const) : ("pending_signature" as const),
					signedAtIso: auditSignedAt || foundDb?.grantedAt?.toISOString(),
					signatureAudit: auditRecord
						? {
								verificationMethod: readStringProp(auditRecord, "signatureMethod") || "sms_otp",
								ipAddress: readStringProp(auditRecord, "ipAddress") || null,
								integrityHash: readStringProp(auditRecord, "integrityHash") || "",
								signedAtIso: auditSignedAt || "",
								signatureSvg: safeAuditSvg,
							}
						: undefined,
				};
			});

			return { consents: mergedConsents };
			});
		},
	});

	// 6. Sign Statutory Consent via 63-FZ PEP, Paper Physical, or Vector Stroke & IP Audit
	definePublicRoute(server, {
		method: "POST",
		path: "/consents/:consentId/sign",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				reply.status(401);
				return { error: "Unauthorized" };
			}

			const consentId = readStringProp(request.params, "consentId")?.trim();
			if (!consentId) {
				reply.status(400);
				return {
					error: "ConsentIdRequired",
					message: "Идентификатор согласия обязателен.",
				};
			}

		const parsedBody = signConsentBodySchema.safeParse(request.body ?? {});
		if (!parsedBody.success) {
			reply.status(400);
			return {
				error: "ValidationError",
				message: "Некорректные параметры подписания согласия.",
				details: parsedBody.error.issues,
			};
		}

		const rawMethod = parsedBody.data.signatureMethod?.trim().toLowerCase() ?? "";
		if (rawMethod === "paper_physical") {
			reply.status(403);
			return {
				error: "PaperSignatureStaffOnly",
				message: "Отметку о бумажной подписи ставит только сотрудник клиники.",
			};
		}
		if (
			rawMethod &&
			rawMethod !== "sms_otp" &&
			rawMethod !== "touch_screen" &&
			rawMethod !== "portal_pep"
		) {
			reply.status(400);
			return {
				error: "InvalidSignatureMethod",
				message: "Неподдерживаемый способ подписания согласия.",
			};
		}
		if (!rawMethod) {
			reply.status(400);
			return {
				error: "SignatureMethodRequired",
				message: "Укажите способ подписания согласия: код из SMS или подпись на экране.",
			};
		}
		const signatureMethod = rawMethod;
		const consentCatalogEntry = PORTAL_CONSENTS_ALLOWLIST.get(consentId);
		if (!consentCatalogEntry) {
			reply.status(400);
			return {
				error: "InvalidConsentId",
				message: "Указанный вид согласия не найден в списке доступных бланков портала.",
			};
		}
		const pepCode = parsedBody.data.pepCode?.trim() ?? "";
		const signatureSvg = parsedBody.data.signatureSvg?.trim() ?? "";

		if (signatureSvg) {
			const svgCheck = validateSafeSignatureSvg(signatureSvg);
			if (!svgCheck.valid) {
				reply.status(400);
				return {
					error: "InvalidSignatureSvg",
					message: svgCheck.reason ?? "Векторная подпись содержит недопустимые элементы SVG.",
				};
			}
		}

		// На дистанционном портале подписание без подтверждения SMS-кодом запрещено (63-ФЗ ПЭП).
		if (signatureMethod === "touch_screen" || (signatureMethod === "portal_pep" && pepCode.length === 0)) {
			reply.status(403);
			return {
				error: "RemoteOtpRequired",
				message: "Для дистанционного подписания согласия в личном кабинете подтвердите его кодом из SMS.",
			};
		}

		if (!pepCode) {
			reply.status(400);
			return {
				error: "PepCodeRequired",
				message: "Для подписания по SMS-коду требуется проверочный код.",
			};
		}
		const isCodeValid = await verifyOtpCode(consentId, pepCode, auth.organizationId, auth.patientId);
		if (!isCodeValid) {
			reply.status(400);
			return {
				error: "InvalidPepCode",
				message: "Неверный или истёкший проверочный код из SMS.",
			};
		}
		const otpVerified = true;

		const clientIp = request.ip || request.socket?.remoteAddress || null;
		const now = new Date();
		const signedAtIso = now.toISOString();

		const txOutcome = await withTenantWriteCtx(auth.organizationId, async (tx) => {
			const [patientRow] = await tx
				.select()
				.from(patients)
				.where(
					and(
						eq(patients.id, auth.patientId),
						eq(patients.organizationId, auth.organizationId),
					),
				)
				.limit(1);

			if (!patientRow) {
				return { kind: "patient_not_found" as const };
			}

			const [orgRow] = await tx
				.select({ name: organizations.name, inn: organizations.inn })
				.from(organizations)
				.where(eq(organizations.id, auth.organizationId))
				.limit(1);
			const [clinicRow] = await tx
				.select({
					name: clinics.name,
					address: clinics.address,
					phone: clinics.phone,
					timezone: clinics.timezone,
				})
				.from(clinics)
				.where(eq(clinics.organizationId, auth.organizationId))
				.limit(1);
			const clinicTimezone = resolveValidIanaTimeZone(clinicRow?.timezone, DEFAULT_CLINIC_TIMEZONE);

			const maskedPhone = patientRow.phone
				? `***${patientRow.phone.replace(/\D/g, "").slice(-4)}`
				: "подтверждённый вход";
			const effectiveSignatureSvg =
				signatureSvg ||
				buildOfficialPepAttestationSvg({
					signerName: patientRow.fullName,
					signedAtLabel: signedAtIso,
					phoneMasked: maskedPhone,
					legalSignatureClass: otpVerified ? "pep_63fz_sms" : "pep_63fz_portal",
				});

			// Generate cryptographic integrity hash for verified consent evidence
			const integrityHash = generateSha256Hex(
				[
					consentId,
					auth.patientId,
					auth.organizationId,
					signatureMethod,
					"otp_verified",
					effectiveSignatureSvg,
					signedAtIso,
					clientIp ?? "",
					"63-FZ_ELECTRONIC_SIGNATURE_VECTOR_AUDIT",
				].join("|"),
			);

			// Физическая генерация официального бланка согласия и HTML-снапшота для GET /documents/:id/html
			const docMeta = mapConsentKindToDocMeta(consentId);
			const generatedDocId = randomUUID();
			const snapshotHtml = buildPortalConsentSnapshotHtml({
				consent: consentCatalogEntry,
				patientFullName: patientRow.fullName,
				maskedPhone,
				clinicName: clinicRow?.name ?? orgRow?.name ?? "",
				clinicInn: orgRow?.inn ?? null,
				clinicAddress: clinicRow?.address ?? null,
				clinicPhone: clinicRow?.phone ?? null,
				clinicTimezone,
				signedAt: now,
				signatureMethod,
				clientIp,
				evidenceIntegrityHash: integrityHash,
				signatureSvg: effectiveSignatureSvg,
			});
			const snapshotSha256 = generateSha256Hex(snapshotHtml);

			const [createdDoc] = await tx
				.insert(generatedDocuments)
				.values({
					id: generatedDocId,
					organizationId: auth.organizationId,
					patientId: auth.patientId,
					kind: docMeta.kind,
					status: "issued",
					title: docMeta.title,
					signatureSvg: effectiveSignatureSvg,
					issuedSnapshotSha256: snapshotSha256,
					issuedAt: now,
					issuedSnapshotCreatedAt: now,
					payloadJson: JSON.stringify({
						consentId,
						signatureMethod,
						clientIp,
						integrityHash,
						snapshotSha256,
						signedAtIso,
					}),
				})
				.returning({ id: generatedDocuments.id });

			if (!createdDoc) {
				throw new Error("Не удалось сохранить подписанное согласие");
			}
			const resolvedDocId = createdDoc.id;

			// Update or insert patient consent record with link to generated_documents
			const existing = await tx
				.select({ id: patientConsents.id })
				.from(patientConsents)
				.where(
					and(
						eq(patientConsents.patientId, auth.patientId),
						eq(patientConsents.organizationId, auth.organizationId),
						eq(patientConsents.kind, consentId),
					),
				)
				.limit(1);

			if (existing.length > 0 && existing[0]) {
				await tx
					.update(patientConsents)
					.set({ grantedAt: now, revokedAt: null, documentId: resolvedDocId })
					.where(
						and(
							eq(patientConsents.id, existing[0].id),
							eq(patientConsents.organizationId, auth.organizationId),
						),
					);
			} else {
				await tx.insert(patientConsents).values({
					organizationId: auth.organizationId,
					patientId: auth.patientId,
					kind: consentId,
					grantedAt: now,
					documentId: resolvedDocId,
				});
			}

			// Update administrative profile with signature audit
			const currentProfile = patientRow.administrativeProfile ?? {};
			const currentConsentAudit =
				readObjectProp(currentProfile, "consentSignatures") || {};

			const updatedAudit: Record<string, unknown> = {
				...currentConsentAudit,
				[consentId]: {
					consentId,
					signatureMethod,
					signatureSvg: effectiveSignatureSvg,
					clientIp,
					ipAddress: clientIp,
					integrityHash,
					signedAtIso,
					deviceMeta:
						typeof parsedBody.data.deviceMeta === "string"
							? parsedBody.data.deviceMeta.slice(0, 500)
							: String(request.headers["user-agent"] || "mobile_touch_device").slice(0, 500),
				},
			};

			await tx
				.update(patients)
				.set({
					administrativeProfile: {
						...currentProfile,
						consentSignatures: updatedAudit,
					},
					updatedAt: now,
				})
				.where(
					and(
						eq(patients.id, auth.patientId),
						eq(patients.organizationId, auth.organizationId),
					),
				);

			return {
				kind: "signed" as const,
				resolvedDocId,
				snapshotHtml,
				snapshotSha256,
				integrityHash,
				effectiveSignatureSvg,
			};
		});

		if (txOutcome.kind === "patient_not_found") {
			reply.status(404);
			return { error: "PatientNotFound" };
		}

		// Запись архивного снимка строго ПОСЛЕ COMMIT PG18-транзакции (без дискового I/O внутри TX).
		let snapshotStatus: "saved" | "pending_retry" = "saved";
		let snapshotWarning: string | undefined;
		try {
			const savedSnapshot = await writeIssuedDocumentSnapshot(
				txOutcome.resolvedDocId,
				txOutcome.snapshotHtml,
			);
			if (savedSnapshot.sha256 !== txOutcome.snapshotSha256) {
				snapshotStatus = "pending_retry";
				snapshotWarning =
					"Согласие подписано, но архивная копия для печати требует повторной записи.";
				request.log.error(
					{
						documentId: txOutcome.resolvedDocId,
						organizationId: auth.organizationId,
					},
					"[portalDocumentsRoutes] Snapshot SHA-256 mismatch after commit",
				);
			}
		} catch (snapshotErr: unknown) {
			snapshotStatus = "pending_retry";
			snapshotWarning =
				"Согласие подписано, но архивная копия для печати временно не записалась на диск.";
			request.log.error(
				{
					err: safeLogError(snapshotErr),
					documentId: txOutcome.resolvedDocId,
					organizationId: auth.organizationId,
				},
				"[portalDocumentsRoutes] Failed to write portal consent snapshot after commit",
			);
		}

		return {
			success: true,
			consentId,
			documentId: txOutcome.resolvedDocId,
			status: "signed",
			signedAtIso,
			ipAddress: clientIp,
			integrityHash: txOutcome.integrityHash,
			snapshotSha256: txOutcome.snapshotSha256,
			snapshotStatus,
			...(snapshotWarning !== undefined ? { snapshotWarning } : {}),
			signatureMethod,
			signatureSvg: txOutcome.effectiveSignatureSvg,
		};
		},
	});

	// 10b. Request 6-digit SMS OTP for Treatment Plan PEP Approval (Protected)
	definePublicRoute(server, {
		method: "POST",
		path: "/treatment-plans/:planId/request-pep",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				reply.status(401);
				return { error: "Unauthorized" };
			}

			const planId = readStringProp(request.params, "planId")?.trim();
			if (!planId || !isValidUuid(planId)) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Идентификатор плана лечения должен быть валидным UUID.",
				};
			}

			return withTenantWriteCtx(auth.organizationId, async (tx) => {
				const [planRow] = await tx
					.select({ id: treatmentPlans.id, status: treatmentPlans.status })
					.from(treatmentPlans)
					.where(
						and(
							eq(treatmentPlans.id, planId),
							eq(treatmentPlans.organizationId, auth.organizationId),
							eq(treatmentPlans.patientId, auth.patientId),
						),
					)
					.limit(1);

				if (!planRow || planRow.status === "Draft") {
					reply.status(404);
					return { error: "PlanNotFound", message: "План лечения не найден." };
				}

				const [patientRow] = await tx
					.select({ phone: patients.phone, homeClinicId: patients.homeClinicId })
					.from(patients)
					.where(
						and(
							eq(patients.id, auth.patientId),
							eq(patients.organizationId, auth.organizationId),
						),
					)
					.limit(1);

				const phone = patientRow?.phone?.trim() ?? "";
				if (phone.replace(/\D/g, "").length < 6) {
					reply.status(400);
					return {
						error: "PhoneRequired",
						message: "В карте пациента не указан телефон для отправки кода подтверждения.",
					};
				}

				const issued = await issuePepSmsOtpInTx({
					tx,
					organizationId: auth.organizationId,
					patientId: auth.patientId,
					phone,
					clinicId: patientRow?.homeClinicId ?? undefined,
					dedupeScopeKey: planId,
					targetEntityType: "treatment_plan",
					targetEntityId: planId,
					purpose: "pep_sign_treatment_plan",
					enforceCooldown: true,
					cooldownMs: 60_000,
					smsBody: (otpCode) =>
						`Код подтверждения плана лечения: ${otpCode}. Действует 10 минут.`,
				});

				if (issued.status === "rate_limited") {
					reply.status(429);
					return {
						error: "RateLimitExceeded",
						message: `Повторная отправка кода возможна через ${issued.retryAfterSec} сек.`,
						cooldownSeconds: issued.retryAfterSec,
					};
				}

				return {
					success: true,
					smsSent: true,
					cooldownSeconds: 60,
					targetPhone: issued.maskedPhone,
				};
			});
		},
	});

	// 9. Get 3-Tier Treatment Plans with Stage Breakdown (Protected)
	definePublicRoute(server, {
		method: "GET",
		path: "/treatment-plans",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				reply.status(401);
				return { error: "Unauthorized" };
			}

			return withTenantReadCtx(auth.organizationId, async (tx) => {
			const dbPlans = await tx
				.select()
				.from(treatmentPlans)
				.where(
					and(
						eq(treatmentPlans.patientId, auth.patientId),
						eq(treatmentPlans.organizationId, auth.organizationId),
						inArray(treatmentPlans.status, ["Active", "Approved", "Completed"]),
					),
				)
				.limit(100);

			const [patientRow] = await tx
				.select({
					administrativeProfile: patients.administrativeProfile,
				})
				.from(patients)
				.where(
					and(
						eq(patients.id, auth.patientId),
						eq(patients.organizationId, auth.organizationId),
					),
				)
				.limit(1);

			const selectedTier =
				readStringProp(patientRow?.administrativeProfile, "selectedTreatmentTier") || null;

			if (dbPlans.length === 0) {
				// [POR-06] Честный пустой стейт (Empty State): никаких хардкодов Straumann на 540 000 ₽!
				return {
					plans: [],
					threeTierModel: null,
				};
			}

			const planIds = dbPlans.map((p) => p.id);
			const planItems = await tx
				.select()
				.from(treatmentPlanItemsNew)
				.where(
					and(
						eq(treatmentPlanItemsNew.organizationId, auth.organizationId),
						inArray(treatmentPlanItemsNew.planId, planIds),
					),
				);

			return buildPortalThreeTierPlansPayload(
				dbPlans,
				planItems,
				selectedTier,
			);
			});
		},
	});

	// 10. Select 3-Tier Treatment Plan Tier (Protected)
	definePublicRoute(server, {
		method: "POST",
		path: "/treatment-plans/:planId/select-tier",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				reply.status(401);
				return { error: "Unauthorized" };
			}

			const planId = readStringProp(request.params, "planId")?.trim();
			if (!planId) {
				reply.status(400);
				return { error: "PlanIdRequired", message: "Идентификатор плана обязателен." };
			}
			if (!isValidUuid(planId)) {
				reply.status(400);
				return { error: "ValidationError", message: "Идентификатор плана лечения должен быть валидным UUID." };
			}

			const parsedBody = selectTierBodySchema.safeParse(
				request.body ?? {},
			);
			if (!parsedBody.success) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Некорректные параметры выбора тарифа лечения.",
					details: parsedBody.error.issues,
				};
			}

			const tierId = parsedBody.data.tierId?.trim() ?? "";
			if (tierId !== "basic" && tierId !== "standard" && tierId !== "premium") {
				reply.status(400);
				return {
					error: "InvalidTier",
					message: "Укажите корректный уровень плана (basic, standard, premium).",
				};
			}

			return withTenantWriteCtx(auth.organizationId, async (tx) => {
			const [planRow] = await tx
				.select({ id: treatmentPlans.id, status: treatmentPlans.status })
				.from(treatmentPlans)
				.where(
					and(
						eq(treatmentPlans.id, planId),
						eq(treatmentPlans.organizationId, auth.organizationId),
						eq(treatmentPlans.patientId, auth.patientId),
					),
				)
				.limit(1);

			if (!planRow || planRow.status === "Draft") {
				reply.status(404);
				return { error: "PlanNotFound", message: "План лечения не найден или не принадлежит пациенту." };
			}

			const [patientRow] = await tx
				.select()
				.from(patients)
				.where(
					and(
						eq(patients.id, auth.patientId),
						eq(patients.organizationId, auth.organizationId),
					),
				)
				.limit(1);

			if (!patientRow) {
				reply.status(404);
				return { error: "PatientNotFound" };
			}

			const currentProfile = patientRow.administrativeProfile ?? {};

			await tx
				.update(patients)
				.set({
					administrativeProfile: {
						...currentProfile,
						selectedTreatmentTier: tierId,
						treatmentTierSelectedAt: new Date().toISOString(),
					},
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(patients.id, auth.patientId),
						eq(patients.organizationId, auth.organizationId),
					),
				);

			return {
				success: true,
				planId,
				selectedTier: tierId,
			};
			});
		},
	});

	// 11. Approve Treatment Plan with 63-FZ PEP Audit (Protected)
	definePublicRoute(server, {
		method: "POST",
		path: "/treatment-plans/:planId/approve",
		handler: async ({ request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				reply.status(401);
				return { error: "Unauthorized" };
			}

			const planId = readStringProp(request.params, "planId")?.trim();
			if (!planId) {
				reply.status(400);
				return { error: "PlanIdRequired", message: "Идентификатор плана обязателен." };
			}
			if (!isValidUuid(planId)) {
				reply.status(400);
				return { error: "ValidationError", message: "Идентификатор плана лечения должен быть валидным UUID." };
			}

			const parsedBody = approveTreatmentPlanBodySchema.safeParse(
				request.body ?? {},
			);
			if (!parsedBody.success) {
				reply.status(400);
				return {
					error: "ValidationError",
					message: "Некорректные параметры утверждения плана лечения.",
					details: parsedBody.error.issues,
				};
			}

			const pepCode = parsedBody.data.pepCode?.trim() ?? "";
			if (!pepCode) {
				reply.status(400);
				return {
					error: "PepCodeRequired",
					message: "Для утверждения плана лечения требуется код подтверждения из SMS (ПЭП 63-ФЗ).",
				};
			}

			const selectedTier =
				parsedBody.data.selectedTier?.trim() || undefined;
			if (
				selectedTier !== undefined &&
				selectedTier !== "basic" &&
				selectedTier !== "standard" &&
				selectedTier !== "premium"
			) {
				reply.status(400);
				return {
					error: "InvalidTier",
					message: "Укажите корректный уровень плана (basic, standard, premium).",
				};
			}

			// Проверяем существование и публикацию плана ДО проверки OTP, чтобы не сжигать попытки кода на 404/Draft.
			const precheckPlan = await withTenantReadCtx(auth.organizationId, async (tx) => {
				const [row] = await tx
					.select({
						id: treatmentPlans.id,
						status: treatmentPlans.status,
						isAlternative: treatmentPlans.isAlternative,
						alternativeTier: treatmentPlans.alternativeTier,
						planGroupId: treatmentPlans.planGroupId,
					})
					.from(treatmentPlans)
					.where(
						and(
							eq(treatmentPlans.id, planId),
							eq(treatmentPlans.organizationId, auth.organizationId),
							eq(treatmentPlans.patientId, auth.patientId),
						),
					)
					.limit(1);
				if (!row) return null;
				const siblingPlans = row.planGroupId
					? await tx
							.select({ id: treatmentPlans.id })
							.from(treatmentPlans)
							.where(
								and(
									eq(treatmentPlans.organizationId, auth.organizationId),
									eq(treatmentPlans.patientId, auth.patientId),
									eq(treatmentPlans.planGroupId, row.planGroupId),
									inArray(treatmentPlans.status, ["Active", "Approved", "Completed"]),
								),
							)
							.limit(2)
					: [];
				return { ...row, hasSiblingAlternatives: siblingPlans.length > 1 };
			});
			if (!precheckPlan) {
				reply.status(404);
				return { error: "PlanNotFound", message: "План лечения не найден." };
			}
			if (precheckPlan.status === "Draft") {
				reply.status(409);
				return {
					error: "PlanNotPublished",
					message: "План лечения ещё не опубликован врачом для подтверждения.",
				};
			}
			if (precheckPlan.hasSiblingAlternatives && !selectedTier && !precheckPlan.alternativeTier) {
				reply.status(400);
				return {
					error: "TreatmentTierRequired",
					message: "Выберите вариант плана лечения перед подтверждением.",
				};
			}

			const otpOutcome = await verifyOtpCodeDetailed(
				planId,
				pepCode,
				auth.organizationId,
				auth.patientId,
			);
			if (!otpOutcome.ok) {
				if (otpOutcome.reason === "attempts_exceeded") {
					reply.status(429);
					return {
						error: "OtpAttemptsExceeded",
						message: "Превышено допустимое число попыток ввода SMS-кода. Запросите новый код.",
					};
				}
				reply.status(400);
				return {
					error: "InvalidPepCode",
					message: "Неверный или истёкший код подтверждения ПЭП.",
				};
			}

			try {
				return await withTenantWriteCtx(auth.organizationId, async (tx) => {
					// Пациент в портале не может одобрять внутренний черновик ("Draft"):
					// статус должен быть предварительно опубликован врачом ("Active" или "Approved" при реплее).
					const [candidatePlan] = await tx
						.select({
							id: treatmentPlans.id,
							status: treatmentPlans.status,
							alternativeTier: treatmentPlans.alternativeTier,
							planGroupId: treatmentPlans.planGroupId,
						})
						.from(treatmentPlans)
						.where(
							and(
								eq(treatmentPlans.id, planId),
								eq(treatmentPlans.organizationId, auth.organizationId),
								eq(treatmentPlans.patientId, auth.patientId),
							),
						)
						.orderBy(treatmentPlans.id)
						.for("update")
						.limit(1);

					if (!candidatePlan) {
						reply.status(404);
						return { error: "PlanNotFound", message: "План лечения не найден." };
					}

					if (candidatePlan.status === "Draft") {
						reply.status(409);
						return {
							error: "PlanNotPublished",
							message: "План лечения ещё не опубликован врачом для подтверждения.",
						};
					}

					if (candidatePlan.planGroupId && !selectedTier && !candidatePlan.alternativeTier) {
						const siblingPlans = await tx
							.select({ id: treatmentPlans.id })
							.from(treatmentPlans)
							.where(
								and(
									eq(treatmentPlans.organizationId, auth.organizationId),
									eq(treatmentPlans.patientId, auth.patientId),
									eq(treatmentPlans.planGroupId, candidatePlan.planGroupId),
									inArray(treatmentPlans.status, ["Active", "Approved", "Completed"]),
								),
							)
							.limit(2);
						if (siblingPlans.length > 1) {
							reply.status(400);
							return {
								error: "TreatmentTierRequired",
								message: "Выберите вариант плана лечения перед подтверждением.",
							};
						}
					}

					const clientIp = request.ip || request.socket?.remoteAddress || null;
					const now = new Date();
					const signedAtIso = now.toISOString();

					// Хэш целостности согласования по 63-ФЗ
					const integrityHash = generateSha256Hex(
						[
							planId,
							auth.patientId,
							auth.organizationId,
							signedAtIso,
							clientIp ?? "",
							"63-FZ_PEP_TREATMENT_PLAN_APPROVAL",
						].join("|"),
					);

					const approval = await approveTreatmentPlanTx(tx, {
						organizationId: auth.organizationId,
						planId,
						expectedPatientId: auth.patientId,
						selectedTier,
						actorUserId: null,
						auditAction: "TREATMENT_PLAN_APPROVED",
						auditReason: `План лечения утверждён пациентом в личном кабинете (ПЭП SMS, hash: ${integrityHash.slice(0, 12)})`,
						log: request.log,
						now,
					});

					if (approval.notFound) {
						reply.status(404);
						return { error: "PlanNotFound", message: "План лечения не найден." };
					}

					// Аудит согласования в профиле пациента
					const [patientRow] = await tx
						.select({ administrativeProfile: patients.administrativeProfile })
						.from(patients)
						.where(and(eq(patients.id, auth.patientId), eq(patients.organizationId, auth.organizationId)))
						.limit(1);

					const currentProfile = patientRow?.administrativeProfile ?? {};
					const currentApprovals =
						readObjectProp(currentProfile, "treatmentPlanApprovals") || {};

					await tx
						.update(patients)
						.set({
							administrativeProfile: {
								...currentProfile,
								treatmentPlanApprovals: {
									...currentApprovals,
									[planId]: {
										planId,
										status: "Approved",
										signedAtIso,
										clientIp,
										integrityHash,
										verificationMethod: "sms_otp",
										signatureLaw: "63-FZ_PEP",
										deviceMeta: String(request.headers["user-agent"] || "mobile_touch_device").slice(0, 500),
									},
								},
							},
							updatedAt: now,
						})
						.where(and(eq(patients.id, auth.patientId), eq(patients.organizationId, auth.organizationId)));

					return {
						success: true,
						planId,
						status: "Approved",
						approvedAt: approval.updatedPlan.approvedAt
							? approval.updatedPlan.approvedAt.toISOString()
							: signedAtIso,
						integrityHash,
						signatureLaw: "63-FZ",
						invoice: approval.createdInvoice,
						createdInvoice: approval.createdInvoice,
					};
				});
			} catch (err: unknown) {
				if (err instanceof TreatmentPlanRouteError) {
					reply.status(err.statusCode);
					return { error: err.errorCode, message: err.message };
				}
				throw err;
			}
		},
	});
}
