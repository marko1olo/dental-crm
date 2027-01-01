import { and, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	calculatePatientAgeInTimeZone,
	classifyNdflServiceCode,
	classifyTaxDeduction804n,
	findOrder804nCode,
	formatShortEntityCode,
	generateTaxCertificateQrSvg,
	kopecksToRubles,
	normalizePaymentsForTaxCertificate,
	parseKopecks,
	renderOfficialTaxCertificateKnd1151156Html,
	RF_MAJORITY_AGE_THRESHOLD,
	validateRussianInn,
	type TaxDeductionCertificateParams,
	type TaxDeductionPaymentItem,
	type TaxDeductionRelationship,
} from "@dental/shared";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import type { TenantDb } from "../../db/client.js";
import { definePublicRoute } from "../../core/routeFactories.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	generatedDocuments,
	organizations,
	patientRelationships,
	patients,
	payments,
	users,
	visitDiaries,
} from "../../db/schema.js";
import { escapeHtml } from "../../documents/renderDocument.js";
import { TaxPayerRequisitesRequiredError } from "../../services/documents/ndflTaxService.js";
import { buildPdfContentDispositionHeader } from "../documents/pdf.js";
import { renderIssuedHtmlToPdf } from "../documents/shared.js";
import {
	formatDateIsoInTimeZone,
	resolveClinicTimeZone,
} from "../payrollModules/payrollTypesAndQueries.js";
import { extractPortalPatient } from "./portalAuthStore.js";

const taxCertificateQuerySchema = z
	.object({
		year: z.string().regex(/^\d{4}$/, "Год должен состоять из 4 цифр").optional(),
		payerInn: z
			.string()
			.trim()
			.regex(/^(\d{10}|\d{12})?$/, "ИНН должен содержать 10 или 12 цифр")
			.optional(),
		payerFullName: z.string().trim().max(200).optional(),
		relationship: z
			.enum(["patient", "patient_self", "spouse", "parent", "child"])
			.optional(),
	})
	.strict();

class InvalidTaxPayerInnError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "InvalidTaxPayerInnError";
	}
}

function injectDraftTaxBanner(html: string): string {
	const banner = `<div style="margin:0 0 16px 0;padding:10px 14px;border:2px dashed #b45309;background:#fffbeb;color:#78350f;font-size:13px;font-weight:600;text-align:center;">ЧЕРНОВИК СПРАВКИ: ИНН налогоплательщика не указан — документ не предназначен для подачи в налоговую службу.</div>`;
	const bodyOpen = /<body[^>]*>/i;
	if (bodyOpen.test(html)) {
		return html.replace(bodyOpen, (match) => `${match}${banner}`);
	}
	return `${banner}${html}`;
}

function sendTaxPayerRequisitesError(reply: FastifyReply, err: unknown): boolean {
	if (err instanceof InvalidTaxPayerInnError) {
		reply.status(400).send({
			error: "InvalidInn",
			message: err.message,
		});
		return true;
	}
	const errCode = err !== null && typeof err === "object" ? Reflect.get(err, "code") : undefined;
	const isRequisitesErr =
		err instanceof TaxPayerRequisitesRequiredError ||
		errCode === "TaxPayerRequisitesRequiredError" ||
		errCode === "TaxDeductionIdentificationRequiredError";
	if (!isRequisitesErr) return false;
	reply.status(422).send({
		error: "TaxPayerRequisitesRequiredError",
		message:
			err instanceof Error
				? err.message
				: "Для оформления справки по форме КНД 1151156 в соответствии со ст. 219 НК РФ требуются паспортные данные и ИНН налогоплательщика.",
	});
	return true;
}

function doesRelationshipTypeMatchRequested(
	storedRelationshipType: string,
	requestedRelationship: string,
): boolean {
	const normalized = storedRelationshipType.trim().toLowerCase().replaceAll("ё", "е");
	switch (requestedRelationship) {
		case "spouse":
			return (
				normalized === "spouse" ||
				normalized === "супруг" ||
				normalized === "супруга" ||
				normalized === "супруг(а)"
			);
		case "child":
			return (
				normalized === "child" ||
				normalized === "ward" ||
				normalized === "ребенок" ||
				normalized === "сын" ||
				normalized === "дочь" ||
				normalized === "подопечный"
			);
		case "parent":
			return (
				normalized === "parent" ||
				normalized === "родитель" ||
				normalized === "отец" ||
				normalized === "мать"
			);
		default:
			return false;
	}
}

