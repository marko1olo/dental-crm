/**
 * Bounded state registry for active edge clinic WebSocket sessions,
 * active streaming requests, and replay-protection nonces.
 */

import { createHash, type Hash, type KeyObject } from "node:crypto";
import { PassThrough } from "node:stream";
import type { WebSocket } from "ws";
import { BoundedTtlMap } from "./boundedTtlMap.js";
import { RELAY_CHUNK_SIZE_BYTES } from "./chunkProtocol.js";

export interface EdgeClinicConnection {
	readonly clinicId: string;
	readonly ws: WebSocket;
	readonly connectedAtMs: number;
	readonly protocolVersion: number;
	readonly publicKey?: KeyObject | string | undefined;
	readonly authMode?: "ed25519" | "shared_bearer" | undefined;
	readonly appVersion?: string | undefined;
	readonly remoteStaffAccessEnabled?: boolean | undefined;
	lastHeartbeatAtMs: number;
	missedPongs: number;
}

export interface PendingStreamRelay {
	readonly streamId: string;
	readonly clinicId: string;
	readonly edgeWs?: WebSocket | undefined;
	readonly controller: AbortController;
	readonly bodyStream: PassThrough;
	readonly createdAtMs: number;
	expectedSeq: number;
	bytesReceived: number;
	readonly bodyHasher: Hash;
	headerReceived: boolean;
	completed: boolean;
	failedError: Error | null;
	onHead: (statusCode: number, headers: Record<string, string>, hasBody: boolean) => void;
	onError: (err: Error) => void;
}

export interface RelayRegistryOptions {
	readonly maxClinics?: number | undefined;
	readonly clinicSessionTtlMs?: number | undefined;
	readonly maxPendingStreams?: number | undefined;
	readonly pendingStreamTtlMs?: number | undefined;
	readonly maxNonces?: number | undefined;
	readonly nonceTtlMs?: number | undefined;
}

export class RelayRegistry {
	public readonly clinics: BoundedTtlMap<string, EdgeClinicConnection>;
	public readonly pendingStreams: BoundedTtlMap<string, PendingStreamRelay>;
	public readonly seenNonces: BoundedTtlMap<string, true>;

	constructor(options: RelayRegistryOptions = {}) {
		this.clinics = new BoundedTtlMap<string, EdgeClinicConnection>({
			maxEntries: options.maxClinics ?? 2_000,
			ttlMs: options.clinicSessionTtlMs ?? 6 * 60 * 60 * 1000,
			onEvict: (_clinicId, conn, reason) => {
				if (reason === "ttl" || reason === "capacity") {
					try {
						if (conn.ws.readyState === conn.ws.OPEN) {
							conn.ws.close(1001, "Edge session evicted");
						}
					} catch {
						// Socket already closed during eviction
					}
				}
			},
		});

		this.pendingStreams = new BoundedTtlMap<string, PendingStreamRelay>({
			maxEntries: options.maxPendingStreams ?? 4_096,
			ttlMs: options.pendingStreamTtlMs ?? 120_000,
			onEvict: (_streamId, pending, reason) => {
				if (!pending.completed && reason !== "clear") {
					pending.completed = true;
					const err = new Error(`Relay stream evicted (${reason})`);
					pending.controller.abort(err);
					if (pending.headerReceived) {
						pending.bodyStream.destroy(err);
					} else {
						pending.bodyStream.destroy();
					}
					pending.onError(err);
				}
			},
		});

		this.seenNonces = new BoundedTtlMap<string, true>({
			maxEntries: options.maxNonces ?? 20_000,
			ttlMs: options.nonceTtlMs ?? 10 * 60 * 1000,
			touchOnGet: false,
		});
	}

