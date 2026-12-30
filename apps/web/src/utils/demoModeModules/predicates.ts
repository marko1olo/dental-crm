/**
 * predicates.ts
 *
 * Core runtime predicates and mode switches for Demo / Showcase / Production isolation.
 * Isolated from interactive simulation modules to prevent circular ESM dependencies.
 */

import {
	DEMO_SHOWCASE_ORG_ID,
	DEMO_STUDY_INSTANCE_UID,
} from "../demo/demoConstants.js";

export type DemoPredicateDebugLogger = (message: string, error: unknown) => void;

let demoPredicateDebugLogger: DemoPredicateDebugLogger | undefined;

/**
 * Optional DI hook so upper layers (e.g. `clientLogger`) observe storage/location access failures
 * without importing `utils/logger.ts` -> `clientLogger.ts` into this leaf predicate module.
 */
export function setDemoPredicateDebugLogger(
	handler: DemoPredicateDebugLogger | undefined,
): void {
	demoPredicateDebugLogger = handler;
}

let _runtimeDemoOverride: boolean | null = null;

/**
 * Ручное переключение демо-режима в рантайме (для переключателей в интерфейсе).
 */
export function setRuntimeDemoMode(enabled: boolean | null): void {
	_runtimeDemoOverride = enabled;
	if (typeof window !== "undefined") {
		try {
			if (enabled === true) {
				localStorage.setItem("dente_demo_showcase", "true");
			} else if (enabled === false) {
				localStorage.removeItem("dente_demo_showcase");
			}
		} catch (err: unknown) {
			if (demoPredicateDebugLogger) {
				demoPredicateDebugLogger(
					"[demoMode/predicates] localStorage unavailable when setting demo mode:",
					err,
				);
			}
		}
	}
}

export function enableDemoShowcaseMode(): void {
	setRuntimeDemoMode(true);
}

export function disableDemoShowcaseMode(): void {
	setRuntimeDemoMode(false);
}

/**
 * Проверяет, открыт ли выделенный изолированный домен песочницы `demo.dentecrm.ru`.
 */
export function isDemoHostActive(hostname?: string | null): boolean {
	if (typeof hostname !== "string") return false;
	return hostname.trim().toLowerCase() === "demo.dentecrm.ru";
}

/**
 * Главный канонический предикат: активен ли демо-режим.
 */
export function isDemoShowcaseMode(explicitOverride?: boolean): boolean {
	if (typeof explicitOverride === "boolean") return explicitOverride;
	if (typeof _runtimeDemoOverride === "boolean") return _runtimeDemoOverride;

	if (typeof window !== "undefined") {
		try {
			const search = window.location?.search || "";
			const hash = window.location?.hash || "";
			const searchParams = new URLSearchParams(search);
			const rawHash = hash.startsWith("#") ? hash.slice(1) : hash;
			const hashQueryIdx = rawHash.indexOf("?");
			const hashPath = (
				hashQueryIdx >= 0 ? rawHash.slice(0, hashQueryIdx) : rawHash
			)
				.trim()
				.toLowerCase();
			const hashParams =
				hashQueryIdx >= 0
					? new URLSearchParams(rawHash.slice(hashQueryIdx + 1))
					: new URLSearchParams();

			// Явное отключение демо через параметр URL
			if (
				searchParams.get("demo") === "false" ||
				searchParams.get("showcase") === "false" ||
				hashParams.get("demo") === "false" ||
				hashParams.get("showcase") === "false"
			) {
				_runtimeDemoOverride = false;
				localStorage.removeItem("dente_demo_showcase");
				return false;
			}

			const isDemoParamTrue = (value: string | null): boolean =>
				value === "true" || value === "1";

			// Авто-включение демо на выделенном хосте песочницы demo.dentecrm.ru
			if (isDemoHostActive(window.location?.hostname)) {
				localStorage.setItem("dente_demo_showcase", "true");
				return true;
			}

			// Включение демо строго по явным параметрам (?demo=true|1, ?showcase=true|1)
			if (
				isDemoParamTrue(searchParams.get("demo")) ||
				isDemoParamTrue(searchParams.get("showcase"))
			) {
				localStorage.setItem("dente_demo_showcase", "true");
				return true;
			}

			// Включение демо строго по точному hash (#demo, #demo?..., #/demo, #/demo/...) или query внутри hash
			if (
				hashPath === "demo" ||
				hashPath === "/demo" ||
				hashPath.startsWith("/demo/") ||
				isDemoParamTrue(hashParams.get("demo")) ||
				isDemoParamTrue(hashParams.get("showcase"))
			) {
				localStorage.setItem("dente_demo_showcase", "true");
				return true;
			}

			// Проверка сохранённого состояния в localStorage
			if (localStorage.getItem("dente_demo_showcase") === "true") {
				return true;
			}
		} catch (err: unknown) {
			if (demoPredicateDebugLogger) {
				demoPredicateDebugLogger(
					"[demoMode/predicates] Window/storage demo mode check skipped:",
					err,
				);
			}
		}
	}

	if (typeof process !== "undefined" && process.env) {
		if (
			process.env.IS_DEMO_SHOWCASE === "true" ||
			process.env.VITE_DEMO_SHOWCASE === "true" ||
			process.env.VITE_DEMO_MODE === "true"
		) {
			return true;
		}
	}

	const metaEnv = typeof import.meta !== "undefined" ? import.meta.env : undefined;
	if (metaEnv) {
		if (
			metaEnv.IS_DEMO_SHOWCASE === "true" ||
			metaEnv.VITE_DEMO_SHOWCASE === "true" ||
			metaEnv.VITE_DEMO_MODE === "true" ||
			metaEnv.MODE === "demo"
		) {
			return true;
		}
	}

	return false;
}