export async function registerPortalTaxCertRoutes(server: FastifyInstance): Promise<void> {
	// 11. FNS Order 824@ (КНД 1151156) Tax Deduction Certificate Preview & Verification
	const handleTaxCertificatePreview = async (
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const auth = await extractPortalPatient(request);
		if (!auth) {
			reply.status(401);
			return { error: "Unauthorized" };
		}

		const queryParsed = taxCertificateQuerySchema.safeParse(request.query);
		if (!queryParsed.success) {
			reply.status(400);
			return {
				error: "ValidationError",
				message: "Некорректные параметры запроса справки.",
				details: queryParsed.error.issues,
			};
		}

		const targetYear = queryParsed.data.year ? Number.parseInt(queryParsed.data.year, 10) : undefined;

		return withTenantReadCtx(auth.organizationId, async (tx) => {
			try {
				const data = await buildTaxCertificatePayload(
					tx,
					auth.patientId,
					auth.organizationId,
					targetYear,
					queryParsed.data.payerFullName,
					queryParsed.data.payerInn,
					queryParsed.data.relationship,
				);

				if (!data) {
					reply.status(404);
					return { error: "PatientNotFound" };
				}

				return {
					success: true,
					certificate: data.certificate,
				};
			} catch (err) {
				if (sendTaxPayerRequisitesError(reply, err)) return;
				throw err;
			}
		});
	};

	definePublicRoute(server, {
		method: "GET",
		path: "/tax-certificate/preview",
		handler: async ({ request, reply }) => handleTaxCertificatePreview(request, reply),
	});

	// Канонический медицинский эндпоинт скачивания справки для налогового вычета
	const handleTaxCertificateExport = async (
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const auth = await extractPortalPatient(request);
		if (!auth) {
			reply.status(401);
			return { error: "Unauthorized" };
		}

		const queryParsed = taxCertificateQuerySchema.safeParse(request.query);
		if (!queryParsed.success) {
			reply.status(400);
			return {
				error: "ValidationError",
				message: "Некорректные параметры запроса справки.",
				details: queryParsed.error.issues,
			};
		}

		const targetYear = queryParsed.data.year ? Number.parseInt(queryParsed.data.year, 10) : undefined;

		return withTenantReadCtx(auth.organizationId, async (tx) => {
			try {
				const data = await buildTaxCertificatePayload(
					tx,
					auth.patientId,
					auth.organizationId,
					targetYear,
					queryParsed.data.payerFullName,
					queryParsed.data.payerInn,
					queryParsed.data.relationship,
				);

				if (!data) {
					reply.status(404);
					return { error: "PatientNotFound" };
				}

				const rawHtml = renderOfficialTaxCertificateKnd1151156Html(data.certParams);
				const html = data.certificate.isDraft ? injectDraftTaxBanner(rawHtml) : rawHtml;
				if (data.certificate.isDraft) {
					reply.header("X-Dente-Certificate-Status", "draft");
				}
				reply.type("text/html; charset=utf-8");
				return reply.send(html);
			} catch (err) {
				if (sendTaxPayerRequisitesError(reply, err)) return;
				throw err;
			}
		});
	};

	definePublicRoute(server, {
		method: "GET",
		path: "/tax-certificate/download",
		handler: async ({ request, reply }) => handleTaxCertificateExport(request, reply),
	});

	definePublicRoute(server, {
		method: "GET",
		path: "/tax-certificate/html",
		handler: async ({ request, reply }) => handleTaxCertificateExport(request, reply),
	});

	// Канонический медицинский эндпоинт генерации и скачивания PDF справки для ЛК Налогоплательщика (ФНС)
	const handleTaxCertificatePdf = async (
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const auth = await extractPortalPatient(request);
		if (!auth) {
			reply.status(401);
			return { error: "Unauthorized" };
		}

		const queryParsed = taxCertificateQuerySchema.safeParse(request.query);
		if (!queryParsed.success) {
			reply.status(400);
			return {
				error: "ValidationError",
				message: "Некорректные параметры запроса справки.",
				details: queryParsed.error.issues,
			};
		}

		const requestedYear = queryParsed.data.year ? Number.parseInt(queryParsed.data.year, 10) : undefined;

		let data: Awaited<ReturnType<typeof buildTaxCertificatePayload>> = null;
		try {
			data = await withTenantReadCtx(auth.organizationId, async (tx) => {
				return buildTaxCertificatePayload(
					tx,
					auth.patientId,
					auth.organizationId,
					requestedYear,
					queryParsed.data.payerFullName,
					queryParsed.data.payerInn,
					queryParsed.data.relationship,
				);
			});
		} catch (err) {
			if (sendTaxPayerRequisitesError(reply, err)) return;
			throw err;
		}

		if (!data) {
			reply.status(404);
			return { error: "PatientNotFound" };
		}

		if (data.certificate.isDraft) {
			reply.status(400);
			return {
				error: "TaxPayerInnRequired",
				message:
					"Укажите корректный ИНН налогоплательщика (10 или 12 цифр) для формирования официальной справки КНД 1151156.",
				missingRequisites: data.certificate.missingRequisites,
			};
		}

		const targetYear = data.certificate.taxYear;

		const html = renderOfficialTaxCertificateKnd1151156Html(data.certParams);
		const result = await renderIssuedHtmlToPdf(html);
		if (!result.ok) {
			reply.status(503);
			return { error: "PdfRenderFailed", message: result.error };
		}

		const filename = `tax-certificate-${targetYear}-${formatShortEntityCode(auth.patientId, 8).toLowerCase()}.pdf`;
		return reply
			.header("Content-Disposition", buildPdfContentDispositionHeader(filename, filename))
			.type("application/pdf")
			.send(result.pdf);
	};

	definePublicRoute(server, {
		method: "GET",
		path: "/tax-certificate/pdf",
		handler: async ({ request, reply }) => handleTaxCertificatePdf(request, reply),
	});

	// Алиас для обратной совместимости
	definePublicRoute(server, {
		method: "GET",
		path: "/tax-certificate/knd-1151156",
		handler: async ({ request, reply }) => handleTaxCertificatePreview(request, reply),
	});

	// 13. Clinical Extract HTML Export (Чистый клинический стандарт без советского канцелярита)
	const handleClinicalExtractHtml = async (request: FastifyRequest, reply: FastifyReply) => {
		const auth = await extractPortalPatient(request);
		if (!auth) {
			reply.status(401);
			return { error: "Unauthorized" };
		}

		return withTenantReadCtx(auth.organizationId, async (tx) => {
			const html = await renderClinicalExtractHtml(tx, auth.patientId, auth.organizationId);
			if (!html) {
				reply.status(404);
				return { error: "PatientNotFound" };
			}

			reply.type("text/html; charset=utf-8");
			return reply.send(html);
		});
	};

	for (const path of [
		"/clinical-extract/html",
		"/clinical-extract/download",
		"/medical-card/html",
		"/form-043/html",
		"/extract-043/html",
	]) {
		definePublicRoute(server, {
			method: "GET",
			path,
			handler: async ({ request, reply }) => handleClinicalExtractHtml(request, reply),
		});
	}
}

