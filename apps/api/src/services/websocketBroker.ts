import crypto from "node:crypto";
import pg from "pg";
import type { WebSocket } from "ws";
import { z } from "zod";
import {
	isPgBouncerTransactionMode,
	pool,
	resolveDirectDatabaseUrl,
	resolveSessionSafeDatabaseUrl,
} from "../db/client.js";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { invalidateStaffSessionCache } from "../security/identity.js";
import {
	type ClinicalAccessExtra,
	evaluateClinicalAccess,
	stripDiagnosisPayload,
} from "../security/medicalSecrecyWarden.js";
import { invalidateRoleMatrixCache } from "../security/permissionsModules/permissionGuards.js";
import { ValkeyPubSubBridge } from "./valkeyPubSubBridge.js";

const logger = createApiLogger("wsBroker");

const PG_CHANNEL_REALTIME = "dente_realtime_events";
const PG_CHANNEL_SESSION_REVOKED = "dente_session_revoked";
const PG_CHANNEL_SETTINGS_CHANGED = "dente_settings_changed";

const pgSettingsChangedSchema = z.object({
	organizationId: z.string().min(1),
	batchId: z.string().optional(),
	keys: z.array(z.string()).optional(),
});
const MAX_PG_NOTIFY_BYTES = 7500;
const PRESENCE_TTL_MS = 45_000;

export type WsPubSubMode =
	| "valkey_pubsub"
	| "pg_listen_direct"
	| "degraded_pgbouncer_no_direct"
	| "local_only";

export interface WsPubSubConfigResolution {
	readonly mode: WsPubSubMode;
	readonly transport: "valkey" | "pg_direct" | "none";
	readonly connectionString?: string | undefined;
	readonly warning?: string | undefined;
}

export function resolveWsPubSubConfig(
	env: NodeJS.ProcessEnv = process.env,
	explicitPgConnectionString?: string,
): WsPubSubConfigResolution {
	const valkeyUrl = env.VALKEY_URL?.trim() || env.REDIS_URL?.trim();
	if (!explicitPgConnectionString && valkeyUrl) {
		return {
			mode: "valkey_pubsub",
			transport: "valkey",
			connectionString: valkeyUrl,
		};
	}

	const pgBouncerTx = isPgBouncerTransactionMode(env);
	const explicitDirect = resolveDirectDatabaseUrl(env);
	const pooledUrl = env.DATABASE_URL?.trim();

	if (explicitPgConnectionString) {
		const trimmedExplicit = explicitPgConnectionString.trim();
		if (
			pgBouncerTx &&
			!explicitDirect &&
			pooledUrl &&
			trimmedExplicit === pooledUrl
		) {
			return {
				mode: "degraded_pgbouncer_no_direct",
				transport: "none",
				warning:
					"PGBOUNCER_TRANSACTION_MODE=1 is active without DATABASE_DIRECT_URL or VALKEY_URL; refusing to run PG LISTEN on pooled PgBouncer connection",
			};
		}
		if (trimmedExplicit.length > 0) {
			return {
				mode: "pg_listen_direct",
				transport: "pg_direct",
				connectionString: trimmedExplicit,
			};
		}
	}

	const sessionSafePg = resolveSessionSafeDatabaseUrl(env);
	if (sessionSafePg) {
		return {
			mode: "pg_listen_direct",
			transport: "pg_direct",
			connectionString: sessionSafePg,
		};
	}

	if (pgBouncerTx) {
		return {
			mode: "degraded_pgbouncer_no_direct",
			transport: "none",
			warning:
				"PGBOUNCER_TRANSACTION_MODE=1 is active without DATABASE_DIRECT_URL or VALKEY_URL; cross-replica realtime Pub/Sub disabled (configure DATABASE_DIRECT_URL or VALKEY_URL)",
		};
	}

	return {
		mode: "local_only",
		transport: "none",
	};
}

const pgRealtimeEnvelopeSchema = z.object({
	sourceBrokerId: z.string().min(1),
	kind: z.enum(["event", "changelog_notice"]).default("event"),
	target: z.enum(["organization", "patient", "user", "copilot_session"]),
	organizationId: z.string().min(1),
	branchId: z.string().optional(),
	patientId: z.string().optional(),
	userId: z.string().optional(),
	sessionId: z.string().optional(),
	sessionWide: z.boolean().optional(),
	message: z.record(z.string(), z.unknown()),
});

const pgSessionRevokedSchema = z.object({
	sourceBrokerId: z.string().min(1),
	organizationId: z.string().min(1),
	userId: z.string().min(1),
	reason: z.string().default("session_revoked"),
});

/**
 * 152-ФЗ / 323-ФЗ ст. 13: Клинические события WebSocket, содержащие врачебную тайну.
 * Данные события КАТЕГОРИЧЕСКИ запрещено передавать неклиническим ролям (маркетологам,
 * администраторам ресепшена, системным администрам без прав врача).
 */
