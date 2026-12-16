import * as crypto from "node:crypto";
import {
	createMeshDiscoveryBeacon,
	DEFAULT_LEASE_HEARTBEAT_INTERVAL_MS,
	DEFAULT_MESH_HTTP_PORTS,
	DEFAULT_MESH_UDP_PORT,
	type LanMeshHandshakePayload,
	type LanMeshPeerSummary,
	type LanMeshRole,
	LanMeshTopologyManager,
	type LocalMutationRingBuffer,
	type MeshSyncStatusBadge,
	VectorClockEngine,
} from "@dental/shared";
import { getPrimaryLanIp } from "../lanDiscoveryService.js";
import { createApiLogger } from "../../observability/logger.js";
import { logAndCountRejection } from "../../observability/detachedPromise.js";

/** F26: изолированный логгер для плавающих mesh-промисов. */
const meshVoidLogger = createApiLogger("lanMeshOrchestrator");
/** F26: единый catch-хвост для плавающих mesh-промисов: лог + метрика, процесс живёт. */
function catchMeshVoid(context: Record<string, unknown>) {
	return logAndCountRejection(
		meshVoidLogger,
		"LAN mesh background promise failed",
		context,
	);
}
import type {
	LanMeshIncomingHandshakeResult,
	LanMeshLeaseHealthResult,
	LanMeshLogger,
	LanMeshServiceConfig,
	LanMeshSubmitMutationParams,
	LanMeshSubmitMutationResult,
} from "./lanMesh.types.js";
import {
	buildInternalAuthHeaders,
	parseLanMeshRole,
	resolveRuntimeAppVersion,
	resolveRuntimeSchemaVersion,
} from "./lanMeshEnvelope.pure.js";
import {
	clearMeshTimerSet,
	createTopologyEventHandlers,
	emitLeaseHeartbeatPacket,
	evaluateLeaseHealthAndTimers,
	type MeshTimerSet,
	routeIncomingMeshUdpPacket,
	startUnrefInterval,
} from "./lanMeshLifecycle.js";
import {
	flushMeshOfflineQueue,
	submitMeshMutation,
} from "./lanMeshMutationCoordinator.js";
import {
	broadcastMeshUdpPacket,
	closeMeshUdpSocket,
	initMeshUdpSocket,
	type MeshUdpSocketState,
	postPeerHandshakeRequest,
	probeSubnetHttpPeers,
} from "./lanMeshTransport.js";

export class LanMeshService {
	readonly nodeId: string;
	readonly clinicId: string;
	readonly role: LanMeshRole;
	readonly appVersion: string;
	readonly schemaVersion: number | string;
	readonly apiPort: number;
	readonly udpPort: number;

	private readonly topologyManager: LanMeshTopologyManager;
	private readonly vectorClockEngine: VectorClockEngine;
	private readonly logger?: LanMeshLogger | undefined;
	private readonly enableLeaseFailover: boolean;
	private readonly leaseSecret?: string | undefined;
	private readonly leaseHeartbeatIntervalMs: number;
	private readonly leaseFailoverCheckIntervalMs: number;

	private udpState: MeshUdpSocketState = {
		udpSocket: null,
		sharedUdpUnsubscribe: null,
		usingSharedUdpSocket: false,
	};
	private readonly timers: MeshTimerSet = {
		beaconTimer: null,
		pruneTimer: null,
		flushTimer: null,
		leaseHeartbeatTimer: null,
		leaseHealthCheckTimer: null,
	};
	private isRunning = false;

