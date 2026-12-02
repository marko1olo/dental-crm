/**
 * DENTE Dental CRM — 1C:Enterprise (1С:Бухгалтерия 8.3 / 1С:Медицина)
 * CommerceML 2.09 Fastify Integration Routes.
 */

import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	COMMERCEML_VERSION_209,
	oneCChartOfAccountsSchema,
	oneCClinicProfileSchema,
	oneCCommerceMlPackageSchema,
	resolveValidIanaTimeZone,
	rublesToKopecks,
	todayDateKeyInTimeZone,
	validatePackageIntegrity,
} from "@dental/shared";
import { requireResolvedStaffOrAdminOrganizationId } from "../security/tenantContext.js";
import { defineStreamRoute } from "../core/routeFactories.js";
import { getRequestIdentity } from "../security/identity.js";
import { clinicTimeZone } from "../services/reports/managerReports/timezone.js";
import {
	CommerceMlService,
	oneCSyncPayloadSchema,
	type OneCSyncPayload,
} from "../services/finance/commerceMlService.js";

interface SaxOpenTag {
	readonly name: string;
	readonly attributes: Record<string, string>;
	readonly isSelfClosing: boolean;
}

interface SaxParserInstance {
	onerror: ((err: Error) => void) | null;
	onopentag: ((node: SaxOpenTag) => void) | null;
	onclosetag: ((tagName: string) => void) | null;
	ontext: ((text: string) => void) | null;
	oncdata: ((cdata: string) => void) | null;
	ondoctype: ((doctype: string) => void) | null;
	onsgmldeclaration: ((decl: string) => void) | null;
	write: (chunk: string) => SaxParserInstance;
	close: () => SaxParserInstance;
}

interface SaxModuleShape {
	parser: (
		strict?: boolean,
		opt?: {
			readonly trim?: boolean;
			readonly normalize?: boolean;
			readonly lowercase?: boolean;
			readonly xmlns?: boolean;
			readonly position?: boolean;
		},
	) => SaxParserInstance;
}

const requireNode = createRequire(import.meta.url);

function isSaxModuleShape(value: unknown): value is SaxModuleShape {
	return (
		typeof value === "object" &&
		value !== null &&
		"parser" in value &&
		typeof value.parser === "function"
	);
}

function loadSaxModule(): SaxModuleShape {
	const loaded: unknown = requireNode("sax");
	if (isSaxModuleShape(loaded)) {
		return loaded;
	}
	throw new Error("SAX XML parser dependency ('sax') is unavailable");
}

const DATE_ISO_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const booleanQuerySchema = z
	.union([z.boolean(), z.enum(["true", "false", "1", "0"])])
	.transform((v) => v === true || v === "true" || v === "1");

const exportQuerySchema = z
	.object({
		organizationId: z.string().uuid().optional(),
		startDateIso: z.string().regex(DATE_ISO_REGEX).optional(),
		endDateIso: z.string().regex(DATE_ISO_REGEX).optional(),
		format: z.enum(["xml", "json"]).default("xml"),
		shiftId: z.string().optional(),
		includeRetailSales: booleanQuerySchema.default(true),
		includeMedicalActs: booleanQuerySchema.default(true),
		includeMaterials: booleanQuerySchema.default(true),
		includePayroll: booleanQuerySchema.default(true),
	})
	.strict();

const exportPostBodySchema = z
	.object({
		organizationId: z.string().uuid().optional(),
		startDateIso: z.string().regex(DATE_ISO_REGEX).optional(),
		endDateIso: z.string().regex(DATE_ISO_REGEX).optional(),
		format: z.enum(["xml", "json"]).default("xml"),
		shiftId: z.string().optional(),
		includeRetailSales: z.boolean().default(true),
		includeMedicalActs: z.boolean().default(true),
		includeMaterials: z.boolean().default(true),
		includePayroll: z.boolean().default(true),
		chartOfAccountsOverrides: oneCChartOfAccountsSchema.partial().optional(),
		clinicProfileOverrides: oneCClinicProfileSchema.partial().optional(),
	})
	.strict();

const checkDoublePostingBodySchema = z
	.object({
		sha256Hash: z.string().min(1, "Необходимо передать sha256Hash пакета или документа"),
		organizationId: z.string().uuid().optional(),
	})
	.strict();

const catalogQuerySchema = z
	.object({
		format: z.enum(["xml", "json"]).default("xml"),
		classifierName: z.string().optional(),
		catalogName: z.string().optional(),
		includeInactive: booleanQuerySchema.default(false),
		priceTypeTitle: z.string().optional(),
	})
	.strict();

const offersQuerySchema = z
	.object({
		format: z.enum(["xml", "json"]).default("xml"),
		warehouseName: z.string().optional(),
		includeZeroStock: booleanQuerySchema.default(false),
		priceTypeTitle: z.string().optional(),
	})
	.strict();

const FORBIDDEN_COMMERCEML_ROLES = new Set(["marketer", "marketing", "receptionist", "patient"]);

