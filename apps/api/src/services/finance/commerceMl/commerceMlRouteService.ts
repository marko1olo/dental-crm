import {
	COMMERCEML_VERSION_209,
	oneCCommerceMlPackageSchema,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	validatePackageIntegrity,
} from "@dental/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../../../db/rls.js";
import { getRequestIdentity } from "../../../security/identity.js";
import {
	fetchRoleMatrixOverrides,
	roleHasPermissionWithOverrides,
} from "../../../security/permissions.js";
import { requireResolvedStaffOrAdminOrganizationId } from "../../../security/tenantContext.js";
import { clinicTimeZone } from "../../reports/managerReports/timezone.js";
import { buildCatalogXml } from "./catalogXmlGenerator.js";
import {
	catalogQuerySchema,
	checkDoublePostingBodySchema,
	offersQuerySchema,
	parseInboundCommerceMlSyncPayload,
	UUID_REGEX,
	type ExportPostBodyInput,
} from "./commerceMlSchemas.pure.js";
import { syncFrom1C } from "./modules/inboundSyncEngine.js";
import { buildCommerceMlPackage } from "./modules/packageBuilder.js";
import { checkDoublePosting } from "./modules/reconciliationStore.js";
import { buildOffersXml } from "./offersXmlGenerator.js";

export type CommerceMlPermissionName =
	| "integrations.commerceml.export"
	| "integrations.commerceml.sync"
	| "integrations.commerceml.validate";

export async function requireCommerceMlAccess(
	request: FastifyRequest,
	reply: FastifyReply,
	permission: CommerceMlPermissionName,
): Promise<{ organizationId: string; userId: string } | null> {
	const verifiedOrgId = await requireResolvedStaffOrAdminOrganizationId(request, reply, permission);
	if (!verifiedOrgId) return null;

	const verifiedIdentity = getRequestIdentity(request);
	const overrides = await fetchRoleMatrixOverrides(verifiedOrgId);
	const hasFinanceRead = roleHasPermissionWithOverrides(
		verifiedIdentity.role,
		"finance.read",
		overrides,
	);
	const hasAnalyticsPnl = roleHasPermissionWithOverrides(
		verifiedIdentity.role,
		"analytics.pnl",
		overrides,
	);
	if (!hasFinanceRead || !hasAnalyticsPnl) {
		void reply.code(403).send({
			error: "PermissionDenied",
			permission,
			role: verifiedIdentity.role,
			message:
				"Операции CommerceML 2.09 (реестры 1С, медицинские акты, склад и зарплаты) доступны только руководству и бухгалтерии клиники (152-ФЗ / 323-ФЗ ст. 13).",
		});
		return null;
	}
	return { organizationId: verifiedOrgId, userId: verifiedIdentity.userId || "" };
}

export function commerceMlPermission(permission: CommerceMlPermissionName) {
	return {
		customCheck: async (
			_principal: unknown,
			request: FastifyRequest,
			reply: FastifyReply,
		) => Boolean(await requireCommerceMlAccess(request, reply, permission)),
	};
}

export async function resolveTodayIsoInClinicZone(
	organizationId: string,
	tx?: TenantDb,
): Promise<string> {
	const tz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
	return todayDateKeyInTimeZone(tz);
}

export type CommerceMlExportResponsePayload =
	| { kind: "tenant_mismatch" }
	| { kind: "xml"; filename: string; sha256: string; xml: string }
	| {
			kind: "json";
			body: {
				success: true;
				packageId: string;
				generatedAt: string;
				sha256: string;
				integrity: Awaited<ReturnType<typeof buildCommerceMlPackage>>["integrity"];
				package: Awaited<ReturnType<typeof buildCommerceMlPackage>>["package"];
				xml: string;
			};
	  };

