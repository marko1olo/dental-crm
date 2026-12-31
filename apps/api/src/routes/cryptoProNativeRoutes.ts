/**
 * ═══════════════════════════════════════════════════════════════════════════
 * FASTIFY ROUTES: NATIVE CRYPTOPRO CSP UKEP BRIDGE (ГОСТ Р 34.10-2012)
 * High-performance native bridge for doctor & clinic UKEP digital signatures.
 * Interacts directly with csptest.exe / cryptcp.exe / certmgr.exe without
 * browser plugins or external dependencies.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { recordAuditEvent } from "../audit.js";
import { defineStreamRoute, type StreamRouteContext } from "../core/routeFactories.js";
import { getDocumentById } from "../db/documentQuery.js";
import { getPatientByIdFromDb } from "../db/patientsQuery.js";
import { withTenantReadCtx } from "../db/rls.js";
import { users } from "../db/schema.js";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import {
	computeRequestIdempotencyPayloadHash,
	extractPgErrorCode,
} from "../plugins/idempotencyModules/idempotencyHeaderParser.js";
import {
	handleCachedRecord,
	sendConflict,
	sendReplay,
} from "../plugins/idempotencyModules/idempotencyReplayResponder.js";
import {
	acquireIdempotencyLockInTx,
	buildIdempotencyMemKey,
	deleteInMemoryIdempotencyRecord,
	deleteInMemoryIdempotencyRecordIfMatch,
	evictDatabaseIdempotencyRecord,
	finalizeIdempotencyInTx,
	getInMemoryIdempotencyRecord,
	setInMemoryIdempotencyRecord,
	STALE_LOCK_THRESHOLD_MS,
} from "../plugins/idempotencyModules/idempotencyStorageEngine.js";
import {
	CryptoProCertInfo,
	CryptoProCliError,
	getCryptoProCliStatus,
	isCryptoProInstalled,
	listInstalledCertificates,
	signDetachedGost,
} from "../crypto/cryptoProCliEngine.js";
import { getClinicSettingsFromDb } from "../db/settingsQuery.js";
import { getRequestIdentity } from "../security/identity.js";
import { evaluateClinicalAccess } from "../security/medicalSecrecyWarden.js";
import type { VerifiedPrincipal } from "../security/unifiedAuthPerimeter.js";
import { extractIdempotencyKey, isValidUuid } from "../utils/httpIdempotency.js";
import { clinicalDocKinds, isReceptionistAllowedPrimaryDoc } from "./documents/query.js";

// ─── Request Schemas ────────────────────────────────────────────────────────

const signPayloadBodySchema = z
	.object({
		data: z
			.string({
				required_error: "Поле data (содержимое документа для подписи) обязательно",
				invalid_type_error: "Поле data должно быть строкой",
			})
			.min(1, "Данные для подписания не могут быть пустыми"),
		dataEncoding: z.enum(["utf8", "base64", "hex"]).default("utf8"),
		thumbprint: z
			.string({
				required_error: "Отпечаток сертификата thumbprint обязателен",
				invalid_type_error: "Отпечаток сертификата должен быть строкой",
			})
			.trim()
			.min(1, "Отпечаток сертификата обязателен"),
		pin: z.string().trim().optional(),
		requestId: z.string().trim().optional(),
		documentId: z
			.string()
			.trim()
			.uuid("Некорректный идентификатор документа (ожидается UUID)")
			.optional(),
		documentKind: z.string().trim().optional(),
	})
	.strict();

// ─── Multi-Tenant Security & Certificate Matching ──────────────────────────

export interface TenantCryptoContext {
	organizationId: string | null;
	clinicInn: string | null;
	clinicOgrn: string | null;
	clinicName: string | null;
	clinicLegalName: string | null;
	allowedDoctorNames: string[];
	allowedSnils: string[];
	isBypass: boolean;
}

/**
 * Извлекает мультитенантный контекст текущей клиники и врача для изоляции сертификатов.
 * ЗАЩИТА: isBypass ВСЕГДА false. Сертификаты чужих клиник и врачей никогда не утекают.
 */
