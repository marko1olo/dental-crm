/**
 * DENTE CRM — Client Structured Logger & Observability Engine
 *
 * Централизованный клиентский логгер с кольцевым буфером, перехватчиком fetch,
 * отслеживанием Correlation ID, санитизацией ПДн (152-ФЗ) и выгрузкой диагностических отчетов.
 */

import {
	CORRELATION_ID_HEADER,
	type ClientLogEntry,
	type DiagnosticReportPayload,
	type LogContext,
	type LogLevel,
	type NetworkLogEntry,
	type StaffActionAuditEntry,
	type StaffActionType,
	generateCorrelationId,
	sanitizeAuditPayload,
	sanitizePayload,
	sanitizeString,
} from "@dental/shared/logging";
import { generateUuidV7 } from "@dental/shared/sync/hashing";
import { setDenteRequestHeaderDebugLogger } from "../../lib/denteRequestHeaders.js";
import { setDemoPredicateDebugLogger } from "../../utils/demoModeModules/predicates.js";
import {
	staffTelemetryService,
	registerTelemetryLoggerBridge,
	LEGACY_OFFLINE_STAFF_AUDIT_KEY,
} from "./staffTelemetryService.js";

export const MAX_SYSTEM_LOGS = 500;
export const MAX_NETWORK_LOGS = 200;
export const OFFLINE_STAFF_AUDIT_STORAGE_KEY = LEGACY_OFFLINE_STAFF_AUDIT_KEY;

export type LogListener = (entry: ClientLogEntry) => void;
export type NetworkListener = (entry: NetworkLogEntry) => void;

class ClientLoggerService {
	private systemLogs: ClientLogEntry[] = [];
	private networkLogs: NetworkLogEntry[] = [];
	private offlineStaffAuditBuffer: StaffActionAuditEntry[] = [];
	private isFlushingStaffAudit = false;
	private flushDebounceTimer: ReturnType<typeof setTimeout> | null = null;
	private renderJankEvents: Array<{ timestamp: string; durationMs: number }> = [];
	private renderPacingInstalled = false;
	private logListeners: Set<LogListener> = new Set();
	private networkListeners: Set<NetworkListener> = new Set();
	private fetchInterceptorInstalled = false;
	private globalErrorListenersInstalled = false;

	constructor() {
		registerTelemetryLoggerBridge(this);
		setDenteRequestHeaderDebugLogger((message, err, context) => {
			this.debug(message, err, context);
		});
		setDemoPredicateDebugLogger((message, err) => {
			this.debug(message, err, { module: "DemoMode" });
		});
		if (typeof window !== "undefined" && typeof window.document !== "undefined") {
			queueMicrotask(() => {
				this.loadOfflineAuditBuffer();
			});
			this.installFetchInterceptor();
			this.installGlobalErrorListeners();
			this.installNetworkStatusListeners();
			this.installRenderPacingMonitor();
		}
	}

	/**
	 * Запись лога в кольцевой буфер и уведомление слушателей
	 */
	public log(
		level: LogLevel,
		message: string,
		data?: unknown,
		context?: LogContext,
	): ClientLogEntry {
		let sanitizedData: unknown = undefined;
		if (data !== undefined) {
			try {
				sanitizedData = sanitizePayload(data);
			} catch (err) {
				console.warn("[clientLogger] Failed to sanitize log payload", err);
				sanitizedData = "[UNSANITIZABLE_DATA]";
			}
		}

		const entry: ClientLogEntry = {
			id: generateUuidV7(),
			timestamp: new Date().toISOString(),
			level,
			module: context?.module ? sanitizeString(context.module) : "App",
			message: sanitizeString(message),
			data: sanitizedData,
			stack: data instanceof Error ? (data.stack ? sanitizeString(data.stack) : undefined) : undefined,
			correlationId: context?.correlationId ? sanitizeString(context.correlationId) : undefined,
		};

		this.systemLogs.push(entry);
		if (this.systemLogs.length > MAX_SYSTEM_LOGS) {
			this.systemLogs.shift();
		}

		// Вывод в системную консоль браузера
		this.outputToConsole(entry);

		// Уведомление живых слушателей (UI HUD)
		for (const listener of this.logListeners) {
			try {
				listener(entry);
			} catch (err) {
				console.warn("[clientLogger] Log listener threw error", err);
			}
		}

		return entry;
	}

