/**
 * rfVpbxOrchestrator.ts — TX-Split Orchestration for RF Cloud VPBX Webhooks,
 * Instant Contact Lookup (`cmd=contact`), Click-to-Call, and Streaming Recording Downloads (W49B / H-22).
 *
 * Guarantees:
 * - Zero PostgreSQL transactions held during external HTTP calls or streaming audio downloads
 * - Timing-safe signature verification on every inbound webhook
 * - Idempotency by (organizationId, providerCallId)
 * - Pre-STT Spam Guard (< 8s calls / spam / robots never trigger paid STT)
 */

import { generateUuidV7 } from "@dental/shared";
import { and, eq, ilike, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { onTenantTxCommit } from "../../../db/rls.js";
import { communicationEvents, crmLeads, patients } from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { withCrossTenantInfra } from "../../../security/publicTokenResolver.js";
import { isValidUuid } from "../../../utils/httpIdempotency.js";
import { wsBroker } from "../../websocketBroker.js";
import { CallerLookupService } from "../callerLookupService.js";
import { MissedCallService } from "../missedCallService.js";
import {
	type FetchLike,
	MAX_RECORDING_DOWNLOAD_BYTES,
	type RecordingDownloadOutcome,
	withDownloadedRecordingFile,
} from "../streamingRecordingDownloader.js";
import {
	normalizePhoneNumber,
	validateSsrfSafeRecordingUrl,
	type ValidateSsrfRecordingUrlOptions,
} from "../telephonySecurity.js";
import { TaskQueueService } from "../../tasks/TaskQueueService.js";
import {
	createRfVpbxAdapter,
	loadRfVpbxClinicContextInTx,
	RF_VPBX_LEGACY_FLAG_SECRET_KEYS,
	RF_VPBX_WEBHOOK_SECRET_KEYS,
	type ResolvedClinicRfVpbxContext,
} from "./rfVpbxFactory.js";
import {
	type IRfVpbxProviderAdapter,
	isPlainRecord,
	readHeaderCaseInsensitive,
	readStringProp,
	RfVpbxConfigError,
	RfVpbxGatewayError,
	type RfVpbxProviderCode,
	type VpbxContactLookupMatch,
	type VpbxHealthProbeResult,
	type VpbxHttpTransportOptions,
	type VpbxNormalizedCallEvent,
} from "./rfVpbxTypes.js";

const logger = createApiLogger("rfVpbxOrchestrator");

export interface VpbxTxRunner {
	readonly runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	readonly runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
}

export interface RfVpbxServiceDeps {
	readonly transport?: VpbxHttpTransportOptions | undefined;
	readonly ssrfOptions?: ValidateSsrfRecordingUrlOptions | undefined;
	readonly resolveContext?:
		| ((
				tx: TenantDb,
				organizationId: string,
				providerCode: RfVpbxProviderCode,
		  ) => Promise<ResolvedClinicRfVpbxContext>)
		| undefined;
	readonly resolveCandidateOrgIds?:
		| ((
				providerCode: RfVpbxProviderCode,
				input: ProcessRfVpbxWebhookInput,
		  ) => Promise<readonly string[]>)
		| undefined;
	readonly createAdapter?:
		| ((ctx: ResolvedClinicRfVpbxContext) => IRfVpbxProviderAdapter)
		| undefined;
	readonly lookupContactFn?:
		| ((
				tx: TenantDb,
				organizationId: string,
				phoneE164: string,
		  ) => Promise<VpbxContactLookupMatch>)
		| undefined;
	readonly handleMissedCallFn?:
		| typeof MissedCallService.handleMissedCall
		| undefined;
	readonly enqueueSttFn?:
		| ((input: {
				organizationId: string;
				callId: string;
				communicationEventId: string | null;
				recordingUrl: string | null;
				callerPhone: string;
				durationSeconds: number;
		  }) => Promise<unknown>)
		| undefined;
}

export interface ProcessRfVpbxWebhookInput {
	readonly provider: RfVpbxProviderCode;
	readonly rawBodyBuffer: Buffer;
	readonly parsedBody: Readonly<Record<string, unknown>>;
	readonly headers: Readonly<Record<string, string | string[] | undefined>>;
	readonly query?: Readonly<Record<string, unknown>> | undefined;
	readonly organizationIdHint?: string | undefined;
}

export interface ProcessRfVpbxWebhookOutput {
	readonly statusCode: 200 | 400 | 401 | 404 | 500 | 501;
	readonly body: Record<string, unknown>;
}

function extractSipuniUserHint(input: ProcessRfVpbxWebhookInput): string | undefined {
	const fromBody = readStringProp(input.parsedBody, ["user"]);
	if (fromBody) return fromBody;
	if (input.rawBodyBuffer.length > 0) {
		const rawStr = input.rawBodyBuffer.toString("utf8").trim();
		if (rawStr.length > 0 && !rawStr.startsWith("{") && !rawStr.startsWith("<") && rawStr.includes("=")) {
			const userVal = new URLSearchParams(rawStr).get("user")?.trim();
			if (userVal) return userVal;
		}
	}
	if (input.query) {
		return readStringProp(input.query, ["user"]);
	}
	return undefined;
}

function buildLegacyFlagNonEmptySql(
	alias: ReturnType<typeof sql.raw>,
	keys: readonly string[],
) {
	const clauses = keys.map(
		(key) => sql`(
			nullif(btrim(${alias}.workspace_feature_flags ->> ${key}), '') IS NOT NULL
			OR nullif(btrim(${alias}.workspace_feature_flags -> 'telephony' ->> ${key}), '') IS NOT NULL
			OR nullif(btrim(${alias}.workspace_feature_flags -> 'telephonySettings' ->> ${key}), '') IS NOT NULL
		)`,
	);
	return sql.join(clauses, sql` OR `);
}

function buildLegacyFlagEqualsSql(
	alias: ReturnType<typeof sql.raw>,
	keys: readonly string[],
	expected: string,
) {
	const clauses = keys.map(
		(key) => sql`(
			btrim(${alias}.workspace_feature_flags ->> ${key}) = ${expected}
			OR btrim(${alias}.workspace_feature_flags -> 'telephony' ->> ${key}) = ${expected}
			OR btrim(${alias}.workspace_feature_flags -> 'telephonySettings' ->> ${key}) = ${expected}
		)`,
	);
	return sql.join(clauses, sql` OR `);
}

async function resolveVpbxWebhookCandidateOrgIds(
	input: ProcessRfVpbxWebhookInput,
): Promise<string[]> {
	const secretKeys = RF_VPBX_WEBHOOK_SECRET_KEYS[input.provider];
	const legacyFlagKeys = RF_VPBX_LEGACY_FLAG_SECRET_KEYS[input.provider];
	const secretKeySqlList = sql.join(
		secretKeys.map((key) => sql`${key}`),
		sql`, `,
	);
	const legacySecretPredicate = buildLegacyFlagNonEmptySql(sql.raw("o"), legacyFlagKeys);

	const narrowingSpec =
		input.provider === "rostelecom"
			? {
					settingKey: "integrations.telephony.rostelecom.client_id",
					vaultKey: "telephony.rostelecom.client_id",
					legacyKeys: ["rostelecomClientId"] as const,
					value: readHeaderCaseInsensitive(input.headers, "x-client-id"),
				}
			: input.provider === "sipuni"
				? {
						settingKey: "integrations.telephony.sipuni.user_id",
						vaultKey: "telephony.sipuni.user",
						legacyKeys: ["sipuniUser", "sipuniUserId"] as const,
						value: extractSipuniUserHint(input),
					}
				: null;

	const whereNarrowing =
		narrowingSpec && narrowingSpec.value
			? sql`WHERE (
				EXISTS (
					SELECT 1
					FROM clinic_settings_v2 s
					WHERE s.organization_id = cand.organization_id
						AND s.setting_key = ${narrowingSpec.settingKey}
						AND jsonb_typeof(s.value_json) IN ('string', 'number')
						AND btrim(s.value_json #>> '{}') = ${narrowingSpec.value}
				)
				OR (
					NOT EXISTS (
						SELECT 1
						FROM clinic_settings_v2 s2
						WHERE s2.organization_id = cand.organization_id
							AND s2.setting_key = ${narrowingSpec.settingKey}
							AND jsonb_typeof(s2.value_json) IN ('string', 'number')
							AND nullif(btrim(s2.value_json #>> '{}'), '') IS NOT NULL
					)
					AND (
						EXISTS (
							SELECT 1
							FROM clinic_encrypted_secrets ces_id
							WHERE ces_id.organization_id = cand.organization_id
								AND ces_id.secret_key = ${narrowingSpec.vaultKey}
								AND btrim(ces_id.encrypted_payload) <> ''
						)
						OR EXISTS (
							SELECT 1
							FROM organizations oid
							WHERE oid.id = cand.organization_id
								AND (${buildLegacyFlagEqualsSql(sql.raw("oid"), narrowingSpec.legacyKeys, narrowingSpec.value)})
						)
					)
				)
			)`
			: sql``;

	return withCrossTenantInfra(async (tx) => {
		const res = await tx.execute(sql`
			SELECT DISTINCT cand.organization_id AS organization_id
			FROM (
				SELECT ces.organization_id AS organization_id
				FROM clinic_encrypted_secrets ces
				WHERE ces.secret_key IN (${secretKeySqlList})
					AND btrim(ces.encrypted_payload) <> ''
				UNION
				SELECT o.id AS organization_id
				FROM organizations o
				WHERE (${legacySecretPredicate})
			) AS cand
			${whereNarrowing}
			ORDER BY cand.organization_id ASC
		`);
		const ids: string[] = [];
		for (const row of res.rows) {
			if (
				isPlainRecord(row) &&
				typeof row.organization_id === "string" &&
				isValidUuid(row.organization_id)
			) {
				ids.push(row.organization_id);
			}
		}
		return ids;
	});
}

async function resolveVerifiedVpbxOrg(
	txRunnerFactory: (orgId: string) => VpbxTxRunner,
	input: ProcessRfVpbxWebhookInput,
	deps: RfVpbxServiceDeps,
): Promise<
	| {
			readonly ok: true;
			readonly organizationId: string;
			readonly adapter: IRfVpbxProviderAdapter;
	  }
	| {
			readonly ok: false;
			readonly statusCode: 400 | 401 | 404 | 500 | 501;
			readonly error: string;
			readonly message: string;
	  }
> {
	const tryOrg = async (
		orgId: string,
		allowEnvSecretFallback: boolean,
	): Promise<{
		readonly matched: boolean;
		readonly adapter?: IRfVpbxProviderAdapter | undefined;
		readonly authFailedReason?: string | undefined;
		readonly decryptFailedMessage?: string | undefined;
	}> => {
		try {
			const runner = txRunnerFactory(orgId);
			const ctx = await runner.runReadTx((tx) =>
				deps.resolveContext
					? deps.resolveContext(tx, orgId, input.provider)
					: loadRfVpbxClinicContextInTx(tx, orgId, input.provider, {
							transport: deps.transport,
							allowEnvSecretFallback,
						}),
			);
			const adapter = deps.createAdapter
				? deps.createAdapter(ctx)
				: createRfVpbxAdapter(ctx.providerConfig, deps.transport);
			const auth = adapter.verifyWebhook({
				rawBodyBuffer: input.rawBodyBuffer,
				parsedBody: input.parsedBody,
				headers: input.headers,
				query: input.query,
			});
			if (auth.valid) {
				return { matched: true, adapter };
			}
			return { matched: false, authFailedReason: auth.reason };
		} catch (err: unknown) {
			if (err instanceof RfVpbxConfigError) {
				return { matched: false };
			}
			if (
				err instanceof RfVpbxGatewayError &&
				err.code === "VPBX_SECRET_DECRYPT_FAILED"
			) {
				logger.error(
					{ orgId, provider: input.provider, err: safeLogError(err) },
					"Failed to decrypt VPBX secret while evaluating webhook tenant",
				);
				return { matched: false, decryptFailedMessage: err.message };
			}
			logger.warn(
				{ orgId, provider: input.provider, err: safeLogError(err) },
				"Failed to evaluate RF VPBX candidate org",
			);
			return { matched: false };
		}
	};

	const hintedOrgId = input.organizationIdHint?.trim();
	if (hintedOrgId) {
		if (!isValidUuid(hintedOrgId)) {
			return {
				ok: false,
				statusCode: 400,
				error: "InvalidOrganizationId",
				message: "Некорректный идентификатор организации в запросе вебхука.",
			};
		}
		const check = await tryOrg(hintedOrgId, true);
		if (check.matched && check.adapter) {
			return { ok: true, organizationId: hintedOrgId, adapter: check.adapter };
		}
		if (check.decryptFailedMessage) {
			return {
				ok: false,
				statusCode: 500,
				error: "VpbxSecretDecryptFailed",
				message: check.decryptFailedMessage,
			};
		}
		return {
			ok: false,
			statusCode: check.authFailedReason ? 401 : 501,
			error: check.authFailedReason ? "VpbxWebhookUnauthorized" : "VpbxNotConfigured",
			message:
				check.authFailedReason ??
				`Провайдер ${input.provider} не настроен для клиники.`,
		};
	}

	// Single indexed cross-tenant pre-filter: only clinics with a vault secret,
	// legacy workspace_feature_flags secret, and (for Rostelecom/Sipuni) matching
	// client_id / user_id are verified inside runner.runReadTx(orgId).
	const rawCandidateOrgIds = deps.resolveCandidateOrgIds
		? await deps.resolveCandidateOrgIds(input.provider, input)
		: await resolveVpbxWebhookCandidateOrgIds(input);
	const candidateOrgIds = [
		...new Set(rawCandidateOrgIds.map((id) => id.trim()).filter(isValidUuid)),
	];

	let sawAuthFailure = false;
	let decryptFailedMessage: string | undefined;
	for (const orgId of candidateOrgIds) {
		const check = await tryOrg(orgId, false);
		if (check.matched && check.adapter) {
			return {
				ok: true,
				organizationId: orgId,
				adapter: check.adapter,
			};
		}
		if (check.decryptFailedMessage) {
			decryptFailedMessage = check.decryptFailedMessage;
		}
		if (check.authFailedReason) {
			sawAuthFailure = true;
		}
	}

	if (decryptFailedMessage) {
		return {
			ok: false,
			statusCode: 500,
			error: "VpbxSecretDecryptFailed",
			message: decryptFailedMessage,
		};
	}

	return sawAuthFailure
		? {
				ok: false,
				statusCode: 401,
				error: "VpbxWebhookUnauthorized",
				message: `Подпись или токен вебхука ${input.provider} не прошли проверку.`,
			}
		: {
				ok: false,
				statusCode: 404,
				error: "VpbxWebhookTenantNotFound",
				message: `Не найдена активная настройка ВАТС ${input.provider}.`,
			};
}

function escapeLike(raw: string): string {
	return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

async function defaultContactLookupInTx(
	tx: TenantDb,
	organizationId: string,
	phoneE164: string,
): Promise<VpbxContactLookupMatch> {
	const result = await CallerLookupService.lookupCaller({
		organizationId,
		phone: phoneE164,
		tx,
	});
	if (result.patient) {
		return {
			found: true,
			fullName: result.patient.fullName,
			responsibleExtension: result.upcomingAppointment?.doctorName ?? null,
			comment: result.patientCategory,
		};
	}
	if (result.lead) {
		return {
			found: true,
			fullName: result.lead.name,
			responsibleExtension: null,
			comment: "Лид CRM",
		};
	}
	return {
		found: false,
		fullName: null,
		responsibleExtension: null,
		comment: null,
	};
}

async function persistCallEventInTx(
	tx: TenantDb,
	organizationId: string,
	ev: VpbxNormalizedCallEvent,
	verifiedRecordingUrl: string | null,
): Promise<{
	readonly eventId: string | null;
	readonly deduplicated: boolean;
	readonly patientId: string | null;
	readonly patientName: string;
}> {
	const normPhone = normalizePhoneNumber(ev.callerPhoneE164 || ev.rawCallerPhone);
	const digits10 = normPhone.national10;
	const escaped10 = escapeLike(digits10);

	let matchedPatientId: string | null = null;
	let matchedPatientName = ev.callerPhoneE164 || ev.rawCallerPhone;

	if (digits10.length >= 7) {
		const patientRows = await tx
			.select({ id: patients.id, fullName: patients.fullName })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					or(
						eq(patients.phone, ev.callerPhoneE164),
						ilike(patients.phone, `%${escaped10}%`),
						sql`regexp_replace(coalesce(${patients.phone}, ''), '[^0-9]', '', 'g') LIKE ${`%${escaped10}%`}`,
					),
				),
			)
			.limit(1);
		if (patientRows[0]) {
			matchedPatientId = patientRows[0].id;
			matchedPatientName = patientRows[0].fullName;
		} else {
			const leadRows = await tx
				.select({ id: crmLeads.id, name: crmLeads.name, patientName: crmLeads.patientName })
				.from(crmLeads)
				.where(
					and(
						eq(crmLeads.organizationId, organizationId),
						or(
							eq(crmLeads.phone, ev.callerPhoneE164),
							ilike(crmLeads.phone, `%${escaped10}%`),
						),
					),
				)
				.limit(1);
			if (leadRows[0]) {
				matchedPatientName =
					leadRows[0].patientName || leadRows[0].name || matchedPatientName;
			}
		}
	}

	const nextStatus =
		ev.action === "ended"
			? "completed"
			: ev.action === "answered"
				? "delivered"
				: ev.action === "missed"
					? "needs_call"
					: "queued";

	const direction = ev.direction === "outbound" ? "outbound" : "inbound";
	const idempotencyKey = `telephony:${ev.providerCode}:${ev.action}:${organizationId}:${ev.providerCallId}`;

	const [existingByCall] = await tx
		.select({
			id: communicationEvents.id,
			status: communicationEvents.status,
		})
		.from(communicationEvents)
		.where(
			and(
				eq(communicationEvents.organizationId, organizationId),
				eq(communicationEvents.providerCallId, ev.providerCallId),
			),
		)
		.limit(1);

	const alreadyCompleted =
		existingByCall &&
		existingByCall.status === "completed" &&
		ev.action === "ended" &&
		!verifiedRecordingUrl;

	const [saved] = await tx
		.insert(communicationEvents)
		.values({
			organizationId,
			providerCallId: ev.providerCallId,
			providerName: ev.providerCode,
			patientId: matchedPatientId,
			callerPhone: ev.callerPhoneE164 || ev.rawCallerPhone,
			channel: "phone",
			direction,
			status: nextStatus,
			message: `Звонок ${ev.providerCode} (${ev.action})`,
			recordingUrl: verifiedRecordingUrl,
			durationSeconds: ev.durationSeconds > 0 ? ev.durationSeconds : null,
			idempotencyKey,
		})
		.onConflictDoUpdate({
			target: [
				communicationEvents.organizationId,
				communicationEvents.providerCallId,
			],
			set: {
				status: nextStatus,
				...(matchedPatientId ? { patientId: matchedPatientId } : {}),
				...(verifiedRecordingUrl ? { recordingUrl: verifiedRecordingUrl } : {}),
				...(ev.durationSeconds > 0 ? { durationSeconds: ev.durationSeconds } : {}),
				idempotencyKey,
			},
		})
		.returning({ id: communicationEvents.id });

	onTenantTxCommit(() => {
		if (ev.action === "ringing") {
			wsBroker.broadcastToOrganization(organizationId, {
				type: "TELEPHONY_INCOMING_CALL",
				payload: {
					phone: ev.callerPhoneE164 || ev.rawCallerPhone,
					patientId: matchedPatientId,
					patientName: matchedPatientName,
					callId: ev.providerCallId,
					provider: ev.providerCode,
					timestamp: new Date().toISOString(),
				},
			});
		} else if (ev.action === "ended") {
			wsBroker.broadcastToOrganization(organizationId, {
				type: "TELEPHONY_CALL_ENDED",
				payload: {
					callId: ev.providerCallId,
					phone: ev.callerPhoneE164 || ev.rawCallerPhone,
					durationSeconds: ev.durationSeconds,
					timestamp: new Date().toISOString(),
				},
			});
		}
	});

	return {
		eventId: saved?.id ?? null,
		deduplicated: Boolean(alreadyCompleted),
		patientId: matchedPatientId,
		patientName: matchedPatientName,
	};
}