export async function executeCommerceMlExportInTx(
	authOrgId: string,
	inputData: ExportPostBodyInput,
	tx: TenantDb,
): Promise<CommerceMlExportResponsePayload> {
	if (inputData.organizationId && inputData.organizationId !== authOrgId) {
		return { kind: "tenant_mismatch" };
	}

	const startDateIso =
		inputData.startDateIso ||
		(await resolveTodayIsoInClinicZone(authOrgId, tx));
	const endDateIso = inputData.endDateIso || startDateIso;

	const result = await buildCommerceMlPackage(
		{
			organizationId: authOrgId,
			startDateIso,
			endDateIso,
			shiftId: inputData.shiftId,
			includeRetailSales: inputData.includeRetailSales,
			includeMedicalActs: inputData.includeMedicalActs,
			includeMaterials: inputData.includeMaterials,
			includePayroll: inputData.includePayroll,
			chartOfAccountsOverrides: inputData.chartOfAccountsOverrides,
			clinicProfileOverrides: inputData.clinicProfileOverrides,
		},
		tx,
	);

	if (inputData.format === "xml") {
		const filename = `1C_CommerceML209_${result.package.clinic.prefix1C || "DN"}_${startDateIso.replace(/-/g, "")}.xml`;
		return { kind: "xml", filename, sha256: result.sha256, xml: result.xml };
	}

	return {
		kind: "json",
		body: {
			success: true,
			packageId: result.package.packageId,
			generatedAt: result.package.generatedAtIso,
			sha256: result.sha256,
			integrity: result.integrity,
			package: result.package,
			xml: result.xml,
		},
	};
}

export function sendCommerceMlExportReply(
	reply: FastifyReply,
	outcome: CommerceMlExportResponsePayload,
) {
	if (outcome.kind === "tenant_mismatch") {
		return reply.code(403).send({
			error: "TenantMismatch",
			message:
				"Запрошенная организация не совпадает с авторизованным арендатором.",
		});
	}
	if (outcome.kind === "xml") {
		return reply
			.header("Content-Type", "application/xml; charset=utf-8")
			.header(
				"Content-Disposition",
				`attachment; filename="${outcome.filename}"`,
			)
			.header("X-CommerceML-Version", COMMERCEML_VERSION_209)
			.header("X-CommerceML-SHA256", outcome.sha256)
			.send(outcome.xml);
	}
	return reply.send(outcome.body);
}

export async function handleCatalogXmlRequest(
	tx: TenantDb,
	organizationId: string,
	request: FastifyRequest,
	reply: FastifyReply,
) {
	const parsedQuery = catalogQuerySchema.safeParse(request.query || {});
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message:
				parsedQuery.error.issues[0]?.message ??
				"Некорректные параметры запроса каталога CommerceML.",
			details: parsedQuery.error.issues,
		});
	}
	const res = await buildCatalogXml(
		{
			organizationId,
			classifierName:
				parsedQuery.data.classifierName ||
				"Классификатор стоматологических услуг и материалов",
			catalogName: parsedQuery.data.catalogName || "Каталог медицинских услуг",
			includeInactive: parsedQuery.data.includeInactive,
			priceTypeTitle: parsedQuery.data.priceTypeTitle || "Основной прайс-лист",
		},
		tx,
	);
	if (parsedQuery.data.format === "json") {
		return reply.send(res);
	}
	return reply
		.header("Content-Type", "application/xml; charset=utf-8")
		.header("X-CommerceML-Version", COMMERCEML_VERSION_209)
		.header("X-CommerceML-SHA256", res.sha256)
		.send(res.xml);
}

export async function handleOffersXmlRequest(
	tx: TenantDb,
	organizationId: string,
	request: FastifyRequest,
	reply: FastifyReply,
) {
	const parsedQuery = offersQuerySchema.safeParse(request.query || {});
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message:
				parsedQuery.error.issues[0]?.message ??
				"Некорректные параметры запроса остатков CommerceML.",
			details: parsedQuery.error.issues,
		});
	}
	const res = await buildOffersXml(
		{
			organizationId,
			warehouseName: parsedQuery.data.warehouseName || "Основной склад клиники",
			includeZeroStock: parsedQuery.data.includeZeroStock,
			priceTypeTitle: parsedQuery.data.priceTypeTitle || "Основной прайс-лист",
		},
		tx,
	);
	if (parsedQuery.data.format === "json") {
		return reply.send(res);
	}
	return reply
		.header("Content-Type", "application/xml; charset=utf-8")
		.header("X-CommerceML-Version", COMMERCEML_VERSION_209)
		.header("X-CommerceML-SHA256", res.sha256)
		.send(res.xml);
}