	constructor(config: LanMeshServiceConfig = {}) {
		this.nodeId =
			config.nodeId ||
			process.env.DENTE_NODE_ID ||
			`node-${crypto.randomUUID().slice(0, 8)}`;
		this.clinicId =
			config.clinicId || process.env.DENTE_CLINIC_ID || "unassigned-clinic";
		this.role =
			config.role || parseLanMeshRole(process.env.DENTE_NODE_ROLE) || "doctor";
		this.appVersion = config.appVersion || resolveRuntimeAppVersion();
		this.schemaVersion = config.schemaVersion || resolveRuntimeSchemaVersion();
		this.apiPort =
			config.apiPort || Number.parseInt(process.env.API_PORT || "4100", 10);
		this.udpPort =
			config.udpPort ||
			Number.parseInt(
				process.env.DENTE_MESH_UDP_PORT || String(DEFAULT_MESH_UDP_PORT),
				10,
			);
		this.logger = config.logger;

		this.enableLeaseFailover =
			config.enableLeaseFailover ??
			process.env.DENTE_MESH_ENABLE_LEASE_FAILOVER === "true";
		this.leaseSecret = config.leaseSecret;
		this.leaseHeartbeatIntervalMs =
			config.leaseHeartbeatIntervalMs || DEFAULT_LEASE_HEARTBEAT_INTERVAL_MS;
		this.leaseFailoverCheckIntervalMs = config.leaseFailoverCheckIntervalMs || 2500;
		this.vectorClockEngine = config.vectorClockEngine || new VectorClockEngine();

		this.topologyManager = new LanMeshTopologyManager({
			nodeId: this.nodeId,
			clinicId: this.clinicId,
			role: this.role,
			ip: getPrimaryLanIp(),
			port: this.apiPort,
			appVersion: this.appVersion,
			schemaVersion: this.schemaVersion,
			enableLeaseFailover: this.enableLeaseFailover,
			leaseSecret: this.leaseSecret,
			leaseDurationMs: this.leaseHeartbeatIntervalMs,
			...createTopologyEventHandlers(this.logger),
		});
	}

	getTopology(): LanMeshTopologyManager {
		return this.topologyManager;
	}

	getStatusBadge(): MeshSyncStatusBadge {
		return this.topologyManager.getStatusBadge();
	}

	getKnownPeers(): LanMeshPeerSummary[] {
		return this.topologyManager.getPeerSummaries();
	}

	start(): { stop: () => void } {
		if (this.isRunning) {
			return { stop: () => this.stop() };
		}
		this.isRunning = true;

		this.udpState = initMeshUdpSocket({
			udpPort: this.udpPort,
			logger: this.logger,
			onPacket: (msgBuffer) => this.handleIncomingUdpPacket(msgBuffer),
		});

		this.broadcastBeacon();
		this.timers.beaconTimer = startUnrefInterval(() => {
			this.broadcastBeacon();
		}, 3000);

		if (this.role === "master") {
			this.broadcastLeaseHeartbeat();
			this.timers.leaseHeartbeatTimer = startUnrefInterval(() => {
				this.broadcastLeaseHeartbeat();
			}, this.leaseHeartbeatIntervalMs);
		}

		if (this.enableLeaseFailover) {
			this.timers.leaseHealthCheckTimer = startUnrefInterval(() => {
				this.checkMasterLeaseHealth();
			}, this.leaseFailoverCheckIntervalMs);
		}

		this.timers.pruneTimer = startUnrefInterval(() => {
			this.topologyManager.pruneStalePeers();
		}, 5000);

		this.timers.flushTimer = startUnrefInterval(() => {
			// F26: бросок очереди мутаций не должен ронять API — catch+лог (см. R24 P2).
			void this.flushOfflineMutationQueue().catch(
				catchMeshVoid({ op: "flushOfflineMutationQueue", nodeId: this.nodeId }),
			);
		}, 4000);

		void this.probeSubnetHttp().catch(
			catchMeshVoid({ op: "probeSubnetHttp", nodeId: this.nodeId }),
		);

		this.logger?.info?.(
			`[LanMeshService] Started LAN Mesh Node '${this.nodeId}' (Role: ${this.role}, Clinic: ${this.clinicId}, API: ${this.apiPort}, UDP: ${this.udpPort})`,
		);

		return { stop: () => this.stop() };
	}

	stop(): void {
		this.isRunning = false;
		clearMeshTimerSet(this.timers);
		this.udpState = closeMeshUdpSocket(this.udpState, this.logger);
		this.logger?.info?.(`[LanMeshService] Stopped LAN Mesh Node '${this.nodeId}'`);
	}

