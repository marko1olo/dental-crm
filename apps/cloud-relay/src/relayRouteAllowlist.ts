/**
 * CANONICAL SSOT: relay route allowlist — the single authoritative list of URL
 * prefixes the cloud relay accepts for edge tunneling.
 *
 * Consumers:
 *  - apps/cloud-relay (server-side gate, re-exported from chunkProtocol.ts as ALLOWED_RELAY_ROUTES)
 *  - apps/api (edge-side tunnel gate, mirrored in src/services/cloudRelay/relayRouteAllowlist.ts)
 *
 * The two deployables cannot import from each other at runtime (the cloud-relay
 * runner image ships only its own dist + control-plane), so the API side holds a
 * byte-equal mirror. Drift between canonical and mirror is a CI failure:
 * apps/cloud-relay/tests/relayAllowlistSsotAndFailClosed.test.ts (B6 / S4-1).
 *
 * When changing this list: update BOTH modules in the same commit, in lockstep.
 */

export interface RelayRouteAllowlistEntry {
	readonly path: string;
	readonly exact?: boolean;
}

export const RELAY_ROUTE_ALLOWLIST: readonly RelayRouteAllowlistEntry[] = [
	{ path: "/health", exact: true },
	{ path: "/api/health", exact: true },
	{ path: "/api/clinical/dental-lab/presets", exact: true },
	{ path: "/api/photo-bridge", exact: false },
	{ path: "/api/portal/lab-order", exact: false },
	{ path: "/api/lab/portal", exact: false },
	{ path: "/api/lab-exchange/partner", exact: false },
	{ path: "/api/portal/scans", exact: false },
	{ path: "/api/portal/direct-storage", exact: false },
	{ path: "/api/portal/appointments", exact: false },
	{ path: "/api/portal/documents", exact: false },
	{ path: "/api/portal/payments", exact: false },
	{ path: "/api/portal/profile", exact: false },
	{ path: "/api/portal/family", exact: false },
	{ path: "/api/portal/tax-certificates", exact: false },
	{ path: "/api/portal/push", exact: false },
	{ path: "/api/portal/push-subscriptions", exact: true },
	{ path: "/api/portal/get-app", exact: false },
	{ path: "/api/portal/ortho/checkins", exact: false },
	{ path: "/api/public/booking", exact: false },
	{ path: "/api/public-booking", exact: false },
	{ path: "/api/public/implant-passport", exact: false },
	{ path: "/api/public/consents", exact: false },
	{ path: "/api/public/portal", exact: false },
	{ path: "/api/public/budget", exact: false },
	{ path: "/api/public/budgets", exact: false },
	{ path: "/api/warranty", exact: false },
	{ path: "/api/installments", exact: false },
	{ path: "/api/p", exact: false },
	{ path: "/api/whatsapp/webhook", exact: false },
	{ path: "/api/telegram/webhook", exact: false },
	{ path: "/api/max/webhook", exact: false },
	{ path: "/api/vk/webhook", exact: false },
	{ path: "/api/sbp/webhook", exact: false },
	{ path: "/api/integrations/prodoctorov", exact: false },
	{ path: "/api/integrations/sberhealth", exact: false },
	{ path: "/api/integrations/napopravku", exact: false },
	{ path: "/api/integrations/yandex-maps", exact: false },
	{ path: "/api/demo", exact: false },
	{ path: "/api/checkout", exact: false },
	{ path: "/api/partner", exact: false },
	{ path: "/api/v1/webhooks", exact: false },
	{ path: "/api/webhooks/booking", exact: false },
	{ path: "/api/webhooks/telegram", exact: false },
	{ path: "/api/webhooks/max", exact: false },
	{ path: "/api/webhooks/vk", exact: false },
	{ path: "/api/webhooks/whatsapp", exact: false },
	{ path: "/api/webhooks/sbp", exact: false },
	{ path: "/api/webhooks/sber", exact: false },
	{ path: "/api/offsite-vault", exact: false },
];