export async function processRfVpbxWebhookService(
	txRunnerFactory: (orgId: string) => VpbxTxRunner,
	input: ProcessRfVpbxWebhookInput,
	deps: RfVpbxServiceDeps = {},
): Promise<ProcessRfVpbxWebhookOutput> {
	const resolved = await resolveVerifiedVpbxOrg(txRunnerFactory, input, deps);
	if (!resolved.ok) {
		return {
			statusCode: resolved.statusCode,
			body: {
				error: resolved.error,
				message: resolved.message,
			},
		};
	}

	const parsed = resolved.adapter.parseWebhook({
		rawBodyBuffer: input.rawBodyBuffer,
		parsedBody: input.parsedBody,
		headers: input.headers,
		query: input.query,
	});

	if (parsed.kind === "ignored") {
		return {
			statusCode: 200,
			body: { ok: true, ignored: true, reason: parsed.reason },
		};
	}

	const runner = txRunnerFactory(resolved.organizationId);

	// 1. Instant Contact Lookup (Megafon `cmd=contact`, Sipuni `cmd=contact`)
	if (parsed.kind === "contact_lookup") {
		const match = await runner.runReadTx((tx) =>
			deps.lookupContactFn
				? deps.lookupContactFn(
						tx,
						resolved.organizationId,
						parsed.callerPhoneE164 || parsed.rawCallerPhone,
				  )
				: defaultContactLookupInTx(
						tx,
						resolved.organizationId,
						parsed.callerPhoneE164 || parsed.rawCallerPhone,
				  ),
		);
		const formatted = resolved.adapter.formatContactLookupResponse
			? resolved.adapter.formatContactLookupResponse(match)
			: { contactName: match.fullName ?? "", responsible: "" };
		return {
			statusCode: 200,
			body: {
				ok: true,
				provider: resolved.adapter.providerCode,
				found: match.found,
				...formatted,
			},
		};
	}

	// 2. Missed Call routing
	if (parsed.action === "missed") {
		const missedHandler =
			deps.handleMissedCallFn ?? MissedCallService.handleMissedCall;
		const missedRes = await missedHandler({
			organizationId: resolved.organizationId,
			phone: parsed.callerPhoneE164 || parsed.rawCallerPhone,
			rawPhone: parsed.rawCallerPhone,
			callId: parsed.providerCallId,
			provider: parsed.providerCode,
			reason: parsed.hangupCause ?? "missed",
		});
		return {
			statusCode: 200,
			body: {
				ok: true,
				provider: parsed.providerCode,
				event: "missed",
				callId: parsed.providerCallId,
				duplicate: Boolean(missedRes.duplicate),
				taskId: missedRes.taskId ?? null,
				leadId: missedRes.leadId ?? null,
				patientId: missedRes.patientId ?? null,
				spamGuard: parsed.spamGuard,
			},
		};
	}

	// 3. SSRF validation strictly outside PG TX
	let verifiedRecordingUrl: string | null = null;
	if (parsed.action === "ended" && parsed.recordingUrl) {
		const ssrf = await validateSsrfSafeRecordingUrl(
			parsed.recordingUrl,
			deps.ssrfOptions,
		);
		if (ssrf.valid) {
			verifiedRecordingUrl = parsed.recordingUrl;
		} else {
			logger.warn(
				{
					provider: parsed.providerCode,
					callId: parsed.providerCallId,
					err: ssrf.error,
				},
				"SSRF check rejected VPBX recording URL",
			);
		}
	}

	// 4. Short WRITE TX to persist call event idempotently
	const persisted = await runner.runWriteTx((tx) =>
		persistCallEventInTx(
			tx,
			resolved.organizationId,
			parsed,
			verifiedRecordingUrl,
		),
	);

	// 5. Enqueue STT strictly outside TX ONLY if Pre-STT Spam Guard allows (>= 8s, non-spam, non-internal)
	let sttEnqueued = false;
	if (
		parsed.action === "ended" &&
		parsed.spamGuard.allowStt &&
		(verifiedRecordingUrl || parsed.nativeTranscript)
	) {
		sttEnqueued = true;
		const enqueue =
			deps.enqueueSttFn ??
			((jobInput) =>
				TaskQueueService.enqueue({
					organizationId: jobInput.organizationId,
					queueName: "telephony_stt",
					taskName: "telephony.transcribe_recording",
					payload: {
						...jobInput,
						provider: parsed.providerCode,
					},
					idempotencyKey: `telephony_stt:${jobInput.organizationId}:${jobInput.callId}`,
				}));
		try {
			await enqueue({
				organizationId: resolved.organizationId,
				callId: parsed.providerCallId,
				communicationEventId: persisted.eventId,
				recordingUrl: verifiedRecordingUrl,
				callerPhone: parsed.callerPhoneE164 || parsed.rawCallerPhone,
				durationSeconds: parsed.durationSeconds,
			});
		} catch (err: unknown) {
			logger.warn(
				{
					organizationId: resolved.organizationId,
					callId: parsed.providerCallId,
					err: safeLogError(err),
				},
				"Failed to enqueue telephony_stt task",
			);
		}
	}

	return {
		statusCode: 200,
		body: {
			ok: true,
			provider: parsed.providerCode,
			event: parsed.action,
			callId: parsed.providerCallId,
			eventId: persisted.eventId,
			deduplicated: persisted.deduplicated,
			phoneE164: parsed.callerPhoneE164,
			recordingUrl: verifiedRecordingUrl,
			sttEnqueued,
			spamGuard: parsed.spamGuard,
		},
	};
}