export const CLINICAL_WS_EVENT_TYPES: ReadonlySet<string> = new Set([
	"UPDATE_ODONTOGRAM",
	"UPDATE_IMPLANT_RECORD",
	"TOOTH_HISTORY_CREATED",
	"CLINICAL_PROTOCOL_UPDATED",
	"PROTOCOL_043_UPDATED",
	"EMR_RECORD_CREATED",
	"EMR_RECORD_UPDATED",
	"EMR_RECORD_DELETED",
	"VISIT_RECORDED",
	"VISIT_CLINICAL_UPDATED",
	"CLINICAL_NOTE_ADDED",
	"CLINICAL_NOTE_UPDATED",
	"DIAGNOSIS_RECORDED",
	"DIAGNOSIS_UPDATED",
	"DIAGNOSIS_SET",
	"DIAGNOSIS_DELETED",
	"ANAMNESIS_UPDATED",
	"TOOTH_EXTRACTION_RECORDED",
	"PERIODONTAL_CHART_UPDATED",
	"ANESTHESIA_LOG_CREATED",
	"ANESTHESIA_LOG_DELETED",
	"PRESCRIPTION_ISSUED",
	"PRESCRIPTION_SIGNED",
	"TREATMENT_PLAN_CREATED",
	"TREATMENT_PLAN_UPDATED",
	"LAB_ORDER_CREATED",
	"LAB_ORDER_UPDATED",
	"LAB_ORDER_STAGE_CHANGED",
	"SPEECH_TRANSCRIPT_INTERIM",
	"SPEECH_TRANSCRIPT_FINAL",
	"SPEECH_ENTITIES_EXTRACTED",
	"HISTOLOGY_ORDER_CREATED",
	"BIOPSY_ORDER_CREATED",
	"PATHOLOGY_REPORT_UPDATED",
	"IMPLANT_PASSPORT_CREATED",
	"IMPLANT_PASSPORT_UPDATED",
	"DICOM_CRAWLER_STUDY_DISCOVERED",
	"IMAGING_STUDY_INGESTED",
	"STAFF_PRESENCE_UPDATE",
	"STAFF_PRESENCE_LEAVE",
]);

export function isClinicalWsEvent(message: unknown): boolean {
	if (!message || typeof message !== "object") return false;
	const msgType = "type" in message && typeof message.type === "string" ? message.type : undefined;
	if (msgType !== undefined) {
		const upperType = msgType.toUpperCase();
		if (CLINICAL_WS_EVENT_TYPES.has(upperType)) return true;
		if (
			upperType.includes("ODONTOGRAM") ||
			upperType.includes("DIAGNOSIS") ||
			upperType.includes("CLINICAL") ||
			upperType.includes("EMR") ||
			upperType.includes("IMPLANT") ||
			upperType.includes("ANAMNESIS") ||
			upperType.includes("PROTOCOL_043") ||
			upperType.includes("PERIO") ||
			upperType.includes("ANESTHESIA") ||
			upperType.includes("PRESCRIPTION") ||
			upperType.includes("TREATMENT_PLAN") ||
			upperType.includes("LAB_ORDER") ||
			upperType.includes("SPEECH") ||
			upperType.includes("TRANSCRIPT") ||
			upperType.includes("BIOPSY") ||
			upperType.includes("PATHOLOGY") ||
			upperType.includes("HISTOLOGY") ||
			upperType.includes("EXTRACTION") ||
			upperType.includes("DICOM") ||
			upperType.includes("IMAGING_STUDY") ||
			upperType.includes("STAFF_PRESENCE")
		) {
			return true;
		}
	}
	if ("payload" in message && message.payload && typeof message.payload === "object") {
		const p = message.payload;
		if (
			"odontogram" in p ||
			"toothStates" in p ||
			("states" in p && msgType !== undefined && msgType.toUpperCase().includes("ODONTOGRAM")) ||
			"clinicalNotes" in p ||
			"clinicalData" in p ||
			"diagnoses" in p ||
			"diagnosis" in p ||
			"mkb10" in p ||
			"emrRecords" in p ||
			"protocols" in p ||
			"toothFormula" in p ||
			"tooth_formula" in p ||
			"toothNumber" in p ||
			"tooth_number" in p ||
			"teeth" in p ||
			"anamnesis" in p ||
			"complaint" in p ||
			"complaints" in p ||
			"treatmentPlan" in p ||
			"treatment_plan" in p ||
			"treatmentDescription" in p ||
			"anesthesia" in p ||
			"prescription" in p ||
			"labOrder" in p ||
			"medicalEntities" in p ||
			"speechTranscript" in p ||
			"transcript" in p
		) {
			return true;
		}
	}
	return false;
}

export interface StaffPresenceInfo {
	staffId: string;
	staffName: string;
	role: string;
	visitId?: string | undefined;
	patientId?: string | undefined;
	action: "viewing" | "editing";
	lastSeen: number;
}

export type WsClientSocket =
	| WebSocket
	| {
			readyState: number;
			ping?: () => void;
			close?: (code?: number, reason?: string) => void;
			terminate: () => void;
			on?: (event: string, listener: (...args: unknown[]) => void) => void;
			send: (data: string, cb?: (err?: Error) => void) => void;
	  };

export type ClientConn = {
	ws: WsClientSocket;
	organizationId: string;
	branchId?: string | undefined;
	patientId?: string | undefined;
	userId?: string | undefined;
	role?: string | undefined;
	isClinical?: boolean | undefined;
	isPatient?: boolean | undefined;
	presence?: StaffPresenceInfo | undefined;
	copilotSessions?: Set<string> | undefined;
	isAlive?: boolean | undefined;
};