	public debug(message: string, data?: unknown, context?: LogContext): ClientLogEntry {
		return this.log("DEBUG", message, data, context);
	}

	public info(message: string, data?: unknown, context?: LogContext): ClientLogEntry {
		return this.log("INFO", message, data, context);
	}

	public warn(message: string, data?: unknown, context?: LogContext): ClientLogEntry {
		return this.log("WARN", message, data, context);
	}

	public error(message: string, data?: unknown, context?: LogContext): ClientLogEntry {
		return this.log("ERROR", message, data, context);
	}

	public audit(message: string, data?: unknown, context?: LogContext): ClientLogEntry {
		return this.log("AUDIT", message, data, context);
	}

	/**
	 * Запись сетевого запроса в буфер сетевой телеметрии
	 */
	public recordNetwork(entry: Omit<NetworkLogEntry, "id">): NetworkLogEntry {
		const fullEntry: NetworkLogEntry = {
			...entry,
			id: generateUuidV7(),
		};

		this.networkLogs.push(fullEntry);
		if (this.networkLogs.length > MAX_NETWORK_LOGS) {
			this.networkLogs.shift();
		}

		for (const listener of this.networkListeners) {
			try {
				listener(fullEntry);
			} catch (err) {
				console.warn("[clientLogger] Network listener threw error", err);
			}
		}

		return fullEntry;
	}

	/**
	 * Получение копии текущих логов
	 */
	public getLogs(): readonly ClientLogEntry[] {
		return [...this.systemLogs];
	}

	/**
	 * Получение копии журнала сетевых запросов
	 */
	public getNetworkLogs(): readonly NetworkLogEntry[] {
		return [...this.networkLogs];
	}

	/**
	 * Очистка буфера логов
	 */
	public clearLogs(): void {
		this.systemLogs = [];
		this.networkLogs = [];
	}

	/**
	 * Подписка на поток системных логов
	 */
	public subscribeLogs(listener: LogListener): () => void {
		this.logListeners.add(listener);
		return () => {
			this.logListeners.delete(listener);
		};
	}

	/**
	 * Подписка на поток сетевых запросов
	 */
	public subscribeNetwork(listener: NetworkListener): () => void {
		this.networkListeners.add(listener);
		return () => {
			this.networkListeners.delete(listener);
		};
	}

