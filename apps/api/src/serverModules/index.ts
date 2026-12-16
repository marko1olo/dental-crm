import Fastify, { type FastifyInstance } from "fastify";
import {
	attachApiContainerToFastify,
	createApiContainer,
	getApiContainerForFastify,
	isDenteApiContainer,
} from "../di/index.js";
import type { CreateApiContainerOverrides, DenteApiContainer } from "../di/index.js";
import { loadAdditionalServerEnv } from "../env/loadServerEnv.js";
import {
	applyHddPerformanceDefaults,
	flushHddLogger,
	getHddFastifyLoggerConfig,
} from "../lib/hddPerformanceConfig.js";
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
import { stopCloudRelayClient } from "../services/cloudRelayClient.js";
import { stopBiAnalyticsWorker } from "../services/biAnalyticsWorker.js";
import { getLanMeshService, resetLanMeshServiceForTest } from "../services/lanMeshService.js";
import { resetLanMeshAutoJoinServiceForTest } from "../services/lanMeshAutoJoinService.js";
import { startPoolWatchdog, stopPoolWatchdog } from "../db/poolWatchdog.js";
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
import { incrementUnhandledRejectionCount } from "../observability/unhandledRejectionMetrics.js";
import { getDbTelemetryStore } from "../observability/dbTelemetry.js";
import {
	installUnhandledRejectionPolicy,
	type UnhandledRejectionPolicyHandle,
} from "../observability/unhandledRejectionPolicy.js";
import {
	resolveLanTlsServerConfig,
	startLanTlsServer,
	type LanTlsServerHandle,
} from "./lanTlsListener.js";
import type { CreateDenteApiAppOptions } from "./types.js";

