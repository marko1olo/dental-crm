import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
	encodeFnsXmlWindows1251,
	findUnencodableWindows1251Chars,
} from "@dental/shared";
import { z } from "zod";
import { defineTenantQuery } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/rls.js";
import { getPaymentsByPatientIdInDb } from "../../db/billingQuery.js";
import {
	getDocumentById,
	getDocumentsByPatientId,
} from "../../db/documentQuery.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import { getClinicSettingsFromDb } from "../../db/settingsQuery.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import {
	documentIssueBlockReason,
	taxFiscalDocumentBlockReason,
} from "../../documents/renderDocument.js";
import {
	buildTaxPaymentSnapshotForIssue,
	taxDocumentUsesPaymentSnapshot,
} from "../../documents/taxPaymentSnapshot.js";
import { getRequestIdentity } from "../../security/identity.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { buildPdfContentDispositionHeader } from "./pdf.js";
import { MEDLEGAL_PERMISSIONS } from "../medlegal/medlegalRbac.js";
import {
	apiError,
	buildKnd1151156Xml,
	resolveEffectiveTaxOfficeCode,
	documentIssueChainBlockReason,
	findIssuedDuplicateTaxCertificate,
	frozenTaxXmlClinicProfile,
	frozenTaxXmlPatient,
	frozenTaxXmlPayments,
	resolveDocumentRenderContext,
	taxSnapshotDocument,
	taxXmlSourceSnapshotSha256,
} from "./shared.js";

const documentIdParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

const taxXmlQuerySchema = z
	.object({
		encoding: z.enum(["windows-1251", "utf-8"]).default("windows-1251"),
	})
	.strict();

export async function register(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/documents/:id/tax-xml",
		permission: MEDLEGAL_PERMISSIONS.taxRead,
		paramsSchema: documentIdParamsSchema,
		querySchema: taxXmlQuerySchema,
		authOptions: {
			allowClinicTokenWithoutStaff: false,
			requireStaffToken: true,
		},
		handler: async ({ tx, organizationId, request, reply, afterRead }) =>
			handleGetTaxXml(organizationId, tx, request, reply, afterRead),
	});
}