export async function getTenantCryptoContext(
	request: FastifyRequest,
	explicitOrgId?: string,
): Promise<TenantCryptoContext> {
	const identity = getRequestIdentity(request);
	const targetOrgId = explicitOrgId ?? identity.organizationId;
	if (!targetOrgId) {
		return {
			organizationId: null,
			clinicInn: null,
			clinicOgrn: null,
			clinicName: null,
			clinicLegalName: null,
			allowedDoctorNames: identity.fullName ? [identity.fullName.trim().toLowerCase()] : [],
			allowedSnils: [],
			isBypass: false,
		};
	}

	const allowedDoctorNames = new Set<string>();
	const allowedSnils = new Set<string>();
	let clinicInn: string | null = null;
	let clinicOgrn: string | null = null;
	let clinicName: string | null = null;
	let clinicLegalName: string | null = null;

	if (identity.fullName) {
		allowedDoctorNames.add(identity.fullName.trim().toLowerCase());
	}

	try {
		const { settings, staffSnilsRows } = await withTenantReadCtx(targetOrgId, async (tx) => {
			const loadedSettings = await getClinicSettingsFromDb(targetOrgId, tx);
			const snilsRows = await tx
				.select({ snils: users.snils })
				.from(users)
				.where(and(eq(users.organizationId, targetOrgId), eq(users.isActive, true)));
			return { settings: loadedSettings, staffSnilsRows: snilsRows };
		});
		if (settings?.profile) {
			clinicInn = settings.profile.inn?.trim() || null;
			clinicOgrn = settings.profile.ogrn?.trim() || null;
			clinicName = settings.profile.clinicName?.trim() || null;
			clinicLegalName = settings.profile.legalName?.trim() || null;
		}
		if (settings?.staff && Array.isArray(settings.staff)) {
			for (const staffMember of settings.staff) {
				if (staffMember.active !== false && staffMember.fullName) {
					allowedDoctorNames.add(staffMember.fullName.trim().toLowerCase());
				}
			}
		}
		for (const row of staffSnilsRows) {
			const cleanSnils = row.snils?.replace(/\D/g, "") ?? "";
			if (cleanSnils.length > 0) {
				allowedSnils.add(cleanSnils);
			}
		}
	} catch (err: unknown) {
		request.log.warn(
			{ err, organizationId: targetOrgId },
			"[CryptoPro] Не удалось загрузить настройки клиники для контекста УКЭП",
		);
		throw new CryptoProCliError(
			"CRYPTO_CONTEXT_UNAVAILABLE",
			"Не удалось загрузить настройки клиники для проверки сертификата. Повторите попытку позже.",
		);
	}

	return {
		organizationId: targetOrgId,
		clinicInn,
		clinicOgrn,
		clinicName,
		clinicLegalName,
		allowedDoctorNames: Array.from(allowedDoctorNames),
		allowedSnils: Array.from(allowedSnils),
		isBypass: false,
	};
}

/**
 * Проверяет, принадлежит ли сертификат текущей организации/врачу (защита от IDOR и утечки сертификатов других тенантов).
 */
