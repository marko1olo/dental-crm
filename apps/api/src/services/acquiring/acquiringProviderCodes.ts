/**
 * acquiringProviderCodes.ts — SSOT кодов провайдеров эквайринга (F-01, S08).
 *
 * Листовой модуль без импортов: его импортирует и адаптер (контракт API),
 * и гвардейский тест n8n-ноды (n8nNodeProviderEnumGuard.test.ts), не поднимая
 * окружение БД/логгера. Коды едины с UI-опциями packages/n8n-nodes-dente —
 * нода сознательно не зависит от @dental/shared (0 runtime-зависимостей),
 * полнота держится гвардейским тестом.
 */

export const ACQUIRING_PROVIDER_CODES = [
	"tbank",
	"yookassa",
	"alfa",
	"tochka",
	"stripe",
	"kaspi",
	"payme",
	"click",
] as const;

export type AcquiringProviderCode = (typeof ACQUIRING_PROVIDER_CODES)[number];