function isStrictSecrecyClient(client: ClientConn): boolean {
	return (
		client.isPatient === true ||
		!client.role ||
		client.role === "marketer" ||
		client.role === "marketing" ||
		client.role === "patient"
	);
}

function toPlainObject(value: object): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		out[k] = v;
	}
	return out;
}

export class WebsocketBrokerInstance {
	public readonly brokerInstanceId = crypto.randomUUID();
	private readonly clients = new BoundedTtlMap<ClientConn, true>({
		maxEntries: 2000,
		touchOnGet: false,
		onEvict: (client, _val, reason) => {
			if (reason === "capacity") {
				try {
					client.ws.terminate();
				} catch (err: unknown) {
					logger.debug(
						{ err: safeLogError(err), organizationId: client.organizationId },
						"WS client terminate failed on capacity eviction",
					);
				}
			}
		},
	});
	private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
	private pgListenClient: pg.Client | null = null;
	private pgBridgeWanted = false;
	private pgBridgeConnecting: Promise<void> | null = null;
	private pgReconnectTimer: ReturnType<typeof setTimeout> | null = null;
	private pgConnectionString: string | undefined;
	private valkeyBridge: ValkeyPubSubBridge | null = null;
	private pubSubMode: WsPubSubMode = "local_only";
	private valkeyPublishWarnLastAtMs = 0;
	private valkeyPublishWarnSuppressed = 0;
	private localOnlyLogged = false;

	public getPubSubMode(): WsPubSubMode {
		return this.pubSubMode;
	}

	public getPubSubStatus(): { readonly mode: WsPubSubMode; readonly connected: boolean } {
		if (this.pubSubMode === "valkey_pubsub") {
			return {
				mode: this.pubSubMode,
				connected: this.valkeyBridge?.isConnected() === true,
			};
		}
		if (this.pubSubMode === "pg_listen_direct") {
			return {
				mode: this.pubSubMode,
				connected: this.pgListenClient !== null,
			};
		}
		return {
			mode: this.pubSubMode,
			connected: false,
		};
	}

	/**
	 * Starts the optimal cross-replica realtime Pub/Sub bridge:
	 *   1. Valkey/Redis Pub/Sub when `VALKEY_URL` / `REDIS_URL` is configured (Cloud SaaS HA);
	 *   2. Direct PostgreSQL `LISTEN/NOTIFY` via `DATABASE_DIRECT_URL` (or non-PgBouncer `DATABASE_URL`);
	 *   3. Fail-safe `degraded_pgbouncer_no_direct` warning instead of hanging `LISTEN` on PgBouncer transaction pool.
	 */
	public async startPubSubBridge(
		env: NodeJS.ProcessEnv = process.env,
	): Promise<{ readonly mode: WsPubSubMode; readonly connected: boolean }> {
		const config = resolveWsPubSubConfig(env);
		if (config.transport === "valkey" && config.connectionString) {
			await this.stopPgBridge();
			this.pubSubMode = "valkey_pubsub";
			const bridge = new ValkeyPubSubBridge({
				url: config.connectionString,
				channels: [PG_CHANNEL_REALTIME, PG_CHANNEL_SESSION_REVOKED, PG_CHANNEL_SETTINGS_CHANGED],
				onMessage: (channel, payload) => {
					this.handlePgNotification(channel, payload);
				},
			});
			this.valkeyBridge = bridge;
			await bridge.start();
			return this.getPubSubStatus();
		}

		if (config.transport === "pg_direct" && config.connectionString) {
			await this.startPgBridge(config.connectionString, env);
			return this.getPubSubStatus();
		}

		this.pubSubMode = config.mode;
		if (config.warning) {
			logger.error(
				{ brokerId: this.brokerInstanceId, wsPubSubMode: config.mode },
				config.warning,
			);
		} else if (config.mode === "local_only" && !this.localOnlyLogged) {
			this.localOnlyLogged = true;
			logger.info(
				{ brokerId: this.brokerInstanceId, wsPubSubMode: config.mode },
				"Valkey/Redis не настроен, работаем в одиночном режиме",
			);
		}
		return this.getPubSubStatus();
	}