	public registerClinic(conn: EdgeClinicConnection): boolean {
		const previous = this.clinics.get(conn.clinicId);
		if (
			previous &&
			previous.ws !== conn.ws &&
			(previous.ws.readyState === previous.ws.OPEN ||
				previous.ws.readyState === previous.ws.CONNECTING)
		) {
			const canSupersede =
				conn.authMode === "ed25519"
					? Boolean(conn.publicKey)
					: conn.authMode === undefined && Boolean(conn.publicKey);
			if (!canSupersede) {
				return false;
			}
			previous.ws.close(1000, "Superseded by new edge connection");
		}
		this.clinics.set(conn.clinicId, conn);
		return true;
	}

	public removeClinicIfMatches(clinicId: string, ws: WebSocket): void {
		const current = this.clinics.get(clinicId);
		if (current && current.ws === ws) {
			this.clinics.delete(clinicId);
		}
	}

	public createPendingStream(params: {
		readonly streamId: string;
		readonly clinicId: string;
		readonly edgeWs?: WebSocket | undefined;
		readonly timeoutMs: number;
		readonly onHead: (statusCode: number, headers: Record<string, string>, hasBody: boolean) => void;
		readonly onError: (err: Error) => void;
	}): PendingStreamRelay {
		const controller = new AbortController();
		const bodyStream = new PassThrough({
			highWaterMark: 4 * RELAY_CHUNK_SIZE_BYTES,
		});
		bodyStream.on("error", (streamErr) => {
			if (!entry.completed) {
				entry.completed = true;
				entry.onError(streamErr instanceof Error ? streamErr : new Error(String(streamErr)));
			}
		});

		const timer = setTimeout(() => {
			const timeoutErr = new Error(`Edge relay stream timed out after ${params.timeoutMs}ms`);
			this.failPendingStream(params.streamId, timeoutErr);
		}, params.timeoutMs);
		timer.unref();

		controller.signal.addEventListener(
			"abort",
			() => {
				clearTimeout(timer);
			},
			{ once: true },
		);

		const entry: PendingStreamRelay = {
			streamId: params.streamId,
			clinicId: params.clinicId,
			edgeWs: params.edgeWs,
			controller,
			bodyStream,
			createdAtMs: Date.now(),
			expectedSeq: 0,
			bytesReceived: 0,
			bodyHasher: createHash("sha256"),
			headerReceived: false,
			completed: false,
			failedError: null,
			onHead: params.onHead,
			onError: params.onError,
		};

		this.pendingStreams.set(params.streamId, entry, params.timeoutMs + 5_000);
		return entry;
	}

	public failPendingStream(streamId: string, err: Error): void {
		const pending = this.pendingStreams.get(streamId);
		if (!pending || pending.completed) return;
		pending.completed = true;
		pending.failedError = err;
		this.pendingStreams.delete(streamId);
		pending.controller.abort(err);
		if (pending.headerReceived) {
			pending.bodyStream.destroy(err);
		} else {
			pending.bodyStream.destroy();
		}
		pending.onError(err);
	}

	public completePendingStream(streamId: string): void {
		const pending = this.pendingStreams.get(streamId);
		if (!pending || pending.completed) return;
		pending.completed = true;
		this.pendingStreams.delete(streamId);
		pending.controller.abort();
		pending.bodyStream.end();
	}

	public clearAll(): void {
		for (const [, pending] of this.pendingStreams.entries()) {
			if (!pending.completed) {
				pending.completed = true;
				const err = new Error("Cloud relay server shutting down");
				pending.controller.abort(err);
				if (pending.headerReceived) {
					pending.bodyStream.destroy(err);
				} else {
					pending.bodyStream.destroy();
				}
				pending.onError(err);
			}
		}
		this.pendingStreams.clear();
		for (const [, conn] of this.clinics.entries()) {
			try {
				if (conn.ws.readyState === conn.ws.OPEN) {
					conn.ws.close(1001, "Cloud relay shutdown");
				}
			} catch {
				// Ignore close errors during shutdown
			}
		}
		this.clinics.clear();
		this.seenNonces.clear();
	}
}
