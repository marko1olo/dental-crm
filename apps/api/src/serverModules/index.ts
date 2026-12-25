import Fastify, { type FastifyInstance } from "fastify";
import {
	attachApiContainerToFastify,
	createApiContainer,
	createDenteApiContainer,
	getApiContainerForFastify,
	isDenteApiContainer,
} from "../di/index.js";
import type { CreateApiContainerOverrides, DenteApiContainer } from "../di/index.js";
import { loadAdditionalServerEnv } from "../env/loadServerEnv.js";
import {
	applyHddPerformanceDefaults,
	getHddFastifyLoggerConfig,
	stopHddLogger,
} from "../lib/hddPerformanceConfig.js";
import { isTrustProxyEnabled } from "../lib/trustProxy.js";
import { stopModelManifestAutoSync } from "../ai/modelManifestSyncService.js";
import { stopMigrationWorker } from "../migration/worker.js";
import { stopPinRateLimiterCleanup } from "../routes/auth/loginModules/loginRateLimiter.js";
import { defaultDaemonScheduler } from "../services/daemons/index.js";
import {
	assertRuntimeTaskQueuesAndHandlersReady,
	CANONICAL_DEDICATED_WORKER_QUEUES,
	CANONICAL_MAIN_WORKER_QUEUES,
	registerAllRuntimeTaskHandlers,
} from "../services/tasks/runtimeQueueRegistry.js";
import {
	startLanDiscoveryService,
	stopLanDiscoveryService,
} from "../services/lanDiscoveryService.js";
import { startBackupDaemon, stopBackupDaemon } from "../services/backupWorker.js";
import {
	TaskQueueService,
	type WorkerHandle,
} from "../services/TaskQueueService.js";
import { dicomCrawlerDaemon } from "../services/dicom/DicomCrawlerDaemon.js";
import {
	loadCloudRelayConfigFromEnv,
	startCloudRelayClient,
	stopCloudRelayClient,
} from "../services/cloudRelayClient.js";
import {
	startBiAnalyticsWorker,
	stopBiAnalyticsWorker,
} from "../services/biAnalyticsWorker.js";
import { getLanMeshService, resetLanMeshServiceForTest } from "../services/lanMeshService.js";
import { resetLanMeshAutoJoinServiceForTest } from "../services/lanMeshAutoJoinService.js";
import { startPoolWatchdog, stopPoolWatchdog } from "../db/poolWatchdog.js";
import {
	resolveDenteProcessRole,
	shouldRunBackgroundWorkersForRole,
	shouldStartDaemonScheduler,
	shouldStartLanDiscoveryService,
} from "../lib/backgroundTaskGovernor.js";
import { wsBroker } from "../services/websocketBroker.js";
import { defaultSanpinDaemonScheduler } from "../services/daemons/sanpinDaemon/daemonScheduler.js";
import { FiscalHealthChecker } from "../services/fiscalResilience/index.js";
import { FiscalQueueRetryWorker } from "../services/hardware/queueModules/fiscalQueueWorker.js";
import { telegramMultiTenantSupervisor } from "../services/telegram/TelegramMultiTenantSupervisor.js";
import {
	assertSecurityConfiguration,
	registerCorsAndSecurity,
	setupProxyAndTunnels,
} from "./corsAndSecurity.js";
import { registerCorePlugins } from "./pluginRegistrar.js";
import {
	registerLifecycleHooks,
	setupBackgroundWorkers,
} from "./lifecycleHooks.js";
import { registerAllRoutes } from "./routeRegistrar.js";
import { apiLogger, bindServerLogger, safeLogError } from "../observability/index.js";
import {
	resolveLanTlsServerConfig,
	startLanTlsServer,
	type LanTlsServerHandle,
} from "./lanTlsListener.js";
import type { CreateDenteApiAppOptions } from "./types.js";

loadAdditionalServerEnv();
applyHddPerformanceDefaults();
assertSecurityConfiguration();