export function isCertificateAllowedForTenant(
	cert: CryptoProCertInfo,
	context: TenantCryptoContext,
): boolean {
	if (context.isBypass) return true;

	// 1. Совпадение по ИНН организации/врача (только цифры)
	if (context.clinicInn && cert.inn) {
		const cleanClinicInn = context.clinicInn.replace(/\D/g, "");
		const cleanCertInn = cert.inn.replace(/\D/g, "");
		if (cleanClinicInn.length > 0 && cleanClinicInn === cleanCertInn) {
			return true;
		}
	}

	// 2. Совпадение по ОГРН / ОГРНИП
	if (context.clinicOgrn) {
		const cleanClinicOgrn = context.clinicOgrn.replace(/\D/g, "");
		const cleanCertOgrn = (cert.ogrn ?? "").replace(/\D/g, "");
		const cleanCertOgrnip = (cert.ogrnip ?? "").replace(/\D/g, "");
		if (
			cleanClinicOgrn.length > 0 &&
			(cleanClinicOgrn === cleanCertOgrn || cleanClinicOgrn === cleanCertOgrnip)
		) {
			return true;
		}
	}

	// 3. Совпадение по СНИЛС врача
	if (context.allowedSnils.length > 0 && cert.doctorSnils) {
		const cleanCertSnils = cert.doctorSnils.replace(/\D/g, "");
		if (
			cleanCertSnils.length > 0 &&
			context.allowedSnils.some((s) => s.replace(/\D/g, "") === cleanCertSnils)
		) {
			return true;
		}
	}

	// 4. Точное нормализованное совпадение по ФИО врача (без матчинга по 1 букве имени — защита от коллизии однофамильцев)
	if (cert.doctorFullName && context.allowedDoctorNames.length > 0) {
		const certNameClean = cert.doctorFullName.trim().toLowerCase().replace(/\s+/g, " ");

		for (const allowedName of context.allowedDoctorNames) {
			const allowedNameClean = allowedName.trim().toLowerCase().replace(/\s+/g, " ");
			if (certNameClean === allowedNameClean) return true;
		}
	}

	// 5. Точное нормализованное совпадение по наименованию организации
	if (cert.organizationName) {
		const normalizeOrgName = (val: string) =>
			val.toLowerCase().replace(/["'«»]/g, "").replace(/\s+/g, " ").trim();
		const certOrg = normalizeOrgName(cert.organizationName);
		if (certOrg.length >= 3 && context.clinicLegalName) {
			if (certOrg === normalizeOrgName(context.clinicLegalName)) {
				return true;
			}
		}
		if (certOrg.length >= 3 && context.clinicName) {
			if (certOrg === normalizeOrgName(context.clinicName)) {
				return true;
			}
		}
	}

	return false;
}

// ─── Error Status Mapper ───────────────────────────────────────────────────

export function mapCryptoErrorToHttpStatus(err: unknown): {
	statusCode: number;
	code: string;
	message: string;
	paperFallbackAvailable: boolean;
} {
	if (err instanceof CryptoProCliError) {
		let statusCode = 422;
		if (err.code === "CSP_NOT_INSTALLED" || err.code === "CRYPTO_CONTEXT_UNAVAILABLE") {
			statusCode = 503;
		} else if (
			err.code === "HARDWARE_TOKEN_NOT_FOUND" ||
			err.code === "CERTIFICATE_NOT_FOUND" ||
			err.code === "CERTIFICATE_KEYSET_NOT_FOUND"
		) {
			statusCode = 404;
		} else if (err.code === "CERTIFICATE_ACCESS_DENIED") {
			statusCode = 403;
		} else if (
			err.code === "INVALID_THUMBPRINT" ||
			err.code === "EMPTY_PAYLOAD" ||
			err.code === "PAYLOAD_DECODE_FAILED" ||
			err.code === "PIN_REQUIRED_OR_ACCESS_DENIED" ||
			err.code === "CERTIFICATE_PRIVATE_KEY_MISSING" ||
			err.code === "VALIDATION_ERROR"
		) {
			statusCode = 400;
		}

		const safeMessage =
			err.code === "CERTIFICATES_ENUM_FAILED"
				? "Не удалось получить список сертификатов из КриптоПро CSP."
				: err.code === "SIGNING_FAILED"
					? "Не удалось сформировать электронную подпись КриптоПро CSP."
					: err.message;

		return {
			statusCode,
			code: err.code,
			message: safeMessage,
			paperFallbackAvailable: true,
		};
	}

	const sysCode =
		typeof err === "object" && err !== null && "code" in err && typeof err.code === "string"
			? err.code
			: undefined;
	if (sysCode === "ENOENT") {
		return {
			statusCode: 503,
			code: "CSP_NOT_INSTALLED",
			message:
				"КриптоПро CSP не обнаружен в операционной системе. Доступна работа в автономном режиме и печать бумажного бланка для личной подписи врача.",
			paperFallbackAvailable: true,
		};
	}

	return {
		statusCode: 503,
		code: "CRYPTO_SERVICE_UNAVAILABLE",
		message:
			"Сервис электронной подписи временно недоступен. Вы можете распечатать бумажный бланк документа для живой подписи врача.",
		paperFallbackAvailable: true,
	};
}


// ─── Route Registration ─────────────────────────────────────────────────────

export interface CryptoProNativeRouteDeps {
	readonly isInstalled?: (() => Promise<boolean>) | undefined;
	readonly listCertificates?: (() => Promise<CryptoProCertInfo[]>) | undefined;
	readonly signDetached?:
		| ((
				dataBuffer: Buffer,
				thumbprint: string,
				options?: { requestId?: string | undefined; pin?: string | undefined },
		  ) => Promise<Buffer>)
		| undefined;
}

export async function registerCryptoProNativeRoutes(
	app: FastifyInstance,
	deps?: CryptoProNativeRouteDeps,
) {
	const checkCryptoProInstalled = deps?.isInstalled ?? isCryptoProInstalled;
	const enumerateCertificates = deps?.listCertificates ?? listInstalledCertificates;
	const signDetached = deps?.signDetached ?? signDetachedGost;

	const cryptoReadAuthOptions = {
		allowClinicTokenWithoutStaff: false,
		requireStaffToken: true,
	} as const;

	const cryptoWriteAuthOptions = {
		allowClinicTokenWithoutStaff: false,
		requireStaffToken: true,
	} as const;

	const handleStatus = async (reply: FastifyReply) => {
		const status = await getCryptoProCliStatus();
		return reply.send({
			success: true,
			installed: status.installed,
			signingAvailable: status.signingAvailable,
			paperFallbackAvailable: status.paperFallbackAvailable,
			message: status.message,
			paths: {
				csptest: Boolean(status.paths.csptest),
				cryptcp: Boolean(status.paths.cryptcp),
				certmgr: Boolean(status.paths.certmgr),
			},
		});
	};

	/**
	 * GET /api/cryptopro/native/status
	 * Проверка статуса наличия КриптоПро CSP в операционной системе.
	 */
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/cryptopro/native/status",
		permission: { anyOf: ["clinical.read", "settings.read", "workstation.read"] },
		authOptions: cryptoReadAuthOptions,
		handler: async ({ organizationId, reply }) => {
			if (!organizationId) {
				return reply.status(401).send({
					success: false,
					code: "AUTH_REQUIRED",
					message: "Требуется авторизация организации",
				});
			}
			return handleStatus(reply);
		},
	});

	const handleCertificates = async (
		request: FastifyRequest,
		reply: FastifyReply,
		organizationId: string,
	) => {
		const installed = await checkCryptoProInstalled();
		if (!installed) {
			return reply.status(503).send({
				success: false,
				code: "CSP_NOT_INSTALLED",
				paperFallbackAvailable: true,
				message:
					"КриптоПро CSP не обнаружен в операционной системе. Доступна работа в автономном режиме и печать бумажного бланка для личной подписи врача.",
			});
		}

		try {
			const certs = await enumerateCertificates();
			const tenantContext = await getTenantCryptoContext(request, organizationId);
			const filteredCerts = certs.filter((c) => isCertificateAllowedForTenant(c, tenantContext));

			return reply.send({
				success: true,
				certificates: filteredCerts,
				total: filteredCerts.length,
				paperFallbackAvailable: true,
			});
		} catch (err: unknown) {
			request.log.warn({ err, organizationId }, "[CryptoPro] Ошибка перечисления сертификатов");
			const mapped = mapCryptoErrorToHttpStatus(err);
			return reply.status(mapped.statusCode).send({
				success: false,
				code: mapped.code,
				message: mapped.message,
				paperFallbackAvailable: mapped.paperFallbackAvailable,
			});
		}
	};

	/**
	 * GET /api/cryptopro/native/certificates
	 * Получение списка установленных сертификатов УКЭП с фильтрацией по текущей клинике/врачу.
	 */
	for (const path of ["/api/cryptopro/native/certificates"] as const) {
		defineStreamRoute(app, {
			method: "GET",
			path,
			permission: { anyOf: ["clinical.read", "settings.read", "workstation.read"] },
			authOptions: cryptoReadAuthOptions,
			handler: async ({ organizationId, request, reply }) => {
				if (!organizationId) {
					return reply.status(401).send({
						success: false,
						code: "AUTH_REQUIRED",
						message: "Требуется авторизация организации",
					});
				}
				return handleCertificates(request, reply, organizationId);
			},
		});
	}

	const handleSign = async (
		ctx: Pick<
			StreamRouteContext<undefined, undefined, undefined>,
			"principal" | "runReadTx" | "runWriteTx" | "request" | "reply"
		> & {
			organizationId: string;
		},
	) => {
		const { principal, organizationId, runReadTx, runWriteTx, request, reply } = ctx;
		if (!principal) {
			return reply.status(401).send({
				success: false,
				code: "AUTH_REQUIRED",
				message: "Требуется авторизация сотрудника или клиники",
			});
		}
		const identity: VerifiedPrincipal = principal;
		const requestIdentity = getRequestIdentity(request);
		const rawBody = isPlainRecord(request.body) ? request.body : null;
		const preflightDocumentId =
			rawBody && typeof rawBody.documentId === "string" && isValidUuid(rawBody.documentId.trim())
				? rawBody.documentId.trim()
				: undefined;
		const preflightDocumentKind =
			rawBody && typeof rawBody.documentKind === "string" && rawBody.documentKind.trim().length > 0
				? rawBody.documentKind.trim()
				: undefined;

		const access = evaluateClinicalAccess(identity.role, {
			clinicalRole: identity.clinicalRole ?? null,
			canSignMedicalRecords:
				identity.canSignMedicalRecords ?? requestIdentity.canSignMedicalRecords ?? false,
			isMedicalWorker: identity.isMedicalWorker ?? requestIdentity.isMedicalWorker,
			specialties: identity.specialties ?? requestIdentity.specialties ?? null,
		});

		// RBAC и принадлежность документа проверяются СТРОГО ДО isCryptoProInstalled() и разбора крипто-полей.
		if (preflightDocumentId) {
			const docPreflightRejection = await runReadTx(async (tx) => {
				const doc = await getDocumentById(organizationId, preflightDocumentId, tx);
				if (!doc) {
					return {
						status: 404 as const,
						body: {
							success: false,
							code: "DOCUMENT_NOT_FOUND",
							message: "Документ не найден в этой клинике",
						},
					};
				}
				if (
					clinicalDocKinds.has(doc.kind) &&
					!access.hasClinicalAccess &&
					!isReceptionistAllowedPrimaryDoc(doc.kind, identity.role)
				) {
					return {
						status: 403 as const,
						body: {
							success: false,
							code: "PermissionDenied",
							message: "Подписание клинического документа недоступно для вашей роли",
						},
					};
				}
				const patient = await getPatientByIdFromDb(organizationId, doc.patientId, tx);
				if (patient?.status === "archived" && !access.hasClinicalAccess) {
					return {
						status: 403 as const,
						body: {
							success: false,
							code: "PermissionDenied",
							message: "Отказ в доступе к документам архивированного пациента",
						},
					};
				}
				return null;
			});
			if (docPreflightRejection) {
				return reply.status(docPreflightRejection.status).send(docPreflightRejection.body);
			}
		} else if (
			preflightDocumentKind &&
			clinicalDocKinds.has(preflightDocumentKind) &&
			!access.hasClinicalAccess &&
			!isReceptionistAllowedPrimaryDoc(preflightDocumentKind, identity.role)
		) {
			return reply.status(403).send({
				success: false,
				code: "PermissionDenied",
				message: "Подписание клинического документа недоступно для вашей роли",
			});
		}

		const idempotencyKey = extractIdempotencyKey(request);
		if (idempotencyKey && !isValidUuid(idempotencyKey)) {
			return reply.status(400).send({
				success: false,
				code: "INVALID_IDEMPOTENCY_KEY",
				message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
			});
		}
		if (idempotencyKey) {
			reply.header("Idempotency-Key", idempotencyKey);
		}

		const pluginIdempotencyCtx = request._idempotencyContext;
		const pluginManagedIdempotency = Boolean(pluginIdempotencyCtx);
		let selfPayloadHash: string | null = null;
		let selfMemKey: string | null = null;
		let selfInFlightMarker: { payloadHash: string; createdAt: number } | null = null;
		let selfUseDbIdempotency = false;
		let selfLockAcquired = false;
		let selfCompleted = false;

		if (!pluginManagedIdempotency && idempotencyKey) {
			const payloadHash = computeRequestIdempotencyPayloadHash(request);
			const memKey = buildIdempotencyMemKey(organizationId, idempotencyKey);
			selfPayloadHash = payloadHash;
			selfMemKey = memKey;

			const existingMem = getInMemoryIdempotencyRecord(memKey);
			if (existingMem) {
				if (
					existingMem.action === "in_flight" &&
					Date.now() - existingMem.createdAt > STALE_LOCK_THRESHOLD_MS
				) {
					deleteInMemoryIdempotencyRecord(memKey);
				} else {
					handleCachedRecord(reply, idempotencyKey, payloadHash, existingMem, 1);
					return reply;
				}
			}

			const inFlightCreatedAt = Date.now();
			const marker = { payloadHash, createdAt: inFlightCreatedAt };
			selfInFlightMarker = marker;
			setInMemoryIdempotencyRecord(memKey, {
				idempotencyKey,
				payloadHash,
				responseStatus: 0,
				responseJson: null,
				action: "in_flight",
				createdAt: inFlightCreatedAt,
			});

			let useDb =
				process.env.DENTAL_STATE_PERSISTENCE !== "off" && isValidUuid(organizationId);
			if (useDb) {
				try {
					const lockState = await runWriteTx((tx) =>
						acquireIdempotencyLockInTx({
							tx,
							organizationId,
							idempotencyKey,
							payloadHash,
						}),
					);
					if (lockState.kind === "conflict") {
						deleteInMemoryIdempotencyRecordIfMatch(memKey, marker);
						sendConflict(reply, idempotencyKey, lockState.reason, 1);
						return reply;
					}
					if (lockState.kind === "replay") {
						setInMemoryIdempotencyRecord(memKey, {
							idempotencyKey,
							payloadHash,
							responseStatus: lockState.statusCode,
							responseJson: isPlainRecord(lockState.responseBody)
								? lockState.responseBody
								: null,
							action: "completed",
							createdAt: Date.now(),
						});
						sendReplay(reply, idempotencyKey, lockState.statusCode, lockState.responseBody);
						return reply;
					}
				} catch (lockErr: unknown) {
					deleteInMemoryIdempotencyRecordIfMatch(memKey, marker);
					if (extractPgErrorCode(lockErr) === "23503") {
						request.log.warn(
							{ err: lockErr, organizationId, idempotencyKey },
							"[CryptoPro] Организация отсутствует при записи блокировки идемпотентности; деградация в память",
						);
						useDb = false;
						setInMemoryIdempotencyRecord(memKey, {
							idempotencyKey,
							payloadHash,
							responseStatus: 0,
							responseJson: null,
							action: "in_flight",
							createdAt: inFlightCreatedAt,
						});
					} else {
						request.log.error(
							{ err: lockErr, organizationId, idempotencyKey },
							"[CryptoPro] Ошибка блокировки idempotency_keys перед подписанием",
						);
						return reply.status(503).send({
							success: false,
							code: "IdempotencyStoreUnavailable",
							message:
								"Хранилище идемпотентности временно недоступно. Повторите запрос позже.",
						});
					}
				}
			}

			selfUseDbIdempotency = useDb;
			selfLockAcquired = true;
		}

		try {
			const parsed = signPayloadBodySchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.status(400).send({
					success: false,
					code: "VALIDATION_ERROR",
					message: "Некорректные параметры запроса на подписание",
				});
			}

			const { data, dataEncoding, thumbprint, pin, requestId, documentId, documentKind } = parsed.data;
			const cleanThumbprint = thumbprint.replace(/[\s:-]/g, "").toUpperCase();

			if (!/^[A-F0-9]{40}$/i.test(cleanThumbprint)) {
				return reply.status(400).send({
					success: false,
					code: "INVALID_THUMBPRINT",
					message: "Некорректный отпечаток сертификата: ожидается 40-значный шестнадцатеричный SHA-1 отпечаток",
				});
			}

			const installed = await checkCryptoProInstalled();
			if (!installed) {
				return reply.status(503).send({
					success: false,
					code: "CSP_NOT_INSTALLED",
					paperFallbackAvailable: true,
					message:
						"КриптоПро CSP не обнаружен в операционной системе. Доступна работа в автономном режиме и печать бумажного бланка для личной подписи врача.",
				});
			}

			// Преобразуем входящие данные в байтовый Buffer (при 4xx/5xx selfCompleted=false -> finally снимает in_flight)
			let dataBuffer: Buffer;
			try {
				if (dataEncoding === "base64") {
					dataBuffer = Buffer.from(data, "base64");
				} else if (dataEncoding === "hex") {
					dataBuffer = Buffer.from(data, "hex");
				} else {
					dataBuffer = Buffer.from(data, "utf8");
				}
			} catch (err: unknown) {
				request.log.warn(
					{ err, organizationId, dataEncoding },
					"[CryptoPro] Ошибка декодирования содержимого для подписи",
				);
				return reply.status(400).send({
					success: false,
					code: "PAYLOAD_DECODE_FAILED",
					message: `Не удалось декодировать данные в кодировке ${dataEncoding}`,
				});
			}

			if (dataBuffer.length === 0) {
				return reply.status(400).send({
					success: false,
					code: "EMPTY_PAYLOAD",
					message: "Тело документа для формирования подписи не должно быть пустым",
				});
			}

			try {
				// Проверяем принадлежность сертификата текущему тенанту (защита от IDOR)
				// Внешний вызов CSP выполняется СТРОГО вне PG-транзакции.
				const certs = await enumerateCertificates();
				const cert = certs.find((c) => c.thumbprint.replace(/[\s:-]/g, "").toUpperCase() === cleanThumbprint);

				if (!cert) {
					return reply.status(404).send({
						success: false,
						code: "CERTIFICATE_NOT_FOUND",
						message: "Сертификат с этим отпечатком не найден в хранилище",
					});
				}

				const tenantContext = await getTenantCryptoContext(request, organizationId);
				if (!isCertificateAllowedForTenant(cert, tenantContext)) {
					return reply.status(403).send({
						success: false,
						code: "CERTIFICATE_ACCESS_DENIED",
						message: "Сертификат с этим отпечатком принадлежит другой клинике или врачу",
					});
				}

				if (!cert.hasPrivateKey) {
					return reply.status(400).send({
						success: false,
						code: "CERTIFICATE_PRIVATE_KEY_MISSING",
						message: "У этого сертификата нет закрытого ключа — подписать документ нельзя",
					});
				}

				if (!cert.isValid) {
					return reply.status(400).send({
						success: false,
						code: "CERTIFICATE_EXPIRED_OR_INVALID",
						message: "Срок действия сертификата УКЭП истек или его период действия не подтвержден",
					});
				}

				const signatureBuffer = await signDetached(dataBuffer, cleanThumbprint, { requestId, pin });
				const signatureBase64 = signatureBuffer.toString("base64");
				const signedAt = new Date().toISOString();
				const responseBody = {
					success: true,
					signatureBase64,
					thumbprint: cleanThumbprint,
					documentId: documentId ?? null,
					documentKind: documentKind ?? null,
					algorithm: "GOST R 34.10-2012",
					containerFormat: "CMS_PKCS7_DETACHED_CADES_BES",
					signedAt,
				};
				const shouldFinalizeDbIdempotency = Boolean(
					idempotencyKey &&
						(selfUseDbIdempotency ||
							(pluginManagedIdempotency && pluginIdempotencyCtx?.useDatabase)),
				);

				await runWriteTx(async (tx) => {
					await recordAuditEvent({
						organizationId,
						actorUserId: identity.userId ?? null,
						entityType: documentId ? "generated_document" : "crypto_payload",
						entityId: documentId ?? cleanThumbprint,
						action: "ukep_payload_signed_gost",
						reason: JSON.stringify({
							thumbprint: cleanThumbprint,
							documentKind: documentKind ?? null,
							algorithm: "GOST R 34.10-2012",
							signedAt,
						}),
						tx,
					});
					if (shouldFinalizeDbIdempotency && idempotencyKey) {
						await finalizeIdempotencyInTx({
							tx,
							organizationId,
							idempotencyKey,
							statusCode: 200,
							parsedJson: responseBody,
						});
					}
				});

				if (selfLockAcquired && idempotencyKey && selfMemKey && selfPayloadHash) {
					selfCompleted = true;
					setInMemoryIdempotencyRecord(selfMemKey, {
						idempotencyKey,
						payloadHash: selfPayloadHash,
						responseStatus: 200,
						responseJson: responseBody,
						action: "completed",
						createdAt: Date.now(),
					});
					reply.header("X-Idempotency-Key", idempotencyKey);
					reply.header("Idempotency-Key", idempotencyKey);
				}

				return reply.send(responseBody);
			} catch (err: unknown) {
				request.log.warn({ err, organizationId, documentId }, "[CryptoPro] Ошибка формирования подписи ГОСТ");
				const mapped = mapCryptoErrorToHttpStatus(err);
				return reply.status(mapped.statusCode).send({
					success: false,
					code: mapped.code,
					message: mapped.message,
				});
			}
		} finally {
			if (selfLockAcquired && !selfCompleted && idempotencyKey && selfMemKey && selfInFlightMarker) {
				deleteInMemoryIdempotencyRecordIfMatch(selfMemKey, selfInFlightMarker);
				if (selfUseDbIdempotency) {
					try {
						await evictDatabaseIdempotencyRecord(organizationId, idempotencyKey);
					} catch (evictErr: unknown) {
						request.log.warn(
							{ err: evictErr, organizationId, idempotencyKey },
							"[CryptoPro] Не удалось освободить in-flight блокировку идемпотентности",
						);
					}
				}
			}
		}
	};

	const signPayloadRouteSchema = {
		description:
			"Формирование отсоединенной подписи УКЭП ГОСТ Р 34.10-2012 с проверкой Idempotency-Key и изоляцией organizationId",
		headers: {
			type: "object",
			properties: {
				"idempotency-key": { type: "string" },
				"x-idempotency-key": { type: "string" },
			},
		},
		body: {
			type: "object",
			required: ["data", "thumbprint"],
			additionalProperties: false,
			properties: {
				data: { type: "string", minLength: 1 },
				dataEncoding: { type: "string", enum: ["utf8", "base64", "hex"] },
				thumbprint: { type: "string", minLength: 1 },
				pin: { type: "string" },
				requestId: { type: "string" },
				documentId: {
					type: "string",
					pattern:
						"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
				},
				documentKind: { type: "string" },
			},
		},
	};

	/**
	 * POST /api/cryptopro/native/sign
	 * Формирование отсоединенной электронной подписи (detached CMS / PKCS#7)
	 * по ГОСТ Р 34.10-2012 для CDA R3 XML, выгрузок в ЕГИСЗ РЭМД или меддокументов.
	 * Требует Idempotency-Key и tenant organizationId изоляцию (Мандат 8bo / RFC 9562).
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/cryptopro/native/sign",
		permission: {
			anyOf: [
				"clinical.write",
				"egisz.submit",
				"workstation.write",
				"settings.write",
				"patients.write",
			],
		},
		authOptions: cryptoWriteAuthOptions,
		schema: signPayloadRouteSchema,
		handler: async ({ principal, organizationId, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.status(401).send({
					success: false,
					code: "AUTH_REQUIRED",
					message: "Требуется авторизация организации",
				});
			}
			return handleSign({
				principal,
				organizationId,
				runReadTx,
				runWriteTx,
				request,
				reply,
			});
		},
	});
}
