/**
 * loginRoutes.ts (Layer 5 Facade)
 *
 * Тонкий фасад маршрутизации аутентификации клиники, сотрудников и универсального входа.
 * Архитектура декомпозирована в соответствии со стандартом /decomposer:
 * - Layer 0: loginValidationSchemas.ts (Zod-схемы валидации тел запросов)
 * - Layer 1: loginRateLimiter.ts (Защита от брутфорса PIN-кодов: 5 попыток / 5 минут)
 * - Layer 2: staffPinAuthHandlers.ts (Разблокировка PIN-кодом, смена роли врача у кресла)
 * - Layer 3: clinicLoginHandlers.ts (Вход в кабинет клиники, демо-сидер)
 * - Layer 4: universalLoginHandlers.ts (Универсальный SaaS-вход по email/phone/UUID/code)
 */

import type { FastifyInstance } from "fastify";
import { definePublicRoute } from "../../core/routeFactories.js";
import {
	handleClinicLogin,
	handleDemoSeed,
} from "./loginModules/clinicLoginHandlers.js";
import {
	handleStaffSwitchRole,
	handleStaffUnlock,
} from "./loginModules/staffPinAuthHandlers.js";
import { handleUniversalLogin } from "./loginModules/universalLoginHandlers.js";

export {
	handleClinicLogin,
	handleDemoSeed,
	handleStaffSwitchRole,
	handleStaffUnlock,
	handleUniversalLogin,
};

export function registerLoginRoutes(app: FastifyInstance): void {
	// ─── Clinic Workspace Login ───────────────────────────────────────────────────
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/clinic/login",
		rateLimit: {
			max: 5,
			timeWindow: "1 minute",
		},
		handler: async ({ request, reply }) => handleClinicLogin(request, reply),
	});

	// ─── Staff PIN Unlock & Chairside Role Switch (МАНДАТ 8e: Doctor Autonomy) ────
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/staff/unlock",
		rateLimit: {
			max: 5,
			timeWindow: "1 minute",
		},
		handler: async ({ request, reply }) => handleStaffUnlock(request, reply),
	});
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/staff/switch-role",
		rateLimit: {
			max: 5,
			timeWindow: "1 minute",
		},
		handler: async ({ request, reply }) => handleStaffSwitchRole(request, reply),
	});

	// ─── SaaS Universal User Login (email / phone / clinic UUID / code) ───────────
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/login",
		rateLimit: {
			max: 5,
			timeWindow: "1 minute",
		},
		handler: async ({ request, reply }) => handleUniversalLogin(request, reply),
	});

	// ─── Demo Tenant Seeding / Reinitialization Endpoint ────────────────────────
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/demo/seed",
		rateLimit: {
			max: 5,
			timeWindow: "1 minute",
		},
		handler: async ({ request, reply }) => handleDemoSeed(request, reply),
	});
}