export async function handleInboundSyncRequest(
	tx: TenantDb,
	organizationId: string,
	userId: string | null,
	request: FastifyRequest,
	reply: FastifyReply,
) {
	const parsedSync = parseInboundCommerceMlSyncPayload({
		body: request.body,
		contentType: String(request.headers["content-type"] || ""),
		organizationId,
		onJsonParseError: (err) =>
			request.log.warn({ err }, "Invalid JSON in CommerceML sync payload"),
	});
	if (!parsedSync.ok) {
		return reply.code(parsedSync.statusCode).send({
			error: parsedSync.error,
			message: parsedSync.message,
			...(parsedSync.details !== undefined
				? { details: parsedSync.details }
				: {}),
		});
	}
	return reply.send(
		await syncFrom1C(parsedSync.payload, userId || undefined, tx),
	);
}

export async function handleValidatePackageRequest(
	organizationId: string,
	request: FastifyRequest,
	reply: FastifyReply,
) {
	const parsedPkg = oneCCommerceMlPackageSchema.safeParse(request.body);
	if (!parsedPkg.success) {
		return reply.status(400).send({
			error: "InvalidPayload",
			message:
				parsedPkg.error.issues[0]?.message ??
				"Требуется передать валидный пакет CommerceML 2.09",
			details: parsedPkg.error.issues,
		});
	}
	if (
		UUID_REGEX.test(parsedPkg.data.clinic.id) &&
		parsedPkg.data.clinic.id !== organizationId
	) {
		return reply.code(403).send({
			error: "TenantMismatch",
			message:
				"Запрошенная организация не совпадает с авторизованным арендатором.",
		});
	}
	const integrity = validatePackageIntegrity(parsedPkg.data);
	return reply.send({
		organizationId,
		isValid: integrity.isValid,
		errors: integrity.errors,
		totalsKop: integrity.totalsKop,
		sha256: integrity.sha256,
	});
}

export async function handleCheckDoublePostingRequest(
	tx: TenantDb,
	organizationId: string,
	request: FastifyRequest,
	reply: FastifyReply,
) {
	const parsedBody = checkDoublePostingBodySchema.safeParse(request.body);
	if (!parsedBody.success) {
		return reply.status(400).send({
			error: "MissingSha256",
			message:
				parsedBody.error.issues[0]?.message ??
				"Необходимо передать sha256Hash пакета или документа",
			details: parsedBody.error.issues,
		});
	}
	if (
		parsedBody.data.organizationId &&
		parsedBody.data.organizationId !== organizationId
	) {
		return reply.code(403).send({
			error: "TenantMismatch",
			message:
				"Запрошенная организация не совпадает с авторизованным арендатором.",
		});
	}
	return reply.send(
		await checkDoublePosting(organizationId, parsedBody.data.sha256Hash, tx),
	);
}

export async function buildCommerceMlInspectionSliceInTx(
	organizationId: string,
	slice: "shifts" | "acts" | "materials",
	query: { startDateIso?: string | undefined; endDateIso?: string | undefined },
	tx: TenantDb,
) {
	const todayIso = query.startDateIso
		? query.startDateIso
		: await resolveTodayIsoInClinicZone(organizationId, tx);

	const result = await buildCommerceMlPackage(
		{
			organizationId,
			startDateIso: query.startDateIso || todayIso,
			endDateIso: query.endDateIso || query.startDateIso || todayIso,
			includeRetailSales: slice === "shifts",
			includeMedicalActs: slice === "acts",
			includeMaterials: slice === "materials",
			includePayroll: false,
		},
		tx,
		{ persistExportRecord: false },
	);

	if (slice === "shifts") {
		const chart = result.package.chartOfAccounts;
		return {
			document: result.package.retailSalesDocument,
			sha256: result.package.retailSalesDocument.sha256Hash,
			accountsBreakdown: {
				accountCashDesk: chart.accountCashDesk,
				accountAcquiringTransit: chart.accountAcquiringTransit,
				accountBankCurrent: chart.accountBankCurrent,
				accountAdvancesReceived: chart.accountAdvancesReceived,
			},
		};
	}
	if (slice === "acts") {
		return { medicalActs: result.package.medicalActs, count: result.package.medicalActs.length };
	}
	const chart = result.package.chartOfAccounts;
	return {
		materialWriteoffDocument: result.package.materialWriteoffDocument,
		sha256: result.package.materialWriteoffDocument.sha256Hash,
		accounts: {
			debitAccount: chart.accountProductionCost,
			creditAccountMaterials: chart.accountMaterials,
			creditAccountConsumables: chart.accountConsumables,
		},
	};
}
