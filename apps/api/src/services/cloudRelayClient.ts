/**
 * cloudRelayClient.ts — Stateless Edge NAT Traversal agent for local clinic Fastify API.
 * Uses 64 KiB binary chunked DCR1 streams with native Ed25519 signatures (zero Base64 in RAM)
 * while maintaining backward compatibility for legacy JSON HTTP_REQUEST/HTTP_RESPONSE frames.
 */

import type { FastifyInstance } from "fastify";
import { CloudRelayClient } from "./cloudRelay/relayClient.js";
import {
	ALLOWED_TUNNEL_ROUTE_PREFIXES,
	ALLOWED_TUNNEL_ROUTES,
	getCalibratedNow,
	getNetworkClockSkewMs,
	isRouteAllowedForTunnel,
	loadCloudRelayConfigFromEnv,
	setNetworkClockSkewMs,
} from "./cloudRelay/relaySecurity.js";
import {
	type CloudRelayConfig,
	RELAY_CHUNK_SIZE_BYTES,
	type RelayOutboundMessage,
	type TunnelRequestPayload,
	type TunnelResponsePayload,
} from "./cloudRelay/relayTypes.js";

export {
	ALLOWED_TUNNEL_ROUTE_PREFIXES,
	ALLOWED_TUNNEL_ROUTES,
	CloudRelayClient,
	getCalibratedNow,
	getNetworkClockSkewMs,
	isRouteAllowedForTunnel,
	loadCloudRelayConfigFromEnv,
	RELAY_CHUNK_SIZE_BYTES,
	setNetworkClockSkewMs,
};
export type {
	CloudRelayConfig,
	RelayOutboundMessage,
	TunnelRequestPayload,
	TunnelResponsePayload,
};

let activeClientInstance: CloudRelayClient | null = null;

export function getActiveCloudRelayClient(): CloudRelayClient | null {
	return activeClientInstance;
}

export function startCloudRelayClient(
	app?: FastifyInstance,
	configOverride?: Partial<CloudRelayConfig>,
): CloudRelayClient {
	if (activeClientInstance) {
		activeClientInstance.stop();
	}
	const baseConfig = loadCloudRelayConfigFromEnv();
	const config = { ...baseConfig, ...configOverride };
	activeClientInstance = new CloudRelayClient(config, app);
	activeClientInstance.start();
	return activeClientInstance;
}

export function stopCloudRelayClient(): void {
	if (activeClientInstance) {
		activeClientInstance.stop();
		activeClientInstance = null;
	}
}
