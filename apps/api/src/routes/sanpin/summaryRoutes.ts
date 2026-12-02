/**
 * apps/api/src/routes/sanpin/summaryRoutes.ts
 * Тонкий фасад сводного дашборда санитарно-эпидемиологического режима.
 * Мандат 8b: строго <= 120 строк (фасад <= 25 строк).
 */

import { resolveValidIanaTimeZone, todayDateKeyInTimeZone } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { SANPIN_AUTH_OPTIONS } from "./sanpinHandlerContext.js";
import { collectSanpinSummary } from "./summaryModules/sanpinSummaryCollector.js";

export function registerSanpinSummaryRoutes(app: FastifyInstance) {
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/registers/summary",
		permission: "inventory.read",
		authOptions: SANPIN_AUTH_OPTIONS,
		handler: async ({ organizationId, runReadTx }) => {
			const tz = await runReadTx((tx) => clinicTimeZone(organizationId, tx));
			const clinicTz = resolveValidIanaTimeZone(tz);
			const todayStr = todayDateKeyInTimeZone(clinicTz);
			return collectSanpinSummary(organizationId, todayStr);
		},
	});
}