async function handleGetTaxXml(
	orgId: string,
	tx: TenantDb,
	request: FastifyRequest,
	reply: FastifyReply,
	afterRead: (fn: () => Promise<void>) => void,
) {
	const parsedParams = documentIdParamsSchema.safeParse(request.params);
	if (!parsedParams.success) {
		return reply
			.code(400)
			.send(
				apiError("Некорректный идентификатор документа (ожидается UUID)"),
			);
	}
	const { id } = parsedParams.data;

	const prep = await (async () => {
		const document = await getDocumentById(orgId, id, tx);
		if (!document) {
			return { kind: "error" as const, status: 404, body: apiError("Документ не найден") };
		}
		if (document.status === "voided") {
			return {
				kind: "error" as const,
				status: 409,
				body: apiError("Аннулированный документ нельзя выгрузить в XML ФНС."),
			};
		}
		if (document.status !== "issued") {
			return {
				kind: "error" as const,
				status: 409,
				body: apiError(
					"XML ФНС можно выгрузить только после выдачи налоговой справки. Сначала выпустите справку и заморозьте состав оплат.",
				),
			};
		}
		if (!document.signatureAttestation) {
			return {
				kind: "error" as const,
				status: 409,
				body: apiError(
					"XML ФНС нельзя выгрузить без отметки подписания и получения выданного документа.",
				),
			};
		}

		if (document.taxXmlSnapshot) {
			const patient = await getPatientByIdFromDb(orgId, document.patientId, tx);
			const identity = getRequestIdentity(request);
			const access = evaluateClinicalAccess(identity.role, {
				clinicalRole: identity.clinicalRole ?? null,
				canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
				specialties: identity.specialties ?? null,
			});
			if (patient?.status === "archived" && !access.hasClinicalAccess) {
				return {
					kind: "error" as const,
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
			return {
				kind: "snapshot" as const,
				taxXmlSnapshot: document.taxXmlSnapshot,
				patientId: document.patientId,
				title: document.title,
			};
		}

		const patient = await getPatientByIdFromDb(orgId, document.patientId, tx);
		if (!patient) {
			return { kind: "error" as const, status: 404, body: apiError("Пациент не найден") };
		}

		const identity = getRequestIdentity(request);
		const access = evaluateClinicalAccess(identity.role, {
			clinicalRole: identity.clinicalRole ?? null,
			canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
			specialties: identity.specialties ?? null,
		});
		if (patient.status === "archived" && !access.hasClinicalAccess) {
			return {
				kind: "error" as const,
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

		const patientPayments = await getPaymentsByPatientIdInDb(
			orgId,
			document.patientId,
			tx,
		);
		const resolvedClinicTz = taxDocumentUsesPaymentSnapshot(document.kind)
			? await clinicTimeZone(orgId, tx)
			: undefined;
		const taxPaymentSnapshot =
			document.taxPaymentSnapshot ??
			(taxDocumentUsesPaymentSnapshot(document.kind)
				? buildTaxPaymentSnapshotForIssue(
						document,
						patientPayments,
						await getDocumentsByPatientId(orgId, document.patientId, tx),
						resolvedClinicTz,
					)
				: null);
		if (taxDocumentUsesPaymentSnapshot(document.kind) && !taxPaymentSnapshot) {
			const duplicateTaxCertificate = await findIssuedDuplicateTaxCertificate(
				document,
				patientPayments,
				tx,
			);
			if (duplicateTaxCertificate) {
				return {
					kind: "error" as const,
					status: 409,
					body: apiError(
						"За этот налоговый год и этого налогоплательщика уже выдана налоговая справка. XML ФНС нельзя собирать до аннулирования или корректировки предыдущей справки.",
					),
				};
			}
			return {
				kind: "error" as const,
				status: 409,
				body: apiError(
					"Для XML ФНС нет новых оплаченных фискальных чеков за выбранный год.",
				),
			};
		}
		const xmlDocument = taxSnapshotDocument(document, taxPaymentSnapshot);
		const xmlSourceSnapshotSha256 = taxXmlSourceSnapshotSha256(
			xmlDocument.taxXmlSourceSnapshot,
		);
		if (!xmlSourceSnapshotSha256) {
			return {
				kind: "error" as const,
				status: 409,
				body: apiError(
					"XML ФНС нельзя собрать без снимка данных пациента, клиники и платежей на момент выдачи. Аннулируйте и выдайте исправленную справку.",
				),
			};
		}
		const renderContext = await resolveDocumentRenderContext(
			orgId,
			document.patientId,
			request.log,
			tx,
		);
		const xmlPatient = frozenTaxXmlPatient(xmlDocument, patient);
		const xmlClinicProfile = frozenTaxXmlClinicProfile(
			xmlDocument,
			await getClinicSettingsFromDb(orgId, tx).then((s) => s.profile),
		);
		const xmlPayments = frozenTaxXmlPayments(
			xmlDocument,
			await getPaymentsByPatientIdInDb(orgId, xmlDocument.patientId, tx),
		);
		const xmlRenderContext = {
			...renderContext,
			clinicProfile: xmlClinicProfile,
			payments: xmlPayments,
		};
		const blockReason = documentIssueBlockReason(
			xmlDocument,
			xmlPatient,
			xmlRenderContext,
		);
		if (blockReason) {
			return { kind: "error" as const, status: 409, body: apiError(blockReason) };
		}
		const taxBlockReason = taxFiscalDocumentBlockReason(
			xmlDocument,
			xmlPatient,
			xmlRenderContext,
		);
		if (taxBlockReason) {
			return { kind: "error" as const, status: 409, body: apiError(taxBlockReason) };
		}
		const chainBlockReason = await documentIssueChainBlockReason(xmlDocument, tx);
		if (chainBlockReason) {
			return { kind: "error" as const, status: 409, body: apiError(chainBlockReason) };
		}
		const duplicateTaxCertificate = await findIssuedDuplicateTaxCertificate(
			xmlDocument,
			patientPayments,
			tx,
		);
		if (duplicateTaxCertificate) {
			return {
				kind: "error" as const,
				status: 409,
				body: apiError(
					"За этот налоговый год и этого налогоплательщика уже выдана налоговая справка. XML ФНС нельзя собирать до аннулирования или корректировки предыдущей справки.",
				),
			};
		}

		return {
			kind: "build" as const,
			xmlDocument,
			xmlPatient,
			xmlClinicProfile,
			xmlPayments,
			taxOfficeCode: await resolveEffectiveTaxOfficeCode(orgId, tx),
		};
	})();

	if (prep.kind === "error") {
		return reply.code(prep.status).send(prep.body);
	}
	const parsedQuery = taxXmlQuerySchema.safeParse(request.query ?? {});
	if (!parsedQuery.success) {
		return reply
			.code(400)
			.send(apiError("Некорректный параметр encoding (ожидается windows-1251 или utf-8)"));
	}
	const requestedEncoding = parsedQuery.data.encoding;

	const sendEncodedTaxXml = (
		fileName: string,
		rawXml: string,
	) => {
		const xmlFilename = `${fileName}.xml`;
		const normalizedXml =
			requestedEncoding === "windows-1251"
				? rawXml.replace(
						/encoding=["']UTF-8["']/i,
						'encoding="windows-1251"',
					)
				: rawXml.replace(
						/encoding=["']windows-1251["']/i,
						'encoding="UTF-8"',
					);

		if (requestedEncoding === "windows-1251") {
			const unencodable = findUnencodableWindows1251Chars(normalizedXml);
			if (unencodable.length > 0) {
				return reply.code(409).send(
					apiError(
						`XML ФНС содержит символы, не представимые в Windows-1251: ${unencodable.join(", ")}`,
					),
				);
			}
			return reply
				.header(
					"Content-Disposition",
					buildPdfContentDispositionHeader(xmlFilename, xmlFilename),
				)
				.type("application/xml; charset=windows-1251")
				.send(Buffer.from(encodeFnsXmlWindows1251(normalizedXml)));
		}

		return reply
			.header(
				"Content-Disposition",
				buildPdfContentDispositionHeader(xmlFilename, xmlFilename),
			)
			.type("application/xml; charset=utf-8")
			.send(normalizedXml);
	};

	if (prep.kind === "snapshot") {
		afterRead(() =>
			auditMedicalAccessFromRequest(request, {
				organizationId: orgId,
				patientId: prep.patientId,
				action: "EXPORT_TAX_XML_KND_1151156",
				diagnosis: prep.title,
			}),
		);
		return sendEncodedTaxXml(
			prep.taxXmlSnapshot.fileName,
			prep.taxXmlSnapshot.xml,
		);
	}

	const taxOfficeCode = prep.taxOfficeCode;
	const result = buildKnd1151156Xml(prep.xmlDocument, prep.xmlPatient, {
		clinicProfile: prep.xmlClinicProfile,
		payments: prep.xmlPayments,
		taxOfficeCode,
		encoding: requestedEncoding === "windows-1251" ? "windows-1251" : "UTF-8",
	});
	if (!result.ok) {
		return reply.code(result.statusCode).send(apiError(result.error));
	}

	afterRead(() =>
		auditMedicalAccessFromRequest(request, {
			organizationId: orgId,
			patientId: prep.xmlDocument.patientId,
			action: "EXPORT_TAX_XML_KND_1151156",
			diagnosis: prep.xmlDocument.title,
		}),
	);
	return sendEncodedTaxXml(result.fileName, result.xml);
}