	private handleIncomingUdpPacket(msgBuffer: Buffer): void {
		routeIncomingMeshUdpPacket({
			msgBuffer,
			nodeId: this.nodeId,
			leaseSecret: this.leaseSecret,
			topologyManager: this.topologyManager,
			onNewPeerDiscovered: (ip, port) => {
				void this.performHandshakeWithPeer(ip, port).catch(
					catchMeshVoid({ op: "performHandshakeWithPeer", nodeId: this.nodeId, ip, port }),
				);
			},
		});
	}

	broadcastLeaseHeartbeat(): void {
		emitLeaseHeartbeatPacket({
			udpState: this.udpState,
			udpPort: this.udpPort,
			role: this.role,
			topologyManager: this.topologyManager,
		});
	}

	checkMasterLeaseHealth(now = Date.now()): LanMeshLeaseHealthResult {
		return evaluateLeaseHealthAndTimers({
			now,
			nodeId: this.nodeId,
			role: this.role,
			topologyManager: this.topologyManager,
			timers: this.timers,
			leaseHeartbeatIntervalMs: this.leaseHeartbeatIntervalMs,
			logger: this.logger,
			broadcastHeartbeat: () => this.broadcastLeaseHeartbeat(),
		});
	}

	getVectorClockEngine(): VectorClockEngine {
		return this.vectorClockEngine;
	}

	getRingBuffer(): LocalMutationRingBuffer {
		return this.topologyManager.getRingBuffer();
	}

	isTemporaryMasterActive(): boolean {
		return this.topologyManager.isTemporaryMasterActive();
	}

	broadcastBeacon(): void {
		if (!this.udpState.udpSocket && !this.udpState.usingSharedUdpSocket) return;
		const beaconBuffer = createMeshDiscoveryBeacon({
			nodeId: this.nodeId,
			clinicId: this.clinicId,
			role: this.role,
			ip: getPrimaryLanIp(),
			port: this.apiPort,
			appVersion: this.appVersion,
			schemaVersion: this.schemaVersion,
		});
		broadcastMeshUdpPacket({
			state: this.udpState,
			udpPort: this.udpPort,
			packetBuffer: beaconBuffer,
			packetLabel: "discovery beacon",
		});
	}

	async probeSubnetHttp(
		targetPorts: readonly number[] = DEFAULT_MESH_HTTP_PORTS,
	): Promise<string[]> {
		return probeSubnetHttpPeers({
			apiPort: this.apiPort,
			targetPorts,
			onDiscovered: (ip, port) => {
				void this.performHandshakeWithPeer(ip, port).catch(
					catchMeshVoid({ op: "performHandshakeWithPeer", nodeId: this.nodeId, ip, port }),
				);
			},
		});
	}

	async performHandshakeWithPeer(peerIp: string, peerPort: number): Promise<boolean> {
		const payload = this.topologyManager.createHandshakePayload();
		const payloadBytes = Buffer.from(JSON.stringify(payload), "utf8");
		return postPeerHandshakeRequest({
			peerIp,
			peerPort,
			payload,
			headers: buildInternalAuthHeaders(this.clinicId, this.nodeId, {
				"Content-Type": "application/json",
				"Content-Length": payloadBytes.length,
			}),
			onHandshake: (remote) => {
				this.topologyManager.processIncomingHandshake(remote);
			},
		});
	}

	handleIncomingHandshake(
		remotePayload: LanMeshHandshakePayload,
	): LanMeshIncomingHandshakeResult {
		const result = this.topologyManager.processIncomingHandshake(remotePayload);
		return {
			ok: result.accepted,
			compatibility: result.compatibility,
			handshake: result.localResponse,
		};
	}

	async submitMutation(
		params: LanMeshSubmitMutationParams,
	): Promise<LanMeshSubmitMutationResult> {
		return submitMeshMutation({
			clinicId: this.clinicId,
			nodeId: this.nodeId,
			role: this.role,
			topologyManager: this.topologyManager,
			vectorClockEngine: this.vectorClockEngine,
			logger: this.logger,
			params,
		});
	}

	async flushOfflineMutationQueue(): Promise<number> {
		return flushMeshOfflineQueue({
			clinicId: this.clinicId,
			nodeId: this.nodeId,
			topologyManager: this.topologyManager,
			logger: this.logger,
		});
	}
}
