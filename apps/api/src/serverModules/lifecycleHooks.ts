import path from "node:path";
import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { compareSemver, isValidUuid, isZodErrorLike, sanitizeZodIssuesToFieldErrors } from "@dental/shared";
import { getApiAppVersion } from "../lib/appVersion.js";

declare module "fastify" {
	interface FastifyReply {
		_sendInitiated?: boolean;
	}
	interface FastifyRequest {
		tenantId?: string;
		allowedEmbedOrigins?: readonly string[] | undefined;
	}
}
import {
	startMigrationWorker,
	stopMigrationWorker,
} from "../migration/worker.js";
import { stopPinRateLimiterCleanup } from "../routes/auth/loginModules/loginRateLimiter.js";
import { hydrateRevokedPortalTokensFromDb } from "../routes/portal/portalAuthStore.js";
import { startDenteTelegramOutboxDueWorker } from "../routes/telegram.js";
import { getRequestIdentity } from "../security/identity.js";
import { namedDevelopmentModeActive } from "../security/bypass.js";
import { stopBackupDaemon } from "../services/backupWorker.js";
import { stopBiAnalyticsWorker } from "../services/biAnalyticsWorker.js";
import { stopCloudRelayClient } from "../services/cloudRelayClient.js";
import { startCommunicationDispatchWorker } from "../services/communications/dispatchWorker.js";
import { defaultDaemonScheduler } from "../services/daemons/index.js";
import { dicomCStoreScpServer, vatechDirectBridgeService } from "../services/dicom/index.js";
import {
	startEgiszQueueWorker,
	stopEgiszQueueWorker,
} from "../services/egisz/EgiszQueueWorker.js";
import { dicomCrawlerDaemon } from "../services/dicom/DicomCrawlerDaemon.js";
import { resetLanMeshAutoJoinServiceForTest } from "../services/lanMeshAutoJoinService.js";
import { resetLanMeshServiceForTest } from "../services/lanMeshService.js";
import { stopCommunicationDispatchWorker } from "../services/communications/dispatchWorker.js";
import { defaultSanpinDaemonScheduler } from "../services/daemons/sanpinDaemon/daemonScheduler.js";
import { FiscalHealthChecker } from "../services/fiscalResilience/index.js";
import { FiscalQueueRetryWorker } from "../services/hardware/queueModules/fiscalQueueWorker.js";
import { telegramMultiTenantSupervisor } from "../services/telegram/TelegramMultiTenantSupervisor.js";
import { wsBroker } from "../services/websocketBroker.js";
import {
	initializeModelManifestSync,
	stopModelManifestAutoSync,
} from "../ai/modelManifestSyncService.js";
import { repairMojibakeText } from "../text/repairMojibake.js";
import { safeJsonStringify } from "../core/safeJson.js";
import { registerLanTlsCloseHook } from "./lanTlsListener.js";
import {
	resolveDenteProcessRole,
	shouldRunBackgroundWorkersForRole,
	shouldStartDaemonScheduler,
} from "../lib/backgroundTaskGovernor.js";
import type { CreateDenteApiAppOptions } from "./types.js";