export interface DispatchRfVpbxClickToCallInput {
	readonly organizationId: string;
	readonly provider: RfVpbxProviderCode;
	readonly phone: string;
	readonly extension: string;
	readonly patientId?: string | null | undefined;
	readonly patientName?: string | undefined;
	readonly idempotencyKey?: string | null | undefined;
}

export async function dispatchRfVpbxClickToCallService(
	txRunner: VpbxTxRunner,
	input: DispatchRfVpbxClickToCallInput,
	deps: RfVpbxServiceDeps = {},
): Promise<{
	readonly dispatched: boolean;
	readonly provider: RfVpbxProviderCode;
	readonly callId: string;
	readonly rawData?: Record<string, unknown> | undefined;
}> {
	const localCallId = `outbound-${input.provider}-${generateUuidV7()}`;

	// Phase 1: Short READ ONLY TX loads credentials & config
	const ctx = await txRunner.runReadTx((tx) =>
		deps.resolveContext
			? deps.resolveContext(tx, input.organizationId, input.provider)
			: loadRfVpbxClinicContextInTx(tx, input.organizationId, input.provider, {
					transport: deps.transport,
				}),
	);

	// Phase 2: External HTTP click-to-call strictly OUTSIDE any PG TX
	const adapter = deps.createAdapter
		? deps.createAdapter(ctx)
		: createRfVpbxAdapter(ctx.providerConfig, deps.transport);
	const result = await adapter.initiateClickToCall({
		callId: localCallId,
		phone: input.phone,
		extension: input.extension,
		patientName: input.patientName,
	});

	// Phase 3: Short WRITE TX persists queued call event & triggers WS broadcast on commit
	await txRunner.runWriteTx(async (tx) => {
		const idempotencyKey =
			input.idempotencyKey?.trim() ||
			`telephony:click2call:${input.organizationId}:${result.providerCallId}`;

		await tx
			.insert(communicationEvents)
			.values({
				organizationId: input.organizationId,
				providerCallId: result.providerCallId,
				providerName: input.provider,
				patientId: input.patientId ?? null,
				callerPhone: input.phone,
				channel: "phone",
				direction: "outbound",
				status: "queued",
				message: `Исходящий звонок через ${input.provider} на ${input.phone}`,
				idempotencyKey,
			})
			.onConflictDoNothing({
				target: [
					communicationEvents.organizationId,
					communicationEvents.providerCallId,
				],
			});

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(input.organizationId, {
				type: "TELEPHONY_OUTBOUND_CALL",
				payload: {
					callId: result.providerCallId,
					phone: input.phone,
					patientId: input.patientId ?? null,
					patientName: input.patientName?.trim() ?? "",
					status: "dialing",
					provider: input.provider,
					timestamp: new Date().toISOString(),
				},
			});
		});
	});

	return {
		dispatched: result.dispatched,
		provider: input.provider,
		callId: result.providerCallId,
		rawData: result.rawData,
	};
}

