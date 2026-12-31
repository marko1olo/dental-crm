import { isValidUuid } from "@dental/shared";
import { type SQL, and, asc, eq, ilike, isNull, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { escapeLikePattern } from "../../lib/sqlLike.js";
import {
	documentTemplateCategories,
	documentTemplates,
	documentTemplateVariables,
} from "../../db/schema.js";
import { getRequestIdentity } from "../../security/identity.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import {
	clinicalDocKinds,
	isReceptionistAllowedPrimaryDoc,
} from "../documents/query.js";
import {
	ALL_DOCUMENT_TEMPLATE_VARIABLES,
	resolveFallbackStatutoryTemplateByIdentifier,
} from "./defaultStatutoryTemplates.js";
import {
	documentTemplateIdParamsSchema,
	documentTemplatesCatalogQuerySchema,
} from "./typesAndSchemas.js";

const DOC_TEMPLATES_READ_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const CLINICAL_TEMPLATE_PREFIXES = [
	"ids_",
	"medplan",
	"outpatient-card",
	"orthodontic-card",
	"x-ray",
	"anketa_",
	"otkaz_",
	"dental-work-order",
	"protocol_",
] as const;

function isClinicalDocumentTemplate(template: {
	categoryId?: number | null | undefined;
	systemAlias?: string | null | undefined;
	type?: string | null | undefined;
	isXrayIds?: boolean | null | undefined;
	isEgisz?: boolean | null | undefined;
}): boolean {
	const alias = (template.systemAlias ?? "").trim().toLowerCase();
	if (alias && clinicalDocKinds.has(alias)) return true;
	if (template.categoryId != null && template.categoryId !== 1) return true;
	if (template.isXrayIds || template.isEgisz || template.type === "consent") return true;
	return CLINICAL_TEMPLATE_PREFIXES.some((prefix) => alias.startsWith(prefix));
}

function isTemplateBlockedForNonClinicalStaff(
	template: {
		categoryId?: number | null | undefined;
		systemAlias?: string | null | undefined;
		type?: string | null | undefined;
		isXrayIds?: boolean | null | undefined;
		isEgisz?: boolean | null | undefined;
	},
	role: string | null,
	hasClinicalAccess: boolean,
): boolean {
	if (!role || hasClinicalAccess) return false;
	if (!isClinicalDocumentTemplate(template)) return false;
	const alias = (template.systemAlias ?? "").trim();
	return !isReceptionistAllowedPrimaryDoc(alias, role);
}

/**
 * Маршруты каталога переменных, списка 10 рубрик Минздрава РФ и чтения шаблона документа
 */
