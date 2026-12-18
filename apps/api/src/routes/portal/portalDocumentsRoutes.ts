import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { definePublicRoute } from "../../core/routeFactories.js";
import {
	getDocumentById,
	readIssuedDocumentSnapshot,
} from "../../db/documentQuery.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	generatedDocuments,
	patientConsents,
	patients,
	treatmentPlanItemsNew,
	treatmentPlans,
} from "../../db/schema.js";
import { verifyOtpCode } from "../treatmentPlan/pep/pepOtpService.js";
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
} from "./types.js";
import { isValidUuid } from "@dental/shared";
import { sanitizeConsentSignatureSvg } from "../../utils/signatureSvgSanitize.js";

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

				return {
					...cat,
					status: isSigned ? ("signed" as const) : ("pending_signature" as const),
					signedAtIso: auditSignedAt || foundDb?.grantedAt?.toISOString(),
					signatureAudit: auditRecord
						? {
								verificationMethod: readStringProp(auditRecord, "signatureMethod") || "touch_screen",
								ipAddress: readStringProp(auditRecord, "ipAddress") || "127.0.0.1",
								integrityHash: readStringProp(auditRecord, "integrityHash") || "",
								signedAtIso: auditSignedAt || "",
								signatureSvg: readStringProp(auditRecord, "signatureSvg") || undefined,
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
		if (
			rawMethod &&
			rawMethod !== "paper_physical" &&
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
		const signatureMethod =
			rawMethod === "paper_physical"
				? "paper_physical"
				: rawMethod === "sms_otp"
					? "sms_otp"
					: rawMethod === "touch_screen"
						? "touch_screen"
						: "portal_pep";

		const pepCode = parsedBody.data.pepCode?.trim() ?? "";

		// Обязательная верификация проверочного кода при подписании через SMS-OTP
		if (signatureMethod === "sms_otp") {
			if (!pepCode) {
				reply.status(400);
				return {
					error: "PepCodeRequired",
					message: "Для подписания по SMS-коду требуется проверочный код ПЭП.",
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
		}

		const rawSignatureSvg = parsedBody.data.signatureSvg?.trim() ?? "";
		const sanitizedSignatureSvg = sanitizeConsentSignatureSvg(rawSignatureSvg || undefined);
		if (!sanitizedSignatureSvg.ok) {
			reply.status(400);
			return {
				error: "InvalidSignatureSvg",
				message: sanitizedSignatureSvg.message,
			};
		}
		const signatureSvg = sanitizedSignatureSvg.value ?? "";

		if (signatureMethod === "touch_screen" && !signatureSvg) {
			reply.status(400);
			return {
				error: "SignatureRequired",
				message: "Для подписания на сенсорном экране требуется векторная подпись пациента.",
			};
		}

		const defaultPaperSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 80" width="320" height="80"><rect width="100%" height="100%" fill="#f8fafc" stroke="#475569" stroke-width="1.5" stroke-dasharray="4,4" rx="8"/><text x="160" y="32" text-anchor="middle" font-family="sans-serif" font-size="11" font-weight="bold" fill="#334155">ПОДПИСАНО НА БУМАГЕ</text><text x="160" y="52" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#475569">Оригинал хранится в медицинской карте клиники</text></svg>';
		const defaultPepSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 80" width="320" height="80"><rect width="100%" height="100%" fill="#f0fdf4" stroke="#16a34a" stroke-width="1.5" stroke-dasharray="4,4" rx="8"/><text x="160" y="32" text-anchor="middle" font-family="sans-serif" font-size="11" font-weight="bold" fill="#15803d">ЭЛЕКТРОННАЯ ПОДПИСЬ ПАЦИЕНТА</text><text x="160" y="52" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#166534">Подтверждено в личном кабинете пациента</text></svg>';
		const effectiveSignatureSvg = signatureSvg || (signatureMethod === "paper_physical" ? defaultPaperSvg : defaultPepSvg);

		const clientIp = request.ip || request.socket?.remoteAddress || "127.0.0.1";
		const now = new Date();
		const signedAtIso = now.toISOString();

		// Generate 63-FZ cryptographic integrity hash
		const integrityHash = generateSha256Hex(
			[
				consentId,
				auth.patientId,
				auth.organizationId,
				effectiveSignatureSvg,
				signedAtIso,
				clientIp,
				"63-FZ_ELECTRONIC_SIGNATURE_VECTOR_AUDIT",
			].join("|"),
		);

		return withTenantWriteCtx(auth.organizationId, async (tx) => {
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

			// Физическая генерация официального бланка согласия в таблице generated_documents
			const docMeta = mapConsentKindToDocMeta(consentId);

			const [createdDoc] = await tx
				.insert(generatedDocuments)
				.values({
					organizationId: auth.organizationId,
					patientId: auth.patientId,
					kind: docMeta.kind,
					status: "issued",
					title: docMeta.title,
					signatureSvg: effectiveSignatureSvg,
					issuedSnapshotSha256: integrityHash,
					issuedAt: now,
					issuedSnapshotCreatedAt: now,
					payloadJson: JSON.stringify({
						consentId,
						signatureMethod,
						clientIp,
						integrityHash,
						signedAtIso,
					}),
				})
				.returning({ id: generatedDocuments.id });

			const generatedDocId = createdDoc?.id ?? null;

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
					.set({ grantedAt: now, revokedAt: null, documentId: generatedDocId })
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
					documentId: generatedDocId,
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
							? parsedBody.data.deviceMeta
							: request.headers["user-agent"] || "mobile_touch_device",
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
				success: true,
				consentId,
				documentId: generatedDocId,
				status: "signed",
				signedAtIso,
				ipAddress: clientIp,
				integrityHash,
				signatureMethod,
				signatureSvg: effectiveSignatureSvg,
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
					),
				);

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
				readStringProp(patientRow?.administrativeProfile, "selectedTreatmentTier") || "standard";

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
				.select({ id: treatmentPlans.id })
				.from(treatmentPlans)
				.where(
					and(
						eq(treatmentPlans.id, planId),
						eq(treatmentPlans.organizationId, auth.organizationId),
						eq(treatmentPlans.patientId, auth.patientId),
					),
				)
				.limit(1);

			if (!planRow) {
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

			const isCodeValid = await verifyOtpCode(planId, pepCode, auth.organizationId, auth.patientId);
			if (!isCodeValid) {
				reply.status(400);
				return {
					error: "InvalidPepCode",
					message: "Неверный или истёкший код подтверждения ПЭП.",
				};
			}

			return withTenantWriteCtx(auth.organizationId, async (tx) => {
			const [planRow] = await tx
				.select({ id: treatmentPlans.id })
				.from(treatmentPlans)
				.where(
					and(
						eq(treatmentPlans.id, planId),
						eq(treatmentPlans.organizationId, auth.organizationId),
						eq(treatmentPlans.patientId, auth.patientId),
					),
				)
				.limit(1);

			if (!planRow) {
				reply.status(404);
				return { error: "PlanNotFound", message: "План лечения не найден." };
			}

			const clientIp = request.ip || request.socket?.remoteAddress || "127.0.0.1";
			const now = new Date();
			const signedAtIso = now.toISOString();

			// Хэш целостности согласования по 63-ФЗ
			const integrityHash = generateSha256Hex(
				[
					planId,
					auth.patientId,
					auth.organizationId,
					signedAtIso,
					clientIp,
					"63-FZ_PEP_TREATMENT_PLAN_APPROVAL",
				].join("|"),
			);

			await tx
				.update(treatmentPlans)
				.set({
					status: "Approved",
					updatedAt: now,
				})
				.where(
					and(
						eq(treatmentPlans.id, planId),
						eq(treatmentPlans.organizationId, auth.organizationId),
					),
				);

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
								deviceMeta: request.headers["user-agent"] || "mobile_touch_device",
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
				approvedAt: signedAtIso,
				integrityHash,
				signatureLaw: "63-FZ",
			};
			});
		},
	});
}
