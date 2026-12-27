/**
 * health.ts — маршруты проверки жизнеспособности, детального мониторинга и Prometheus-метрик (Feature #44).
 *
 * МАРШРУТЫ:
 * - GET /api/health — базовый liveness probe для балансировщиков и контейнеров.
 * - GET /api/system/health/detailed — детальный отчет о состоянии ОЗУ, пула PostgreSQL и очередей задач (доступен администраторам клиники).
 * - GET /api/system/metrics — Prometheus-совместимый текстовый формат метрик (OpenMetrics).
 */

import type { FastifyInstance } from "fastify";
import { definePublicRoute } from "../core/routeFactories.js";
import { getApiAppVersion } from "../lib/appVersion.js";
import {
	type DenteDeploymentMode,
	isPgBouncerTransactionMode,
	resolveDeploymentMode,
} from "../db/client.js";
import { requireClinicalReadAccess } from "../security/clinicalReadGuard.js";
import { getRequestIdentity } from "../security/identity.js";
import { ServerHealthWatchdog } from "../services/system/ServerHealthWatchdog.js";
import { wsBroker, type WsPubSubMode } from "../services/websocketBroker.js";

export interface PublicRuntimeTopologySummary {
	readonly deploymentMode: DenteDeploymentMode;
	readonly pgBouncerMode: "transaction" | "disabled";
	readonly wsPubSubMode: WsPubSubMode;
	readonly wsPubSubConnected: boolean;
}

/**
 * Pure non-secret runtime topology telemetry for `/api/health` and client Watchdog (`08V` §5).
 * Never exposes database URLs, passwords, secrets, hostnames, or internal VPC IP addresses.
 */
export function getPublicRuntimeTopologySummary(
	env: NodeJS.ProcessEnv = process.env,
	wsPubSubStatus: { readonly mode: WsPubSubMode; readonly connected: boolean } = wsBroker.getPubSubStatus(),
): PublicRuntimeTopologySummary {
	return {
		deploymentMode: resolveDeploymentMode(env),
		pgBouncerMode: isPgBouncerTransactionMode(env) ? "transaction" : "disabled",
		wsPubSubMode: wsPubSubStatus.mode,
		wsPubSubConnected: wsPubSubStatus.connected,
	};
}

export async function registerHealthRoutes(app: FastifyInstance): Promise<void> {
	/**
	 * Базовый liveness probe + несекретная телеметрия топологии (`08V` §5).
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/health",
		handler: async () => {
			const topology = getPublicRuntimeTopologySummary();
			const appVersion = getApiAppVersion();
			const minSupportedClientVersion =
				process.env.DENTE_MIN_SUPPORTED_CLIENT_VERSION?.trim() || appVersion;
			const migrationHead = ServerHealthWatchdog.getCachedMigrationHead();
			const pubSubDegraded =
				topology.wsPubSubMode === "degraded_pgbouncer_no_direct" ||
				((topology.wsPubSubMode === "valkey_pubsub" || topology.wsPubSubMode === "pg_listen_direct") &&
					!topology.wsPubSubConnected);
			return {
				ok: true,
				service: "dental-crm-api",
				status: pubSubDegraded ? "degraded" : "healthy",
				appVersion,
				minSupportedClientVersion,
				migrationHead,
				deploymentMode: topology.deploymentMode,
				pgBouncerMode: topology.pgBouncerMode,
				wsPubSubMode: topology.wsPubSubMode,
				wsPubSubConnected: topology.wsPubSubConnected,
				time: new Date().toISOString(),
			};
		},
	});

	/**
	 * Zero-Brick Fleet Upgrade readiness probe (DB + migrations + RLS guard).
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/health/ready",
		handler: async ({ reply }) => {
			const readiness = await ServerHealthWatchdog.collectReadinessSnapshot();
			const statusCode = readiness.ok ? 200 : 503;
			return reply.status(statusCode).send({
				...readiness,
				service: "dental-crm-api",
				time: new Date().toISOString(),
			});
		},
	});

	/**
	 * LAN Server Discovery & mDNS Beacon.
	 * Returns minimal public LAN server summary without leaking MAC addresses or interface topology.
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/health/discovery",
		handler: async () => {
			const { getPublicLanDiscoverySummary } = await import("../services/lanDiscoveryService.js");
			return getPublicLanDiscoverySummary();
		},
	});

	/**
	 * Детальный отчет о здоровье сервера и системных ресурсах.
	 * Доступен администраторам клиники (защищен requireClinicalReadAccess).
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/system/health/detailed",
		handler: async ({ request, reply }) => {
			const isAllowed = await requireClinicalReadAccess(
				request,
				reply,
				"system health detailed",
			);
			if (!isAllowed) {
				return;
			}

			const metrics = await ServerHealthWatchdog.getSystemMetrics();

			// Опциональное сохранение снимка в базу данных при запросе с токеном организации
			const orgId = getRequestIdentity(request).organizationId;
			if (orgId) {
				try {
					await ServerHealthWatchdog.recordRamSnapshot(orgId);
				} catch (err) {
					request.log.warn(
						{ err, organizationId: orgId },
						"[ServerHealthWatchdog] Failed to record RAM snapshot to DB",
					);
				}
			}

			return reply.code(200).send(metrics);
		},
	});

	/**
	 * Prometheus-совместимый эндпоинт метрик для scraping'а системами мониторинга (Prometheus / Grafana / VictoriaMetrics).
	 * Защищен requireClinicalReadAccess (секрет администратора или верифицированный токен).
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/system/metrics",
		handler: async ({ request, reply }) => {
			const isAllowed = await requireClinicalReadAccess(
				request,
				reply,
				"system metrics",
			);
			if (!isAllowed) {
				return;
			}

			const metrics = await ServerHealthWatchdog.getSystemMetrics();
			const prometheusText = ServerHealthWatchdog.toPrometheusMetrics(metrics);

			return reply
				.type("text/plain; version=0.0.4; charset=utf-8")
				.code(200)
				.send(prometheusText);
		},
	});
}

export default registerHealthRoutes;
