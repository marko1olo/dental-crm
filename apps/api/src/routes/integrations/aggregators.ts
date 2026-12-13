/**
 * routes/integrations/aggregators.ts — Шина агрегаторов и карт РФ + СНГ (Яндекс Карты/Медицина, 2ГИС,
 * СберЗдоровье, НаПоправку, iDoctor.kz, 103.by). Тонкий фасад (Layer 5 <= 30 строк).
 */

import type { FastifyInstance } from "fastify";
import {
	registerAggregatorsRouteEndpoints,
	type AggregatorServiceDeps,
} from "./aggregators/index.js";

export async function registerAggregatorsRoutes(
	app: FastifyInstance,
	deps: AggregatorServiceDeps = {},
): Promise<void> {
	await registerAggregatorsRouteEndpoints(app, deps);
}

export * from "./aggregators/index.js";
