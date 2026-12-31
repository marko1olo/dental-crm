import { generateUuidV7 } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { logger } from "../../../utils/logger";
import { isAllowedLanMeshBaseUrl, lanMeshReplicationService } from "../lanMeshReplicationService";

const PEER_RELAY_TIMEOUT_MS = 5_000;

function isPrivateOrLocalPeerHost(hostname: string): boolean {
	const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
	if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".local")) {
		return true;
	}
	const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
	if (!m) return false;
	const a = Number(m[1]);
	const b = Number(m[2]);
	const c = Number(m[3]);
	const d = Number(m[4]);
	if ([a, b, c, d].some((oct) => !Number.isInteger(oct) || oct < 0 || oct > 255)) {
		return false;
	}
	return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

function isSafeLanPeerRelayUrl(rawUrl: string): boolean {
	if (!isAllowedLanMeshBaseUrl(rawUrl)) return false;
	try {
		const parsed = new URL(rawUrl);
		if (parsed.username || parsed.password) return false;
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
		return isPrivateOrLocalPeerHost(parsed.hostname);
	} catch (err: unknown) {
		logger.warn("[LanP2PDispatcher] Rejected malformed LAN peer relay URL", err);
		return false;
	}
}

export function relayMessageToPeers(
	message: unknown,
	currentNodeId: string,
	customFetch?: typeof fetch,
	organizationId?: string,
): boolean {
	const knownPeers = lanMeshReplicationService.getKnownPeers();
	if (knownPeers.length === 0) return false;

	const fetchFn = customFetch || (typeof fetch !== "undefined" ? fetch : null);
	if (!fetchFn) return false;

	const expectedOrgId = organizationId?.trim() || "";
	let sent = false;
	for (const peer of knownPeers) {
		if (peer.nodeId === currentNodeId) continue;
		const peerOrgId = typeof peer.organizationId === "string" ? peer.organizationId.trim() : "";
		if (!expectedOrgId || expectedOrgId === "default-org" || !peerOrgId || peerOrgId !== expectedOrgId) {
			logger.warn("[LanP2PDispatcher] Blocked peer relay due to organization scope mismatch", {
				peerNodeId: peer.nodeId,
			});
			continue;
		}
		if (!isSafeLanPeerRelayUrl(peer.baseUrl)) {
			logger.warn("[LanP2PDispatcher] Blocked peer relay to disallowed URL", {
				peerNodeId: peer.nodeId,
			});
			continue;
		}
		try {
			const url = `${peer.baseUrl.replace(/\/+$/, "")}/api/lan/p2p/dispatch`;
			const signal =
				typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
					? AbortSignal.timeout(PEER_RELAY_TIMEOUT_MS)
					: undefined;
			fetchFn(url, {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify(message),
				...(signal ? { signal } : {}),
			}).catch((err: unknown) => {
				logger.warn("[LanP2PDispatcher] Peer relay fetch failed", err);
			});
			sent = true;
		} catch (err: unknown) {
			logger.warn("[LanP2PDispatcher] Error initiating peer relay", err);
		}
	}
	return sent;
}
