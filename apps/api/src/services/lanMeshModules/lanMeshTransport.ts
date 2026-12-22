import * as dgram from "node:dgram";
import * as http from "node:http";
import {
	DEFAULT_MESH_HTTP_PORTS,
	type LanMeshHandshakePayload,
} from "@dental/shared";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	browseMdnsDenteServers,
	getLanDiscoveryUdpSocket,
	getLocalLanAddresses,
	registerLanDiscoveryUdpListener,
	sendLanDiscoveryUdpPacket,
} from "../lanDiscoveryService.js";
import type { LanMeshLogger } from "./lanMesh.types.js";
import {
	buildSubnetCandidateIps,
	parseMeshHandshakeEnvelope,
} from "./lanMeshEnvelope.pure.js";

const meshLogger = createApiLogger("lanMeshService");

export interface MeshUdpSocketState {
	udpSocket: dgram.Socket | null;
	sharedUdpUnsubscribe: (() => void) | null;
	usingSharedUdpSocket: boolean;
}

export function initMeshUdpSocket(params: {
	udpPort: number;
	logger?: LanMeshLogger | undefined;
	onPacket: (msgBuffer: Buffer) => void;
}): MeshUdpSocketState {
	const sharedSocket = getLanDiscoveryUdpSocket();
	if (sharedSocket) {
		const sharedUdpUnsubscribe = registerLanDiscoveryUdpListener((msgBuffer) => {
			params.onPacket(msgBuffer);
		});
		params.logger?.info?.(
			`[LanMeshService] Attached to shared UDP discovery socket on port ${params.udpPort}`,
		);
		return {
			udpSocket: sharedSocket,
			sharedUdpUnsubscribe,
			usingSharedUdpSocket: true,
		};
	}

	try {
		const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });

		socket.on("error", (err) => {
			params.logger?.error?.(`[LanMeshService] UDP Socket error: ${err.message}`);
		});

		socket.on("message", (msgBuffer) => {
			params.onPacket(msgBuffer);
		});

		socket.bind(params.udpPort, () => {
			try {
				socket.setBroadcast(true);
				socket.addMembership("239.255.255.250");
			} catch (err) {
				params.logger?.warn?.(
					`[LanMeshService] Multicast membership notice: ${err instanceof Error ? err.message : String(err)}`,
				);
			}
		});

		return {
			udpSocket: socket,
			sharedUdpUnsubscribe: null,
			usingSharedUdpSocket: false,
		};
	} catch (err) {
		params.logger?.error?.(
			`[LanMeshService] Could not bind UDP discovery socket on port ${params.udpPort}: ${err instanceof Error ? err.message : String(err)}`,
		);
		return {
			udpSocket: null,
			sharedUdpUnsubscribe: null,
			usingSharedUdpSocket: false,
		};
	}
}

export function closeMeshUdpSocket(
	state: MeshUdpSocketState,
	logger?: LanMeshLogger | undefined,
): MeshUdpSocketState {
	if (state.sharedUdpUnsubscribe) {
		state.sharedUdpUnsubscribe();
	}
	if (state.udpSocket && !state.usingSharedUdpSocket) {
		try {
			state.udpSocket.close();
		} catch (err) {
			logger?.warn?.(
				`[LanMeshService] Error closing UDP socket: ${err instanceof Error ? err.message : String(err)}`,
			);
		}
	}
	return {
		udpSocket: null,
		sharedUdpUnsubscribe: null,
		usingSharedUdpSocket: false,
	};
}

export function broadcastMeshUdpPacket(params: {
	state: MeshUdpSocketState;
	udpPort: number;
	packetBuffer: Buffer;
	packetLabel: string;
}): void {
	if (params.state.usingSharedUdpSocket) {
		void sendLanDiscoveryUdpPacket(params.packetBuffer, params.udpPort, "239.255.255.250");
		void sendLanDiscoveryUdpPacket(params.packetBuffer, params.udpPort, "255.255.255.255", true);
		return;
	}
	if (!params.state.udpSocket) return;

	try {
		params.state.udpSocket.send(
			params.packetBuffer,
			0,
			params.packetBuffer.length,
			params.udpPort,
			"239.255.255.250",
		);
	} catch (err) {
		meshLogger.debug(
			{ err: safeLogError(err) },
			`LAN mesh multicast ${params.packetLabel} skipped`,
		);
	}

	try {
		params.state.udpSocket.send(
			params.packetBuffer,
			0,
			params.packetBuffer.length,
			params.udpPort,
			"255.255.255.255",
		);
	} catch (err) {
		meshLogger.debug(
			{ err: safeLogError(err) },
			`LAN mesh broadcast ${params.packetLabel} skipped`,
		);
	}
}

