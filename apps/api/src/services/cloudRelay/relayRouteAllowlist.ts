/**
 * EDGE-SIDE MIRROR of the canonical relay route allowlist.
 *
 * Canonical SSOT: apps/cloud-relay/src/relayRouteAllowlist.ts (see its header for
 * the full contract). This deployable cannot import the cloud-relay source at
 * runtime (runner image boundary), so this module mirrors it byte-for-byte.
 * Drift between the two is a CI failure:
 * apps/cloud-relay/tests/relayAllowlistSsotAndFailClosed.test.ts (B6 / S4-1).
 *
 * When the canonical list changes: update this mirror in the same commit.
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