	public async startPgBridge(
		connectionString?: string,
		env: NodeJS.ProcessEnv = process.env,
	): Promise<void> {
		const resolved = resolveWsPubSubConfig(env, connectionString);
		if (resolved.transport === "none") {
			this.pubSubMode = resolved.mode;
			if (resolved.warning) {
				logger.error(
					{ brokerId: this.brokerInstanceId, wsPubSubMode: resolved.mode },
					resolved.warning,
				);
			}
			return;
		}
		if (resolved.transport !== "pg_direct" || !resolved.connectionString) {
			return;
		}
		const targetConn = resolved.connectionString;
		if (this.valkeyBridge) {
			const previousValkey = this.valkeyBridge;
			this.valkeyBridge = null;
			await previousValkey.stop();
		}
		this.pubSubMode = "pg_listen_direct";
		this.pgBridgeWanted = true;
		this.pgConnectionString = targetConn;
		if (this.pgListenClient) return;
		if (this.pgBridgeConnecting) {
			return this.pgBridgeConnecting;
		}

		this.pgBridgeConnecting = (async () => {
			const client = new pg.Client({
				connectionString: targetConn,
				connectionTimeoutMillis: 3000,
			});
			client.on("notification", (msg) => {
				this.handlePgNotification(msg.channel, msg.payload ?? undefined);
			});
			client.on("error", (err: unknown) => {
				logger.warn(
					{ err: safeLogError(err), brokerId: this.brokerInstanceId },
					"PG LISTEN client error in wsBroker",
				);
				this.schedulePgReconnect();
			});
			client.on("end", () => {
				if (this.pgListenClient === client) {
					this.pgListenClient = null;
				}
				if (this.pgBridgeWanted) {
					this.schedulePgReconnect();
				}
			});
			try {
				await client.connect();
				await client.query(`LISTEN "${PG_CHANNEL_REALTIME}"`);
				await client.query(`LISTEN "${PG_CHANNEL_SESSION_REVOKED}"`);
				await client.query(`LISTEN "${PG_CHANNEL_SETTINGS_CHANGED}"`);
				if (!this.pgBridgeWanted) {
					await client.end().catch((err: unknown) => {
						logger.debug({ err: safeLogError(err) }, "WS PG bridge stopped during connect");
					});
					return;
				}
				this.pgListenClient = client;
			} catch (err: unknown) {
				logger.warn(
					{ err: safeLogError(err), brokerId: this.brokerInstanceId },
					"Failed to start wsBroker PG18 LISTEN/NOTIFY bridge",
				);
				await client.end().catch((endErr: unknown) => {
					logger.debug({ err: safeLogError(endErr) }, "Cleanup failed on PG LISTEN connect error");
				});
				if (this.pgBridgeWanted) {
					this.schedulePgReconnect();
				}
			} finally {
				this.pgBridgeConnecting = null;
			}
		})();

		return this.pgBridgeConnecting;
	}

	private schedulePgReconnect(): void {
		if (!this.pgBridgeWanted || this.pgReconnectTimer) return;
		const existing = this.pgListenClient;
		this.pgListenClient = null;
		if (existing) {
			void existing.end().catch((err: unknown) => {
				logger.debug({ err: safeLogError(err) }, "Closing stale PG LISTEN client before reconnect");
			});
		}
		this.pgReconnectTimer = setTimeout(() => {
			this.pgReconnectTimer = null;
			if (this.pgBridgeWanted) {
				void this.startPgBridge(this.pgConnectionString);
			}
		}, 1500);
		this.pgReconnectTimer.unref();
	}

	public async stopPgBridge(): Promise<void> {
		this.pgBridgeWanted = false;
		this.valkeyPublishWarnLastAtMs = 0;
		this.valkeyPublishWarnSuppressed = 0;
		if (this.valkeyBridge) {
			const vBridge = this.valkeyBridge;
			this.valkeyBridge = null;
			await vBridge.stop();
		}
		if (this.pgReconnectTimer) {
			clearTimeout(this.pgReconnectTimer);
			this.pgReconnectTimer = null;
		}
		if (this.pgBridgeConnecting) {
			await this.pgBridgeConnecting.catch((err: unknown) => {
				logger.debug({ err: safeLogError(err) }, "Awaiting pending PG bridge connect on stop");
			});
		}
		const client = this.pgListenClient;
		this.pgListenClient = null;
		if (client) {
			await client.end().catch((err: unknown) => {
				logger.debug({ err: safeLogError(err) }, "Closing PG LISTEN client on stopPgBridge");
			});
		}
		this.pubSubMode = "local_only";
	}

	public async stopPubSubBridge(): Promise<void> {
		await this.stopPgBridge();
	}

	public handlePgNotification(channel: string, rawPayload: string | undefined): void {
		if (!rawPayload) return;
		let rawJson: unknown;
		try {
			rawJson = JSON.parse(rawPayload);
		} catch (err: unknown) {
			logger.warn({ err: safeLogError(err), channel }, "Invalid JSON in PG NOTIFY payload");
			return;
		}

		if (channel === PG_CHANNEL_SESSION_REVOKED) {
			const parsed = pgSessionRevokedSchema.safeParse(rawJson);
			if (!parsed.success) return;
			// Always bust replica-local staffSessionCache (30s TTL) on cross-process revocation.
			invalidateStaffSessionCache(
				parsed.data.userId ?? null,
				parsed.data.organizationId,
			);
			if (parsed.data.sourceBrokerId === this.brokerInstanceId) return;
			this.disconnectUserLocal(
				parsed.data.organizationId,
				parsed.data.userId,
				parsed.data.reason,
			);
			return;
		}

		if (channel === PG_CHANNEL_SETTINGS_CHANGED) {
			const parsed = pgSettingsChangedSchema.safeParse(rawJson);
			if (!parsed.success) return;
			invalidateRoleMatrixCache(parsed.data.organizationId);
			const touchesRbac =
				!parsed.data.keys ||
				parsed.data.keys.some(
					(key) =>
						key.includes("rbac") ||
						key.includes("role_matrix") ||
						key.includes("roleMatrix") ||
						key.includes("permission"),
				);
			if (touchesRbac) {
				invalidateStaffSessionCache(undefined, parsed.data.organizationId);
			}
			return;
		}

		if (channel === PG_CHANNEL_REALTIME) {
			const parsed = pgRealtimeEnvelopeSchema.safeParse(rawJson);
			if (!parsed.success) return;
			if (parsed.data.sourceBrokerId === this.brokerInstanceId) return;
			const env = parsed.data;
			if (env.target === "organization") {
				this.deliverToOrganizationLocal(env.organizationId, env.message, env.branchId);
			} else if (env.target === "patient" && env.patientId) {
				this.deliverToPatientLocal(env.organizationId, env.patientId, env.message);
			} else if (env.target === "user" && env.userId) {
				this.deliverToUserLocal(env.organizationId, env.userId, env.message);
			} else if (env.target === "copilot_session" && env.sessionId) {
				this.deliverCopilotEventLocal(
					env.organizationId,
					env.userId ?? null,
					env.sessionId,
					env.message,
					env.sessionWide === true,
				);
			}
		}
	}