async function buildTaxCertificatePayload(
	tx: TenantDb,
	patientId: string,
	organizationId: string,
	requestedYear: number | undefined,
	payerFullName?: string,
	payerInn?: string,
	relationship?: string,
) {
	const clinicTz = await resolveClinicTimeZone(tx, organizationId);
	const targetYear = requestedYear ?? getClinicWallClockParts(new Date(), clinicTz).year;
	const [patient] = await tx
		.select()
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
		.limit(1);

	if (!patient) return null;

	const adminProfile =
		patient.administrativeProfile !== null &&
		typeof patient.administrativeProfile === "object" &&
		!Array.isArray(patient.administrativeProfile)
			? Object.fromEntries(Object.entries(patient.administrativeProfile))
			: null;
	const isAnonymousPatient =
		Boolean("isAnonymous" in patient ? Reflect.get(patient, "isAnonymous") : false) ||
		Boolean(adminProfile?.isAnonymous) ||
		Boolean(patient.fullName?.startsWith("UUID_ANON")) ||
		Boolean(patient.fullName?.toLowerCase().includes("аноним"));
	if (isAnonymousPatient) {
		throw new TaxPayerRequisitesRequiredError(
			"Для оформления справки по форме КНД 1151156 в соответствии со ст. 219 НК РФ требуются паспортные данные и ИНН налогоплательщика.",
		);
	}

	// Поддержка семейных справок для налогового вычета (Приказ ФНС РФ № ЕА-7-11/824@):
	// Только совершеннолетний подтверждённый плательщик или законный представитель
	// с совпадающей степенью родства может включать платежи родственника/подопечного.
	let targetPatientIds = [patientId];
	if (relationship && relationship !== "patient" && relationship !== "patient_self") {
		const callerAge = patient.birthDate
			? calculatePatientAgeInTimeZone(patient.birthDate, new Date(), clinicTz)
			: null;
		const isCallerMinor = callerAge !== null && callerAge < RF_MAJORITY_AGE_THRESHOLD;
		if (!isCallerMinor) {
			const relRows = await tx
				.select({
					relatedPatientId: patientRelationships.relatedPatientId,
					relationshipType: patientRelationships.relationshipType,
					isLegalRepresentative: patientRelationships.isLegalRepresentative,
					isPrimaryPayer: patientRelationships.isPrimaryPayer,
				})
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, organizationId),
						eq(patientRelationships.patientId, patientId),
					),
				);

			const authorizedRelatedIds = relRows
				.filter(
					(r) =>
						(r.isPrimaryPayer || r.isLegalRepresentative) &&
						doesRelationshipTypeMatchRequested(r.relationshipType, relationship),
				)
				.map((r) => r.relatedPatientId);
			if (authorizedRelatedIds.length > 0) {
				targetPatientIds = Array.from(new Set([patientId, ...authorizedRelatedIds]));
			}
		}
	}

	const dbPayments = await tx
		.select()
		.from(payments)
		.where(
			and(
				targetPatientIds.length === 1
					? eq(payments.patientId, patientId)
					: inArray(payments.patientId, targetPatientIds),
				eq(payments.organizationId, organizationId),
			),
		);

	const yearPayments = dbPayments.filter((p) => {
		if (p.status !== "paid" && p.status !== "refunded") return false;
		const paymentMoment = p.paidAt ?? p.createdAt;
		if (!paymentMoment) return false;
		return getClinicWallClockParts(paymentMoment, clinicTz).year === targetYear;
	});

	const rawMappedPayments: TaxDeductionPaymentItem[] = [];

	for (const p of yearPayments) {
		const parsedKop = Number(p.amountKopecks ?? 0);

		const isRefundRecord =
			p.status === "refunded" ||
			("paymentMethod" in p && Reflect.get(p, "paymentMethod") === "refund") ||
			("type" in p && Reflect.get(p, "type") === "refund") ||
			parsedKop < 0;

		const amtKop = isRefundRecord ? -Math.abs(parsedKop) : Math.abs(parsedKop);

		const rawNote = p.note?.trim() || undefined;
		const code804nCandidate = rawNote
			? findOrder804nCode(rawNote, { anchoredStart: true })?.normalizedCode
			: undefined;
		const isExpensive = Boolean(
			p.taxDeductionCode === "2" ||
			classifyTaxDeduction804n(code804nCandidate, rawNote).categoryCode === "2" ||
			classifyNdflServiceCode(rawNote, code804nCandidate) === "2",
		);

		const paymentDateIso = formatDateIsoInTimeZone(p.paidAt ?? p.createdAt ?? new Date(), clinicTz);
		const docNum = p.fiscalReceiptNumber ? p.fiscalReceiptNumber.replace(/\D/g, "") : formatShortEntityCode(p.id, 8);
		const rawReceipt =
			p.fiscalReceipt !== null &&
			typeof p.fiscalReceipt === "object" &&
			!Array.isArray(p.fiscalReceipt)
				? Object.fromEntries(Object.entries(p.fiscalReceipt))
				: null;
		const fiscalSign =
			typeof rawReceipt?.fiscalSign === "string"
				? rawReceipt.fiscalSign
				: typeof rawReceipt?.fp === "string"
					? rawReceipt.fp
					: typeof rawReceipt?.fpd === "string"
						? rawReceipt.fpd
						: "";

		rawMappedPayments.push({
			id: p.id,
			dateIso: paymentDateIso,
			receiptNumber: p.fiscalReceiptNumber || `ФД-${docNum}`,
			fiscalDocumentNumber: docNum || "0",
			fiscalSign,
			serviceName: p.note || (isExpensive ? "Хирургическое стоматологическое лечение (Код 02)" : "Терапевтическое стоматологическое лечение (Код 01)"),
			amountRub: kopecksToRubles(amtKop),
			amountKopecks: amtKop,
			taxCode: isExpensive ? ("2" as const) : ("1" as const),
			status: isRefundRecord ? ("refunded" as const) : ("paid" as const),
			isRefund: isRefundRecord,
		});
	}

	const mappedPayments = normalizePaymentsForTaxCertificate(rawMappedPayments, targetYear);

	let totalStandardKopBi = 0n;
	let totalExpensiveKopBi = 0n;
	for (const p of mappedPayments) {
		const amtKop = BigInt(p.amountKopecks ?? parseKopecks(p.amountRub));
		if (p.taxCode === "2") {
			totalExpensiveKopBi += amtKop;
		} else {
			totalStandardKopBi += amtKop;
		}
	}

	const totalStandardRub = kopecksToRubles(totalStandardKopBi);
	const totalExpensiveRub = kopecksToRubles(totalExpensiveKopBi);
	const totalSumRub = kopecksToRubles(totalStandardKopBi + totalExpensiveKopBi);
	const certificateNumber = `СПР-${targetYear}/${formatShortEntityCode(patientId, 6)}`;
	const issueDateIso = formatDateIsoInTimeZone(new Date(), clinicTz);

	const [org] = await tx
		.select()
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const clinicLegalName = org?.name?.trim() ?? "";
	const clinicInn = org?.inn || "";
	const clinicKpp = org?.kpp || "";
	const clinicOgrn = org?.ogrn || "";
	const clinicAddress = org?.legalAddress || "";
	const clinicLicense = org?.medicalLicenseNumber
		? `${org.medicalLicenseNumber}${org.medicalLicenseIssuedAt ? ` от ${org.medicalLicenseIssuedAt}` : ""}`
		: "";

	const effectivePayerFullName = payerFullName?.trim() || patient.fullName;
	const explicitPayerInn = payerInn?.trim() || "";
	if (explicitPayerInn) {
		const innCheck = validateRussianInn(explicitPayerInn);
		if (!innCheck.isValid) {
			throw new InvalidTaxPayerInnError(
				innCheck.error || "Проверьте ИНН налогоплательщика: неверная контрольная сумма.",
			);
		}
	}
	const profileTaxpayerInn =
		typeof adminProfile?.taxpayerInn === "string" ? adminProfile.taxpayerInn.trim() : "";
	const profileInnValid = profileTaxpayerInn ? validateRussianInn(profileTaxpayerInn).isValid : false;
	const effectivePayerInn = explicitPayerInn || (profileInnValid ? profileTaxpayerInn : "");
	const missingRequisites: string[] = [];
	if (!effectivePayerInn) {
		missingRequisites.push("payerInn");
	}
	const isDraft = missingRequisites.length > 0;
	const effectiveRelationship: TaxDeductionRelationship =
		relationship === "spouse" || relationship === "parent" || relationship === "child"
			? relationship
			: "patient";

	let signatory = org?.signatoryName?.trim() || "";
	if (!signatory) {
		const signatoryRolePriority = [
			"owner",
			"head_doctor",
			"chief_doctor",
			"admin",
			"doctor",
		] as const;
		const candidateSignatories = await tx
			.select({
				fullName: users.fullName,
				role: users.role,
				isActive: users.isActive,
			})
			.from(users)
			.where(
				and(
					eq(users.organizationId, organizationId),
					inArray(users.role, [...signatoryRolePriority]),
				),
			)
			.limit(20);
		const sortedCandidates = [...candidateSignatories].sort((a, b) => {
			if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
			const aIdx = signatoryRolePriority.findIndex((r) => r === a.role);
			const bIdx = signatoryRolePriority.findIndex((r) => r === b.role);
			return (aIdx === -1 ? 99 : aIdx) - (bIdx === -1 ? 99 : bIdx);
		});
		const primarySignatory = sortedCandidates.find(
			(u) => typeof u.fullName === "string" && u.fullName.trim().length > 0,
		);
		signatory = primarySignatory?.fullName?.trim() || org?.signatoryTitle?.trim() || "";
	}

	const certParams: TaxDeductionCertificateParams = {
		certificateNumber,
		issueDateIso,
		taxYear: targetYear,
		clinic: {
			legalName: clinicLegalName,
			inn: clinicInn,
			kpp: clinicKpp,
			ogrn: clinicOgrn,
			address: clinicAddress,
			licenseNumber: clinicLicense,
		},
		patient: {
			fullName: patient.fullName,
			birthDate: patient.birthDate || "",
			inn: "",
		},
		payer: {
			fullName: effectivePayerFullName,
			inn: effectivePayerInn,
			relationship: effectiveRelationship,
		},
		payments: mappedPayments,
		signer: {
			signerType: "1",
			fullName: signatory,
		},
	};

	const qrSvg = generateTaxCertificateQrSvg(certParams, { size: 160 });

	// HTTP GET-эндпоинты обязаны оставаться строго read-only без мутации БД и записи файлов на диск
	const [existingDoc] = await tx
		.select({ id: generatedDocuments.id })
		.from(generatedDocuments)
		.where(
			and(
				eq(generatedDocuments.organizationId, organizationId),
				eq(generatedDocuments.patientId, patientId),
				eq(generatedDocuments.kind, "tax_deduction_certificate"),
				eq(generatedDocuments.taxYear, targetYear),
			),
		)
		.limit(1);

	const documentId = existingDoc?.id ?? null;

	return {
		certParams,
		certificate: {
			documentId,
			certificateNumber,
			issueDateIso,
			taxYear: targetYear,
			status: isDraft ? ("draft" as const) : ("ready" as const),
			isDraft,
			missingRequisites,
			clinic: {
				name: clinicLegalName,
				inn: clinicInn,
				kpp: clinicKpp,
				license: clinicLicense,
				address: clinicAddress,
			},
			patient: {
				fullName: patient.fullName,
				birthDate: patient.birthDate || null,
				phone: patient.phone,
			},
			payer: {
				fullName: effectivePayerFullName,
				inn: effectivePayerInn || null,
				relationship: effectiveRelationship,
			},
			payments: mappedPayments,
			summary: {
				code01StandardRub: totalStandardRub,
				code02ExpensiveRub: totalExpensiveRub,
				totalSumRub,
			},
			qrVerificationSvg: qrSvg,
			electronicSignatureAudit: {
				signedBy: signatory,
				ukepCertThumbprint: null,
				timestampIso: issueDateIso,
			},
		},
	};
}

