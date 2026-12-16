/**
 * Единая точка конфигурации витрины (SSOT для домена и внешних контуров).
 * Никаких env-снифов: переопределения подаются только типизированным инжектом
 * `window.__DENTE_SITE_CONFIG__` при деплое.
 */

export const SITE_URL = "https://dentecrm.ru";

/** Адрес живой песочницы демо (роль/preset пробрасываются туда из /demo). */
export const DEMO_SANDBOX_URL = "https://demo.dentecrm.ru";

/**
 * Версия поручения по 152-ФЗ. ДОЛЖНА совпадать с дефолтом dpaVersion
 * в SaasCheckoutInputSchema (apps/control-plane/src/types/controlPlaneTypes.ts).
 */
export const DPA_VERSION = "152fz-art6-2026.1";

declare global {
	interface Window {
		readonly __DENTE_SITE_CONFIG__?: { readonly checkoutApiBaseUrl?: string | undefined } | undefined;
	}
}

/** Эндпоинт боевого чекаута: relay-контур за тем же происхождением или типизированный оверрайд деплоя. */
export function getCheckoutApiEndpoint(): string {
	const base = typeof window === "undefined" ? undefined : window.__DENTE_SITE_CONFIG__?.checkoutApiBaseUrl;
	if (base) {
		return `${base.replace(/\/+$/, "")}/checkout`;
	}
	return "/api/control-plane/checkout";
}