export async function probeRfVpbxHealthService(
	txRunner: VpbxTxRunner,
	organizationId: string,
	provider: RfVpbxProviderCode,
	deps: RfVpbxServiceDeps = {},
): Promise<VpbxHealthProbeResult> {
	const ctx = await txRunner.runReadTx((tx) =>
		deps.resolveContext
			? deps.resolveContext(tx, organizationId, provider)
			: loadRfVpbxClinicContextInTx(tx, organizationId, provider, {
					transport: deps.transport,
				}),
	);
	const adapter = deps.createAdapter
		? deps.createAdapter(ctx)
		: createRfVpbxAdapter(ctx.providerConfig, deps.transport);
	return adapter.healthProbe();
}

export async function downloadRfVpbxRecordingStreamed<T>(
	txRunner: VpbxTxRunner,
	params: {
		readonly organizationId: string;
		readonly provider: RfVpbxProviderCode;
		readonly recordingRef: string;
		readonly maxBytes?: number | undefined;
		readonly timeoutMs?: number | undefined;
		readonly fetchFn?: FetchLike | undefined;
		readonly skipSsrfValidation?: boolean | undefined;
	},
	deps: RfVpbxServiceDeps,
	onFile: (downloaded: RecordingDownloadOutcome) => Promise<T>,
): Promise<T> {
	// Phase 1: Short READ ONLY TX resolves adapter credentials for authenticated download (e.g. Beeline X-MPBX-API-AUTH-TOKEN)
	const ctx = await txRunner.runReadTx((tx) =>
		deps.resolveContext
			? deps.resolveContext(tx, params.organizationId, params.provider)
			: loadRfVpbxClinicContextInTx(tx, params.organizationId, params.provider, {
					transport: deps.transport,
				}),
	);
	const adapter = deps.createAdapter
		? deps.createAdapter(ctx)
		: createRfVpbxAdapter(ctx.providerConfig, deps.transport);

	const plan = adapter.prepareRecordingDownload
		? adapter.prepareRecordingDownload(params.recordingRef)
		: { url: params.recordingRef };

	// Phase 2: Streaming file download strictly OUTSIDE any PG TX with Content-Length + byte ceiling
	return withDownloadedRecordingFile(
		{
			recordingUrl: plan.url,
			provider: params.provider,
			maxBytes: params.maxBytes ?? MAX_RECORDING_DOWNLOAD_BYTES,
			timeoutMs: params.timeoutMs,
			headers: plan.headers,
			fetchFn: params.fetchFn,
			skipSsrfValidation: params.skipSsrfValidation,
		},
		onFile,
	);
}
