/**
 * scpServerEngine.ts — Сетевой сервер DICOM C-STORE SCP (PS 3.8 Upper Layer Protocol).
 * Управляет пулом TCP-соединений от аппаратов Planmeca, Vatech, Sirona, Dentsply, Carestream.
 * Принимает КЛКТ, прицельные снимки и ОПТГ, упаковывает в DICOM Part 10 и сохраняет в PACS.
 */

import { randomUUID } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { formatInClinicTz, getClinicDayBoundsUtc } from "@dental/shared/time/clinicTime";
import { formatShortEntityCode, isValidDateParts, resolveValidIanaTimeZone } from "@dental/shared";
import type { DicomAeRouteDto, DicomAutoBindPolicy } from "@dental/shared";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { and, asc, eq, gte, isNull, lte, ne } from "drizzle-orm";
import { withTenantReadCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import { BoundedTtlMap } from "../../../lib/boundedTtlMap.js";
import { resolveDicomScpOrganizationId } from "../../../security/publicTokenResolver.js";
import {
	COMMAND_C_ECHO_RQ,
	COMMAND_C_FIND_RQ,
	COMMAND_C_STORE_RQ,
	DEFAULT_DICOM_CALLED_AE,
	DEFAULT_DICOM_SCP_PORT,
	PDU_A_ABORT,
	PDU_A_ASSOCIATE_RQ,
	PDU_A_RELEASE_RP,
	PDU_A_RELEASE_RQ,
	PDU_P_DATA_TF,
	SOP_CLASS_MODALITY_WORKLIST_FIND,
	STATUS_PENDING,
	STATUS_PROCESSING_FAILURE,
	STATUS_SUCCESS,
	TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN,
	TRANSFER_SYNTAX_IMPLICIT_VR_LITTLE_ENDIAN,
} from "../dicomProtocolConstants.js";
import { resolveDicomAeRoutePolicy } from "../dicomAeRoutesService.js";
import { dicomStudyIngestService } from "../dicomStudyIngestService.js";
import { dicomIngestLogger } from "../ingest/dicomIngestLogger.js";
import { buildDicomPart10Header } from "./dicomPart10Wrapper.js";
import {
	buildAssociateAcPdu,
	buildAssociateRjPdu,
	buildCEchoRspPdu,
	buildCFindRspPdu,
	buildCStoreRspPdu,
	buildMwlWorklistDataSet,
	parseAssociateRqPdu,
	parseDimseCommand,
	parseMwlQueryFilter,
	wrapDimseInPDataTf,
	type MwlQueryFilter,
	type MwlWorklistEntry,
} from "./pduParser.js";

async function unlinkTempDicomFile(tempPath: string, callingAe: string): Promise<void> {
	try {
		await fs.unlink(tempPath);
	} catch (err: unknown) {
		const code = typeof err === "object" && err !== null && "code" in err ? err.code : undefined;
		if (code !== "ENOENT") {
			dicomIngestLogger.warn("Failed to unlink temporary DICOM C-STORE file", err, {
				callingAe,
				tempPath,
			});
		}
	}
}
import type {
	DicomScpServerOptions,
	DicomScpServerStats,
	ParsedDimseCommand,
	PresentationContextItem,
} from "./types.js";

/**
 * Linear-time (O(n*m)) DICOM wildcard matcher ('*' and '?'), immune to ReDoS backtracking.
 */
export function matchDicomWildcard(pattern: string, text: string): boolean {
	const p = pattern.toLowerCase();
	const s = text.toLowerCase();
	let pi = 0;
	let si = 0;
	let starIdx = -1;
	let matchIdx = 0;

	while (si < s.length) {
		const pc = p[pi];
		if (pc === "?" || pc === s[si]) {
			pi++;
			si++;
		} else if (pc === "*") {
			starIdx = pi;
			matchIdx = si;
			pi++;
		} else if (starIdx !== -1) {
			pi = starIdx + 1;
			matchIdx++;
			si = matchIdx;
		} else {
			return false;
		}
	}
	while (pi < p.length && p[pi] === "*") {
		pi++;
	}
	return pi === p.length;
}

const DICOM_SCP_MAX_CONNECTIONS = 64;
const DICOM_SCP_IDLE_TIMEOUT_MS = 60_000;
export const DICOM_SCP_TEMP_DIR = path.join(os.tmpdir(), "dente_scp_stream");
const DICOM_SCP_ORPHAN_MAX_AGE_MS = 60 * 60 * 1000;

/**
 * Обеспечивает права 0700 на каталог временных нешифрованных .dcm-файлов SCP
 * и удаляет старые сиротские .dcm (старше maxAgeMs), оставшиеся после аварийного завершения.
 */
export async function cleanupOrphanScpTempFiles(
	tempDir = DICOM_SCP_TEMP_DIR,
	maxAgeMs = DICOM_SCP_ORPHAN_MAX_AGE_MS,
): Promise<number> {
	await fs.mkdir(tempDir, { recursive: true, mode: 0o700 });
	if (process.platform !== "win32") {
		try {
			await fs.chmod(tempDir, 0o700);
		} catch (chmodErr: unknown) {
			dicomIngestLogger.warn("Failed to enforce 0700 permissions on DICOM SCP temp dir", chmodErr, {
				tempDir,
			});
		}
	}

	let entries: fsSync.Dirent[];
	try {
		entries = await fs.readdir(tempDir, { withFileTypes: true });
	} catch (readErr: unknown) {
		dicomIngestLogger.warn("Failed to scan DICOM SCP temp dir for orphan files", readErr, {
			tempDir,
		});
		return 0;
	}

	const nowMs = Date.now();
	let removedCount = 0;
	for (const entry of entries) {
		if (!entry.name.toLowerCase().endsWith(".dcm")) continue;
		const fullPath = path.join(tempDir, entry.name);
		try {
			const st = await fs.lstat(fullPath);
			if (st.isSymbolicLink() || !st.isFile()) continue;
			if (nowMs - st.mtimeMs < maxAgeMs) continue;
			await fs.unlink(fullPath);
			removedCount += 1;
		} catch (entryErr: unknown) {
			const code =
				typeof entryErr === "object" && entryErr !== null && "code" in entryErr
					? entryErr.code
					: undefined;
			if (code !== "ENOENT") {
				dicomIngestLogger.warn("Failed to remove stale orphan DICOM SCP temp file", entryErr, {
					fullPath,
				});
			}
		}
	}
	return removedCount;
}

function normalizePeerIp(remoteAddress: string | undefined): string {
	if (!remoteAddress) return "";
	const trimmed = remoteAddress.trim().toLowerCase();
	return trimmed.startsWith("::ffff:") ? trimmed.slice(7) : trimmed;
}

function isLoopbackIp(ip: string): boolean {
	return ip === "::1" || ip === "127.0.0.1" || ip.startsWith("127.");
}

export function isDicomMwlPeerAllowed(
	remoteAddress: string | undefined,
	explicitAllowlist?: readonly string[],
): boolean {
	const ip = normalizePeerIp(remoteAddress);
	if (!ip) return false;
	if (explicitAllowlist && explicitAllowlist.length > 0) {
		return explicitAllowlist.some((entry) => {
			const rule = normalizePeerIp(entry);
			if (!rule) return false;
			if (rule.endsWith("*")) return ip.startsWith(rule.slice(0, -1));
			return ip === rule;
		});
	}
	return isLoopbackIp(ip);
}

export function isDicomPeerAuthorized(params: {
	readonly remoteAddress: string | undefined;
	readonly callingAe: string;
	readonly allowedIps?: readonly string[] | undefined;
	readonly allowedCallingAes?: readonly string[] | undefined;
	readonly matchedRoute?: Pick<DicomAeRouteDto, "callingAeTitle"> | null | undefined;
}): boolean {
	const ip = normalizePeerIp(params.remoteAddress);
	if (!isDicomMwlPeerAllowed(params.remoteAddress, params.allowedIps)) {
		return false;
	}
	const normalizedCallingAe = params.callingAe.trim().toUpperCase();
	if (params.allowedCallingAes && params.allowedCallingAes.length > 0) {
		if (!normalizedCallingAe || normalizedCallingAe === "UNKNOWN") return false;
		const allowSet = params.allowedCallingAes.map((ae) => ae.trim().toUpperCase()).filter(Boolean);
		if (!allowSet.includes(normalizedCallingAe)) return false;
	}
	if (!isLoopbackIp(ip)) {
		const routeCallingAe = params.matchedRoute?.callingAeTitle?.trim().toUpperCase() ?? "";
		const hasExactRouteMatch = routeCallingAe.length > 0 && routeCallingAe === normalizedCallingAe;
		const hasExplicitCallingAeList = Boolean(params.allowedCallingAes && params.allowedCallingAes.length > 0);
		if (!normalizedCallingAe || normalizedCallingAe === "UNKNOWN") return false;
		if (!hasExactRouteMatch && !hasExplicitCallingAeList) return false;
	}
	return true;
}

/**
 * Формирование опций привязки C-STORE SCP по маршруту DICOM AE (MANDATE §4:
 * фоновый сетевой прием НИКОГДА не создает черновики пациентов по умолчанию).
 */
export function resolveCStoreIngestBindingOptions(route: Pick<DicomAeRouteDto, "autoBindPolicy"> | null): {
	readonly autoCreateDraftIfNotFound: false;
	readonly autoBindPolicy: DicomAutoBindPolicy;
} {
	return {
		autoCreateDraftIfNotFound: false,
		autoBindPolicy: route?.autoBindPolicy ?? "patient_id_then_name_dob",
	};
}

/**
 * Класс сетевого DICOM C-STORE SCP сервера.
 */
export class DicomCStoreScpServer {
	private server: net.Server | null = null;
	private activeSockets = new BoundedTtlMap<net.Socket, true>({
		maxEntries: DICOM_SCP_MAX_CONNECTIONS,
		touchOnGet: false,
		onEvict: (evictedSocket, _val, reason) => {
			if (reason === "capacity" && !evictedSocket.destroyed) {
				dicomIngestLogger.warn("DICOM SCP activeSockets capacity reached; destroying oldest socket");
				evictedSocket.destroy();
			}
		},
	});
	private isServerRunning = false;
	private port: number;
	private bindHost: string;
	private mwlAllowedIps: readonly string[] | undefined;
	private allowedCallingAes: readonly string[] | undefined;
	private calledAeTitle: string;
	private defaultOrganizationId: string | null;
	private maxPduLength: number;

	// Статистика работы
	private totalAssociations = 0;
	private activeAssociations = 0;
	private totalCStoresReceived = 0;
	private totalCStoresSuccess = 0;
	private totalCStoresFailed = 0;
	private totalCEchoReceived = 0;
	private lastActivityAt: Date | null = null;

	constructor(options: DicomScpServerOptions = {}) {
		this.port = options.port ?? (Number.parseInt(process.env.DICOM_PORT ?? "", 10) || DEFAULT_DICOM_SCP_PORT);
		const envBindHost = process.env.DICOM_BIND_HOST?.trim();
		this.bindHost = options.bindHost?.trim() || envBindHost || "127.0.0.1";
		const envAllowedIps = (process.env.DICOM_MWL_ALLOWED_IPS || process.env.DICOM_ALLOWED_IPS)
			?.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		this.mwlAllowedIps =
			options.mwlAllowedIps ?? (envAllowedIps && envAllowedIps.length > 0 ? envAllowedIps : undefined);
		const envCallingAes = process.env.DICOM_ALLOWED_CALLING_AES?.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		this.allowedCallingAes =
			options.allowedCallingAes ?? (envCallingAes && envCallingAes.length > 0 ? envCallingAes : undefined);
		this.calledAeTitle = options.calledAeTitle ?? (process.env.DICOM_AE_TITLE?.trim() || DEFAULT_DICOM_CALLED_AE);
		this.defaultOrganizationId = options.defaultOrganizationId ?? (process.env.DICOM_DEFAULT_ORG_ID?.trim() || null);
		this.maxPduLength = options.maxPduLength ?? 65536;
	}

	/**
	 * Запуск прослушивания TCP-порта DICOM SCP.
	 */
	async start(overridePort?: number): Promise<void> {
		if (this.isServerRunning) {
			return;
		}

		if (overridePort !== undefined) {
			this.port = overridePort;
		}

		// Резолвинг организации по умолчанию: строго из конфигурации или опций (ноль слепого LIMIT 1 per 152-FZ)
		if (!this.defaultOrganizationId && process.env.DICOM_DEFAULT_ORG_ID?.trim()) {
			this.defaultOrganizationId = process.env.DICOM_DEFAULT_ORG_ID.trim();
		}

		try {
			const removed = await cleanupOrphanScpTempFiles();
			if (removed > 0) {
				dicomIngestLogger.info("Removed stale orphan DICOM SCP temp files on startup", {
					removedCount: removed,
					tempDir: DICOM_SCP_TEMP_DIR,
				});
			}
		} catch (cleanupErr: unknown) {
			dicomIngestLogger.warn("Startup cleanup of DICOM SCP temp dir failed", cleanupErr, {
				tempDir: DICOM_SCP_TEMP_DIR,
			});
		}

		return new Promise<void>((resolve, reject) => {
			this.server = net.createServer((socket) => {
				socket.setTimeout(DICOM_SCP_IDLE_TIMEOUT_MS, () => {
					dicomIngestLogger.warn("DICOM SCP idle socket timed out; destroying connection");
					socket.destroy();
				});
				this.handleConnection(socket);
			});
			this.server.maxConnections = DICOM_SCP_MAX_CONNECTIONS;

			this.server.on("error", (err) => {
				this.isServerRunning = false;
				reject(err);
			});

			const onListening = () => {
				const addr = this.server?.address();
				if (typeof addr === "object" && addr) {
					this.port = addr.port;
				}
				this.isServerRunning = true;
				resolve();
			};
			this.server.listen(this.port, this.bindHost, onListening);
		});
	}

	/**
	 * Остановка сервера.
	 */
	async stop(): Promise<void> {
		if (!this.server || !this.isServerRunning) {
			for (const sock of this.activeSockets.keys()) {
				sock.destroy();
			}
			this.activeSockets.clear();
			return;
		}

		for (const sock of this.activeSockets.keys()) {
			sock.destroy();
		}
		this.activeSockets.clear();

		return new Promise<void>((resolve) => {
			this.server?.close(() => {
				this.isServerRunning = false;
				this.server = null;
				resolve();
			});
		});
	}

	isRunning(): boolean {
		return this.isServerRunning;
	}

	getPort(): number {
		return this.port;
	}

	getStats(): DicomScpServerStats {
		return {
			isRunning: this.isServerRunning,
			port: this.port,
			calledAeTitle: this.calledAeTitle,
			defaultOrganizationId: this.defaultOrganizationId,
			totalAssociations: this.totalAssociations,
			activeAssociations: this.activeAssociations,
			totalCStoresReceived: this.totalCStoresReceived,
			totalCStoresSuccess: this.totalCStoresSuccess,
			totalCStoresFailed: this.totalCStoresFailed,
			totalCEchoReceived: this.totalCEchoReceived,
			lastActivityAt: this.lastActivityAt ? this.lastActivityAt.toISOString() : null,
		};
	}

	/**
	 * Запрос списка запланированных приемов для Modality Worklist (C-FIND).
	 */
	private async queryMwlEntries(
		organizationId: string,
		calledAe: string,
		queryFilter: MwlQueryFilter = {},
		modalityOverride?: string | null,
	): Promise<MwlWorklistEntry[]> {
		const now = new Date();
		const resolvedClinicTz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId));
		const parseDicomDayBounds = (yyyymmdd: string): { startUtc: Date; endUtc: Date } => {
			if (!/^\d{8}$/.test(yyyymmdd)) {
				throw new Error(`Invalid DICOM MWL date format: ${yyyymmdd}`);
			}
			const year = Number.parseInt(yyyymmdd.slice(0, 4), 10);
			const month = Number.parseInt(yyyymmdd.slice(4, 6), 10);
			const day = Number.parseInt(yyyymmdd.slice(6, 8), 10);
			if (!isValidDateParts(year, month, day)) {
				throw new Error(`Invalid DICOM MWL calendar date: ${yyyymmdd}`);
			}
			const ymd = `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
			return getClinicDayBoundsUtc(ymd, resolvedClinicTz);
		};

		const windowStart = queryFilter.scheduledDateFrom
			? parseDicomDayBounds(queryFilter.scheduledDateFrom).startUtc
			: new Date(now.getTime() - 24 * 60 * 60 * 1000);
		const windowEnd = queryFilter.scheduledDateTo
			? new Date(parseDicomDayBounds(queryFilter.scheduledDateTo).endUtc.getTime() - 1)
			: new Date(now.getTime() + 36 * 60 * 60 * 1000);

		const rows = await withTenantReadCtx(organizationId, async (tx) => {
			return tx
				.select({
					appointmentId: schema.appointments.id,
					startsAt: schema.appointments.startsAt,
					reason: schema.appointments.reason,
					status: schema.appointments.status,
					patientId: schema.patients.id,
					fullName: schema.patients.fullName,
					birthDate: schema.patients.birthDate,
					administrativeProfile: schema.patients.administrativeProfile,
				})
				.from(schema.appointments)
				.innerJoin(
					schema.patients,
					and(
						eq(schema.appointments.patientId, schema.patients.id),
						eq(schema.patients.organizationId, organizationId),
						isNull(schema.patients.mergedIntoPatientId),
					),
				)
				.where(
					and(
						eq(schema.appointments.organizationId, organizationId),
						eq(schema.appointments.isTrainingSandbox, false),
						gte(schema.appointments.startsAt, windowStart),
						lte(schema.appointments.startsAt, windowEnd),
						ne(schema.appointments.status, "cancelled"),
						ne(schema.appointments.status, "no_show"),
					),
				)
				.orderBy(asc(schema.appointments.startsAt), asc(schema.appointments.id))
				.limit(100);
		});

		const filtered = rows.filter((r) => Boolean(r.patientId));
		const normalizedNamePattern = queryFilter.patientNamePattern
			? queryFilter.patientNamePattern.replace(/\^/g, " ")
			: null;

		const mapped: MwlWorklistEntry[] = filtered.map((row) => {
			const dt = row.startsAt instanceof Date ? row.startsAt : new Date(row.startsAt);
			const scheduledDateDicom = formatInClinicTz(dt, resolvedClinicTz, "YYYY-MM-DD").replace(/-/g, "");
			const scheduledTimeDicom = formatInClinicTz(dt, resolvedClinicTz, "HH:mm:ss").replace(/:/g, "");
			const reasonLower = (row.reason || "").toLowerCase();
			const inferredModality =
				reasonLower.includes("кт") || reasonLower.includes("клкт") || reasonLower.includes("cbct")
					? "CT"
					: reasonLower.includes("оптг") || reasonLower.includes("панорам")
						? "PX"
						: "IO";
			const modality = modalityOverride?.trim() || inferredModality;
			const patientNameDicom = (row.fullName || "")
				.trim()
				.split(/\s+/)
				.filter(Boolean)
				.join("^");
			const birthDigits = (row.birthDate || "").replace(/\D/g, "").slice(0, 8);
			const adminProfile = row.administrativeProfile;
			const rawGender =
				adminProfile && typeof adminProfile === "object" && "gender" in adminProfile
					? String(adminProfile.gender ?? "").trim().toLowerCase()
					: "";
			const patientSexDicom =
				rawGender === "m" || rawGender === "male" || rawGender === "м" || rawGender === "муж"
					? "M"
					: rawGender === "f" || rawGender === "female" || rawGender === "ж" || rawGender === "жен"
						? "F"
						: "O";

			return {
				accessionNumber: `ACC-${formatShortEntityCode(row.appointmentId, 12)}`,
				patientId: row.patientId,
				patientNameDicom,
				patientBirthDateDicom: birthDigits.length === 8 ? birthDigits : "",
				patientSexDicom,
				scheduledDateDicom,
				scheduledTimeDicom,
				modality,
				scheduledStationAeTitle: calledAe.slice(0, 16),
				procedureDescription: row.reason || "Стоматологическая рентгенография",
			};
		});

		return mapped.filter((entry) => {
			if (
				queryFilter.modality &&
				entry.modality.toUpperCase() !== queryFilter.modality.toUpperCase()
			) {
				return false;
			}
			if (
				queryFilter.scheduledStationAe &&
				entry.scheduledStationAeTitle.toUpperCase() !==
					queryFilter.scheduledStationAe.toUpperCase()
			) {
				return false;
			}
			if (normalizedNamePattern) {
				const normalizedFullName = entry.patientNameDicom.replace(/\^/g, " ");
				if (
					!matchDicomWildcard(normalizedNamePattern, normalizedFullName) &&
					!matchDicomWildcard(normalizedNamePattern, entry.patientNameDicom)
				) {
					return false;
				}
			}
			return true;
		});
	}

	/**
	 * Обработка одного TCP-соединения (DICOM Ассоциация) со строгим backpressure
	 * и потоковой записью C-STORE DataSet прямо во временный Part 10 файл на диске.
	 */
	private handleConnection(socket: net.Socket): void {
		if (this.activeSockets.size >= DICOM_SCP_MAX_CONNECTIONS) {
			dicomIngestLogger.warn("DICOM SCP max active sockets reached; rejecting new connection", {
				maxConnections: DICOM_SCP_MAX_CONNECTIONS,
			});
			socket.destroy();
			return;
		}
		this.activeSockets.set(socket, true);
		this.totalAssociations++;
		this.activeAssociations++;
		this.lastActivityAt = new Date();

		let rxChunks: Buffer[] = [];
		let rxLength = 0;
		let callingAe = "UNKNOWN";
		let negotiatedCalledAe = this.calledAeTitle;
		let presentationContexts = new Map<number, PresentationContextItem>();
		let associationAuthorized = false;
		let associationRejected = false;

		const peekRxHeader = (): { pduType: number; pduLength: number } | null => {
			if (rxLength < 6) return null;
			const hdr = Buffer.allocUnsafe(6);
			let copied = 0;
			for (const chunk of rxChunks) {
				const take = Math.min(chunk.length, 6 - copied);
				chunk.copy(hdr, copied, 0, take);
				copied += take;
				if (copied === 6) break;
			}
			return { pduType: hdr[0] ?? 0, pduLength: hdr.readUInt32BE(2) };
		};

		const consumeRxBytes = (byteCount: number): Buffer => {
			const out = Buffer.allocUnsafe(byteCount);
			let offset = 0;
			while (offset < byteCount && rxChunks.length > 0) {
				const head = rxChunks[0];
				if (!head) break;
				const take = Math.min(head.length, byteCount - offset);
				head.copy(out, offset, 0, take);
				offset += take;
				if (take === head.length) {
					rxChunks.shift();
				} else {
					rxChunks[0] = head.subarray(take);
				}
			}
			rxLength -= offset;
			return out;
		};

		interface ActiveStoreSink {
			tempPath: string;
			writeStream: fsSync.WriteStream | null;
			headerWritten: boolean;
			probeBuffer: Buffer;
			bytesWritten: number;
			sopClassUid: string;
			sopInstanceUid: string;
			transferSyntaxUid: string;
			sourceName: string;
			orgId: string;
			autoBindPolicy: DicomAutoBindPolicy;
		}

		let commandChunks: Buffer[] = [];
		let commandChunkBytes = 0;
		let mwlQueryChunks: Buffer[] = [];
		let mwlQueryBytes = 0;
		let currentCommand: ParsedDimseCommand | null = null;
		let activeStoreSink: ActiveStoreSink | null = null;
		let rejectedStoreContext: {
			contextId: number;
			messageId: number;
			sopClassUid: string;
			sopInstanceUid: string;
		} | null = null;
		let draining = false;
		let ioPausedForSink = false;
		let socketClosed = false;

		const syncSocketFlow = () => {
			if (socketClosed) return;
			if (draining || ioPausedForSink) {
				socket.pause();
			} else {
				socket.resume();
			}
		};

		const MAX_INCOMING_PDU_BYTES = 16 * 1024 * 1024;
		const MAX_DIMSE_COMMAND_BYTES = 256 * 1024;
		const MAX_MWL_QUERY_BYTES = 256 * 1024;
		const MAX_CSTORE_DATASET_BYTES = Number(
			process.env.DICOM_MAX_CSTORE_BYTES ?? 1024 * 1024 * 1024,
		);

		const cleanupStoreSink = async (sink: ActiveStoreSink | null) => {
			if (!sink) return;
			if (sink.writeStream) {
				try {
					sink.writeStream.destroy();
				} catch (destroyErr: unknown) {
					dicomIngestLogger.warn("Failed to destroy DICOM C-STORE write stream on cleanup", {
						callingAe,
						tempPath: sink.tempPath,
						error: destroyErr instanceof Error ? destroyErr.message : String(destroyErr),
					});
				}
			}
			await unlinkTempDicomFile(sink.tempPath, callingAe);
		};

		const writeWithBackpressure = async (ws: fsSync.WriteStream, chunk: Buffer): Promise<void> => {
			if (ws.write(chunk)) return;
			ioPausedForSink = true;
			syncSocketFlow();
			try {
				await new Promise<void>((resolve, reject) => {
					const onDrain = () => {
						ws.off("error", onErr);
						resolve();
					};
					const onErr = (err: Error) => {
						ws.off("drain", onDrain);
						reject(err);
					};
					ws.once("drain", onDrain);
					ws.once("error", onErr);
				});
			} finally {
				ioPausedForSink = false;
				syncSocketFlow();
			}
		};

		const ensureSinkOpenAndFlushChunk = async (
			sink: ActiveStoreSink,
			payload: Buffer,
			isLast: boolean,
		): Promise<void> => {
			if (!sink.headerWritten) {
				sink.probeBuffer = Buffer.concat([sink.probeBuffer, payload]);
				if (sink.probeBuffer.length < 132 && !isLast) {
					return;
				}
				await fs.mkdir(path.dirname(sink.tempPath), { recursive: true, mode: 0o700 });
				const ws = fsSync.createWriteStream(sink.tempPath, {
					highWaterMark: 64 * 1024,
					mode: 0o600,
				});
				sink.writeStream = ws;
				const hasDicmMagic =
					sink.probeBuffer.length >= 132 &&
					sink.probeBuffer[128] === 0x44 &&
					sink.probeBuffer[129] === 0x49 &&
					sink.probeBuffer[130] === 0x43 &&
					sink.probeBuffer[131] === 0x4d;
				if (!hasDicmMagic) {
					const headerBuf = buildDicomPart10Header(
						sink.sopClassUid,
						sink.sopInstanceUid,
						sink.transferSyntaxUid,
					);
					await writeWithBackpressure(ws, headerBuf);
				}
				if (sink.probeBuffer.length > 0) {
					await writeWithBackpressure(ws, sink.probeBuffer);
					sink.probeBuffer = Buffer.alloc(0);
				}
				sink.headerWritten = true;
				return;
			}
			if (sink.writeStream && payload.length > 0) {
				await writeWithBackpressure(sink.writeStream, payload);
			}
		};

		const closeWriteStream = async (ws: fsSync.WriteStream | null): Promise<void> => {
			if (!ws) return;
			await new Promise<void>((resolve, reject) => {
				ws.once("error", reject);
				ws.end(() => resolve());
			});
		};

		const processBufferedPdus = async (): Promise<void> => {
			while (rxLength >= 6 && !socketClosed) {
				const header = peekRxHeader();
				if (!header) break;
				const { pduType, pduLength } = header;
				if (pduLength > MAX_INCOMING_PDU_BYTES) {
					dicomIngestLogger.error("DICOM SCP declared PDU length exceeds max limit", undefined, {
						callingAe,
						pduLength,
					});
					rxChunks = [];
					rxLength = 0;
					await cleanupStoreSink(activeStoreSink);
					activeStoreSink = null;
					socket.destroy();
					return;
				}
				const totalPduSize = 6 + pduLength;
				if (rxLength < totalPduSize) {
					break;
				}

				const pdu = consumeRxBytes(totalPduSize);

				switch (pduType) {
					case PDU_A_ASSOCIATE_RQ: {
						const negotiation = parseAssociateRqPdu(pdu);
						callingAe = negotiation.callingAe;
						negotiatedCalledAe = negotiation.calledAe || this.calledAeTitle;
						presentationContexts = negotiation.contexts;

						// Fast-reject disallowed peer IPs before touching PG18 (blocks AE reconnaissance & C-ECHO)
						if (!isDicomMwlPeerAllowed(socket.remoteAddress, this.mwlAllowedIps)) {
							dicomIngestLogger.warn("Rejected DICOM A-ASSOCIATE-RQ from disallowed peer IP", {
								callingAe,
								calledAe: negotiatedCalledAe,
								remoteAddress: socket.remoteAddress,
							});
							associationAuthorized = false;
							associationRejected = true;
							const rjPdu = buildAssociateRjPdu(1, 1, 3);
							socket.write(rjPdu, () => {
								socket.end();
							});
							return;
						}

						let assocPolicy: Awaited<ReturnType<typeof resolveDicomAeRoutePolicy>>;
						try {
							assocPolicy = await resolveDicomAeRoutePolicy({
								calledAe: negotiatedCalledAe,
								callingAe,
								defaultOrganizationId: this.defaultOrganizationId,
							});
						} catch (policyErr: unknown) {
							dicomIngestLogger.error("DICOM A-ASSOCIATE-RQ route policy lookup failed", policyErr, {
								callingAe,
								calledAe: negotiatedCalledAe,
								remoteAddress: socket.remoteAddress,
							});
							if (socketClosed || socket.destroyed) return;
							associationAuthorized = false;
							associationRejected = true;
							const rjPdu = buildAssociateRjPdu(2, 2, 1);
							socket.write(rjPdu, () => {
								socket.end();
							});
							return;
						}

						if (socketClosed || socket.destroyed) return;

						if (
							!isDicomPeerAuthorized({
								remoteAddress: socket.remoteAddress,
								callingAe,
								allowedIps: this.mwlAllowedIps,
								allowedCallingAes: this.allowedCallingAes,
								matchedRoute: assocPolicy.route,
							})
						) {
							dicomIngestLogger.warn("Rejected unauthorized DICOM A-ASSOCIATE-RQ peer/AE", {
								callingAe,
								calledAe: negotiatedCalledAe,
								remoteAddress: socket.remoteAddress,
							});
							associationAuthorized = false;
							associationRejected = true;
							const rjPdu = buildAssociateRjPdu(1, 1, 3);
							socket.write(rjPdu, () => {
								socket.end();
							});
							return;
						}

						associationAuthorized = true;
						associationRejected = false;
						const acPdu = buildAssociateAcPdu(
							negotiation.callingAe,
							negotiation.calledAe,
							negotiation.contexts,
							this.maxPduLength,
						);
						socket.write(acPdu);
						break;
					}

					case PDU_P_DATA_TF: {
						if (!associationAuthorized || associationRejected) {
							dicomIngestLogger.warn("Blocked DICOM P-DATA-TF on unauthorized or unassociated connection", {
								callingAe,
								remoteAddress: socket.remoteAddress,
							});
							socket.destroy();
							return;
						}
						let pdvOffset = 6;
						while (pdvOffset + 4 <= pdu.length) {
							const pdvLength = pdu.readUInt32BE(pdvOffset);
							if (pdvLength < 2 || pdvOffset + 4 + pdvLength > pdu.length) {
								break;
							}

							const contextId = pdu.readUInt8(pdvOffset + 4);
							const controlHeader = pdu.readUInt8(pdvOffset + 5);
							const isCommand = (controlHeader & 0x01) !== 0;
							const isLast = (controlHeader & 0x02) !== 0;
							const payload = pdu.subarray(pdvOffset + 6, pdvOffset + 4 + pdvLength);
							pdvOffset += 4 + pdvLength;

							if (isCommand) {
								commandChunkBytes += payload.length;
								if (commandChunkBytes > MAX_DIMSE_COMMAND_BYTES) {
									dicomIngestLogger.error("DICOM SCP DIMSE command exceeded max limit", undefined, {
										callingAe,
										commandChunkBytes,
									});
									commandChunks = [];
									commandChunkBytes = 0;
									await cleanupStoreSink(activeStoreSink);
									activeStoreSink = null;
									socket.destroy();
									return;
								}
								commandChunks.push(payload);
								if (isLast) {
									const fullCommandBuf = Buffer.concat(commandChunks);
									commandChunks = [];
									commandChunkBytes = 0;
									currentCommand = parseDimseCommand(fullCommandBuf);

									if (currentCommand.commandField === COMMAND_C_ECHO_RQ) {
										this.totalCEchoReceived++;
										const rspPdu = buildCEchoRspPdu(contextId, currentCommand.messageId);
										socket.write(rspPdu);
										currentCommand = null;
									} else if (
										currentCommand.commandField === COMMAND_C_STORE_RQ &&
										!currentCommand.hasDataSet
									) {
										this.totalCStoresFailed++;
										const rspPdu = buildCStoreRspPdu(
											contextId,
											currentCommand.messageId,
											currentCommand.affectedSopClassUid ?? "",
											currentCommand.affectedSopInstanceUid ?? "",
											STATUS_PROCESSING_FAILURE,
										);
										socket.write(rspPdu);
										currentCommand = null;
									} else if (
										currentCommand.commandField === COMMAND_C_FIND_RQ &&
										!currentCommand.hasDataSet
									) {
										socket.write(
											buildCFindRspPdu(
												contextId,
												currentCommand.messageId,
												STATUS_SUCCESS,
												false,
												currentCommand.affectedSopClassUid ?? SOP_CLASS_MODALITY_WORKLIST_FIND,
											),
										);
										currentCommand = null;
									}
								}
							} else if (currentCommand && currentCommand.commandField === COMMAND_C_FIND_RQ) {
								if (mwlQueryBytes + payload.length > MAX_MWL_QUERY_BYTES) {
									dicomIngestLogger.error("DICOM SCP MWL C-FIND query exceeded max size limit; closing socket", undefined, {
										callingAe,
										mwlQueryBytes: mwlQueryBytes + payload.length,
										maxBytes: MAX_MWL_QUERY_BYTES,
									});
									const context = presentationContexts.get(contextId);
									socket.write(
										buildCFindRspPdu(
											contextId,
											currentCommand.messageId,
											STATUS_PROCESSING_FAILURE,
											false,
											currentCommand.affectedSopClassUid ||
												context?.abstractSyntax ||
												SOP_CLASS_MODALITY_WORKLIST_FIND,
										),
									);
									mwlQueryChunks = [];
									mwlQueryBytes = 0;
									rxChunks = [];
									rxLength = 0;
									currentCommand = null;
									await cleanupStoreSink(activeStoreSink);
									activeStoreSink = null;
									socket.destroy();
									return;
								}
								mwlQueryChunks.push(payload);
								mwlQueryBytes += payload.length;
								if (isLast) {
									const fullQueryBuffer = Buffer.concat(mwlQueryChunks);
									mwlQueryChunks = [];
									mwlQueryBytes = 0;
									const context = presentationContexts.get(contextId);
									const messageId = currentCommand.messageId;
									const sopClassUid =
										currentCommand.affectedSopClassUid ||
										context?.abstractSyntax ||
										SOP_CLASS_MODALITY_WORKLIST_FIND;
									const transferSyntaxUid =
										context?.acceptedTransferSyntax || TRANSFER_SYNTAX_IMPLICIT_VR_LITTLE_ENDIAN;

									try {
										if (!isDicomMwlPeerAllowed(socket.remoteAddress, this.mwlAllowedIps)) {
											dicomIngestLogger.warn("Blocked DICOM MWL C-FIND from disallowed peer IP", {
												callingAe,
												remoteAddress: socket.remoteAddress,
											});
											socket.write(
												buildCFindRspPdu(
													contextId,
													messageId,
													STATUS_PROCESSING_FAILURE,
													false,
													sopClassUid,
												),
											);
											currentCommand = null;
											break;
										}
										const policy = await resolveDicomAeRoutePolicy({
											calledAe: negotiatedCalledAe,
											callingAe,
											defaultOrganizationId: this.defaultOrganizationId,
										});
										if (
											!isDicomPeerAuthorized({
												remoteAddress: socket.remoteAddress,
												callingAe,
												allowedIps: this.mwlAllowedIps,
												allowedCallingAes: this.allowedCallingAes,
												matchedRoute: policy.route,
											})
										) {
											dicomIngestLogger.warn("Blocked unauthorized DICOM MWL C-FIND peer/AE", {
												callingAe,
												remoteAddress: socket.remoteAddress,
											});
											socket.write(
												buildCFindRspPdu(
													contextId,
													messageId,
													STATUS_PROCESSING_FAILURE,
													false,
													sopClassUid,
												),
											);
											currentCommand = null;
											break;
										}
										const orgId =
											policy.organizationId ??
											(await this.resolveTargetOrganizationId(negotiatedCalledAe, callingAe));
										const queryFilter = parseMwlQueryFilter(fullQueryBuffer);
										const entries = await this.queryMwlEntries(
											orgId,
											negotiatedCalledAe,
											queryFilter,
											policy.route?.modalityOverride,
										);
										const charsetProfile = policy.route?.charsetProfile ?? "utf8";
										for (const entry of entries) {
											const ds = buildMwlWorklistDataSet(
												entry,
												transferSyntaxUid,
												charsetProfile,
											);
											socket.write(
												buildCFindRspPdu(
													contextId,
													messageId,
													STATUS_PENDING,
													true,
													sopClassUid,
												),
											);
											socket.write(wrapDimseInPDataTf(contextId, ds, false));
										}
										socket.write(
											buildCFindRspPdu(
												contextId,
												messageId,
												STATUS_SUCCESS,
												false,
												sopClassUid,
											),
										);
									} catch (mwlErr) {
										dicomIngestLogger.error("DICOM MWL C-FIND failure", mwlErr, { callingAe });
										socket.write(
											buildCFindRspPdu(
												contextId,
												messageId,
												STATUS_PROCESSING_FAILURE,
												false,
												sopClassUid,
											),
										);
									}
									currentCommand = null;
								}
							} else if (currentCommand && currentCommand.commandField === COMMAND_C_STORE_RQ) {
								if (rejectedStoreContext) {
									if (isLast) {
										socket.write(
											buildCStoreRspPdu(
												rejectedStoreContext.contextId,
												rejectedStoreContext.messageId,
												rejectedStoreContext.sopClassUid,
												rejectedStoreContext.sopInstanceUid,
												STATUS_PROCESSING_FAILURE,
											),
										);
										rejectedStoreContext = null;
										currentCommand = null;
									}
									continue;
								}
								if (!activeStoreSink) {
									const context = presentationContexts.get(contextId);
									const sopClassUid =
										currentCommand.affectedSopClassUid ||
										context?.abstractSyntax ||
										"1.2.840.10008.5.1.4.1.1.2";
									const rawSopInstanceUid = currentCommand.affectedSopInstanceUid?.trim() ?? "";
									if (!rawSopInstanceUid) {
										this.totalCStoresFailed++;
										dicomIngestLogger.warn("Rejected DICOM C-STORE without AffectedSOPInstanceUID", {
											callingAe,
											remoteAddress: socket.remoteAddress,
										});
										if (isLast) {
											socket.write(
												buildCStoreRspPdu(
													contextId,
													currentCommand.messageId,
													sopClassUid,
													"",
													STATUS_PROCESSING_FAILURE,
												),
											);
											currentCommand = null;
										} else {
											rejectedStoreContext = {
												contextId,
												messageId: currentCommand.messageId,
												sopClassUid,
												sopInstanceUid: "",
											};
										}
										continue;
									}
									let policy: Awaited<ReturnType<typeof resolveDicomAeRoutePolicy>>;
									try {
										policy = await resolveDicomAeRoutePolicy({
											calledAe: negotiatedCalledAe,
											callingAe,
											defaultOrganizationId: this.defaultOrganizationId,
										});
									} catch (policyErr) {
										this.totalCStoresFailed++;
										dicomIngestLogger.error("DICOM C-STORE route policy lookup failed", policyErr, {
											callingAe,
											remoteAddress: socket.remoteAddress,
										});
										if (isLast) {
											socket.write(
												buildCStoreRspPdu(
													contextId,
													currentCommand.messageId,
													sopClassUid,
													rawSopInstanceUid,
													STATUS_PROCESSING_FAILURE,
												),
											);
											currentCommand = null;
										} else {
											rejectedStoreContext = {
												contextId,
												messageId: currentCommand.messageId,
												sopClassUid,
												sopInstanceUid: rawSopInstanceUid,
											};
										}
										continue;
									}
									if (
										!isDicomPeerAuthorized({
											remoteAddress: socket.remoteAddress,
											callingAe,
											allowedIps: this.mwlAllowedIps,
											allowedCallingAes: this.allowedCallingAes,
											matchedRoute: policy.route,
										})
									) {
										this.totalCStoresFailed++;
										dicomIngestLogger.warn("Blocked unauthorized DICOM C-STORE peer/AE", {
											callingAe,
											remoteAddress: socket.remoteAddress,
										});
										if (isLast) {
											socket.write(
												buildCStoreRspPdu(
													contextId,
													currentCommand.messageId,
													sopClassUid,
													rawSopInstanceUid,
													STATUS_PROCESSING_FAILURE,
												),
											);
											currentCommand = null;
										} else {
											rejectedStoreContext = {
												contextId,
												messageId: currentCommand.messageId,
												sopClassUid,
												sopInstanceUid: rawSopInstanceUid,
											};
										}
										continue;
									}
									let orgId: string;
									try {
										orgId =
											policy.organizationId ??
											(await this.resolveTargetOrganizationId(negotiatedCalledAe, callingAe));
									} catch (orgErr) {
										this.totalCStoresFailed++;
										dicomIngestLogger.error("DICOM C-STORE organization resolution failed", orgErr, {
											callingAe,
											remoteAddress: socket.remoteAddress,
										});
										if (isLast) {
											socket.write(
												buildCStoreRspPdu(
													contextId,
													currentCommand.messageId,
													sopClassUid,
													rawSopInstanceUid,
													STATUS_PROCESSING_FAILURE,
												),
											);
											currentCommand = null;
										} else {
											rejectedStoreContext = {
												contextId,
												messageId: currentCommand.messageId,
												sopClassUid,
												sopInstanceUid: rawSopInstanceUid,
											};
										}
										continue;
									}
									const bindingOptions = resolveCStoreIngestBindingOptions(policy.route);
									const transferSyntaxUid =
										context?.acceptedTransferSyntax || TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN;
									activeStoreSink = {
										tempPath: path.join(DICOM_SCP_TEMP_DIR, `${randomUUID()}.dcm`),
										writeStream: null,
										headerWritten: false,
										probeBuffer: Buffer.alloc(0),
										bytesWritten: 0,
										sopClassUid,
										sopInstanceUid: rawSopInstanceUid,
										transferSyntaxUid,
										sourceName: policy.route
											? `DICOM SCP (${policy.route.displayLabel})`
											: `DICOM SCP (${callingAe})`,
										orgId,
										autoBindPolicy: bindingOptions.autoBindPolicy,
									};
								}

								const sink = activeStoreSink;
								sink.bytesWritten += payload.length;
								if (sink.bytesWritten > MAX_CSTORE_DATASET_BYTES) {
									this.totalCStoresFailed++;
									dicomIngestLogger.error("DICOM C-STORE dataset exceeded max size limit", undefined, {
										callingAe,
										sopInstanceUid: sink.sopInstanceUid,
										bytesWritten: sink.bytesWritten,
										maxBytes: MAX_CSTORE_DATASET_BYTES,
									});
									activeStoreSink = null;
									await cleanupStoreSink(sink);
									socket.write(
										buildCStoreRspPdu(
											contextId,
											currentCommand.messageId,
											sink.sopClassUid,
											sink.sopInstanceUid,
											STATUS_PROCESSING_FAILURE,
										),
									);
									currentCommand = null;
									socket.destroy();
									return;
								}
								await ensureSinkOpenAndFlushChunk(sink, payload, isLast);

								if (isLast) {
									activeStoreSink = null;
									this.totalCStoresReceived++;
									try {
										await closeWriteStream(sink.writeStream);
										sink.writeStream = null;

										await dicomStudyIngestService.ingestFileStream(sink.tempPath, {
											organizationId: sink.orgId,
											sourceKind: "pacs",
											sourceName: sink.sourceName,
											autoCreateDraftIfNotFound: false,
											autoBindPolicy: sink.autoBindPolicy,
										});
										this.totalCStoresSuccess++;
										socket.write(
											buildCStoreRspPdu(
												contextId,
												currentCommand.messageId,
												sink.sopClassUid,
												sink.sopInstanceUid,
												STATUS_SUCCESS,
											),
										);
									} catch (storeErr) {
										this.totalCStoresFailed++;
										dicomIngestLogger.error("DICOM C-STORE ingest failure", storeErr, {
											callingAe,
											sopInstanceUid: sink.sopInstanceUid,
										});
										socket.write(
											buildCStoreRspPdu(
												contextId,
												currentCommand.messageId,
												sink.sopClassUid,
												sink.sopInstanceUid,
												STATUS_PROCESSING_FAILURE,
											),
										);
									} finally {
										await unlinkTempDicomFile(sink.tempPath, callingAe);
									}
									currentCommand = null;
								}
							}
						}
						break;
					}

					case PDU_A_RELEASE_RQ: {
						const releaseRp = Buffer.alloc(6);
						releaseRp.writeUInt8(PDU_A_RELEASE_RP, 0);
						releaseRp.writeUInt8(0x00, 1);
						releaseRp.writeUInt32BE(0, 2);
						socket.write(releaseRp, () => {
							socket.end();
						});
						break;
					}

					case PDU_A_ABORT: {
						await cleanupStoreSink(activeStoreSink);
						activeStoreSink = null;
						socket.destroy();
						break;
					}

					default:
						break;
				}
			}
		};

		const drainQueue = () => {
			if (draining || socketClosed || associationRejected) return;
			draining = true;
			syncSocketFlow();
			void processBufferedPdus()
				.catch((pduErr) => {
					dicomIngestLogger.error("DICOM SCP PDU parser error", pduErr, { callingAe });
					rxChunks = [];
					rxLength = 0;
				})
				.finally(() => {
					draining = false;
					syncSocketFlow();
					if (!socketClosed && !associationRejected && rxLength >= 6) {
						const nextHdr = peekRxHeader();
						if (nextHdr && rxLength >= 6 + nextHdr.pduLength) {
							drainQueue();
						}
					}
				});
		};

		socket.on("data", (chunk: Buffer) => {
			this.lastActivityAt = new Date();
			if (rxLength + chunk.length > MAX_INCOMING_PDU_BYTES) {
				dicomIngestLogger.error("DICOM SCP rxBuffer exceeded max PDU safety cap, closing connection", undefined, {
					callingAe,
					bufferedBytes: rxLength + chunk.length,
				});
				rxChunks = [];
				rxLength = 0;
				void cleanupStoreSink(activeStoreSink);
				activeStoreSink = null;
				socket.destroy();
				return;
			}
			rxChunks.push(chunk);
			rxLength += chunk.length;
			drainQueue();
		});

		let socketReleased = false;
		const releaseSocket = () => {
			if (socketReleased) return;
			socketReleased = true;
			this.activeSockets.delete(socket);
			socketClosed = true;
			void cleanupStoreSink(activeStoreSink);
			activeStoreSink = null;
			this.activeAssociations = Math.max(0, this.activeAssociations - 1);
		};

		socket.on("error", (socketErr) => {
			dicomIngestLogger.warn("DICOM SCP socket error", { callingAe, error: socketErr.message });
			if (socket.destroyed) {
				releaseSocket();
			}
		});

		socket.on("close", () => {
			releaseSocket();
		});
	}

	/**
	 * Резолвинг целевой организации для сохранения снимка.
	 * Мультитенантность требует строгой изоляции.
	 */
	private async resolveTargetOrganizationId(calledAe?: string, callingAe?: string): Promise<string> {
		if (this.defaultOrganizationId) {
			return this.defaultOrganizationId;
		}

		const targetAe = calledAe?.trim() || this.calledAeTitle;
		if (targetAe) {
			const matchedOrgId = await resolveDicomScpOrganizationId(targetAe);
			if (matchedOrgId) {
				return matchedOrgId;
			}
		}

		throw new Error(
			`BOLA Tenant Isolation Breach: Невозможно определить организацию для C-STORE SCP (CalledAE: '${targetAe}', CallingAE: '${callingAe ?? "UNKNOWN"}'). Доступ отклонен.`,
		);
	}
}

export const dicomCStoreScpServer = new DicomCStoreScpServer();