async function requireCommerceMlAccess(
	request: FastifyRequest,
	reply: FastifyReply,
	permission: "integrations.commerceml.export" | "integrations.commerceml.sync" | "integrations.commerceml.validate",
): Promise<{ organizationId: string; userId: string } | null> {
	const identity = getRequestIdentity(request);
	const staffRole = identity.role;
	if (staffRole && FORBIDDEN_COMMERCEML_ROLES.has(staffRole)) {
		void reply.code(403).send({
			error: "PermissionDenied",
			permission,
			role: staffRole,
			message:
				"Операции CommerceML 2.09 (реестры 1С, медицинские акты, склад и зарплаты) для нефинансового персонала запрещены (152-ФЗ / 323-ФЗ ст. 13).",
		});
		return null;
	}

	const verifiedOrgId = await requireResolvedStaffOrAdminOrganizationId(request, reply, permission);
	if (!verifiedOrgId) return null;

	const verifiedIdentity = getRequestIdentity(request);
	if (verifiedIdentity.role && FORBIDDEN_COMMERCEML_ROLES.has(verifiedIdentity.role)) {
		void reply.code(403).send({
			error: "PermissionDenied",
			permission,
			role: verifiedIdentity.role,
			message:
				"Операции CommerceML 2.09 (реестры 1С, медицинские акты, склад и зарплаты) для нефинансового персонала запрещены (152-ФЗ / 323-ФЗ ст. 13).",
		});
		return null;
	}

	return {
		organizationId: verifiedOrgId,
		userId: verifiedIdentity.userId || "",
	};
}

function commerceMlPermission(
	permission:
		| "integrations.commerceml.export"
		| "integrations.commerceml.sync"
		| "integrations.commerceml.validate",
) {
	return {
		customCheck: async (
			_principal: unknown,
			request: FastifyRequest,
			reply: FastifyReply,
		) => Boolean(await requireCommerceMlAccess(request, reply, permission)),
	};
}

const SAX_XML_CHUNK_SIZE = 64 * 1024;
const MAX_XML_DEPTH = 64;
const MAX_TAG_TEXT_CHARS = 1024 * 1024;
const FORBIDDEN_XXE_PATTERN = /<!(?:DOCTYPE|ENTITY)\b/i;

function localXmlTagName(rawName: string): string {
	const idx = rawName.indexOf(":");
	return idx >= 0 ? rawName.slice(idx + 1) : rawName;
}

function detectXmlBufferEncoding(headChunk: Buffer): "utf-8" | "windows-1251" {
	const asciiHead = headChunk.subarray(0, 512).toString("latin1");
	const encMatch = asciiHead.match(/encoding\s*=\s*["']([^"']+)["']/i);
	const encoding = encMatch?.[1]?.toLowerCase() ?? "utf-8";
	if (encoding === "windows-1251" || encoding === "cp1251" || encoding === "cp-1251") {
		const sample = headChunk.subarray(0, 2048);
		const cp1251Sample = new TextDecoder("windows-1251").decode(sample);
		if (cp1251Sample.includes("<КоммерческаяИнформация")) {
			return "windows-1251";
		}
		const utf8Sample = new TextDecoder("utf-8").decode(sample);
		if (utf8Sample.includes("<КоммерческаяИнформация")) {
			return "utf-8";
		}
		return "windows-1251";
	}
	return "utf-8";
}