export interface GracefulShutdownStep {
	readonly name: string;
	readonly critical?: boolean | undefined;
	readonly run: () => void | Promise<void>;
}

export interface ExecuteGracefulShutdownParams {
	readonly signal: string;
	readonly logger: {
		info: (...args: unknown[]) => void;
		warn: (...args: unknown[]) => void;
		error: (...args: unknown[]) => void;
	};
	readonly steps: readonly GracefulShutdownStep[];
	readonly onComplete?: ((exitCode: number) => void) | undefined;
}

/**
 * Изолированный пошаговый graceful shutdown (W68 / 8br):
 * падение одного фонового демона НИКОГДА не блокирует закрытие WS-клиентов, Fastify и PG Pool.
 */
export async function executeGracefulShutdown(
	params: ExecuteGracefulShutdownParams,
): Promise<number> {
	params.logger.info(
		`[Shutdown] Received ${params.signal}, executing ${params.steps.length} shutdown step(s)...`,
	);
	let hadCriticalFailure = false;
	for (const step of params.steps) {
		try {
			await step.run();
		} catch (err: unknown) {
			if (step.critical) {
				hadCriticalFailure = true;
				params.logger.error(
					{ err: safeLogError(err), step: step.name },
					`[Shutdown] Critical step "${step.name}" failed`,
				);
			} else {
				params.logger.warn(
					{ err: safeLogError(err), step: step.name },
					`[Shutdown] Non-critical step "${step.name}" failed; continuing shutdown`,
				);
			}
		}
	}
	const exitCode = hadCriticalFailure ? 1 : 0;
	if (exitCode === 0) {
		params.logger.info("[Shutdown] Dente API server closed cleanly.");
	}
	params.onComplete?.(exitCode);
	return exitCode;
}

export const DENTE_FASTIFY_MAX_PARAM_LENGTH = 1024;

/**
 * Фабрика Fastify приложения Dente API с полной регистрацией безопасности, плагинов, хуков и маршрутов.
 */
export async function createDenteApiApp(
	options: CreateDenteApiAppOptions = {},
): Promise<FastifyInstance> {
	const app = Fastify({
		logger: getHddFastifyLoggerConfig(),
		// За обратным прокси (nginx) реальный IP приходит в X-Forwarded-For.
		// Без trustProxy rate-limit видит один и тот же адрес контейнера у всех
		// клиентов. Включается явно, чтобы напрямую доступный API не доверял
		// подделанному заголовку.
		trustProxy: isTrustProxyEnabled(process.env, apiLogger),
		// Защита V8 Heap от OOM: глобальный лимит JSON/raw тела 2 MiB; тяжёлые маршруты (DICOM/импорт/сканы) задают свой route-level bodyLimit.
		bodyLimit: Number(process.env.API_BODY_LIMIT_BYTES ?? 2 * 1024 * 1024),
		// Дефолт Fastify = 100 символов; подписанные HMAC-токены (например, гостевой портал ЗТЛ = 236+ симв.)
		// иначе срезаются роутером ещё до обработчика с 404.
		routerOptions: {
			maxParamLength: DENTE_FASTIFY_MAX_PARAM_LENGTH,
		},
	});

	const container: DenteApiContainer = isDenteApiContainer(options.container)
		? options.container
		: createApiContainer({
				...options.container,
				logger: options.container?.logger ?? app.log,
			});
	attachApiContainerToFastify(app, container);

	bindServerLogger(app.log);
	app.addHook("onClose", async () => {
		await container.dispose();
		bindServerLogger(null);
	});

	await registerCorsAndSecurity(app);
	await registerCorePlugins(app);
	registerLifecycleHooks(app);
	await registerAllRoutes(app, container);
	await setupBackgroundWorkers(app, options);

	return app;
}

/**
 * Основная точка входа запуска HTTP-сервера API, фоновых демонов и обработчиков сигналов завершения.
 */