export const apiTechnicalErrorPattern =
	/\b(TypeError|SyntaxError|ReferenceError|DOMException|Failed to fetch|NetworkError|ENOENT|EACCES|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|ERR_[A-Z0-9_]+|SQLSTATE|pg_catalog|drizzle|constraint|violates|foreign key|duplicate key|unique constraint|syntax error at|deadlock detected|idempotency_keys|sync_tombstones|stack|undefined|null|NaN|DENTAL_[A-Z0-9_]+|DENTE_[A-Z0-9_]+)\b|Failed query:|нарушает ограничение|внешнего ключа|ограничение уникальности|повторяющееся значение ключа|синтаксис ввода для типа|отношение "[^"]*" не существует|столбец "[^"]*" не существует|взаимоблокировка|текущая транзакция прервана|[A-Za-z]:\\|\\\\[^\\]+\\|\/(Users|home|var|tmp)\//i;

const serverSqlKeywordPattern =
	/\b(?:SELECT\s+[\s\S]*?\s+FROM|INSERT\s+INTO|UPDATE\s+"?\w+"?\s+SET|DELETE\s+FROM|ALTER\s+TABLE|DROP\s+TABLE|TRUNCATE\s+TABLE)\b/i;

export const publicValidationErrorMessage =
	"Форма отправлена с неверными или неполными полями.";

export function isEmbedFrameRoutePath(rawUrl: string): boolean {
	if (!rawUrl || typeof rawUrl !== "string") return false;
	const rawPath = rawUrl.split(/[?#]/, 1)[0] ?? "";
	if (!rawPath || rawPath.includes("\\") || /%2e%2e/i.test(rawPath) || rawPath.includes("..")) {
		return false;
	}
	return rawPath === "/embed" || rawPath.startsWith("/embed/");
}

export function normalizeAllowedFrameAncestorOrigins(
	origins: readonly string[] | undefined,
): string[] {
	if (!origins || origins.length === 0) return [];
	const allowLocalHttp = namedDevelopmentModeActive();
	const normalized = new Set<string>();
	for (const rawItem of origins) {
		const candidate = rawItem.trim();
		if (
			!candidate ||
			candidate === "*" ||
			candidate.includes(";") ||
			/[\s\r\n'"`]/.test(candidate)
		) {
			continue;
		}
		if (typeof URL.canParse !== "function" || !URL.canParse(candidate)) {
			continue;
		}
		const parsed = new URL(candidate);
		const isHttps = parsed.protocol === "https:";
		const isDevLoopback =
			allowLocalHttp &&
			parsed.protocol === "http:" &&
			(parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
		if (!isHttps && !isDevLoopback) continue;
		if (parsed.hostname.includes("*")) continue;
		normalized.add(parsed.origin);
	}
	return Array.from(normalized);
}

export function resolveFrameSecurityHeaders(params: {
	readonly url: string;
	readonly contentType: string;
	readonly allowedEmbedOrigins?: readonly string[] | undefined;
}): {
	readonly xFrameOptions: "DENY" | null;
	readonly contentSecurityPolicy: string;
} {
	const safeEmbedOrigins = isEmbedFrameRoutePath(params.url)
		? normalizeAllowedFrameAncestorOrigins(params.allowedEmbedOrigins)
		: [];
	const frameAncestors =
		safeEmbedOrigins.length > 0
			? `'self' ${safeEmbedOrigins.join(" ")}`
			: "'none'";
	const contentSecurityPolicy = params.contentType.includes("text/html")
		? `default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors ${frameAncestors}; base-uri 'none'; form-action 'none'`
		: `default-src 'none'; frame-ancestors ${frameAncestors}`;
	return {
		xFrameOptions: safeEmbedOrigins.length > 0 ? null : "DENY",
		contentSecurityPolicy,
	};
}

function readConfiguredEnvEmbedOrigins(): string[] {
	const raw = process.env.DENTE_EMBED_ALLOWED_ORIGINS?.trim();
	if (!raw) return [];
	return raw
		.split(",")
		.map((entry) => entry.trim())
		.filter(Boolean);
}

export function isZodValidationError(error: unknown): boolean {
	if (error instanceof ZodError) return true;
	return isZodErrorLike(error);
}

export function apiErrorStatusCode(error: unknown): number {
	if (!error || typeof error !== "object") return 500;
	const statusCode = Reflect.get(error, "statusCode") ?? Reflect.get(error, "status");
	if (
		typeof statusCode === "number" &&
		Number.isInteger(statusCode) &&
		statusCode >= 400 &&
		statusCode < 600
	)
		return statusCode;
	return 500;
}

export function fallbackApiErrorMessage(statusCode: number): string {
	if (statusCode === 401) return "Нужна авторизация для этой операции.";
	if (statusCode === 403) return "Недостаточно прав для этой операции.";
	if (statusCode === 404) return "Запрошенная запись не найдена.";
	if (statusCode >= 500)
		return "Сервер не выполнил действие. Повторите позже или обратитесь к администратору клиники.";
	return "Запрос не выполнен. Проверьте данные и повторите действие.";
}

export function publicApiErrorMessage(error: unknown, statusCode: number): string {
	if (extractPgErrorCode(error) !== null) {
		return fallbackApiErrorMessage(statusCode);
	}
	const rawField = error && typeof error === "object" ? Reflect.get(error, "message") : undefined;
	const rawMessage = typeof rawField === "string" ? rawField : "";
	const repairedMessage = repairMojibakeText(rawMessage).trim();
	if (
		repairedMessage &&
		repairedMessage.length <= 600 &&
		/[А-Яа-яЁё]/.test(repairedMessage) &&
		!apiTechnicalErrorPattern.test(repairedMessage) &&
		!(statusCode >= 500 && serverSqlKeywordPattern.test(repairedMessage))
	) {
		return repairedMessage;
	}
	return fallbackApiErrorMessage(statusCode);
}

/**
 * Регистрация хуков жизненного цикла Fastify (onRequest, onRoute, setErrorHandler, onSend).
 */
export function registerLifecycleHooks(app: FastifyInstance): void {
	registerLanTlsCloseHook(app);
	app.setReplySerializer((payload) => {
		if (typeof payload === "string") return payload;
		return safeJsonStringify(payload);
	});

	app.addHook("onRequest", async (request, reply) => {
		const originalSend = reply.send;
		reply._sendInitiated = false;
		reply.send = function (payload?: unknown) {
			reply._sendInitiated = true;
			return originalSend.call(this, payload);
		};

		reply.header("X-Content-Type-Options", "nosniff");
		if (!isEmbedFrameRoutePath(request.url)) {
			reply.header("X-Frame-Options", "DENY");
		}
		reply.header("X-XSS-Protection", "0"); // Устаревший фильтр сам был источником уязвимостей; актуальная защита — CSP.
		reply.header(
			"Strict-Transport-Security",
			"max-age=31536000; includeSubDomains",
		);
		// Один раз разбираем токены запроса и кладём результат в request.user,
		// чтобы маршруты не парсили заголовки самостоятельно и не расходились в логике.
		getRequestIdentity(request);
		const rawClientVersion = request.headers["x-dente-client-version"];
		if (typeof rawClientVersion === "string" && rawClientVersion.trim().length > 0) {
			const clientVersion = rawClientVersion.trim().slice(0, 64);
			const serverVersion = getApiAppVersion();
			const minSupportedClientVersion =
				process.env.DENTE_MIN_SUPPORTED_CLIENT_VERSION?.trim() || serverVersion;
			reply.header("X-Dente-Server-Version", serverVersion);
			reply.header("X-Dente-Min-Client-Version", minSupportedClientVersion);
			if (compareSemver(clientVersion, minSupportedClientVersion) < 0) {
				reply.header("X-Dente-Client-Update-Recommended", "1");
				request.log.info(
					{ clientVersion, minSupportedClientVersion, url: request.url },
					"Client version is older than minSupportedClientVersion",
				);
			}
		}
		// Кешируем organizationId текущего запроса для удобного доступа в маршрутах
		// через withTenantCtx (apps/api/src/db/rls.ts). Не делаем здесь вызова базы —
		// withTenantCtx открывает транзакцию самостоятельно, чтобы set_config и
		// последующий запрос попали на одно и то же pg-соединение из пула.
		const _req = request;
		const _identity = _req.user;
		if (_identity?.organizationId) {
			_req.tenantId = _identity.organizationId;
		}
	});

	// Все маршруты в apps/api/src/routes/** переведены на типизированные фабрики
	// routeFactories.ts (READ ONLY / READ WRITE / Stream / Public / Webhook); глобальный onRoute отключён.

	app.setErrorHandler((error, request, reply) => {
		if (reply.sent) {
			request.log.error(
				{ err: error, url: request.url, method: request.method },
				"Ошибка после отправки ответа клиенту",
			);
			return;
		}

		request.log.error(
			{ err: error, url: request.url, method: request.method },
			"Необработанная ошибка запроса",
		);
		if (isZodValidationError(error)) {
			const { fieldErrors, issues } = sanitizeZodIssuesToFieldErrors(error);
			reply.status(400).send({
				error: "ValidationError",
				message: publicValidationErrorMessage,
				fieldErrors,
				issues,
			});
			return;
		}

		const statusCode = apiErrorStatusCode(error);
		const pgCode = extractPgErrorCode(error);
		if (pgCode === "57014") {
			reply.status(504).send({
				ok: false,
				error: "QUERY_TIMEOUT",
				message:
					"Превышено время ожидания запроса к базе данных. Попробуйте уточнить фильтр или повторить позже.",
			});
			return;
		}
		const errorCode = error && typeof error === "object" ? Reflect.get(error, "code") : undefined;
		const periodMonth = error && typeof error === "object" ? Reflect.get(error, "periodMonth") : undefined;
		if (errorCode === "AccountingPeriodClosed") {
			reply.status(409).send({
				error: "AccountingPeriodClosed",
				...(typeof periodMonth === "string"
					? { periodMonth }
					: {}),
				message: publicApiErrorMessage(error, 409),
			});
			return;
		}
		reply.status(statusCode).send({
			error: statusCode >= 500 ? "ServerError" : "RequestError",
			message: publicApiErrorMessage(error, statusCode),
		});
	});

	app.addHook("onSend", async (request, reply, payload) => {
		const contentType = String(reply.getHeader("content-type") ?? "");
		const allowedEmbedOrigins = isEmbedFrameRoutePath(request.url)
			? (request.allowedEmbedOrigins ?? readConfiguredEnvEmbedOrigins())
			: undefined;
		const frameHeaders = resolveFrameSecurityHeaders({
			url: request.url,
			contentType,
			allowedEmbedOrigins,
		});
		if (!reply.hasHeader("cache-control") && !reply.hasHeader("Cache-Control")) {
			reply.header("Cache-Control", "no-store");
		}
		reply.header("X-Content-Type-Options", "nosniff");
		if (frameHeaders.xFrameOptions === "DENY") {
			reply.header("X-Frame-Options", "DENY");
		} else {
			reply.removeHeader("X-Frame-Options");
		}
		reply.header("Referrer-Policy", "no-referrer");
		reply.header(
			"Permissions-Policy",
			"camera=(), microphone=(), geolocation=()",
		);
		reply.header("Content-Security-Policy", frameHeaders.contentSecurityPolicy);
		return payload;
	});
}

function extractPgErrorCode(error: unknown): string | null {
	let current: unknown = error;
	for (let depth = 0; depth < 6; depth += 1) {
		if (typeof current !== "object" || current === null) return null;
		const code = Reflect.get(current, "code");
		if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) {
			return code;
		}
		current = Reflect.get(current, "cause");
	}
	return null;
}

export type DicomCrawlerAutostartConfig =
	| { readonly kind: "disabled" }
	| { readonly kind: "invalid"; readonly reason: string }
	| {
			readonly kind: "enabled";
			readonly watchPaths: string[];
			readonly defaultOrganizationId: string;
	  };

function isSafeEnvWatchPath(rawPath: string): boolean {
	if (!rawPath || rawPath.includes("\0")) return false;
	const trimmed = rawPath.trim();
	if (!trimmed) return false;
	if (trimmed.startsWith("\\\\") || trimmed.startsWith("//")) return false;
	const segments = trimmed.split(/[\\/]+/);
	if (segments.includes("..")) return false;
	return true;
}

export function resolveDicomCrawlerAutostartConfig(
	env: NodeJS.ProcessEnv = process.env,
): DicomCrawlerAutostartConfig {
	const rawWatchPaths = env.DENTE_DICOM_WATCH_PATHS?.trim() ?? "";
	const rawDefaultOrgId = env.DENTE_DICOM_DEFAULT_ORG_ID?.trim() ?? "";
	if (!rawWatchPaths && !rawDefaultOrgId) {
		return { kind: "disabled" };
	}
	if (!rawWatchPaths || !rawDefaultOrgId) {
		return {
			kind: "invalid",
			reason: "Требуются обе переменные окружения: DENTE_DICOM_WATCH_PATHS и DENTE_DICOM_DEFAULT_ORG_ID.",
		};
	}
	if (!isValidUuid(rawDefaultOrgId)) {
		return {
			kind: "invalid",
			reason: "DENTE_DICOM_DEFAULT_ORG_ID должен быть валидным UUID.",
		};
	}
	const rawItems = rawWatchPaths
		.split(/[;|]/)
		.map((item) => item.trim())
		.filter(Boolean);
	if (rawItems.length === 0) {
		return {
			kind: "invalid",
			reason: "DENTE_DICOM_WATCH_PATHS не содержит ни одного пути.",
		};
	}
	for (const item of rawItems) {
		if (!isSafeEnvWatchPath(item)) {
			return {
				kind: "invalid",
				reason: `Небезопасный путь в DENTE_DICOM_WATCH_PATHS: ${item}`,
			};
		}
	}
	return {
		kind: "enabled",
		watchPaths: Array.from(new Set(rawItems.map((item) => path.resolve(item)))),
		defaultOrganizationId: rawDefaultOrgId,
	};
}

/**
 * Запуск и остановка фоновых очередей, воркеров и шедулеров (Telegram, Communications, EGISZ, Migration, Daemons).
 */
export async function setupBackgroundWorkers(
	app: FastifyInstance,
	options: CreateDenteApiAppOptions = {},
): Promise<void> {
	const processRole = resolveDenteProcessRole();
	const allowBackgroundWorkers = shouldRunBackgroundWorkersForRole(processRole);

	if (!allowBackgroundWorkers) {
		app.log.info(
			{ processRole },
			"[ProcessGovernor] DENTE_PROCESS_ROLE=api: background workers and daemon pollers disabled on HTTP pod",
		);
	}

	if (allowBackgroundWorkers && options.startTelegramWorker !== false) {
		const telegramOutboxDueWorker = startDenteTelegramOutboxDueWorker({
			logger: app.log,
		});
		if (telegramOutboxDueWorker.enabled) {
			app.addHook("onClose", async () => {
				telegramOutboxDueWorker.stop();
			});
		}
	}

	// Разбор очереди исходящих сообщений. Включается DENTE_COMMUNICATION_WORKER_ENABLED=1.
	if (allowBackgroundWorkers && options.startCommunicationWorker !== false) {
		const communicationWorker = startCommunicationDispatchWorker({
			logger: app.log,
		});
		if (communicationWorker.enabled) {
			app.addHook("onClose", async () => {
				communicationWorker.stop();
			});
		}
	}

	// Фоновое выполнение переноса чужой базы.
	if (allowBackgroundWorkers && options.startMigrationWorker !== false) {
		await startMigrationWorker();
		app.addHook("onClose", async () => {
			stopMigrationWorker();
		});
	}

	if (
		shouldStartDaemonScheduler({
			phase: "app_init",
			processRole,
			optionValue: options.startDaemonScheduler,
		})
	) {
		defaultDaemonScheduler.start({ logger: app.log });
		app.addHook("onClose", async () => {
			defaultDaemonScheduler.stop();
		});
	}

	if (allowBackgroundWorkers && process.env.DENTE_DICOM_SCP_AUTOSTART === "1") {
		const rawPort = Number.parseInt(process.env.DENTE_DICOM_SCP_PORT ?? "", 10);
		const scpPort = Number.isInteger(rawPort) && rawPort >= 0 ? rawPort : undefined;
		dicomCStoreScpServer.start(scpPort).catch((err) => {
			app.log.warn({ err }, "DICOM C-STORE SCP auto-start failed");
		});
	}

	if (allowBackgroundWorkers) {
		app.addHook("onReady", async () => {
			const autostartConfig = resolveDicomCrawlerAutostartConfig(process.env);
			if (autostartConfig.kind === "disabled") return;
			if (autostartConfig.kind === "invalid") {
				app.log.warn(
					{ reason: autostartConfig.reason },
					"DICOM crawler daemon auto-start skipped due to invalid environment config",
				);
				return;
			}
			dicomCrawlerDaemon.updateConfig({
				watchPaths: autostartConfig.watchPaths,
				hotFolders: autostartConfig.watchPaths,
				defaultOrganizationId: autostartConfig.defaultOrganizationId,
			});
			dicomCrawlerDaemon.start(autostartConfig.defaultOrganizationId);
			app.log.info(
				{
					organizationId: autostartConfig.defaultOrganizationId,
					watchPathsCount: autostartConfig.watchPaths.length,
				},
				"DICOM crawler daemon auto-started from environment",
			);
		});
	}

	// Фоновая асинхронная очередь отправки подписанных СЭМД в РЭМД ЕГИСЗ Минздрава РФ.
	if (allowBackgroundWorkers && options.startEgiszWorker !== false) {
		const egiszWorker = startEgiszQueueWorker({
			logger: app.log,
		});
		if (egiszWorker.enabled) {
			app.addHook("onClose", async () => {
				stopEgiszQueueWorker();
			});
		}
	}

	app.addHook("onClose", async () => {
		if (dicomCStoreScpServer.isRunning()) {
			await dicomCStoreScpServer.stop();
		}
		await vatechDirectBridgeService.stop();
		dicomCrawlerDaemon.stop();
		defaultDaemonScheduler.stop();
		// Defensive cleanup only: nightly 21:30 SanPiN audit runs inside `defaultDaemonScheduler`
		// (`daemonJobRegistry.ts` job `sanpin_inventory_2130`), not via this standalone singleton.
		defaultSanpinDaemonScheduler.stop();
		stopMigrationWorker();
		stopBackupDaemon();
		stopPinRateLimiterCleanup();
		// Defensive per-org cleanup: workers start dynamically per organizationId (verified in shutdown tests).
		FiscalHealthChecker.stopBackgroundWorker();
		FiscalQueueRetryWorker.stopAutoRetryLoop();
		await telegramMultiTenantSupervisor.shutdown();
		// Stops opt-in on-prem edge relay agent (started in `startDenteApiServer` when CLOUD_RELAY_ENABLED & ws(s):// URL).
		stopCloudRelayClient();
		stopCommunicationDispatchWorker();
		// Defensive cleanup for opt-in BI snapshot worker (started when DENTE_BI_ANALYTICS_WORKER_ENABLED=1).
		stopBiAnalyticsWorker();
		stopModelManifestAutoSync();
		wsBroker.stopHeartbeat();
		await wsBroker.stopPgBridge();
		resetLanMeshServiceForTest();
		resetLanMeshAutoJoinServiceForTest();
	});

	// Гидратация отозванных токенов портала пациента из PostgreSQL при старте сервера
	await hydrateRevokedPortalTokensFromDb().catch((err) => {
		app.log.warn({ err }, "Failed to hydrate revoked portal tokens at startup");
	});

	// Прогрев регламентных справочников (804н, фармакология, МКБ-10, 043/у)
	// Мгновенный локальный снапшот: 0 мс задержки, гарантированная работа в офлайне (Мандат 8n / 8k)
	const { warmupStatutoryCatalogs } = await import(
		"../services/catalogs/warmupStatutoryCatalogs.js"
	);
	warmupStatutoryCatalogs({ logger: app.log });

	await initializeModelManifestSync({
		autoStart: allowBackgroundWorkers,
	}).catch((err) => {
		app.log.warn({ err }, "Failed to initialize ModelManifestV2 auto-sync");
	});
}
