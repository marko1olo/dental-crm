import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { clinics, organizations } from "./auth.js";
import { patientInvoices } from "./billingModules/billingInvoicesSchema.js";
import { fiscalReceiptQueue, payments } from "./billingModules/billingPaymentsAndFiscalSchema.js";
import { visits } from "./clinical.js";
import { patients } from "./patients.js";
import { chairs } from "./schedule/chairsTable.js";
import { workstationProfiles } from "./settingsV2.js";

/**
 * clinic_hardware_devices
 * PostgreSQL 18 SSOT table for configured clinic hardware, visiographs, printers, scanners, and hot folders.
 * Eliminates Potemkin localStorage-only persistence.
 */
export const clinicHardwareDevices = pgTable(
	"clinic_hardware_devices",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		workstationId: uuid("workstation_id").references(
			() => workstationProfiles.id,
			// SAFE CASCADE: workstation-scoped peripheral device config
			{ onDelete: "cascade" },
		),
		chairId: uuid("chair_id").references(() => chairs.id, {
			onDelete: "set null",
		}),
		presetId: varchar("preset_id", { length: 64 }).notNull(),
		name: varchar("name", { length: 255 }).notNull(),
		vendor: varchar("vendor", { length: 128 }).notNull(),
		category: varchar("category", { length: 64 }).notNull(),
		executablePath: text("executable_path").notNull().default(""),
		hotFolderPath: text("hot_folder_path").notNull().default(""),
		protocol: varchar("protocol", { length: 64 }).notNull().default("hot_folder"),
		protocolTemplate: text("protocol_template").notNull().default(""),
		supportedExtensions: jsonb("supported_extensions").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
		isActive: boolean("is_active").notNull().default(true),
		autoAttachToVisit: boolean("auto_attach_to_visit").notNull().default(true),
		status: varchar("status", { length: 32 }).notNull().default("untested"),
		statusMessage: text("status_message").notNull().default("Нажмите для проверки связи"),
		lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
		latencyMs: integer("latency_ms"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		organizationIdIdx: index("clinic_hardware_devices_organization_id_idx").on(
			t.organizationId,
		),
		workstationIdx: index("idx_hardware_devices_workstation").on(
			t.organizationId,
			t.workstationId,
		),
	}),
);

export const dicomAeRoutes = pgTable(
	"dicom_ae_routes",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		clinicId: uuid("clinic_id").references(() => clinics.id, {
			onDelete: "set null",
		}),
		defaultWorkstationId: uuid("default_workstation_id").references(
			() => workstationProfiles.id,
			{ onDelete: "set null" },
		),
		calledAeTitle: text("called_ae_title").notNull(),
		callingAeTitle: text("calling_ae_title"),
		displayLabel: text("display_label").notNull(),
		charsetProfile: text("charset_profile").notNull().default("utf8"),
		modalityOverride: text("modality_override"),
		autoBindPolicy: text("auto_bind_policy")
			.notNull()
			.default("patient_id_then_name_dob"),
		isActive: boolean("is_active").notNull().default(true),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		calledCallingUnique: uniqueIndex("uq_dicom_ae_routes_called_calling").on(
			t.calledAeTitle,
			sql`COALESCE(${t.callingAeTitle}, '*')`,
		),
		orgIdx: index("idx_dicom_ae_routes_org").on(t.organizationId),
		charsetCheck: check(
			"chk_dicom_ae_routes_charset",
			sql`${t.charsetProfile} IN ('utf8', 'cyrillic_iso', 'latin_translit')`,
		),
		bindPolicyCheck: check(
			"chk_dicom_ae_routes_bind_policy",
			sql`${t.autoBindPolicy} IN ('patient_id_only', 'patient_id_then_name_dob', 'unassigned_inbox')`,
		),
	}),
);

export const fiscalMarkingChecks = pgTable(
	"fiscal_marking_checks",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		fiscalQueueId: uuid("fiscal_queue_id").references(
			() => fiscalReceiptQueue.id,
			{ onDelete: "set null" },
		),
		kizSha256: text("kiz_sha256").notNull(),
		reqId: text("req_id").notNull(),
		reqTimestamp: bigint("req_timestamp", { mode: "bigint" }).notNull(),
		checkMode: text("check_mode").notNull().default("online_cdn"),
		isAllowed: boolean("is_allowed").notNull(),
		blockReason: text("block_reason"),
		tag1260Json: jsonb("tag_1260_json")
			.$type<Record<string, unknown>>()
			.notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgQueueIdx: index("idx_fiscal_marking_checks_org_queue").on(
			t.organizationId,
			t.fiscalQueueId,
		),
		modeCheck: check(
			"chk_fiscal_marking_mode",
			sql`${t.checkMode} IN ('online_cdn', 'local_module')`,
		),
	}),
);

