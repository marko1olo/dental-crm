import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	index,
	jsonb,
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth.js";
import { patients } from "./patients.js";

/**
 * copilot_sessions — Persistent PostgreSQL storage for AI Copilot dialogue sessions (SQUAD GAMMA + 08S-SYNC).
 * Supports tenant isolation, active workspace view context, cross-device HLC metadata,
 * monotonic event seq, active run status, pending draft LWW, and persistent taint labels.
 */
export const copilotSessions = pgTable(
	"copilot_sessions",
	{
		id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: ephemeral AI copilot dialogue session
			.references(() => organizations.id, { onDelete: "cascade" }),
		userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
		patientId: uuid("patient_id").references(() => patients.id, { onDelete: "set null" }),
		activeView: text("active_view"),
		summary: text("summary"),
		title: text("title"),
		pinned: boolean("pinned").notNull().default(false),
		archivedAt: timestamp("archived_at", { withTimezone: true }),
		deletedAt: timestamp("deleted_at", { withTimezone: true }),
		lastSeq: bigint("last_seq", { mode: "number" }).notNull().default(0),
		hlcTs: text("hlc_ts"),
		runStatus: text("run_status").notNull().default("idle"),
		activeRunId: uuid("active_run_id"),
		pendingDraftJson: jsonb("pending_draft_json"),
		taintedLabels: jsonb("tainted_labels")
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		lastDeviceId: text("last_device_id"),
		lastRuntimeMode: text("last_runtime_mode"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("copilot_sessions_organization_id_idx").on(
			t.organizationId,
		),
		userIdIdx: index("copilot_sessions_user_id_idx").on(t.userId),
		patientIdIdx: index("copilot_sessions_patient_id_idx").on(t.patientId),
		orgUpdatedIdx: index("copilot_sessions_org_updated_idx").on(
			t.organizationId,
			t.updatedAt,
		),
	}),
);

/**
 * copilot_messages — Persistent normalized messages for Copilot sessions (SQUAD GAMMA + 08S-SYNC).
 * Maintains exact role-based chat history, direct organization_id RLS, monotonic seq,
 * originating device/runtimeMode, tool calls, and created timestamps.
 */
export const copilotMessages = pgTable(
	"copilot_messages",
	{
		id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: ephemeral AI copilot session message
			.references(() => organizations.id, { onDelete: "cascade" }),
		sessionId: uuid("session_id")
			.notNull()
			// SAFE CASCADE: ephemeral AI copilot session message
			.references(() => copilotSessions.id, { onDelete: "cascade" }),
		seq: bigint("seq", { mode: "number" }),
		deviceId: text("device_id"),
		runtimeMode: text("runtime_mode"),
		role: text("role").notNull(), // 'user' | 'assistant' | 'system' | 'tool'
		content: text("content").notNull(),
		toolCalls: jsonb("tool_calls"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		sessionIdIdx: index("copilot_messages_session_id_idx").on(t.sessionId),
		sessionCreatedIdx: index("copilot_messages_session_created_idx").on(
			t.sessionId,
			t.createdAt,
		),
		orgSessionCreatedIdx: index("idx_copilot_messages_org_session_created_id").on(
			t.organizationId,
			t.sessionId,
			t.createdAt,
			t.id,
		),
	}),
);

/**
 * copilot_event_log — Append-only cross-device Copilot event log (08S-SYNC).
 * Single source of truth for monotonic `seq` ordering, live WS fan-out,
 * `GET /events?afterSeq=` delta catch-up, remote run stop, and persistent taint tracking.
 */
export const copilotEventLog = pgTable(
	"copilot_event_log",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: ephemeral AI copilot event log
			.references(() => organizations.id, { onDelete: "cascade" }),
		sessionId: uuid("session_id")
			.notNull()
			// SAFE CASCADE: ephemeral AI copilot event log
			.references(() => copilotSessions.id, { onDelete: "cascade" }),
		userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
		seq: bigint("seq", { mode: "number" }).notNull(),
		eventType: text("event_type").notNull(),
		payload: jsonb("payload").notNull(),
		deviceId: text("device_id"),
		runtimeMode: text("runtime_mode"),
		clientMutationId: uuid("client_mutation_id"),
		runId: uuid("run_id"),
		hlcTs: text("hlc_ts"),
		taintedLabels: jsonb("tainted_labels")
			.$type<string[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		sessionSeqUq: unique("uq_copilot_event_log_session_seq").on(t.sessionId, t.seq),
		orgSessionSeqIdx: index("idx_copilot_event_log_org_session_seq").on(
			t.organizationId,
			t.sessionId,
			t.seq,
		),
	}),
);

/**
 * copilot_pending_actions — Persistent human-in-the-loop action confirmations.
 * Retains pending write/destructive tool invocations across restarts until confirmed or expired.
 */
export const copilotPendingActions = pgTable(
	"copilot_pending_actions",
	{
		id: text("id").primaryKey(), // callId (e.g. call_act_123)
		sessionId: text("session_id").notNull(),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: ephemeral copilot pending confirmation state
			.references(() => organizations.id, { onDelete: "cascade" }),
		userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
		toolName: text("tool_name").notNull(),
		arguments: jsonb("arguments").notNull().default(sql`'{}'::jsonb`),
		status: text("status").notNull().default("pending"), // 'pending' | 'confirmed' | 'rejected' | 'expired'
		rejectionReason: text("rejection_reason"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		resolvedAt: timestamp("resolved_at", { withTimezone: true }),
	},
	(t) => ({
		organizationIdIdx: index("copilot_pending_actions_org_id_idx").on(
			t.organizationId,
		),
		sessionIdIdx: index("copilot_pending_actions_session_id_idx").on(
			t.sessionId,
		),
		statusIdx: index("copilot_pending_actions_status_idx").on(t.status),
		expiresAtIdx: index("copilot_pending_actions_expires_at_idx").on(t.expiresAt),
	}),
);

/**
 * copilot_hitl_cards — Persistent Human-in-the-Loop approval cards for incoming messages (WhatsApp, Telegram).
 * Retains drafted clinician replies, triage urgencies, and 1-click execution state in PostgreSQL.
 */
export const copilotHitlCards = pgTable(
	"copilot_hitl_cards",
	{
		id: text("id").primaryKey(), // approvalId
		organizationId: uuid("organization_id").notNull(),
		patientId: text("patient_id").notNull(),
		patientName: text("patient_name").notNull(),
		phone: text("phone").notNull(),
		intent: text("intent").notNull(),
		urgency: text("urgency").notNull().default("NORMAL"), // 'CRITICAL' | 'URGENT' | 'NORMAL'
		incomingSnippet: text("incoming_snippet").notNull(),
		draftReply: text("draft_reply").notNull(),
		channel: text("channel").notNull().default("whatsapp"),
		confidenceScore: text("confidence_score"),
		actionPrompt: text("action_prompt"),
		status: text("status").notNull().default("pending"), // 'pending' | 'approved' | 'rejected' | 'sent'
		rejectionReason: text("rejection_reason"),
		category: text("category"),
		metadata: jsonb("metadata"),
		isWithin24HourWindow: text("is_within_24h_window"),
		templateRequired: text("template_required"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		resolvedAt: timestamp("resolved_at", { withTimezone: true }),
	},
	(t) => ({
		organizationIdIdx: index("copilot_hitl_cards_org_idx").on(t.organizationId),
		statusIdx: index("copilot_hitl_cards_status_idx").on(t.status),
		createdIdx: index("copilot_hitl_cards_created_idx").on(t.createdAt),
	}),
);