export async function probeHttpDiscoveryEndpoint(
	ip: string,
	port: number,
	onDiscovered: (ip: string, port: number) => void,
	signal?: AbortSignal | undefined,
): Promise<boolean> {
	if (signal?.aborted) return false;
	return new Promise<boolean>((resolve) => {
		let settled = false;
		const finish = (ok: boolean): void => {
			if (settled) return;
			settled = true;
			if (signal) {
				signal.removeEventListener("abort", onAbort);
			}
			resolve(ok);
		};
		const req = http.request(
			{
				hostname: ip,
				port,
				path: "/api/health/discovery",
				method: "GET",
				timeout: 250,
			},
			(res) => {
				if (res.statusCode && res.statusCode >= 200 && res.statusCode < 400) {
					onDiscovered(ip, port);
					finish(true);
				} else {
					finish(false);
				}
				res.resume();
			},
		);
		const onAbort = (): void => {
			req.destroy();
			finish(false);
		};
		if (signal) {
			signal.addEventListener("abort", onAbort, { once: true });
		}

		req.on("error", () => finish(false));
		req.on("timeout", () => {
			req.destroy();
			finish(false);
		});
		req.end();
	});
}

export async function probeSubnetHttpPeers(params: {
	apiPort: number;
	targetPorts?: readonly number[] | undefined;
	signal?: AbortSignal | undefined;
	onDiscovered: (ip: string, port: number) => void;
}): Promise<string[]> {
	if (params.signal?.aborted) return [];
	const targetPorts = params.targetPorts ?? DEFAULT_MESH_HTTP_PORTS;
	const discovered: string[] = [];
	const localAddresses = getLocalLanAddresses();
	const primaryIp = localAddresses[0] || "127.0.0.1";
	const candidates = buildSubnetCandidateIps(primaryIp);

	const targets: Array<{ ip: string; port: number }> = [];
	try {
		const mdnsServers = await browseMdnsDenteServers(400);
		if (params.signal?.aborted) return [];
		for (const svc of mdnsServers) {
			if (svc.address === primaryIp && svc.apiPort === params.apiPort) continue;
			if (!targets.some((t) => t.ip === svc.address && t.port === svc.apiPort)) {
				targets.push({ ip: svc.address, port: svc.apiPort });
			}
		}
	} catch (err) {
		meshLogger.debug(
			{ err: safeLogError(err) },
			"Best-effort mDNS enrichment skipped before HTTP probe",
		);
	}

	for (const ip of candidates) {
		for (const port of targetPorts) {
			if ((ip === "127.0.0.1" || ip === primaryIp) && port === params.apiPort) continue;
			if (!targets.some((t) => t.ip === ip && t.port === port)) {
				targets.push({ ip, port });
			}
		}
	}

	const concurrency = 16;
	for (let i = 0; i < targets.length; i += concurrency) {
		if (params.signal?.aborted) break;
		const batch = targets.slice(i, i + concurrency);
		const results = await Promise.all(
			batch.map(async (target) => ({
				target,
				ok: await probeHttpDiscoveryEndpoint(
					target.ip,
					target.port,
					params.onDiscovered,
					params.signal,
				),
			})),
		);
		for (const item of results) {
			if (item.ok) {
				discovered.push(`${item.target.ip}:${item.target.port}`);
			}
		}
	}

	return discovered;
}

export async function postPeerHandshakeRequest(params: {
	peerIp: string;
	peerPort: number;
	payload: LanMeshHandshakePayload;
	headers: Record<string, string | number>;
	onHandshake: (remote: LanMeshHandshakePayload) => void;
}): Promise<boolean> {
	const payloadBytes = Buffer.from(JSON.stringify(params.payload), "utf8");

	return new Promise<boolean>((resolve) => {
		const req = http.request(
			{
				hostname: params.peerIp,
				port: params.peerPort,
				path: "/api/network/lan-mesh/handshake",
				method: "POST",
				headers: params.headers,
				timeout: 800,
			},
			(res) => {
				let data = "";
				res.setEncoding("utf8");
				res.on("data", (chunk) => (data += chunk));
				res.on("end", () => {
					try {
						const rawResponse: unknown = JSON.parse(data);
						const handshake = parseMeshHandshakeEnvelope(rawResponse);
						if (handshake) {
							params.onHandshake(handshake);
							resolve(true);
							return;
						}
					} catch (err) {
						meshLogger.debug(
							{
								err: safeLogError(err),
								peerIp: params.peerIp,
								peerPort: params.peerPort,
							},
							"Peer handshake JSON parse failed",
						);
					}
					resolve(false);
				});
			},
		);

		req.on("error", () => resolve(false));
		req.on("timeout", () => {
			req.destroy();
			resolve(false);
		});
		req.write(payloadBytes);
		req.end();
	});
}

export async function postMasterMutationsBatch(params: {
	masterIp: string;
	masterPort: number;
	bodyBytes: Buffer;
	headers: Record<string, string | number>;
	timeoutMs: number;
}): Promise<boolean> {
	return new Promise<boolean>((resolve) => {
		const req = http.request(
			{
				hostname: params.masterIp,
				port: params.masterPort,
				path: "/api/network/lan-mesh/mutations",
				method: "POST",
				headers: params.headers,
				timeout: params.timeoutMs,
			},
			(res) => {
				resolve(Boolean(res.statusCode && res.statusCode >= 200 && res.statusCode < 300));
				res.resume();
			},
		);

		req.on("error", () => resolve(false));
		req.on("timeout", () => {
			req.destroy();
			resolve(false);
		});
		req.write(params.bodyBytes);
		req.end();
	});
}
