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
import { requireClinicalReadAccess } from "../security/clinicalReadGuard.js";
import { getRequestIdentity } from "../security/identity.js";
import { ServerHealthWatchdog } from "../services/system/ServerHealthWatchdog.js";

export async function registerHealthRoutes(app: FastifyInstance): Promise<void> {
	/**
	 * Базовый liveness probe.
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/health",
		handler: async () => {
			return {
				ok: true,
				service: "dental-crm-api",
				status: "healthy",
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