function createCommerceMlSaxAggregator(organizationId: string) {
	const saxMod = loadSaxModule();
	const saxParser = saxMod.parser(true, {
		trim: false,
		normalize: false,
		lowercase: false,
		xmlns: false,
		position: true,
	});

	const tagStack: string[] = [];
	let rootChecked = false;
	let rootValid = false;
	let failureMessage: string | null = null;
	let explicitSyncId: string | undefined;

	let activeTagDepth = 0;
	let activeTagName = "";
	let activeText = "";

	type ActiveBlock =
		| {
				readonly kind: "document";
				readonly depth: number;
				id?: string;
				number?: string;
				postedAtIso?: string;
				postedRaw?: string;
				requisiteName?: string | undefined;
				requisiteValue?: string | undefined;
		  }
		| {
				readonly kind: "offer";
				readonly depth: number;
				id?: string;
				sku?: string;
				qtyRaw?: string;
				priceRaw?: string;
		  }
		| {
				readonly kind: "payment";
				readonly depth: number;
				id?: string;
				receiptNumber?: string;
				status?: string;
		  };

	let currentBlock: ActiveBlock | null = null;

	const postedDocumentConfirmations: OneCSyncPayload["postedDocumentConfirmations"] = [];
	const inventoryStockUpdates: OneCSyncPayload["inventoryStockUpdates"] = [];
	const reconciledPayments: OneCSyncPayload["reconciledPayments"] = [];
	const normalizedHasher = createHash("sha256");

	const fail = (message: string): void => {
		if (!failureMessage) {
			failureMessage = message;
		}
	};

	const appendText = (chunk: string): void => {
		if (failureMessage) return;
		if (activeText.length + chunk.length > MAX_TAG_TEXT_CHARS) {
			fail("Превышен допустимый размер текстового значения XML-тега CommerceML.");
			return;
		}
		activeText += chunk;
	};

	saxParser.ondoctype = () => {
		fail("Запрещена декларация DOCTYPE/ENTITY в XML CommerceML (защита от XXE).");
	};

	saxParser.onsgmldeclaration = () => {
		fail("Запрещена SGML/ENTITY декларация в XML CommerceML (защита от XXE).");
	};

	saxParser.onerror = (err: Error) => {
		fail(`Некорректный синтаксис XML CommerceML 2.09: ${err.message}`);
	};

	saxParser.onopentag = (node: SaxOpenTag) => {
		if (failureMessage) return;
		const name = localXmlTagName(node.name);
		tagStack.push(name);
		if (tagStack.length > MAX_XML_DEPTH) {
			fail("Превышена максимальная глубина вложенности XML CommerceML.");
			return;
		}

		if (!rootChecked) {
			rootChecked = true;
			rootValid = name === "КоммерческаяИнформация";
			if (!rootValid) {
				fail("Некорректный XML CommerceML 2.09: отсутствует корневой элемент <КоммерческаяИнформация>.");
				return;
			}
		}

		const depth = tagStack.length;
		activeTagDepth = depth;
		activeTagName = name;
		activeText = "";

		if (!currentBlock) {
			if (name === "Документ") {
				currentBlock = { kind: "document", depth };
			} else if (name === "Предложение") {
				currentBlock = { kind: "offer", depth };
			} else if (name === "Оплата") {
				currentBlock = { kind: "payment", depth };
			}
		}
	};

	saxParser.ontext = appendText;
	saxParser.oncdata = appendText;

	saxParser.onclosetag = (rawName: string) => {
		if (failureMessage) {
			tagStack.pop();
			return;
		}
		const name = localXmlTagName(rawName);
		const depth = tagStack.length;
		const trimmedText = activeTagDepth === depth && activeTagName === name ? activeText.trim() : "";

		if (!currentBlock && name === "ИдПакета" && trimmedText) {
			explicitSyncId = trimmedText;
		}

		if (currentBlock) {
			if (currentBlock.kind === "document") {
				if (depth === currentBlock.depth + 1) {
					if (name === "Ид" && trimmedText) currentBlock.id = trimmedText;
					else if (name === "Номер" && trimmedText) currentBlock.number = trimmedText;
					else if (name === "Дата" && trimmedText) currentBlock.postedAtIso = trimmedText;
					else if (name === "Проведен" && trimmedText) currentBlock.postedRaw = trimmedText;
				} else if (depth === currentBlock.depth + 3 && tagStack[currentBlock.depth + 1] === "ЗначениеРеквизита") {
					if (name === "Наименование") currentBlock.requisiteName = trimmedText;
					else if (name === "Значение") currentBlock.requisiteValue = trimmedText;
				} else if (depth === currentBlock.depth + 2 && name === "ЗначениеРеквизита") {
					if (currentBlock.requisiteName === "Проведен" && currentBlock.requisiteValue) {
						currentBlock.postedRaw = currentBlock.requisiteValue;
					}
					currentBlock.requisiteName = undefined;
					currentBlock.requisiteValue = undefined;
				} else if (depth === currentBlock.depth && name === "Документ") {
					if (currentBlock.id && currentBlock.number) {
						const isPosted = currentBlock.postedRaw
							? currentBlock.postedRaw.toLowerCase() !== "false"
							: true;
						postedDocumentConfirmations.push({
							documentId: currentBlock.id,
							documentNumber: currentBlock.number,
							isPosted,
							oneCDocumentNumber: currentBlock.number,
							...(currentBlock.postedAtIso ? { postedAtIso: currentBlock.postedAtIso } : {}),
						});
					}
					currentBlock = null;
				}
			} else if (currentBlock.kind === "offer") {
				if (depth === currentBlock.depth + 1) {
					if (name === "Ид" && trimmedText) currentBlock.id = trimmedText;
					else if (name === "Артикул" && trimmedText) currentBlock.sku = trimmedText;
					else if (name === "Количество" && trimmedText) currentBlock.qtyRaw = trimmedText;
					else if (name === "ЦенаЗаЕдиницу" && trimmedText) currentBlock.priceRaw = trimmedText;
				} else if (
					depth === currentBlock.depth + 3 &&
					name === "ЦенаЗаЕдиницу" &&
					trimmedText &&
					!currentBlock.priceRaw
				) {
					currentBlock.priceRaw = trimmedText;
				} else if (depth === currentBlock.depth && name === "Предложение") {
					if ((currentBlock.id || currentBlock.sku) && currentBlock.qtyRaw !== undefined) {
						const updatedQty = Number(currentBlock.qtyRaw.replace(",", "."));
						if (Number.isFinite(updatedQty) && updatedQty >= 0) {
							const priceNum = currentBlock.priceRaw
								? Number(currentBlock.priceRaw.replace(",", "."))
								: undefined;
							const unitCostKopecks =
								priceNum !== undefined && Number.isFinite(priceNum) && priceNum >= 0
									? rublesToKopecks(priceNum)
									: undefined;
							inventoryStockUpdates.push({
								...(currentBlock.id && UUID_REGEX.test(currentBlock.id)
									? { itemId: currentBlock.id }
									: {}),
								...(currentBlock.sku
									? { sku: currentBlock.sku }
									: currentBlock.id
										? { sku: currentBlock.id }
										: {}),
								updatedQty,
								...(unitCostKopecks !== undefined ? { unitCostKopecks } : {}),
							});
						}
					}
					currentBlock = null;
				}
			} else if (currentBlock.kind === "payment") {
				if (depth === currentBlock.depth + 1) {
					if (name === "Ид" && trimmedText) currentBlock.id = trimmedText;
					else if (name === "НомерЧека" && trimmedText) currentBlock.receiptNumber = trimmedText;
					else if (name === "Статус" && trimmedText) currentBlock.status = trimmedText;
				} else if (depth === currentBlock.depth && name === "Оплата") {
					if (currentBlock.id && UUID_REGEX.test(currentBlock.id)) {
						reconciledPayments.push({
							paymentId: currentBlock.id,
							status: currentBlock.status || "reconciled",
							...(currentBlock.receiptNumber ? { fiscalReceiptNumber: currentBlock.receiptNumber } : {}),
						});
					}
					currentBlock = null;
				}
			}
		}

		activeText = "";
		activeTagDepth = 0;
		activeTagName = "";
		tagStack.pop();
	};

	let seenFirstChunk = false;
	let prevEndedWithCr = false;

	return {
		feedTextChunk(rawChunk: string): void {
			if (failureMessage) return;
			let text = rawChunk;
			if (!seenFirstChunk) {
				seenFirstChunk = true;
				text = text.replace(/^\uFEFF/, "");
				if (text.trimStart().length > 0 && !text.trimStart().startsWith("<")) {
					fail("Некорректный XML CommerceML 2.09: отсутствует корневой элемент <КоммерческаяИнформация>.");
					return;
				}
			}
			if (FORBIDDEN_XXE_PATTERN.test(text)) {
				fail("Запрещена декларация DOCTYPE/ENTITY в XML CommerceML (защита от XXE).");
				return;
			}
			let normalizedChunk = text.replace(/\r\n/g, "\n");
			if (prevEndedWithCr && normalizedChunk.startsWith("\n")) {
				normalizedChunk = normalizedChunk.slice(1);
			}
			prevEndedWithCr = text.endsWith("\r");
			if (normalizedChunk.endsWith("\r")) {
				normalizedChunk = `${normalizedChunk.slice(0, -1)}\n`;
			}
			normalizedHasher.update(normalizedChunk, "utf8");
			saxParser.write(text);
		},
		finalize(): { ok: true; payload: OneCSyncPayload } | { ok: false; message: string } {
			if (!failureMessage) {
				saxParser.close();
			}
			if (failureMessage) {
				return { ok: false, message: failureMessage };
			}
			if (!rootValid) {
				return {
					ok: false,
					message: "Некорректный XML CommerceML 2.09: отсутствует корневой элемент <КоммерческаяИнформация>.",
				};
			}
			if (
				postedDocumentConfirmations.length === 0 &&
				inventoryStockUpdates.length === 0 &&
				reconciledPayments.length === 0
			) {
				return {
					ok: false,
					message:
						"XML CommerceML 2.09 не содержит распознаваемых элементов синхронизации (<Документ>, <Предложение> или <Оплата>).",
				};
			}
			const candidate: OneCSyncPayload = {
				organizationId,
				syncTransactionId: explicitSyncId || `1c-xml-${normalizedHasher.digest("hex").slice(0, 24)}`,
				syncTimestamp: new Date().toISOString(),
				postedDocumentConfirmations,
				inventoryStockUpdates,
				reconciledPayments,
			};
			const validated = oneCSyncPayloadSchema.safeParse(candidate);
			if (!validated.success) {
				return {
					ok: false,
					message: validated.error.issues[0]?.message ?? "Ошибка валидации распарсенного XML-пакета 1С.",
				};
			}
			return { ok: true, payload: validated.data };
		},
	};
}