	private publishPgNotify(channel: string, payloadObj: Record<string, unknown>): void {
		if (this.valkeyBridge) {
			const serialized = JSON.stringify(payloadObj);
			if (!this.valkeyBridge.publish(channel, serialized)) {
				const now = Date.now();
				if (
					this.valkeyPublishWarnLastAtMs === 0 ||
					now - this.valkeyPublishWarnLastAtMs >= 5 * 60_000
				) {
					const suppressed = this.valkeyPublishWarnSuppressed;
					this.valkeyPublishWarnLastAtMs = now;
					this.valkeyPublishWarnSuppressed = 0;
					logger.warn(
						{
							channel,
							brokerId: this.brokerInstanceId,
							...(suppressed > 0 ? { suppressedBroadcastWarnings: suppressed } : {}),
						},
						"Valkey Pub/Sub bridge not connected; WS broadcast remained local",
					);
				} else {
					this.valkeyPublishWarnSuppressed += 1;
				}
			}
			return;
		}
		if (!this.pgBridgeWanted) return;
		let serialized = JSON.stringify(payloadObj);
		if (Buffer.byteLength(serialized, "utf8") > MAX_PG_NOTIFY_BYTES) {
			const msgObj =
				"message" in payloadObj &&
				payloadObj.message &&
				typeof payloadObj.message === "object" &&
				!Array.isArray(payloadObj.message)
					? payloadObj.message
					: null;
			const msgType =
				msgObj && "type" in msgObj && typeof msgObj.type === "string"
					? msgObj.type
					: "SYNC_DELTA_AVAILABLE";
			serialized = JSON.stringify({
				sourceBrokerId: this.brokerInstanceId,
				kind: "changelog_notice",
				target: payloadObj.target,
				organizationId: payloadObj.organizationId,
				...(payloadObj.branchId ? { branchId: payloadObj.branchId } : {}),
				...(payloadObj.patientId ? { patientId: payloadObj.patientId } : {}),
				...(payloadObj.userId ? { userId: payloadObj.userId } : {}),
				message: {
					type: msgType,
					payload: {
						organizationId: payloadObj.organizationId,
						truncatedForPgNotify: true,
					},
				},
			});
		}

		void pool.query("SELECT pg_notify($1, $2)", [channel, serialized]).catch((err: unknown) => {
			logger.warn(
				{ err: safeLogError(err), channel, brokerId: this.brokerInstanceId },
				"Failed to publish WS event via PG18 pg_notify",
			);
		});
	}

	public addClient(
		ws: WsClientSocket,
		organizationId: string,
		patientIdOrOptions?:
			| string
			| {
					patientId?: string | undefined;
					roleOrClinical?: boolean | string | null | undefined;
					clinicalExtra?: ClinicalAccessExtra | undefined;
					branchId?: string | undefined;
					userId?: string | undefined;
					isPatient?: boolean | undefined;
			  }
			| undefined,
		roleOrClinical?: boolean | string | null | undefined,
		branchId?: string | undefined,
		userId?: string | undefined,
		isPatient?: boolean | undefined,
		clinicalExtra?: ClinicalAccessExtra | undefined,
	): void {
		let patientId: string | undefined;
		let clinicalParam = roleOrClinical;
		let extra = clinicalExtra;
		let branch = branchId;
		let user = userId;
		let patientFlag = isPatient ?? false;

		if (typeof patientIdOrOptions === "object" && patientIdOrOptions !== null) {
			patientId = patientIdOrOptions.patientId;
			clinicalParam = patientIdOrOptions.roleOrClinical;
			extra = patientIdOrOptions.clinicalExtra;
			branch = patientIdOrOptions.branchId;
			user = patientIdOrOptions.userId;
			patientFlag = patientIdOrOptions.isPatient ?? false;
		} else {
			patientId = patientIdOrOptions;
		}

		let isClinical = false;
		let normalizedClientRole: string | undefined = patientFlag ? "patient" : undefined;
		if (typeof clinicalParam === "boolean") {
			isClinical = clinicalParam;
		} else if (typeof clinicalParam === "string") {
			normalizedClientRole = clinicalParam.trim().toLowerCase() || normalizedClientRole;
			isClinical = patientFlag
				? false
				: evaluateClinicalAccess(clinicalParam, extra).hasClinicalAccess;
		}
		const conn: ClientConn = {
			ws,
			organizationId,
			branchId: branch ? branch : undefined,
			patientId: patientId ? patientId : undefined,
			userId: user ? user : undefined,
			role: normalizedClientRole,
			isClinical,
			isPatient: patientFlag,
			isAlive: true,
		};
		this.clients.set(conn, true);
		if (typeof ws?.on === "function") {
			ws.on("pong", () => {
				conn.isAlive = true;
			});
			ws.on("close", () => {
				this.removePresence(ws);
				this.clients.delete(conn);
			});
			ws.on("error", () => {
				this.removePresence(ws);
				this.clients.delete(conn);
			});
		}
	}