	/**
	 * Установка перехватчика fetch для автоматического добавления X-Correlation-Id
	 * и логирования сетевой активности
	 */
	public installFetchInterceptor(): void {
		if (this.fetchInterceptorInstalled || typeof window === "undefined" || !window.fetch) {
			return;
		}

		const originalFetch = window.fetch;
		const self = this;

		window.fetch = async function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
			const startTime = performance.now();
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const method = (init?.method || (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
			const path = url.startsWith("http")
				? new URL(url, window.location.origin).pathname
				: (url.split("?")[0] ?? url);

			// Генерируем или сохраняем существующий Correlation ID
			const headers = new Headers(init?.headers || (typeof input === "object" && "headers" in input ? input.headers : undefined));
			let correlationId = headers.get(CORRELATION_ID_HEADER);
			if (!correlationId) {
				correlationId = generateCorrelationId("web");
				headers.set(CORRELATION_ID_HEADER, correlationId);
			}

			// Превью тела запроса для отладки
			let requestBodyPreview: string | undefined;
			if (init?.body && typeof init.body === "string") {
				try {
					const parsed = JSON.parse(init.body);
					requestBodyPreview = JSON.stringify(sanitizePayload(parsed));
				} catch {
					requestBodyPreview = sanitizeString(init.body.slice(0, 300));
				}
			}

			const modifiedInit: RequestInit = {
				...init,
				headers,
			};

			try {
				const response = await originalFetch.call(this, input, modifiedInit);
				const latencyMs = Number((performance.now() - startTime).toFixed(2));

				self.recordNetwork({
					timestamp: new Date().toISOString(),
					method,
					url,
					path,
					statusCode: response.status,
					latencyMs,
					correlationId,
					requestBodyPreview,
					success: response.ok,
				});

				return response;
			} catch (err: unknown) {
				const isAborted =
					Boolean(init?.signal?.aborted) ||
					(err instanceof Error && err.name === "AbortError") ||
					(typeof DOMException !== "undefined" &&
						err instanceof DOMException &&
						err.name === "AbortError");
				if (isAborted) {
					throw err;
				}
				const latencyMs = Number((performance.now() - startTime).toFixed(2));
				const errorMessage = err instanceof Error ? err.message : String(err);

				self.recordNetwork({
					timestamp: new Date().toISOString(),
					method,
					url,
					path,
					statusCode: 0,
					latencyMs,
					correlationId,
					requestBodyPreview,
					error: errorMessage,
					success: false,
				});

				self.error(`[Network Error] ${method} ${url} failed after ${latencyMs}ms: ${errorMessage}`, err, {
					module: "Network",
					correlationId,
				});

				throw err;
			}
		};

		this.fetchInterceptorInstalled = true;
	}

	/**
	 * Перехват глобальных ошибок и unhandled promise rejections
	 */
	public installGlobalErrorListeners(): void {
		if (this.globalErrorListenersInstalled || typeof window === "undefined") {
			return;
		}

		window.addEventListener("error", (event) => {
			this.error(
				`[Global Error] ${event.message} at ${event.filename}:${event.lineno}:${event.colno}`,
				event.error,
				{ module: "WindowError" },
			);
		});

		window.addEventListener("unhandledrejection", (event) => {
			const reason = event.reason;
			this.error(
				`[Unhandled Promise Rejection] ${reason instanceof Error ? reason.message : String(reason)}`,
				reason,
				{ module: "PromiseRejection" },
			);
		});

		this.globalErrorListenersInstalled = true;
	}

	/**
	 * Загрузка сохраненного буфера аудита действий персонала из localStorage
	 */
	public loadOfflineAuditBuffer(): void {
		this.offlineStaffAuditBuffer = [...staffTelemetryService.getQueuedEvents()];
	}

	/**
	 * Сохранение локального буфера аудита действий персонала в localStorage
	 */
	private saveOfflineAuditBuffer(): void {
		const storage =
			typeof window !== "undefined" && window.localStorage
				? window.localStorage
				: typeof localStorage !== "undefined"
					? localStorage
					: null;
		if (!storage) return;
		try {
			storage.setItem(
				OFFLINE_STAFF_AUDIT_STORAGE_KEY,
				JSON.stringify(this.offlineStaffAuditBuffer.slice(-300)),
			);
		} catch (err) {
			console.warn("[clientLogger] Failed to persist offline staff audit buffer", err);
		}
	}

	/**
	 * Регистрация юридически значимого действия персонала (152-ФЗ / 323-ФЗ)
	 * с гарантированным оффлайн-буферизированием и фоновой отправкой.
	 */
	public recordStaffAction(entry: {
		actionType: StaffActionType;
		entityType: string;
		entityId: string;
		patientId?: string | null | undefined;
		actorUserId?: string | null | undefined;
		actorRole?: string | null | undefined;
		actorName?: string | null | undefined;
		details?: Record<string, unknown> | undefined;
		reason?: string | null | undefined;
		organizationId?: string | undefined;
	}): StaffActionAuditEntry {
		const fullEntry = staffTelemetryService.recordAction(entry);
		this.offlineStaffAuditBuffer = [...staffTelemetryService.getQueuedEvents()];
		return fullEntry;
	}

	/**
	 * Планирование отправки буфера аудита на сервер
	 */
	public scheduleFlushStaffAuditBuffer(): void {
		void staffTelemetryService.flushQueue();
	}

	/**
	 * Пакетная отправка буфера аудита персонала на сервер (/api/audit/events/batch)
	 */
	public async flushStaffAuditBuffer(): Promise<number> {
		const countBefore = staffTelemetryService.getQueuedEvents().length;
		await staffTelemetryService.flushQueue();
		const countAfter = staffTelemetryService.getQueuedEvents().length;
		this.offlineStaffAuditBuffer = [...staffTelemetryService.getQueuedEvents()];
		return Math.max(0, countBefore - countAfter);
	}

	public getPendingStaffAuditCount(): number {
		return staffTelemetryService.getQueuedEvents().length;
	}

	public getOfflineStaffAuditBuffer(): StaffActionAuditEntry[] {
		return [...staffTelemetryService.getQueuedEvents()];
	}

	/**
	 * Измерение реальных операционных метрик сетевой задержки (Zero Math.random)
	 */
	public getRealLatencyMetrics(): {
		count: number;
		p50Ms: number;
		p95Ms: number;
		avgMs: number;
		minMs: number;
		maxMs: number;
	} {
		const validLogs = this.networkLogs.filter(
			(l): l is NetworkLogEntry & { latencyMs: number } =>
				typeof l.statusCode === "number" &&
				l.statusCode > 0 &&
				typeof l.latencyMs === "number" &&
				l.latencyMs > 0,
		);
		if (validLogs.length === 0) {
			return { count: 0, p50Ms: 0, p95Ms: 0, avgMs: 0, minMs: 0, maxMs: 0 };
		}

		const latencies: number[] = validLogs
			.map((l) => l.latencyMs)
			.sort((a: number, b: number) => a - b);
		const count = latencies.length;
		const p50Index = Math.floor(count * 0.5);
		const p95Index = Math.min(count - 1, Math.floor(count * 0.95));
		let sum = 0;
		for (const val of latencies) {
			sum += val;
		}

		return {
			count,
			p50Ms: latencies[p50Index] ?? 0,
			p95Ms: latencies[p95Index] ?? 0,
			avgMs: Number((sum / count).toFixed(1)),
			minMs: latencies[0] ?? 0,
			maxMs: latencies[count - 1] ?? 0,
		};
	}

	/**
	 * Мониторинг темпа отрисовки (Render Pacing) и микро-фризов интерфейса (>50мс)
	 */
	public installRenderPacingMonitor(): void {
		if (this.renderPacingInstalled || typeof window === "undefined" || !window.requestAnimationFrame) {
			return;
		}
		this.renderPacingInstalled = true;

		let lastFrameTime = performance.now();
		const checkFrame = (now: number) => {
			const delta = now - lastFrameTime;
			lastFrameTime = now;

			// Если вкладка активна и кадр занял > 50мс (просадка ниже 20 fps)
			if (typeof document !== "undefined" && !document.hidden && delta > 50) {
				this.renderJankEvents.push({
					timestamp: new Date().toISOString(),
					durationMs: Math.round(delta),
				});
				if (this.renderJankEvents.length > 50) {
					this.renderJankEvents.shift();
				}
			}

			if (typeof window !== "undefined" && window.requestAnimationFrame) {
				window.requestAnimationFrame(checkFrame);
			}
		};

		window.requestAnimationFrame(checkFrame);
	}

	public getRenderJankCount(): number {
		return this.renderJankEvents.length;
	}

	/**
	 * Отслеживание событий подключения к сети (online/offline)
	 */
	public installNetworkStatusListeners(): void {
		if (typeof window === "undefined") return;

		window.addEventListener("online", () => {
			this.info("Сеть восстановлена: клиент перешел в статус ONLINE", null, {
				module: "NetworkState",
			});
			void this.flushStaffAuditBuffer();
		});

		window.addEventListener("offline", () => {
			this.warn("Потеряно сетевое подключение: клиент перешел в статус OFFLINE", null, {
				module: "NetworkState",
			});
		});
	}

	/**
	 * Формирование полного диагностического отчета в формате JSON
	 */
	public async generateDiagnosticReport(
		sessionContext?: DiagnosticReportPayload["sessionContext"],
		offlineQueueSummary?: DiagnosticReportPayload["offlineQueueSummary"],
	): Promise<DiagnosticReportPayload> {
		let storageStats: DiagnosticReportPayload["storage"] = undefined;
		if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
			try {
				const estimate = await navigator.storage.estimate();
				const quota = estimate.quota || 0;
				const usage = estimate.usage || 0;
				storageStats = {
					quotaBytes: quota,
					usageBytes: usage,
					percentUsed: quota > 0 ? Number(((usage / quota) * 100).toFixed(1)) : 0,
				};
			} catch (err) {
				this.warn("[clientLogger] navigator.storage.estimate failed", err, { module: "ClientLogger" });
			}
		}

		const rawConn =
			typeof navigator !== "undefined" && "connection" in navigator
				? Reflect.get(navigator, "connection")
				: undefined;
		let navConnection: { downlink?: number | undefined; effectiveType?: string | undefined; rtt?: number | undefined } | undefined;
		if (typeof rawConn === "object" && rawConn !== null) {
			const dl = Reflect.get(rawConn, "downlink");
			const et = Reflect.get(rawConn, "effectiveType");
			const rttVal = Reflect.get(rawConn, "rtt");
			navConnection = {
				downlink: typeof dl === "number" ? dl : undefined,
				effectiveType: typeof et === "string" ? et : undefined,
				rtt: typeof rttVal === "number" ? rttVal : undefined,
			};
		}

		return {
			appName: "DENTE Dental CRM",
			appVersion: "0.1.0",
			generatedAt: new Date().toISOString(),
			environment: typeof import.meta !== "undefined" && import.meta.env?.MODE ? import.meta.env.MODE : "unknown",
			userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "Node.js",
			platform: typeof navigator !== "undefined" ? navigator.platform : "unknown",
			screen: {
				width: typeof window !== "undefined" ? window.innerWidth : 1440,
				height: typeof window !== "undefined" ? window.innerHeight : 900,
				devicePixelRatio: typeof window !== "undefined" ? window.devicePixelRatio : 1,
			},
			network: {
				online: typeof navigator !== "undefined" ? navigator.onLine : true,
				downlink: navConnection?.downlink,
				effectiveType: navConnection?.effectiveType,
				rtt: navConnection?.rtt,
			},
			storage: storageStats,
			sessionContext,
			systemLogs: this.getLogs(),
			networkLogs: this.getNetworkLogs(),
			offlineQueueSummary,
		};
	}