/**
 * Канонический алиас для SSOT demoModeEngine.
 */
export const isDemoMode = isDemoShowcaseMode;

/**
 * Проверка, является ли организация/клиника демонстрационным тенантом.
 */
export function isDemoTenant(organizationId?: string | null): boolean {
	if (!organizationId || typeof organizationId !== "string") return false;
	const lower = organizationId.toLowerCase();
	return (
		lower === DEMO_SHOWCASE_ORG_ID ||
		lower.startsWith("01a00000-0000-0000-0000-") ||
		lower.startsWith("01a00000-0000-0003-") ||
		lower.startsWith("demo_") ||
		lower.startsWith("demo-") ||
		lower.startsWith("sample_") ||
		lower.startsWith("test_org") ||
		lower.startsWith("org-test")
	);
}

/**
 * Проверка, является ли идентификатор пациента демонстрационным / тестовым образцом.
 */
export function isDemoPatientId(patientId?: string | null): boolean {
	if (!patientId || typeof patientId !== "string") return false;
	const lower = patientId.toLowerCase();
	return (
		lower.startsWith("sample_") ||
		lower.startsWith("demo_") ||
		lower.startsWith("demo-") ||
		lower.startsWith("01a00000-0000-0000-0000-") ||
		lower.startsWith("pat-88") ||
		lower.includes("test_patient") ||
		lower === "active_patient"
	);
}

/**
 * Проверка, является ли UID исследования демонстрационным (например, KaVo OP300 Захаров).
 */
export function isDemoStudyInstanceUid(studyUid?: string | null): boolean {
	if (!studyUid || typeof studyUid !== "string") return false;
	const lower = studyUid.toLowerCase();
	return (
		lower === DEMO_STUDY_INSTANCE_UID.toLowerCase() ||
		lower.includes(".demo.") ||
		lower.startsWith("demo_") ||
		lower.startsWith("demo-") ||
		lower.startsWith("sample_") ||
		lower.includes("kavo-demo")
	);
}

/**
 * Карантин демо-данных: возвращает демо-данные ТОЛЬКО если система находится в демо-режиме
 * или условие condition === true. В противном случае строго возвращает боевые данные.
 */
export function quarantineDemoData<T>(prodData: T, demoFallback: () => T, condition?: boolean): T {
	const shouldApplyDemo = typeof condition === "boolean" ? condition : isDemoShowcaseMode();
	if (shouldApplyDemo) {
		return demoFallback();
	}
	return prodData;
}

/**
 * Утверждение чистоты боевого режима (Production Purity Invariant).
 * Проверяет, что демо-идентификаторы не протекли в боевой контекст.
 */
export function assertProductionPurity(context: string, payload: unknown): void {
	if (isDemoShowcaseMode()) {
		return; // В демо-режиме наличие демо-данных легитимно
	}

	if (!payload) return;

	const str = typeof payload === "string" ? payload : JSON.stringify(payload);
	if (str.includes(DEMO_SHOWCASE_ORG_ID)) {
		throw new Error(
			`[PRODUCTION PURITY VIOLATION in ${context}]: Demo organization ID leaked into production context.`,
		);
	}
}