export async function renderClinicalExtractHtml(tx: TenantDb, patientId: string, organizationId: string) {
	const [patient] = await tx
		.select()
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
		.limit(1);

	if (!patient) return null;

	const diaries = await tx
		.select()
		.from(visitDiaries)
		.where(
			and(
				eq(visitDiaries.patientId, patientId),
				eq(visitDiaries.organizationId, organizationId),
			),
		)
		.orderBy(desc(visitDiaries.createdAt), desc(visitDiaries.id));

	const [org] = await tx
		.select()
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const clinicLegalName = org?.name?.trim() ?? "";
	const clinicLicense = org?.medicalLicenseNumber
		? `Лицензия ${org.medicalLicenseNumber}${org.medicalLicenseIssuedAt ? ` от ${org.medicalLicenseIssuedAt}` : ""}`
		: "";
	const clinicInfoStr = [clinicLegalName, clinicLicense].filter(Boolean).join(" • ");

	const diagnoses = Array.from(
		new Set(diaries.map((d) => d.diagnosisIcd10).filter(Boolean)),
	).join(", ");
	// Рекомендации — только реальный текст приёма из дневников (досье S05-D5):
	// никаких выдуманных «гигиена + ирригатор + осмотр через 6 месяцев».
	const recommendations = diaries
		.map((d) => d.content)
		.filter((c): c is string => Boolean(c && c.trim()))
		.slice(0, 5)
		.join("; ");
	// Врач — только реальный автор записи из дневников.
	const authorIds = Array.from(
		new Set(
			diaries
				.map((d) => d.authorId)
				.filter((id): id is string => typeof id === "string" && id.length > 0),
		),
	);
	const authorRows = authorIds.length
		? await tx
				.select({ id: users.id, fullName: users.fullName })
				.from(users)
				.where(and(eq(users.organizationId, organizationId), inArray(users.id, authorIds)))
		: [];
	const authorNameById = new Map(authorRows.map((a) => [a.id, a.fullName]));
	const latestAuthorId = diaries.find((d) => typeof d.authorId === "string" && authorNameById.has(d.authorId))?.authorId;
	const doctorName =
		typeof latestAuthorId === "string" ? authorNameById.get(latestAuthorId) : undefined;
	const clinicalInterventions = diaries
		.map((d) => d.treatmentDescription || d.content)
		.filter(Boolean)
		.slice(0, 5)
		.join("; ");

	const safeClinicInfo = escapeHtml(clinicInfoStr);
	const safePatientName = escapeHtml(patient.fullName);
	const safeBirthDate = escapeHtml(patient.birthDate || "Не указана");
	const safePhone = escapeHtml(patient.phone);
	const safeCardNum = escapeHtml(formatShortEntityCode(patient.id, 6));
	const safeDiagnoses = escapeHtml(diagnoses);
	const safeInterventions = escapeHtml(clinicalInterventions);

	return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<title>Медицинская выписка из карты пациента</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; padding: 30px; color: #1e293b; line-height: 1.5; }
  .header { text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 15px; margin-bottom: 20px; }
  .doc-title { font-size: 18px; font-weight: bold; margin: 5px 0; }
  .clinic-info { font-size: 13px; color: #64748b; }
  .section-title { font-size: 14px; font-weight: bold; background: #f1f5f9; padding: 6px 10px; margin-top: 15px; border-left: 4px solid #0284c7; }
  .data-row { display: flex; margin: 6px 0; font-size: 13px; }
  .data-label { width: 220px; font-weight: 600; color: #475569; }
  .data-val { flex: 1; }
  .stamp-box { margin-top: 30px; display: flex; justify-content: space-between; border-top: 1px solid #cbd5e1; padding-top: 15px; }
</style>
</head>
<body>
  <div class="header">
    <div class="clinic-info">${safeClinicInfo}</div>
    <div class="doc-title">ВЫПИСКА ИЗ МЕДИЦИНСКОЙ КАРТЫ СТОМАТОЛОГИЧЕСКОГО ПАЦИЕНТА</div>
    <div style="font-size: 12px; color: #64748b;">Медицинская выписка амбулаторного приёма DENTE CRM</div>
  </div>

  <div class="section-title">1. Паспортная часть</div>
  <div class="data-row"><div class="data-label">ФИО пациента:</div><div class="data-val">${safePatientName}</div></div>
  <div class="data-row"><div class="data-label">Дата рождения:</div><div class="data-val">${safeBirthDate}</div></div>
  <div class="data-row"><div class="data-label">Телефон:</div><div class="data-val">${safePhone}</div></div>
  <div class="data-row"><div class="data-label">Номер медицинской карты:</div><div class="data-val">№ К-${safeCardNum}</div></div>

  <div class="section-title">2. Клинический диагноз и проведенное лечение</div>
  <div class="data-row"><div class="data-label">Основной диагноз (МКБ-10):</div><div class="data-val">${safeDiagnoses}</div></div>
  <div class="data-row"><div class="data-label">Количество посещений:</div><div class="data-val">${diaries.length} визит(ов)</div></div>
  <div class="data-row"><div class="data-label">Проведенные вмешательства:</div><div class="data-val">${safeInterventions}</div></div>

  <div class="section-title">3. Рекомендации и контрольный осмотр</div>
  <div class="data-row"><div class="data-label">Назначения:</div><div class="data-val">${escapeHtml(recommendations || "Не указаны")}</div></div>

  <div class="stamp-box">
    <div><strong>Лечащий врач:</strong> ${escapeHtml(doctorName?.trim() || "—")}</div>
    <div><strong>М.П. Клиники</strong> — выписка сформирована из электронной медицинской карты (не является документом, подписанным УКЭП)</div>
  </div>
</body>
</html>`;
}
