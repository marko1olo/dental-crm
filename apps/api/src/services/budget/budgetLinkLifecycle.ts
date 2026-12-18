/**
 * F41 (R21 P2): чистая логика жизненного цикла публичной бюджетной ссылки.
 * Модуль без импортов БД — используется и в публичных маршрутах, и в храповик-тестах.
 */

/**
 * F41 (R21 P2): дефолтный TTL бюджетной ссылки — 14 дней.
 * Бессрочные ссылки (validUntil = NULL) запрещены: токен открывает смету с зубами/ценами/ФИО.
 * Паттерн — photo-bridge (случайный токен + expiresAt + 410 при истечении), но 15 минут
 * для согласования сметы нереалистичны — пациент принимает решение днями.
 */
export const BUDGET_LINK_DEFAULT_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/** TTL, назначаемый легаси-бессрочной ссылке при первом использовании. */
export const LEGACY_BUDGET_LINK_TTL_MS = BUDGET_LINK_DEFAULT_TTL_MS;

export interface BudgetLinkState {
	readonly status: string;
	readonly validUntil: Date | null;
}

/**
 * Решение о сроке жизни ссылки:
 * - `expired` — ссылка погашена (revoked) или её срок истёк → публичные хендлеры отвечают 410;
 * - `isLegacyEternal` — легаси-бессрочная ссылка (validUntil = NULL): при первом использовании
 *   ей назначается TTL (мягкая деградация), молча не ломается.
 */
export function evaluateBudgetLinkLifecycle(
	budget: BudgetLinkState,
	now: number,
): { readonly expired: boolean; readonly isLegacyEternal: boolean } {
	const expired =
		budget.status === "revoked" ||
		(budget.validUntil !== null && budget.validUntil.getTime() <= now);
	return {
		expired,
		isLegacyEternal: budget.validUntil === null && budget.status !== "revoked",
	};
}
