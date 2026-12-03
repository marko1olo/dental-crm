/**
 * DENTE CRM — Fastify Structured Request Logging & Observability Plugin
 *
 * Обеспечивает сквозное отслеживание (Correlation ID), замер латентности,
 * структурированные JSON логи в Pino и санитизацию чувствительных данных (152-ФЗ).
 */

import {
	CORRELATION_ID_HEADER,
	REQUEST_ID_HEADER,
	extractCorrelationId,
	generateCorrelationId,
	sanitizePayload,
	sanitizeString,
} from "@dental/shared";
import type {
	FastifyInstance,
	FastifyPluginAsync,
	FastifyReply,
	FastifyRequest,
} from "fastify";
import fp from "fastify-plugin";
import { getRequestIdentity } from "../security/identity.js";
import {
	type DbTelemetryStore,
	getDbTelemetryStore,
	runWithDbTelemetry,
} from "./dbTelemetry.js";

const requestTelemetryStores = new WeakMap<FastifyRequest, DbTelemetryStore>();

declare module "fastify" {
	interface FastifyRequest {
		correlationId: string;
		requestStartTimeMs: number;
		dbQueryCount?: number;
	}
}

export function resolveRequestCorrelationId(request: FastifyRequest): string {
	const extracted = extractCorrelationId(request.headers);
	if (extracted) {
		return extracted;
	}
	return generateCorrelationId("req");
}

export function extractClientIp(request: FastifyRequest): string {
	const forwarded = request.headers["x-forwarded-for"];
	if (typeof forwarded === "string" && forwarded.trim()) {
		const first = forwarded.split(",")[0]?.trim();
		if (first) return first;
	}
	return request.ip || request.socket.remoteAddress || "127.0.0.1";
}

const requestLoggingPluginAsync: FastifyPluginAsync = async (
	app: FastifyInstance,
) => {
	// Hook 1: onRequest — Инициализация Correlation ID, таймера, dbQueryCount ALS и заголовка ответа
	app.addHook("onRequest", (request: FastifyRequest, reply: FastifyReply, done) => {
		const correlationId = resolveRequestCorrelationId(request);
		request.correlationId = correlationId;
		request.requestStartTimeMs = performance.now();
		request.dbQueryCount = 0;

		// Пробрасываем сквозной Correlation ID в исходящие заголовки ответа
		reply.header(CORRELATION_ID_HEADER, correlationId);
		reply.header(REQUEST_ID_HEADER, correlationId);

		const telemetryStore: DbTelemetryStore = {
			requestId: correlationId,
			getOrganizationId: () => getRequestIdentity(request).organizationId ?? null,
			incrementQueryCount: () => {
				request.dbQueryCount = (request.dbQueryCount ?? 0) + 1;
			},
		};
		requestTelemetryStores.set(request, telemetryStore);
		runWithDbTelemetry(telemetryStore, done);
	});

	// Hook 1b: preHandler — Восстанавливает ALS-контекст dbTelemetry после асинхронного парсинга тела запроса
	app.addHook("preHandler", (request: FastifyRequest, _reply: FastifyReply, done) => {
		if (!getDbTelemetryStore()) {
			const telemetryStore = requestTelemetryStores.get(request);
			if (telemetryStore) {
				runWithDbTelemetry(telemetryStore, done);
				return;
			}
		}
		done();
	});

	// Hook 2: onResponse — Структурированное логирование завершения HTTP-запроса
	app.addHook("onResponse", async (request: FastifyRequest, reply: FastifyReply) => {
		// Исключаем шумные запросы (health-check, CORS OPTIONS, favicon, metrics) из обычных логов,
		// но всегда логируем ошибки (>= 400), если проверка здоровья упала
		const isNoiseEndpoint =
			request.method === "OPTIONS" ||
			request.url === "/api/health" ||
			request.url === "/health" ||
			request.url === "/favicon.ico" ||
			request.url.startsWith("/api/health/") ||
			request.url === "/metrics";

		const statusCode = reply.statusCode;

		if (isNoiseEndpoint && statusCode < 400) {
			request.log.debug(
				{ correlationId: request.correlationId, method: request.method, url: request.url, statusCode },
				`[HTTP_PROBE] ${request.method} ${request.url} ${statusCode}`,
			);
			return;
		}

		const latencyMs = Number(
			(performance.now() - (request.requestStartTimeMs || performance.now())).toFixed(2),
		);
		const identity = getRequestIdentity(request);
		const ip = extractClientIp(request);
		const sanitizedUrl = sanitizeString(request.url);
		const rawPath = request.routeOptions.url || request.url.split("?")[0] || "";
		const sanitizedPath = sanitizeString(rawPath);

		const logPayload = {
			correlationId: request.correlationId,
			method: request.method,
			url: sanitizedUrl,
			path: sanitizedPath,
			statusCode,
			latencyMs,
			ip,
			organizationId: identity.organizationId ?? null,
			userId: identity.userId ?? null,
			userRole: identity.role ?? null,
			userAgent: sanitizeString(request.headers["user-agent"] ?? "unknown"),
			dbQueryCount: request.dbQueryCount ?? 0,
		};

		if (statusCode >= 500) {
			request.log.error(logPayload, `[HTTP] ${request.method} ${sanitizedUrl} ${statusCode} (${latencyMs}ms)`);
		} else if (statusCode >= 400) {
			request.log.warn(logPayload, `[HTTP] ${request.method} ${sanitizedUrl} ${statusCode} (${latencyMs}ms)`);
		} else {
			request.log.info(logPayload, `[HTTP] ${request.method} ${sanitizedUrl} ${statusCode} (${latencyMs}ms)`);
		}
	});

	// Hook 3: onError — Санитизированное логирование необработанных исключений
	app.addHook("onError", async (request: FastifyRequest, _reply: FastifyReply, error: Error) => {
		const identity = getRequestIdentity(request);
		const sanitizedBody = request.body ? sanitizePayload(request.body) : undefined;
		const sanitizedQuery = request.query ? sanitizePayload(request.query) : undefined;
		const sanitizedUrl = sanitizeString(request.url);
		const sanitizedErrorMsg = sanitizeString(error.message);

		request.log.error(
			{
				correlationId: request.correlationId,
				method: request.method,
				url: sanitizedUrl,
				error: {
					name: error.name,
					message: sanitizedErrorMsg,
					stack: error.stack ? sanitizeString(error.stack) : undefined,
				},
				organizationId: identity.organizationId ?? null,
				userId: identity.userId ?? null,
				query: sanitizedQuery,
				body: sanitizedBody,
			},
			`[HTTP_ERROR] ${request.method} ${sanitizedUrl} failed: ${sanitizedErrorMsg}`,
		);
	});
};

export const requestLoggingPlugin = fp(requestLoggingPluginAsync, {
	name: "dente-request-logging-plugin",
	fastify: "5.x",
});