export function parseInboundCommerceMlSyncXml(
	xmlInput: string | Buffer,
	organizationId: string,
): { ok: true; payload: OneCSyncPayload } | { ok: false; message: string } {
	const aggregator = createCommerceMlSaxAggregator(organizationId);
	if (typeof xmlInput === "string") {
		for (let offset = 0; offset < xmlInput.length; offset += SAX_XML_CHUNK_SIZE) {
			aggregator.feedTextChunk(xmlInput.slice(offset, offset + SAX_XML_CHUNK_SIZE));
		}
		return aggregator.finalize();
	}

	const encoding = detectXmlBufferEncoding(xmlInput);
	const decoder = new TextDecoder(encoding);
	for (let offset = 0; offset < xmlInput.byteLength; offset += SAX_XML_CHUNK_SIZE) {
		const slice = xmlInput.subarray(offset, Math.min(offset + SAX_XML_CHUNK_SIZE, xmlInput.byteLength));
		const isLast = offset + SAX_XML_CHUNK_SIZE >= xmlInput.byteLength;
		const textChunk = decoder.decode(slice, { stream: !isLast });
		if (textChunk.length > 0) {
			aggregator.feedTextChunk(textChunk);
		}
	}
	const tail = decoder.decode();
	if (tail.length > 0) {
		aggregator.feedTextChunk(tail);
	}
	return aggregator.finalize();
}