	public disconnectUserLocal(
		organizationId: string,
		userId: string,
		reason = "session_revoked",
	): number {
		let closedCount = 0;
		for (const client of Array.from(this.clients.keys())) {
			if (client.organizationId !== organizationId) continue;
			if (client.userId !== userId) continue;
			try {
				this.removePresence(client.ws);
			} catch (err: unknown) {
				logger.debug(
					{ err: safeLogError(err), organizationId, userId },
					"WS presence removal failed during disconnectUser",
				);
			}
			try {
				if (typeof client.ws.close === "function") {
					client.ws.close(4401, reason);
				} else {
					client.ws.terminate();
				}
			} catch (err: unknown) {
				logger.debug(
					{ err: safeLogError(err), organizationId, userId },
					"WS close failed during disconnectUser, forcing terminate",
				);
				try {
					client.ws.terminate();
				} catch (termErr: unknown) {
					logger.debug({ err: safeLogError(termErr) }, "WS terminate fallback failed");
				}
			}
			this.clients.delete(client);
			closedCount += 1;
		}
		return closedCount;
	}

	public disconnectUser(
		organizationId: string,
		userId: string,
		reason = "session_revoked",
	): number {
		const closedCount = this.disconnectUserLocal(organizationId, userId, reason);
		this.publishPgNotify(PG_CHANNEL_SESSION_REVOKED, {
			sourceBrokerId: this.brokerInstanceId,
			organizationId,
			userId,
			reason,
		});
		return closedCount;
	}

	public updatePresence(
		ws: WsClientSocket,
		organizationId: string,
		info: Omit<StaffPresenceInfo, "lastSeen">,
	): StaffPresenceInfo | null {
		let targetConn: ClientConn | null = null;
		for (const client of this.clients.keys()) {
			if (client.ws === ws && client.organizationId === organizationId) {
				targetConn = client;
				break;
			}
		}
		if (!targetConn) return null;

		const sanitizedInfo: Omit<StaffPresenceInfo, "lastSeen"> = targetConn.isClinical
			? info
			: {
					staffId: info.staffId,
					staffName: info.staffName,
					role: info.role,
					action: info.action,
				};

		const fullPresence: StaffPresenceInfo = {
			...sanitizedInfo,
			lastSeen: Date.now(),
		};
		targetConn.presence = fullPresence;

		const activePeers = this.getPresence(organizationId, {
			visitId: sanitizedInfo.visitId,
			patientId: sanitizedInfo.patientId,
		});

		this.broadcastToOrganization(
			organizationId,
			{
				type: "STAFF_PRESENCE_UPDATE",
				payload: {
					presence: fullPresence,
					activePeers,
					...(sanitizedInfo.visitId ? { visitId: sanitizedInfo.visitId } : {}),
					...(sanitizedInfo.patientId ? { patientId: sanitizedInfo.patientId } : {}),
				},
			},
			targetConn.branchId,
		);

		return fullPresence;
	}

	public removePresence(ws: WsClientSocket): boolean {
		let targetConn: ClientConn | null = null;
		for (const client of this.clients.keys()) {
			if (client.ws === ws) {
				targetConn = client;
				break;
			}
		}
		if (!targetConn || !targetConn.presence) return false;

		const old = targetConn.presence;
		targetConn.presence = undefined;

		const activePeers = this.getPresence(targetConn.organizationId, {
			visitId: old.visitId,
			patientId: old.patientId,
		});

		this.broadcastToOrganization(
			targetConn.organizationId,
			{
				type: "STAFF_PRESENCE_LEAVE",
				payload: {
					staffId: old.staffId,
					...(old.visitId ? { visitId: old.visitId } : {}),
					...(old.patientId ? { patientId: old.patientId } : {}),
					activePeers,
				},
			},
			targetConn.branchId,
		);

		return true;
	}

	public getPresence(
		organizationId: string,
		filter?: { visitId?: string | undefined; patientId?: string | undefined } | undefined,
	): StaffPresenceInfo[] {
		const now = Date.now();
		const result: StaffPresenceInfo[] = [];
		const seenStaff = new Set<string>();

		for (const client of this.clients.keys()) {
			if (client.organizationId !== organizationId) continue;
			if (!client.presence) continue;
			if (now - client.presence.lastSeen > PRESENCE_TTL_MS) {
				client.presence = undefined;
				continue;
			}
			if (filter?.visitId && client.presence.visitId !== filter.visitId) continue;
			if (filter?.patientId && client.presence.patientId !== filter.patientId) continue;

			if (!seenStaff.has(client.presence.staffId)) {
				seenStaff.add(client.presence.staffId);
				result.push(client.presence);
			}
		}
		return result;
	}