	/**
	 * Выгрузка диагностического файла .json в браузере (1-клик экспорт)
	 */
	public async downloadDiagnosticReport(
		sessionContext?: DiagnosticReportPayload["sessionContext"],
		offlineQueueSummary?: DiagnosticReportPayload["offlineQueueSummary"],
	): Promise<void> {
		const report = await this.generateDiagnosticReport(sessionContext, offlineQueueSummary);
		let jsonString: string;
		try {
			jsonString = JSON.stringify(sanitizePayload(report), null, 2);
		} catch (err) {
			this.warn("[clientLogger] Failed to serialize diagnostic report", err, { module: "ClientLogger" });
			jsonString = JSON.stringify({
				error: "Failed to serialize complete diagnostic report",
				generatedAt: new Date().toISOString(),
				appName: "DENTE Dental CRM",
			}, null, 2);
		}

		if (typeof document !== "undefined") {
			const blob = new Blob([jsonString], { type: "application/json" });
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = url;
			link.download = `dente-diagnostic-report-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
			document.body.appendChild(link);
			link.click();
			document.body.removeChild(link);
			URL.revokeObjectURL(url);
		}
	}

	private outputToConsole(entry: ClientLogEntry): void {
		const prefix = `[${entry.module}]`;
		const data = entry.data !== undefined ? entry.data : "";

		switch (entry.level) {
			case "DEBUG":
				if (typeof import.meta !== "undefined" && import.meta.env?.DEV) {
					console.debug(prefix, entry.message, data);
				}
				break;
			case "INFO":
			case "AUDIT":
				if (typeof import.meta !== "undefined" && import.meta.env?.DEV) {
					console.info(prefix, entry.message, data);
				}
				break;
			case "WARN":
				console.warn(prefix, entry.message, data);
				break;
			case "ERROR":
				console.error(prefix, entry.message, data, entry.stack || "");
				break;
		}
	}
}

/**
 * Аварийный прямой вывод в console.warn исключительно для вторичного catch
 * после падения самого clientLogger (предотвращает бесконечную рекурсию без ослабления prod_console_log).
 */
export function emitFallbackConsoleWarn(
	message: string,
	secondaryErr: unknown,
	primaryErr?: unknown,
): void {
	if (primaryErr !== undefined) {
		console.warn(message, secondaryErr, primaryErr);
	} else {
		console.warn(message, secondaryErr);
	}
}

export const clientLogger = new ClientLoggerService();
export default clientLogger;