export async function parseInboundCommerceMlSyncXmlStream(
	xmlStream: AsyncIterable<Buffer | string>,
	organizationId: string,
): Promise<{ ok: true; payload: OneCSyncPayload } | { ok: false; message: string }> {
	const aggregator = createCommerceMlSaxAggregator(organizationId);
	let decoder: TextDecoder | null = null;
	for await (const rawChunk of xmlStream) {
		if (typeof rawChunk === "string") {
			for (let offset = 0; offset < rawChunk.length; offset += SAX_XML_CHUNK_SIZE) {
				aggregator.feedTextChunk(rawChunk.slice(offset, offset + SAX_XML_CHUNK_SIZE));
			}
			continue;
		}
		if (!decoder) {
			decoder = new TextDecoder(detectXmlBufferEncoding(rawChunk));
		}
		for (let offset = 0; offset < rawChunk.byteLength; offset += SAX_XML_CHUNK_SIZE) {
			const slice = rawChunk.subarray(offset, Math.min(offset + SAX_XML_CHUNK_SIZE, rawChunk.byteLength));
			const textChunk = decoder.decode(slice, { stream: true });
			if (textChunk.length > 0) {
				aggregator.feedTextChunk(textChunk);
			}
		}
	}
	if (decoder) {
		const tail = decoder.decode();
		if (tail.length > 0) {
			aggregator.feedTextChunk(tail);
		}
	}
	return aggregator.finalize();
}

async function resolveTodayIsoInClinicZone(organizationId: string): Promise<string> {
	const tz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId));
	return todayDateKeyInTimeZone(tz);
}