loadAdditionalServerEnv();
applyHddPerformanceDefaults();
startPoolWatchdog();
assertSecurityConfiguration();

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
		trustProxy: process.env.TRUST_PROXY === "1",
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
	const app = await createDenteApiApp({
		...options,
		startDaemonScheduler: false,
	});

	const emergencyDrainTimeoutMs = 2_000;
	const emergencyDrainAndExit = async () => {
		const guardTimer = setTimeout(() => {
			flushHddLogger();
			process.exit(1);
		}, emergencyDrainTimeoutMs);
		guardTimer.unref();
		try {
			const { endPool } = await import("../db/client.js");
			await endPool();
		} catch (err: unknown) {
			apiLogger.warn(
				{ err: safeLogError(err) },
				"Ignoring DB pool close error during emergency shutdown",
			);
		} finally {
			clearTimeout(guardTimer);
			flushHddLogger();
			process.exit(1);
		}
	};

	process.on("uncaughtException", (err) => {
		app.log.fatal(err, "Uncaught Exception detected. Shutting down...");
		void emergencyDrainAndExit();
	});
	// R24 P0 (F26): рантайм-unhandledRejection больше НЕ кладёт процесс —
	// лог с полным стеком + correlation ID + метрика dente_unhandled_rejections_total.
	// Init-фаза (до app.listen/ready) остаётся fail-fast; ERR_HTTP_HEADERS_SENT сохраняет
	// прежнее легальное подавление; uncaughtException остаётся fatal.
	const unhandledRejectionPolicyRef: UnhandledRejectionPolicyHandle =
		installUnhandledRejectionPolicy({
			logger: {
				error: (obj, msg) => app.log.error(obj, msg),
				// fatal из политики = только лог; сам выход — строго через fatalExit ниже,
				// единственный путь (аварийный drain): без двойного exit и без обрыва flushа логов.
				fatal: (obj, msg) => app.log.fatal(obj, msg),
			},
			getCorrelationId: () => getDbTelemetryStore()?.requestId ?? null,
			incrementMetric: incrementUnhandledRejectionCount,
			runtimeRejectionBudget: Number(process.env.DENTE_REJECTION_STORM_BUDGET ?? 20),
			// Аварийный рубильник: DENTE_UNHANDLED_REJECTION_FATAL=1 возвращает старое
			// fatal-на-любой-rejection поведение (по умолчанию выключен).
			fatalOnRuntime: process.env.DENTE_UNHANDLED_REJECTION_FATAL === "1",
			// Единственный путь выхода из fail-fast: аварийный drain (flush логов, закрытие пула, exit 1).
			fatalExit: () => {
				void emergencyDrainAndExit();
			},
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

		// R24 P0 (F26): сервер начал принимать трафик — rejection'ы дальше рантаймовые,
		// process остаётся жив (лог + метрика), fail-fast больше не срабатывает на каждый промис.
		unhandledRejectionPolicyRef?.markRuntimePhase();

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
				app.log.info(
					`[Shutdown] Received ${signal}, closing HTTP server and draining database pool...`,
				);
				const forceKillTimeout = setTimeout(() => {
					app.log.error(
						`[Shutdown] Force killing process after 10s timeout. Pending connections or workers hung.`,
					);
					flushHddLogger();
					process.exit(1);
				}, 10000);
				forceKillTimeout.unref();
				try {
					if (telephonySttWorker) {
						await telephonySttWorker.stop();
						telephonySttWorker = null;
					}
					if (taskQueueWorker) {
						await taskQueueWorker.stop();
						taskQueueWorker = null;
					}
					stopBackupDaemon();
					stopLanDiscoveryService();
					defaultDaemonScheduler.stop();
					defaultSanpinDaemonScheduler.stop();
					FiscalHealthChecker.stopBackgroundWorker();
					FiscalQueueRetryWorker.stopAutoRetryLoop();
					await telegramMultiTenantSupervisor.shutdown();
					dicomCrawlerDaemon.stop();
					stopCloudRelayClient();
					stopBiAnalyticsWorker();
					stopPoolWatchdog();
					resetLanMeshServiceForTest();
					resetLanMeshAutoJoinServiceForTest();
					if (lanTlsHandle) {
						await lanTlsHandle.close();
						lanTlsHandle = null;
					}
					await app.close();
					// Единственное закрытие пула на процесс: владелец — процесс, не
					// приложение. endPool идемпотентен, повторный вызов дожидается
					// первого вместо отказа pg.
					const { endPool } = await import("../db/client.js");
					await endPool();
					app.log.info("[Shutdown] Dente API server closed cleanly.");
					flushHddLogger();
					clearTimeout(forceKillTimeout);
					process.exit(0);
				} catch (err) {
					app.log.error(err, "[Shutdown] Error during server shutdown:");
					flushHddLogger();
					clearTimeout(forceKillTimeout);
					process.exit(1);
				}
			})();
			return shutdownPromise;
		};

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

		// Резервное копирование базы. БЫЛО: модуль существовал, но startBackupDaemon
		// не вызывался НИ ОТКУДА — копий не создавалось вообще, при том что в логах
		// и в интерфейсе всё выглядело так, будто они делаются.
		startBackupDaemon();

		// Авто-обнаружение сервера в локальной сети (mDNS / UDP discovery responder)
		startLanDiscoveryService({ logger: app.log });

		// Автономный LAN Mesh сетевой узел (UDP мультикаст и обнаружение соседних рабочих мест на 4101 порту)
		if (process.env.DISABLE_LAN_MESH !== "true") {
			try {
				getLanMeshService({ logger: app.log }).start();
			} catch (meshErr) {
				app.log.warn({ meshErr }, "[Server] LAN Mesh UDP service start notice");
			}
		}

		// Фоновый шедулер клинических демонов (08:00 ZTL, 21:00 EMR Savior, Weekly Retention)
		if (options.startDaemonScheduler !== false) {
			defaultDaemonScheduler.start({ logger: app.log });
		}

		process.on("SIGINT", () => gracefulShutdown("SIGINT"));
		process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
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
	getApiContainerForFastify,
	type CreateApiContainerOverrides,
	type DenteApiContainer,
};
export type * from "./types.js";