export async function startDenteApiServer(
	options: CreateDenteApiAppOptions = {},
): Promise<void> {
	await setupProxyAndTunnels().catch((err) => {
		process.stderr.write(
			`[Proxy Boot] Failed to run proxy/tunnel diagnostics: ${err}\n`,
		);
	});
	startPoolWatchdog();
	const app = await createDenteApiApp({
		...options,
		// Defer start to post-listen `server_listen` phase via `shouldStartDaemonScheduler`.
		startDaemonScheduler: false,
	});

	const emergencyDrainTimeoutMs = 2_000;
	const emergencyDrainAndExit = async () => {
		const guardTimer = setTimeout(() => {
			stopHddLogger();
			process.exit(1);
		}, emergencyDrainTimeoutMs);
		guardTimer.unref();
		try {
			wsBroker.clear();
			await wsBroker.stopPgBridge();
			stopPoolWatchdog();
			stopPinRateLimiterCleanup();
			stopMigrationWorker();
			stopModelManifestAutoSync();
			const { endPool } = await import("../db/client.js");
			await endPool();
		} catch (err: unknown) {
			apiLogger.warn(
				{ err: safeLogError(err) },
				"Ignoring DB pool close error during emergency shutdown",
			);
		} finally {
			clearTimeout(guardTimer);
			stopHddLogger();
			process.exit(1);
		}
	};

	process.on("uncaughtException", (err) => {
		app.log.fatal(err, "Uncaught Exception detected. Shutting down...");
		void emergencyDrainAndExit();
	});
	process.on("unhandledRejection", (reason, promise) => {
		const reasonCodeRaw =
			typeof reason === "object" && reason !== null && "code" in reason
				? Reflect.get(reason, "code")
				: undefined;
		const reasonMsgRaw =
			typeof reason === "object" && reason !== null && "message" in reason
				? Reflect.get(reason, "message")
				: undefined;
		const reasonCode = typeof reasonCodeRaw === "string" ? reasonCodeRaw : undefined;
		const reasonMsg =
			typeof reasonMsgRaw === "string" ? reasonMsgRaw : String(reason ?? "");
		if (
			reasonCode === "ERR_HTTP_HEADERS_SENT" ||
			reasonMsg.includes("Cannot set headers after they are sent")
		) {
			app.log.error(
				{ reason, promise },
				"ERR_HTTP_HEADERS_SENT caught in unhandledRejection; suppressing crash to keep server live",
			);
			return;
		}
		app.log.fatal(
			{ reason, promise },
			"Unhandled Rejection detected. Shutting down...",
		);
		void emergencyDrainAndExit();
	});

	const host = process.env.API_HOST ?? "0.0.0.0";
	const port = Number(process.env.API_PORT ?? 4100);
	const lanTlsConfig = resolveLanTlsServerConfig({
		primaryHost: host,
		primaryPort: port,
	});

	let lanTlsHandle: LanTlsServerHandle | null = null;
	try {
		if (lanTlsConfig.enabled && lanTlsConfig.primaryPortIsTls) {
			await app.ready();
			lanTlsHandle = await startLanTlsServer(app, lanTlsConfig);
			app.log.info(
				{ host: lanTlsConfig.host, port: lanTlsHandle.port },
				`[Server] LAN HTTPS/WSS listener active on https://${lanTlsConfig.host}:${lanTlsHandle.port}`,
			);
		} else {
			await app.listen({ host, port });
			if (lanTlsConfig.enabled) {
				lanTlsHandle = await startLanTlsServer(app, lanTlsConfig);
				app.log.info(
					{ host: lanTlsConfig.host, port: lanTlsHandle.port },
					`[Server] Companion LAN HTTPS/WSS listener active on https://${lanTlsConfig.host}:${lanTlsHandle.port}`,
				);
			} else if (lanTlsConfig.missingConfigReason) {
				app.log.warn(
					{ reason: lanTlsConfig.missingConfigReason },
					"[Server] LAN HTTPS listener skipped (TLS cert/key paths not configured)",
				);
			}
		}

		let taskQueueWorker: WorkerHandle | null = null;
		let telephonySttWorker: WorkerHandle | null = null;
		let isShuttingDown = false;
		let shutdownPromise: Promise<void> | null = null;

		const gracefulShutdown = async (signal: string) => {
			if (isShuttingDown && shutdownPromise) {
				return shutdownPromise;
			}
			isShuttingDown = true;
			shutdownPromise = (async () => {
				const forceKillTimeout = setTimeout(() => {
					app.log.error(
						`[Shutdown] Force killing process after 10s timeout. Pending connections or workers hung.`,
					);
					stopHddLogger();
					process.exit(1);
				}, 10000);
				forceKillTimeout.unref();
				const exitCode = await executeGracefulShutdown({
					signal,
					logger: app.log,
					steps: [
						{
							name: "lanTlsListener",
							run: async () => {
								if (lanTlsHandle) {
									await lanTlsHandle.close();
									lanTlsHandle = null;
								}
							},
						},
						{
							name: "wsBroker",
							run: async () => {
								wsBroker.clear();
								await wsBroker.stopPgBridge();
							},
						},
						{
							name: "fastifyApp",
							critical: true,
							run: () => app.close(),
						},
						{
							name: "telephonySttWorker",
							run: async () => {
								if (telephonySttWorker) {
									await telephonySttWorker.stop();
									telephonySttWorker = null;
								}
							},
						},
						{
							name: "taskQueueWorker",
							run: async () => {
								if (taskQueueWorker) {
									await taskQueueWorker.stop();
									taskQueueWorker = null;
								}
							},
						},
						{ name: "backupDaemon", run: () => stopBackupDaemon() },
						{ name: "lanDiscovery", run: () => stopLanDiscoveryService() },
						{ name: "daemonScheduler", run: () => defaultDaemonScheduler.stop() },
						// Defensive cleanup only: scheduled SanPiN audit lives in `defaultDaemonScheduler`.
						{ name: "sanpinDaemonScheduler", run: () => defaultSanpinDaemonScheduler.stop() },
						{ name: "migrationWorker", run: () => stopMigrationWorker() },
						{ name: "pinRateLimiter", run: () => stopPinRateLimiterCleanup() },
						{ name: "modelManifestSync", run: () => stopModelManifestAutoSync() },
						// Defensive per-org cleanup for dynamically started fiscal health pollers.
						{ name: "fiscalHealthChecker", run: () => FiscalHealthChecker.stopBackgroundWorker() },
						{ name: "fiscalQueueRetryWorker", run: () => FiscalQueueRetryWorker.stopAutoRetryLoop() },
						{ name: "telegramSupervisor", run: () => telegramMultiTenantSupervisor.shutdown() },
						{ name: "dicomCrawlerDaemon", run: () => dicomCrawlerDaemon.stop() },
						{ name: "cloudRelayClient", run: () => stopCloudRelayClient() },
						{ name: "biAnalyticsWorker", run: () => stopBiAnalyticsWorker() },
						{ name: "poolWatchdog", run: () => stopPoolWatchdog() },
						{ name: "lanMesh", run: () => resetLanMeshServiceForTest() },
						{ name: "lanMeshAutoJoin", run: () => resetLanMeshAutoJoinServiceForTest() },
						{
							name: "pgPool",
							critical: true,
							run: async () => {
								// Единственное закрытие пула на процесс: владелец — процесс, не приложение.
								const { endPool } = await import("../db/client.js");
								await endPool();
							},
						},
					],
				});
				stopHddLogger();
				clearTimeout(forceKillTimeout);
				process.exit(exitCode);
			})();
			return shutdownPromise;
		};

		process.once("SIGINT", () => {
			void gracefulShutdown("SIGINT");
		});
		process.once("SIGTERM", () => {
			void gracefulShutdown("SIGTERM");
		});

		const processRole = resolveDenteProcessRole();
		const allowBackgroundWorkers = shouldRunBackgroundWorkersForRole(processRole);

		if (allowBackgroundWorkers) {
			// Фоновый обработчик персистентных очередей задач (PostgreSQL FOR UPDATE SKIP LOCKED)
			registerAllRuntimeTaskHandlers();
			assertRuntimeTaskQueuesAndHandlersReady([
				...CANONICAL_MAIN_WORKER_QUEUES,
				...CANONICAL_DEDICATED_WORKER_QUEUES,
			]);
			taskQueueWorker = TaskQueueService.startWorker({
				queues: [...CANONICAL_MAIN_WORKER_QUEUES],
				logger: app.log,
			});
			telephonySttWorker = TaskQueueService.startWorker({
				queues: [...CANONICAL_DEDICATED_WORKER_QUEUES],
				concurrency: 1,
				logger: app.log,
			});

			// Резервное копирование базы.
			startBackupDaemon();

			// Фоновый шедулер клинических демонов (08:00 ZTL, 21:00 EMR Savior, 21:30 SanPiN, Weekly Retention)
			if (
				shouldStartDaemonScheduler({
					phase: "server_listen",
					processRole,
					optionValue: options.startDaemonScheduler,
				})
			) {
				defaultDaemonScheduler.start({ logger: app.log });
			}

			// Opt-in BI snapshot loop (off by default until coordinated under daemonScheduler advisory lock).
			if (process.env.DENTE_BI_ANALYTICS_WORKER_ENABLED === "1") {
				startBiAnalyticsWorker();
			}

			// On-prem edge NAT traversal tunnel (never starts on cloud SaaS pods without CLOUD_RELAY_TOKEN + ws(s):// URL).
			const relayConfig = loadCloudRelayConfigFromEnv();
			if (relayConfig.enabled) {
				if (/^wss?:\/\//i.test(relayConfig.relayUrl)) {
					startCloudRelayClient(app, relayConfig);
					app.log.info(
						{ clinicId: relayConfig.clinicId },
						"[Server] CloudRelayClient edge tunnel started",
					);
				} else {
					app.log.warn(
						{ relayUrl: relayConfig.relayUrl },
						"[Server] Skipping CloudRelayClient autostart: CLOUD_RELAY_URL must use ws:// or wss://",
					);
				}
			}
		} else {
			app.log.info(
				{ processRole },
				"[Server] DENTE_PROCESS_ROLE=api: skipping task queue workers, backup daemon, daemon scheduler, and LAN Mesh service",
			);
		}

		// Авто-обнаружение сервера в локальной сети (mDNS / UDP discovery responder)
		if (shouldStartLanDiscoveryService({ processRole })) {
			startLanDiscoveryService({ logger: app.log });
		} else {
			app.log.info(
				{ processRole, deploymentMode: process.env.DENTE_DEPLOYMENT_MODE ?? null },
				"[Server] Skipping LAN Discovery service for current role/deployment mode",
			);
		}

		// Автономный LAN Mesh сетевой узел (UDP мультикаст и обнаружение соседних рабочих мест на 4101 порту)
		if (allowBackgroundWorkers && process.env.DISABLE_LAN_MESH !== "true") {
			try {
				getLanMeshService({ logger: app.log }).start();
			} catch (meshErr) {
				app.log.warn({ meshErr }, "[Server] LAN Mesh UDP service start notice");
			}
		}
	} catch (error) {
		app.log.error(error);
		process.exit(1);
	}
}

export { setupProxyAndTunnels } from "./corsAndSecurity.js";
export {
	containsBigInt,
	registerBigIntPreSerializationHook,
	serializeBigIntsForFastifyPayload,
} from "./bigIntSerializationHook.js";
export {
	resolveLanTlsServerConfig,
	startLanTlsServer,
	type LanTlsServerConfig,
	type LanTlsServerHandle,
} from "./lanTlsListener.js";
export {
	createApiContainer,
	createDenteApiContainer,
	getApiContainerForFastify,
	type CreateApiContainerOverrides,
	type DenteApiContainer,
};
export type * from "./types.js";