export async function registerTemplateCrudRoutes(
	app: FastifyInstance,
): Promise<void> {
	/**
	 * GET /api/document-templates/variables
	 * Реестр доступных 74+ токенов подстановки для редактора шаблонов
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/document-templates/variables",
		permission: { anyOf: ["clinical.read", "patients.read"] },
		authOptions: DOC_TEMPLATES_READ_AUTH,
		handler: async ({ tx, reply }) => {
			// Чтение переменных из базы под tenant context
			const dbVariables = await tx
				.select()
				.from(documentTemplateVariables)
				.orderBy(
					asc(documentTemplateVariables.domain),
					asc(documentTemplateVariables.name),
				);

			const list =
				dbVariables.length > 0 ? dbVariables : ALL_DOCUMENT_TEMPLATE_VARIABLES;

			// Группировка по доменам
			const domainsMap: Record<string, (typeof list)[number][]> = {};
			for (const item of list) {
				const d = item.domain || "general";
				if (!domainsMap[d]) domainsMap[d] = [];
				domainsMap[d].push(item);
			}

			const domains = Object.keys(domainsMap).map((d) => ({
				domain: d,
				count: domainsMap[d]?.length ?? 0,
				variables: domainsMap[d] ?? [],
			}));

			return reply.send({
				ok: true,
				totalCount: list.length,
				domains,
				variables: list,
			});
		},
	});

	/**
	 * GET /api/document-templates
	 * Каталог шаблонов с группировкой по 10 рубрикaм Минздрава РФ
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/document-templates",
		permission: { anyOf: ["clinical.read", "patients.read"] },
		authOptions: DOC_TEMPLATES_READ_AUTH,
		handler: async ({ organizationId, tx, request, reply }) => {
			const parsedQuery = documentTemplatesCatalogQuerySchema.safeParse(
				request.query ?? {},
			);
			if (!parsedQuery.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры фильтрации каталога шаблонов.",
					details: parsedQuery.error.format(),
				});
			}
			const query = parsedQuery.data;

			// Загрузка 10 рубрик
			const categories = await tx
				.select()
				.from(documentTemplateCategories)
				.orderBy(asc(documentTemplateCategories.order));

			// Построение условий фильтрации: системные (organizationId IS NULL) либо принадлежащие клинике
			const conditions: SQL[] = [];
			const orgOrSystem = or(
				eq(documentTemplates.organizationId, organizationId),
				isNull(documentTemplates.organizationId),
			);
			if (orgOrSystem) conditions.push(orgOrSystem);

			if (query.categoryId) {
				const catIdNum = Number.parseInt(query.categoryId, 10);
				if (!Number.isNaN(catIdNum)) {
					conditions.push(eq(documentTemplates.categoryId, catIdNum));
				}
			}

			if (query.systemAlias) {
				conditions.push(
					eq(documentTemplates.systemAlias, query.systemAlias.trim()),
				);
			}

			if (query.type) {
				conditions.push(eq(documentTemplates.type, query.type.trim()));
			}

			if (query.isEgisz !== undefined) {
				const egiszBool = query.isEgisz === "true";
				conditions.push(eq(documentTemplates.isEgisz, egiszBool));
			}

			if (query.search && query.search.trim()) {
				const searchTerm = `%${escapeLikePattern(query.search.trim())}%`;
				const searchCondition = or(
					ilike(documentTemplates.name, searchTerm),
					ilike(documentTemplates.systemAlias, searchTerm),
				);
				if (searchCondition) conditions.push(searchCondition);
			}

			const whereClause =
				conditions.length > 0 ? and(...conditions) : undefined;

			const templatesList = await tx
				.select()
				.from(documentTemplates)
				.where(whereClause)
				.orderBy(asc(documentTemplates.name));

			const identity = getRequestIdentity(request);
			const access = evaluateClinicalAccess(identity.role, {
				clinicalRole: identity.clinicalRole ?? null,
				canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
				specialties: identity.specialties ?? null,
			});
			const visibleTemplates = templatesList.filter(
				(t) => !isTemplateBlockedForNonClinicalStaff(t, identity.role, access.hasClinicalAccess),
			);

			// Группировка по 10 категориям
			const categoriesWithTemplates = categories.map((cat) => {
				const catTemplates = visibleTemplates.filter(
					(t) => t.categoryId === cat.id,
				);
				return {
					id: cat.id,
					name: cat.name,
					order: cat.order,
					count: catTemplates.length,
					templates: catTemplates,
				};
			});

			return reply.send({
				ok: true,
				totalCount: visibleTemplates.length,
				categories: categoriesWithTemplates,
				templates: visibleTemplates,
			});
		},
	});

	/**
	 * GET /api/document-templates/:id
	 * Получение одного шаблона по UUID, числовому externalTemplateId или systemAlias
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/document-templates/:id",
		permission: { anyOf: ["clinical.read", "patients.read"] },
		authOptions: DOC_TEMPLATES_READ_AUTH,
		handler: async ({ organizationId, tx, request, reply }) => {
			const parsedParams = documentTemplateIdParamsSchema.safeParse(
				request.params,
			);
			if (!parsedParams.success) {
				return reply.code(400).send({
					error: "MissingId",
					message: "Не указан или некорректен идентификатор шаблона документа.",
				});
			}
			const identifier = parsedParams.data.id;
			const identity = getRequestIdentity(request);
			const access = evaluateClinicalAccess(identity.role, {
				clinicalRole: identity.clinicalRole ?? null,
				canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
				specialties: identity.specialties ?? null,
			});
			if (
				isTemplateBlockedForNonClinicalStaff(
					{ systemAlias: identifier },
					identity.role,
					access.hasClinicalAccess,
				)
			) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.document.template.read",
					role: identity.role,
					message:
						"Доступ к медицинскому клиническому шаблону ограничен 152-ФЗ и 323-ФЗ ст. 13.",
				});
			}

			const conditions: SQL[] = [];
			if (isValidUuid(identifier)) {
				conditions.push(eq(documentTemplates.id, identifier));
			} else if (/^\d+$/.test(identifier)) {
				conditions.push(
					eq(
						documentTemplates.externalTemplateId,
						Number.parseInt(identifier, 10),
					),
				);
			} else {
				conditions.push(eq(documentTemplates.systemAlias, identifier));
			}

			const tenantFilter =
				or(
					eq(documentTemplates.organizationId, organizationId),
					isNull(documentTemplates.organizationId),
				) ?? eq(documentTemplates.organizationId, organizationId);

			const [template] = await tx
				.select()
				.from(documentTemplates)
				.where(and(or(...conditions), tenantFilter))
				.limit(1);

			if (!template) {
				const fallbackTemplate =
					resolveFallbackStatutoryTemplateByIdentifier(identifier);
				if (fallbackTemplate) {
					if (
						isTemplateBlockedForNonClinicalStaff(
							fallbackTemplate,
							identity.role,
							access.hasClinicalAccess,
						)
					) {
						return reply.code(403).send({
							error: "PermissionDenied",
							permission: "clinical.document.template.read",
							role: identity.role,
							message:
								"Доступ к медицинскому клиническому шаблону ограничен 152-ФЗ и 323-ФЗ ст. 13.",
						});
					}
					return reply.send({
						ok: true,
						template: fallbackTemplate,
					});
				}

				return reply.code(404).send({
					error: "TemplateNotFound",
					message: `Шаблон документа с идентификатором «${identifier}» не найден в библиотеке клиники.`,
				});
			}

			if (
				isTemplateBlockedForNonClinicalStaff(
					template,
					identity.role,
					access.hasClinicalAccess,
				)
			) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.document.template.read",
					role: identity.role,
					message:
						"Доступ к медицинскому клиническому шаблону ограничен 152-ФЗ и 323-ФЗ ст. 13.",
				});
			}

			// Получение названия категории
			let categoryName = "Общее";
			if (template.categoryId) {
				const [cat] = await tx
					.select()
					.from(documentTemplateCategories)
					.where(eq(documentTemplateCategories.id, template.categoryId))
					.limit(1);
				if (cat) categoryName = cat.name;
			}

			return reply.send({
				ok: true,
				template: {
					...template,
					externalTemplateId: template.externalTemplateId ?? null,
					stomxId: template.externalTemplateId ?? null,
					categoryName,
				},
			});
		},
	});
}