	private sendToClientWithSecrecy(
		client: ClientConn,
		rawData: string,
		isClinical: boolean,
		message: object,
		cachedSanitized: { strict: string | null; regular: string | null },
	): void {
		if (client.isClinical) {
			try {
				client.ws.send(rawData, (err) => {
					if (err) this.clients.delete(client);
				});
			} catch (err: unknown) {
				logger.debug(
					{ err: safeLogError(err), organizationId: client.organizationId },
					"WS clinical send failed; dropping client",
				);
				this.clients.delete(client);
			}
			return;
		}
		if (isClinical) return;

		let payloadToSend: string;
		if (isStrictSecrecyClient(client)) {
			if (!cachedSanitized.strict) {
				cachedSanitized.strict = JSON.stringify(
					stripDiagnosisPayload(message, { strict: true }),
				);
			}
			payloadToSend = cachedSanitized.strict;
		} else {
			if (!cachedSanitized.regular) {
				cachedSanitized.regular = JSON.stringify(
					stripDiagnosisPayload(message, { strict: false }),
				);
			}
			payloadToSend = cachedSanitized.regular;
		}
		try {
			client.ws.send(payloadToSend, (err) => {
				if (err) this.clients.delete(client);
			});
		} catch (err: unknown) {
			logger.debug(
				{ err: safeLogError(err), organizationId: client.organizationId },
				"WS sanitized send failed; dropping client",
			);
			this.clients.delete(client);
		}
	}

	public deliverToOrganizationLocal(
		organizationId: string,
		message: object,
		branchId?: string,
	): void {
		const rawData = JSON.stringify(message);
		const isClinical = isClinicalWsEvent(message);
		const cachedSanitized: { strict: string | null; regular: string | null } = {
			strict: null,
			regular: null,
		};

		for (const client of this.clients.keys()) {
			if (client.ws.readyState !== 1) {
				if (client.ws.readyState === 2 || client.ws.readyState === 3) {
					this.clients.delete(client);
				}
				continue;
			}
			if (client.organizationId !== organizationId) continue;
			if (client.isPatient) continue;
			if (branchId && client.branchId && client.branchId !== branchId) continue;
			this.sendToClientWithSecrecy(client, rawData, isClinical, message, cachedSanitized);
		}
	}

	public broadcastToOrganization(
		organizationId: string,
		message: object,
		branchId?: string,
	): void {
		this.deliverToOrganizationLocal(organizationId, message, branchId);
		this.publishPgNotify(PG_CHANNEL_REALTIME, {
			sourceBrokerId: this.brokerInstanceId,
			kind: "event",
			target: "organization",
			organizationId,
			...(branchId ? { branchId } : {}),
			message: toPlainObject(message),
		});
	}

	public broadcastToBranch(organizationId: string, branchId: string, message: object): void {
		this.broadcastToOrganization(organizationId, message, branchId);
	}

	public deliverToPatientLocal(
		organizationId: string,
		patientId: string,
		message: object,
	): void {
		const isClinical = isClinicalWsEvent(message);
		const rawData = JSON.stringify(message);
		const cachedSanitized: { strict: string | null; regular: string | null } = {
			strict: null,
			regular: null,
		};

		for (const client of this.clients.keys()) {
			if (client.ws.readyState !== 1) {
				if (client.ws.readyState === 2 || client.ws.readyState === 3) {
					this.clients.delete(client);
				}
				continue;
			}
			if (client.organizationId === organizationId && client.patientId === patientId) {
				this.sendToClientWithSecrecy(client, rawData, isClinical, message, cachedSanitized);
			}
		}
	}

	public broadcastToPatient(
		organizationId: string,
		patientId: string,
		message: object,
	): void {
		this.deliverToPatientLocal(organizationId, patientId, message);
		this.publishPgNotify(PG_CHANNEL_REALTIME, {
			sourceBrokerId: this.brokerInstanceId,
			kind: "event",
			target: "patient",
			organizationId,
			patientId,
			message: toPlainObject(message),
		});
	}

	public deliverToUserLocal(
		organizationId: string,
		userId: string,
		message: object,
	): void {
		const isClinical = isClinicalWsEvent(message);
		const rawData = JSON.stringify(message);
		const cachedSanitized: { strict: string | null; regular: string | null } = {
			strict: null,
			regular: null,
		};

		for (const client of this.clients.keys()) {
			if (client.ws.readyState !== 1) {
				if (client.ws.readyState === 2 || client.ws.readyState === 3) {
					this.clients.delete(client);
				}
				continue;
			}
			if (client.organizationId === organizationId && client.userId === userId) {
				this.sendToClientWithSecrecy(client, rawData, isClinical, message, cachedSanitized);
			}
		}
	}

