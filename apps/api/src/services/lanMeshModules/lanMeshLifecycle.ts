import type {
	LanMeshPeerSummary,
	LanMeshRole,
	LanMeshTopologyManager,
} from "@dental/shared";
import {
	createMeshLeaseHeartbeatPacket,
	parseMeshDiscoveryBeacon,
	parseMeshLeaseHeartbeatPacket,
} from "@dental/shared";
import type { LanMeshLeaseHealthResult, LanMeshLogger } from "./lanMesh.types.js";
import { isPrivateIpv4 } from "../lanDiscoveryService.js";
import {
	broadcastMeshUdpPacket,
	type MeshUdpSocketState,
} from "./lanMeshTransport.js";

export function createTopologyEventHandlers(logger?: LanMeshLogger | undefined) {
	return {
		onPeerDiscovered: (peer: LanMeshPeerSummary): void => {
			logger?.info?.(
				`[LanMeshService] Discovered peer '${peer.nodeId}' (${peer.role}) at ${peer.ip}:${peer.port} [v${peer.appVersion}]`,
			);
		},
		onPeerLost: (nodeId: string): void => {
			logger?.warn?.(
				`[LanMeshService] Peer '${nodeId}' timed out or went offline.`,
			);
		},
		onMasterChanged: (newMaster: LanMeshPeerSummary | null): void => {
			if (newMaster) {
				logger?.info?.(
					`[LanMeshService] Active Master is now '${newMaster.nodeId}' (${newMaster.ip}:${newMaster.port})`,
				);
			} else {
				logger?.warn?.(
					"[LanMeshService] No active Master found in clinic LAN. Operating in offline survivable mode.",
				);
			}
		},
		onLeaseFailoverTriggered: (details: {
			deadMasterId: string | null;
			electedMasterId: string;
			isLocalElected: boolean;
			term: number;
		}): void => {
			logger?.warn?.(
				`[LanMeshService] Lease failover triggered: Primary Master '${details.deadMasterId}' dead. Elected temporary master '${details.electedMasterId}' (Term: ${details.term}, Local: ${details.isLocalElected})`,
			);
		},
	};
}

export interface MeshTimerSet {
	beaconTimer: NodeJS.Timeout | null;
	pruneTimer: NodeJS.Timeout | null;
	flushTimer: NodeJS.Timeout | null;
	leaseHeartbeatTimer: NodeJS.Timeout | null;
	leaseHealthCheckTimer: NodeJS.Timeout | null;
}

export function startUnrefInterval(fn: () => void, intervalMs: number): NodeJS.Timeout {
	const timer = setInterval(fn, intervalMs);
	timer.unref();
	return timer;
}

export function clearMeshTimerSet(timers: MeshTimerSet): void {
	const handles = [
		timers.beaconTimer,
		timers.leaseHeartbeatTimer,
		timers.leaseHealthCheckTimer,
		timers.pruneTimer,
		timers.flushTimer,
	];
	for (const t of handles) {
		if (t) clearInterval(t);
	}
	timers.beaconTimer = null;
	timers.leaseHeartbeatTimer = null;
	timers.leaseHealthCheckTimer = null;
	timers.pruneTimer = null;
	timers.flushTimer = null;
}

export function routeIncomingMeshUdpPacket(params: {
	msgBuffer: Buffer;
	nodeId: string;
	leaseSecret?: string | undefined;
	topologyManager: LanMeshTopologyManager;
	onNewPeerDiscovered: (ip: string, port: number) => void;
}): void {
	const lease = parseMeshLeaseHeartbeatPacket(params.msgBuffer);
	if (lease) {
		if (lease.masterNodeId !== params.nodeId) {
			params.topologyManager.processMasterLeaseHeartbeat(lease, params.leaseSecret, Date.now());
		}
		return;
	}

	const beacon = parseMeshDiscoveryBeacon(params.msgBuffer);
	if (!beacon || beacon.nodeId === params.nodeId) return;

	const isNew = !params.topologyManager.getPeer(beacon.nodeId);
	const accepted = params.topologyManager.processIncomingBeacon(beacon);

	if (accepted && isNew && isPrivateIpv4(beacon.ip)) {
		params.onNewPeerDiscovered(beacon.ip, beacon.port);
	}
}

export function emitLeaseHeartbeatPacket(params: {
	udpState: MeshUdpSocketState;
	udpPort: number;
	role: LanMeshRole;
	topologyManager: LanMeshTopologyManager;
}): void {
	if (!params.udpState.udpSocket && !params.udpState.usingSharedUdpSocket) return;
	if (params.role !== "master" && !params.topologyManager.isTemporaryMasterActive()) return;

	const lease = params.topologyManager.createLeaseHeartbeat();
	const packetBuffer = createMeshLeaseHeartbeatPacket(lease);
	broadcastMeshUdpPacket({
		state: params.udpState,
		udpPort: params.udpPort,
		packetBuffer,
		packetLabel: "lease heartbeat",
	});
}

export function evaluateLeaseHealthAndTimers(params: {
	now: number;
	nodeId: string;
	role: LanMeshRole;
	topologyManager: LanMeshTopologyManager;
	timers: MeshTimerSet;
	leaseHeartbeatIntervalMs: number;
	logger?: LanMeshLogger | undefined;
	broadcastHeartbeat: () => void;
}): LanMeshLeaseHealthResult {
	const health = params.topologyManager.checkMasterLeaseHealth(params.now);
	if (health.failoverTriggered && health.isLocalElected) {
		params.logger?.warn?.(
			`[LanMeshService] Failover triggered: Node '${params.nodeId}' elected as Temporary Master. Broadcasting signed lease heartbeats.`,
		);
		params.broadcastHeartbeat();
		if (!params.timers.leaseHeartbeatTimer) {
			params.timers.leaseHeartbeatTimer = startUnrefInterval(
				params.broadcastHeartbeat,
				params.leaseHeartbeatIntervalMs,
			);
		}
	} else if (
		!params.topologyManager.isTemporaryMasterActive() &&
		params.role !== "master" &&
		params.timers.leaseHeartbeatTimer
	) {
		clearInterval(params.timers.leaseHeartbeatTimer);
		params.timers.leaseHeartbeatTimer = null;
	}
	return health;
}