export async function registerCommerceMlRoutes(app: FastifyInstance): Promise<void> {
	if (!app.hasContentTypeParser("application/xml")) {
		app.addContentTypeParser(
			["application/xml", "text/xml"],
			{ parseAs: "buffer" },
			(_req, body, done) => {
				done(null, body);
			},
		);
	}

	// ═════════════════════════════════════════════════════════════════════════
	// 1. EXPORT ENDPOINTS (GET & POST)
	// ═════════════════════════════════════════════════════════════════════════

	const executeExport = async (
		authOrgId: string,
		reply: FastifyReply,
		inputData: z.infer<typeof exportPostBodySchema>,
	) => {
		if (inputData.organizationId && inputData.organizationId !== authOrgId) {
			return reply.code(403).send({
				error: "TenantMismatch",
				message: "Запрошенная организация не совпадает с авторизованным арендатором.",
			});
		}

		const startDateIso =
			inputData.startDateIso || (await resolveTodayIsoInClinicZone(authOrgId));
		const endDateIso = inputData.endDateIso || startDateIso;

		const result = await CommerceMlService.buildCommerceMlPackage({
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
		});

		if (inputData.format === "xml") {
			const filename = `1C_CommerceML209_${result.package.clinic.prefix1C || "DN"}_${startDateIso.replace(/-/g, "")}.xml`;
			return reply
				.header("Content-Type", "application/xml; charset=utf-8")
				.header("Content-Disposition", `attachment; filename="${filename}"`)
				.header("X-CommerceML-Version", COMMERCEML_VERSION_209)
				.header("X-CommerceML-SHA256", result.sha256)
				.send(result.xml);
		}

		return reply.send({
			success: true,
			packageId: result.package.packageId,
			generatedAt: result.package.generatedAtIso,
			sha256: result.sha256,
			integrity: result.integrity,
			package: result.package,
			xml: result.xml,
		});
	};

	const handleGetExport = async ({
		request,
		reply,
	}: {
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const access = await requireCommerceMlAccess(request, reply, "integrations.commerceml.export");
		if (!access) return;

		const parsedQuery = exportQuerySchema.safeParse(request.query || {});
		if (!parsedQuery.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: parsedQuery.error.issues[0]?.message ?? "Некорректные параметры запроса экспорта CommerceML.",
				details: parsedQuery.error.issues,
			});
		}
		return executeExport(access.organizationId, reply, parsedQuery.data);
	};

	const handlePostExport = async ({
		request,
		reply,
	}: {
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const access = await requireCommerceMlAccess(request, reply, "integrations.commerceml.export");
		if (!access) return;

		const parsedBody = exportPostBodySchema.safeParse(request.body ?? {});
		if (!parsedBody.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: parsedBody.error.issues[0]?.message ?? "Некорректное тело запроса экспорта CommerceML.",
				details: parsedBody.error.issues,
			});
		}
		return executeExport(access.organizationId, reply, parsedBody.data);
	};

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/v1/integrations/1c/commerceml/export",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: handleGetExport,
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/v1/integrations/1c/commerceml/export",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: handlePostExport,
	});
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/commerceml/export",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: handleGetExport,
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/commerceml/export",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: handlePostExport,
	});

	// ═════════════════════════════════════════════════════════════════════════
	// 2. CATALOG (import.xml) & OFFERS (offers.xml) ENDPOINTS
	// ═════════════════════════════════════════════════════════════════════════

	const handleGetCatalog = async ({
		request,
		reply,
	}: {
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const access = await requireCommerceMlAccess(request, reply, "integrations.commerceml.export");
		if (!access) return;

		const parsedQuery = catalogQuerySchema.safeParse(request.query || {});
		if (!parsedQuery.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: parsedQuery.error.issues[0]?.message ?? "Некорректные параметры запроса каталога CommerceML.",
				details: parsedQuery.error.issues,
			});
		}

		const res = await CommerceMlService.buildCatalogXml({
			organizationId: access.organizationId,
			classifierName: parsedQuery.data.classifierName || "Классификатор стоматологических услуг и материалов",
			catalogName: parsedQuery.data.catalogName || "Каталог медицинских услуг",
			includeInactive: parsedQuery.data.includeInactive,
			priceTypeTitle: parsedQuery.data.priceTypeTitle || "Основной прайс-лист",
		});

		if (parsedQuery.data.format === "json") {
			return reply.send(res);
		}
		return reply
			.header("Content-Type", "application/xml; charset=utf-8")
			.header("X-CommerceML-Version", COMMERCEML_VERSION_209)
			.header("X-CommerceML-SHA256", res.sha256)
			.send(res.xml);
	};

	const handleGetOffers = async ({
		request,
		reply,
	}: {
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const access = await requireCommerceMlAccess(request, reply, "integrations.commerceml.export");
		if (!access) return;

		const parsedQuery = offersQuerySchema.safeParse(request.query || {});
		if (!parsedQuery.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: parsedQuery.error.issues[0]?.message ?? "Некорректные параметры запроса остатков CommerceML.",
				details: parsedQuery.error.issues,
			});
		}

		const res = await CommerceMlService.buildOffersXml({
			organizationId: access.organizationId,
			warehouseName: parsedQuery.data.warehouseName || "Основной склад клиники",
			includeZeroStock: parsedQuery.data.includeZeroStock,
			priceTypeTitle: parsedQuery.data.priceTypeTitle || "Основной прайс-лист",
		});

		if (parsedQuery.data.format === "json") {
			return reply.send(res);
		}
		return reply
			.header("Content-Type", "application/xml; charset=utf-8")
			.header("X-CommerceML-Version", COMMERCEML_VERSION_209)
			.header("X-CommerceML-SHA256", res.sha256)
			.send(res.xml);
	};

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/v1/integrations/1c/commerceml/catalog",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: handleGetCatalog,
	});
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/commerceml/catalog",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: handleGetCatalog,
	});
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/v1/integrations/1c/commerceml/offers",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: handleGetOffers,
	});
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/commerceml/offers",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: handleGetOffers,
	});

	// ═════════════════════════════════════════════════════════════════════════
	// 3. INBOUND ACID SYNC ENDPOINT (POST)
	// ═════════════════════════════════════════════════════════════════════════

	const handleSync = async ({
		request,
		reply,
	}: {
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const access = await requireCommerceMlAccess(request, reply, "integrations.commerceml.sync");
		if (!access) return;

		const contentType = String(request.headers["content-type"] || "").toLowerCase();
		let payloadToSync: OneCSyncPayload;

		if (
			Buffer.isBuffer(request.body) ||
			typeof request.body === "string"
		) {
			const headText = (
				Buffer.isBuffer(request.body)
					? request.body.subarray(0, 64).toString("utf8")
					: request.body.slice(0, 64)
			)
				.replace(/^\uFEFF/, "")
				.trimStart();
			const looksLikeJson = !contentType.includes("xml") && headText.startsWith("{");

			if (looksLikeJson) {
				const rawText = Buffer.isBuffer(request.body)
					? request.body.toString("utf8").replace(/^\uFEFF/, "")
					: request.body.replace(/^\uFEFF/, "");
				let parsedJson: unknown;
				try {
					parsedJson = JSON.parse(rawText);
				} catch (err: unknown) {
					request.log.warn({ err }, "Invalid JSON in CommerceML sync payload");
					return reply.code(400).send({
						error: "ValidationError",
						message: "Некорректный JSON в запросе синхронизации 1С.",
					});
				}
				const parsedOrgId =
					parsedJson && typeof parsedJson === "object"
						? Reflect.get(parsedJson, "organizationId")
						: undefined;
				if (
					parsedOrgId !== undefined &&
					parsedOrgId !== access.organizationId
				) {
					return reply.code(403).send({
						error: "TenantMismatch",
						message: "Указанная организация не совпадает с авторизованным арендатором.",
					});
				}
				const safeJson = oneCSyncPayloadSchema.safeParse({
					...(parsedJson && typeof parsedJson === "object" ? parsedJson : {}),
					organizationId: access.organizationId,
				});
				if (!safeJson.success) {
					return reply.code(400).send({
						error: "ValidationError",
						message: safeJson.error.issues[0]?.message ?? "Некорректный JSON-пакет синхронизации 1С.",
						details: safeJson.error.issues,
					});
				}
				payloadToSync = safeJson.data;
			} else {
				const xmlResult = parseInboundCommerceMlSyncXml(request.body, access.organizationId);
				if (!xmlResult.ok) {
					return reply.code(400).send({
						error: "InvalidXmlPayload",
						message: xmlResult.message,
					});
				}
				payloadToSync = xmlResult.payload;
			}
		} else if (typeof request.body === "object" && request.body !== null && !Array.isArray(request.body)) {
			const parsedRawObj = z.record(z.unknown()).safeParse(request.body);
			if (!parsedRawObj.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные данные синхронизации 1С.",
				});
			}
			const rawObj = parsedRawObj.data;
			if (rawObj.organizationId !== undefined && rawObj.organizationId !== access.organizationId) {
				return reply.code(403).send({
					error: "TenantMismatch",
					message: "Указанная организация не совпадает с авторизованным арендатором.",
				});
			}
			const safeObj = oneCSyncPayloadSchema.safeParse({
				...rawObj,
				organizationId: access.organizationId,
			});
			if (!safeObj.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: safeObj.error.issues[0]?.message ?? "Некорректные данные синхронизации 1С.",
					details: safeObj.error.issues,
				});
			}
			payloadToSync = safeObj.data;
		} else {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Передайте JSON или XML CommerceML 2.09 для синхронизации с 1С.",
			});
		}

		const syncResult = await CommerceMlService.syncFrom1C(
			payloadToSync,
			access.userId || undefined,
		);
		return reply.send(syncResult);
	};

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/v1/integrations/1c/commerceml/sync",
		permission: commerceMlPermission("integrations.commerceml.sync"),
		authOptions: { requireStaffToken: true },
		handler: handleSync,
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/commerceml/sync",
		permission: commerceMlPermission("integrations.commerceml.sync"),
		authOptions: { requireStaffToken: true },
		handler: handleSync,
	});

	// ═════════════════════════════════════════════════════════════════════════
	// 4. VALIDATION ENDPOINT
	// ═════════════════════════════════════════════════════════════════════════

	const handleValidate = async ({
		request,
		reply,
	}: {
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const access = await requireCommerceMlAccess(request, reply, "integrations.commerceml.validate");
		if (!access) return;
		const organizationId = access.organizationId;

		const parsedPkg = oneCCommerceMlPackageSchema.safeParse(request.body);
		if (!parsedPkg.success) {
			return reply.status(400).send({
				error: "InvalidPayload",
				message: parsedPkg.error.issues[0]?.message ?? "Требуется передать валидный пакет CommerceML 2.09",
				details: parsedPkg.error.issues,
			});
		}

		if (
			UUID_REGEX.test(parsedPkg.data.clinic.id) &&
			parsedPkg.data.clinic.id !== organizationId
		) {
			return reply.code(403).send({
				error: "TenantMismatch",
				message: "Запрошенная организация не совпадает с авторизованным арендатором.",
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
	};

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/v1/integrations/1c/commerceml/validate",
		permission: commerceMlPermission("integrations.commerceml.validate"),
		authOptions: { requireStaffToken: true },
		handler: handleValidate,
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/commerceml/validate",
		permission: commerceMlPermission("integrations.commerceml.validate"),
		authOptions: { requireStaffToken: true },
		handler: handleValidate,
	});

	// ═════════════════════════════════════════════════════════════════════════
	// 5. CHECK DOUBLE POSTING ENDPOINT
	// ═════════════════════════════════════════════════════════════════════════

	const handleCheckDoublePosting = async ({
		request,
		reply,
	}: {
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const access = await requireCommerceMlAccess(request, reply, "integrations.commerceml.export");
		if (!access) return;

		const parsedBody = checkDoublePostingBodySchema.safeParse(request.body);
		if (!parsedBody.success) {
			return reply.status(400).send({
				error: "MissingSha256",
				message: parsedBody.error.issues[0]?.message ?? "Необходимо передать sha256Hash пакета или документа",
				details: parsedBody.error.issues,
			});
		}

		if (parsedBody.data.organizationId && parsedBody.data.organizationId !== access.organizationId) {
			return reply.code(403).send({
				error: "TenantMismatch",
				message: "Запрошенная организация не совпадает с авторизованным арендатором.",
			});
		}

		const check = await CommerceMlService.checkDoublePosting(
			access.organizationId,
			parsedBody.data.sha256Hash,
		);
		return reply.send(check);
	};

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/v1/integrations/1c/commerceml/check-double-posting",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: handleCheckDoublePosting,
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/commerceml/check-double-posting",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: handleCheckDoublePosting,
	});

	// ═════════════════════════════════════════════════════════════════════════
	// 6. STATUTORY DOMAIN INSPECTION LISTS
	// ═════════════════════════════════════════════════════════════════════════

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/v1/integrations/1c/commerceml/shifts",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: async ({ request, reply }) => {
			const access = await requireCommerceMlAccess(request, reply, "integrations.commerceml.export");
			if (!access) return;

			const parsedQuery = exportQuerySchema.safeParse(request.query || {});
			if (!parsedQuery.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: parsedQuery.error.issues[0]?.message ?? "Некорректные параметры запроса смен.",
					details: parsedQuery.error.issues,
				});
			}
			const todayIso = parsedQuery.data.startDateIso
				? parsedQuery.data.startDateIso
				: await resolveTodayIsoInClinicZone(access.organizationId);

			const result = await CommerceMlService.buildCommerceMlPackage({
				organizationId: access.organizationId,
				startDateIso: parsedQuery.data.startDateIso || todayIso,
				endDateIso: parsedQuery.data.endDateIso || parsedQuery.data.startDateIso || todayIso,
				includeRetailSales: true,
				includeMedicalActs: false,
				includeMaterials: false,
				includePayroll: false,
			});

			return reply.send({
				document: result.package.retailSalesDocument,
				sha256: result.package.retailSalesDocument.sha256Hash,
				accountsBreakdown: {
					accountCashDesk: result.package.chartOfAccounts.accountCashDesk,
					accountAcquiringTransit:
						result.package.chartOfAccounts.accountAcquiringTransit,
					accountBankCurrent: result.package.chartOfAccounts.accountBankCurrent,
					accountAdvancesReceived:
						result.package.chartOfAccounts.accountAdvancesReceived,
				},
			});
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/v1/integrations/1c/commerceml/acts",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: async ({ request, reply }) => {
			const access = await requireCommerceMlAccess(request, reply, "integrations.commerceml.export");
			if (!access) return;

			const parsedQuery = exportQuerySchema.safeParse(request.query || {});
			if (!parsedQuery.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: parsedQuery.error.issues[0]?.message ?? "Некорректные параметры запроса медицинских актов.",
					details: parsedQuery.error.issues,
				});
			}
			const todayIso = parsedQuery.data.startDateIso
				? parsedQuery.data.startDateIso
				: await resolveTodayIsoInClinicZone(access.organizationId);

			const result = await CommerceMlService.buildCommerceMlPackage({
				organizationId: access.organizationId,
				startDateIso: parsedQuery.data.startDateIso || todayIso,
				endDateIso: parsedQuery.data.endDateIso || parsedQuery.data.startDateIso || todayIso,
				includeRetailSales: false,
				includeMedicalActs: true,
				includeMaterials: false,
				includePayroll: false,
			});

			return reply.send({
				medicalActs: result.package.medicalActs,
				count: result.package.medicalActs.length,
			});
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/v1/integrations/1c/commerceml/materials",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: async ({ request, reply }) => {
			const access = await requireCommerceMlAccess(request, reply, "integrations.commerceml.export");
			if (!access) return;

			const parsedQuery = exportQuerySchema.safeParse(request.query || {});
			if (!parsedQuery.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: parsedQuery.error.issues[0]?.message ?? "Некорректные параметры запроса списания материалов.",
					details: parsedQuery.error.issues,
				});
			}
			const todayIso = parsedQuery.data.startDateIso
				? parsedQuery.data.startDateIso
				: await resolveTodayIsoInClinicZone(access.organizationId);

			const result = await CommerceMlService.buildCommerceMlPackage({
				organizationId: access.organizationId,
				startDateIso: parsedQuery.data.startDateIso || todayIso,
				endDateIso: parsedQuery.data.endDateIso || parsedQuery.data.startDateIso || todayIso,
				includeRetailSales: false,
				includeMedicalActs: false,
				includeMaterials: true,
				includePayroll: false,
			});

			return reply.send({
				materialWriteoffDocument: result.package.materialWriteoffDocument,
				sha256: result.package.materialWriteoffDocument.sha256Hash,
				accounts: {
					debitAccount: result.package.chartOfAccounts.accountProductionCost,
					creditAccountMaterials: result.package.chartOfAccounts.accountMaterials,
					creditAccountConsumables:
						result.package.chartOfAccounts.accountConsumables,
				},
			});
		},
	});
}

// Backward-compatible default export
export default registerCommerceMlRoutes;