	public broadcastToUser(
		organizationId: string,
		userId: string,
		message: object,
	): void {
		this.deliverToUserLocal(organizationId, userId, message);
		this.publishPgNotify(PG_CHANNEL_REALTIME, {
			sourceBrokerId: this.brokerInstanceId,
			kind: "event",
			target: "user",
			organizationId,
			userId,
			message: toPlainObject(message),
		});
	}

	public subscribeCopilotSession(ws: WsClientSocket, sessionId: string): boolean {
		for (const client of this.clients.keys()) {
			if (client.ws === ws) {
				if (client.isPatient === true) return false;
				if (!client.copilotSessions) {
					client.copilotSessions = new Set<string>();
				}
				client.copilotSessions.add(sessionId);
				return true;
			}
		}
		return false;
	}

	public unsubscribeCopilotSession(ws: WsClientSocket, sessionId: string): boolean {
		for (const client of this.clients.keys()) {
			if (client.ws === ws) {
				return client.copilotSessions?.delete(sessionId) ?? false;
			}
		}
		return false;
	}

	public deliverCopilotEventLocal(
		organizationId: string,
		ownerUserId: string | null | undefined,
		sessionId: string,
		message: object,
		sessionWide = false,
	): number {
		const rawData = JSON.stringify(message);
		let delivered = 0;
		for (const client of this.clients.keys()) {
			if (client.ws.readyState !== 1) {
				if (client.ws.readyState === 2 || client.ws.readyState === 3) {
					this.clients.delete(client);
				}
				continue;
			}
			if (client.organizationId !== organizationId) continue;
			if (client.isPatient === true) continue;
			if (ownerUserId && client.userId !== ownerUserId) continue;
			const isSubscribed = client.copilotSessions?.has(sessionId) === true;
			if (!isSubscribed && !sessionWide) continue;
			try {
				client.ws.send(rawData, (err) => {
					if (err) this.clients.delete(client);
				});
				delivered += 1;
			} catch (err: unknown) {
				logger.debug(
					{ err: safeLogError(err), organizationId, sessionId },
					"WS COPILOT_EVENT send failed; dropping client",
				);
				this.clients.delete(client);
			}
		}
		return delivered;
	}

	public broadcastCopilotEvent(
		organizationId: string,
		ownerUserId: string | null | undefined,
		sessionId: string,
		event: object,
		options?: { sessionWide?: boolean | undefined },
	): number {
		const sessionWide = options?.sessionWide === true;
		const frame = {
			type: "COPILOT_EVENT",
			payload: {
				sessionId,
				event,
			},
		};
		const delivered = this.deliverCopilotEventLocal(
			organizationId,
			ownerUserId,
			sessionId,
			frame,
			sessionWide,
		);
		this.publishPgNotify(PG_CHANNEL_REALTIME, {
			sourceBrokerId: this.brokerInstanceId,
			kind: "event",
			target: "copilot_session",
			organizationId,
			...(ownerUserId ? { userId: ownerUserId } : {}),
			sessionId,
			sessionWide,
			message: frame,
		});
		return delivered;
	}

	public removeClient(ws: WsClientSocket): boolean {
		this.removePresence(ws);
		let removed = false;
		for (const client of this.clients.keys()) {
			if (client.ws === ws) {
				this.clients.delete(client);
				removed = true;
			}
		}
		return removed;
	}

	public getClientCount(): number {
		return this.clients.size;
	}

	public pruneDeadClients(): number {
		let count = 0;
		for (const client of this.clients.keys()) {
			if (client.ws.readyState !== 1) {
				this.clients.delete(client);
				count++;
			}
		}
		return count;
	}

	public startHeartbeat(intervalMs = 30_000): void {
		if (this.heartbeatTimer) {
			clearInterval(this.heartbeatTimer);
		}
		const timer = setInterval(() => {
			for (const client of this.clients.keys()) {
				if (client.isAlive === false) {
					this.removePresence(client.ws);
					try {
						client.ws.terminate();
					} catch (err: unknown) {
						logger.debug(
							{ err: safeLogError(err), organizationId: client.organizationId },
							"WS terminate failed on heartbeat timeout",
						);
						this.clients.delete(client);
					}
					this.clients.delete(client);
					continue;
				}
				client.isAlive = false;
				try {
					if (typeof client.ws.ping === "function") {
						client.ws.ping();
					}
				} catch (err: unknown) {
					logger.debug(
						{ err: safeLogError(err), organizationId: client.organizationId },
						"WS ping failed; dropping client",
					);
					this.removePresence(client.ws);
					this.clients.delete(client);
				}
			}
		}, intervalMs);
		timer.unref();
		this.heartbeatTimer = timer;
	}

	public stopHeartbeat(): void {
		if (this.heartbeatTimer) {
			clearInterval(this.heartbeatTimer);
			this.heartbeatTimer = null;
		}
	}

	public clear(): void {
		this.stopHeartbeat();
		void this.stopPgBridge();
		for (const client of this.clients.keys()) {
			try {
				client.ws.terminate();
			} catch (err: unknown) {
				logger.debug(
					{ err: safeLogError(err), organizationId: client.organizationId },
					"WS client terminate failed during clear",
				);
			}
		}
		this.clients.clear();
	}
}

export const wsBroker = new WebsocketBrokerInstance();