export const paymentExecutionSagas = pgTable(
	"payment_execution_sagas",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		workstationId: uuid("workstation_id").references(
			() => workstationProfiles.id,
			{ onDelete: "set null" },
		),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patients.id, { onDelete: "restrict" }),
		invoiceId: uuid("invoice_id").references(() => patientInvoices.id, {
			onDelete: "set null",
		}),
		visitId: uuid("visit_id").references(() => visits.id, {
			onDelete: "set null",
		}),
		clientMutationId: text("client_mutation_id").notNull(),
		operationKind: text("operation_kind").notNull().default("sale"),
		paymentChannel: text("payment_channel").notNull(),
		amountKopecks: bigint("amount_kopecks", { mode: "bigint" }).notNull(),
		state: text("state").notNull().default("INITIATED"),
		providerOrderId: text("provider_order_id"),
		qrcId: text("qrc_id"),
		providerTrxId: text("provider_trx_id"),
		rrn: text("rrn"),
		authCode: text("auth_code"),
		cardMask: text("card_mask"),
		slipText: text("slip_text"),
		paymentId: uuid("payment_id").references(() => payments.id, {
			onDelete: "set null",
		}),
		fiscalQueueId: uuid("fiscal_queue_id").references(
			() => fiscalReceiptQueue.id,
			{ onDelete: "set null" },
		),
		lastError: text("last_error"),
		expiresAt: timestamp("expires_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgMutationUnique: unique("uq_payment_sagas_org_mutation").on(
			t.organizationId,
			t.clientMutationId,
		),
		orgStateIdx: index("idx_payment_sagas_org_state").on(
			t.organizationId,
			t.state,
			t.updatedAt,
		),
		opKindCheck: check(
			"chk_payment_sagas_op_kind",
			sql`${t.operationKind} IN ('sale', 'refund', 'void')`,
		),
		stateCheck: check(
			"chk_payment_sagas_state",
			sql`${t.state} IN ('INITIATED', 'TERMINAL_PENDING', 'TERMINAL_APPROVED', 'TERMINAL_DECLINED', 'RECONCILING_CRASH', 'NEEDS_MANUAL_RECONCILIATION', 'LEDGER_COMMITTED', 'FISCAL_PRINTING', 'FISCAL_DEFERRED', 'COMPLETED')`,
		),
		amountPositiveCheck: check(
			"chk_payment_sagas_amount_positive",
			sql`${t.amountKopecks} > 0`,
		),
	}),
);

export const workstationUsbBindings = pgTable(
	"workstation_usb_bindings",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			// SAFE CASCADE: ephemeral workstation USB PnP binding
			.references(() => organizations.id, { onDelete: "cascade" }),
		workstationId: uuid("workstation_id")
			.notNull()
			// SAFE CASCADE: ephemeral workstation USB PnP binding
			.references(() => workstationProfiles.id, { onDelete: "cascade" }),
		hardwareDeviceId: uuid("hardware_device_id").references(
			() => clinicHardwareDevices.id,
			// SAFE CASCADE: ephemeral workstation USB PnP binding
			{ onDelete: "cascade" },
		),
		deviceRole: text("device_role").notNull(),
		usbVid: text("usb_vid").notNull(),
		usbPid: text("usb_pid").notNull(),
		usbSerialNumber: text("usb_serial_number").notNull().default(""),
		pnpInstancePrefix: text("pnp_instance_prefix").notNull().default(""),
		lastComPort: text("last_com_port"),
		baudRate: integer("baud_rate").notNull().default(115200),
		rebindCount: integer("rebind_count").notNull().default(0),
		lastReboundAt: timestamp("last_rebound_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		wsUsbUnique: unique("uq_ws_usb_binding").on(
			t.workstationId,
			t.usbVid,
			t.usbPid,
			t.usbSerialNumber,
			t.deviceRole,
		),
		orgWsIdx: index("idx_workstation_usb_bindings_org_ws").on(
			t.organizationId,
			t.workstationId,
		),
	}),
);

export const autoclaveImportBatches = pgTable(
	"autoclave_import_batches",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		workstationId: uuid("workstation_id").references(
			() => workstationProfiles.id,
			{ onDelete: "set null" },
		),
		vendor: text("vendor").notNull(),
		autoclaveSerial: text("autoclave_serial").notNull().default(""),
		sourceFileName: text("source_file_name").notNull(),
		sourceFileSha256: text("source_file_sha256").notNull(),
		importedCyclesCount: integer("imported_cycles_count").notNull().default(0),
		importedTestsCount: integer("imported_tests_count").notNull().default(0),
		labelsPrintedCount: integer("labels_printed_count").notNull().default(0),
		importedAt: timestamp("imported_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgShaUnique: unique("uq_autoclave_import_org_sha256").on(
			t.organizationId,
			t.sourceFileSha256,
		),
		orgImportedIdx: index("idx_autoclave_import_batches_org_imported").on(
			t.organizationId,
			t.importedAt,
		),
		vendorCheck: check(
			"chk_autoclave_vendor",
			sql`${t.vendor} IN ('melag', 'wh_lisa', 'euronda', 'generic')`,
		),
	}),
);
