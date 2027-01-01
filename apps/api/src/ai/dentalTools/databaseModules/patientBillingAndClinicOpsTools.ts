/**
 * patientBillingAndClinicOpsTools.ts — Финансовая сводка пациента и операционный срез клиники.
 * Инструменты:
 * - get_patient_billing_and_debts: счета, оплаты и остаток долга пациента (BIGINT *Kopecks + formatKopecksToRub).
 * - get_clinic_operations_snapshot: наряды ЗТЛ, низкие остатки склада, задачи обзвона/коммуникаций и алерты.
 * - create_clinic_follow_up_task: создание задачи напоминания/обзвона по пациенту в PG18 (2-фазный Guard).
 */

import { formatKopecksToRub, resolveValidIanaTimeZone } from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { and, desc, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
	communicationTasks,
	inventoryItems,
	labOrders,
	organizations,
	patientInvoices,
	patients,
	payments,
	proactiveClinicalAlerts,
} from "../../../db/schema.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import { withToolTenantDb } from "./dbTypes.js";
import {
	buildForbiddenOutcome,
	checkCashboxStaffAllowed,
	checkToolPermissionWithOverrides,
	effectiveUserRole,
	type ToolErrorOutcome,
} from "./domainToolGuards.js";

export const getPatientBillingSchema = z
	.object({
		patientId: z
			.string()
			.uuid("Некорректный UUID пациента")
			.optional()
			.describe("ID пациента (если опущен, берётся активный пациент из контекста)"),
	})
	.strict();

export type GetPatientBillingInput = z.infer<typeof getPatientBillingSchema>;

export interface PatientBillingResult {
	readonly success: boolean;
	readonly patientId: string;
	readonly totalInvoicedKopecks: string;
	readonly totalInvoicedFormatted: string;
	readonly totalPaidKopecks: string;
	readonly totalPaidFormatted: string;
	readonly balanceDueKopecks: string;
	readonly balanceDueFormatted: string;
	readonly invoices: readonly {
		readonly id: string;
		readonly status: string;
		readonly totalPriceKopecks: string;
		readonly totalPriceFormatted: string;
		readonly createdAt: string;
	}[];
	readonly recentPayments: readonly {
		readonly id: string;
		readonly amountKopecks: string;
		readonly amountFormatted: string;
		readonly method: string;
		readonly status: string;
		readonly paidAt: string;
	}[];
	readonly message: string;
}

export async function handleGetPatientBilling(
	args: GetPatientBillingInput,
	context: DentalToolContext,
): Promise<PatientBillingResult | ToolErrorOutcome> {
	const staffDenied = checkCashboxStaffAllowed(context, "счета и баланс пациента");
	if (staffDenied) return staffDenied;
	const permDenied = await checkToolPermissionWithOverrides(context, "finance.read", {
		allowSoloDoctorOverride: true,
	});
	if (permDenied) return permDenied;
	const patientId = args.patientId || context.patientId;
	if (!patientId) {
		throw new Error(
			"MISSING_PATIENT_CONTEXT: Не указан пациент (передайте patientId или откройте карту пациента).",
		);
	}
	const orgId = context.organizationId;

	return withToolTenantDb(
		context,
		async (tx) => {
			const invoiceRows = await tx
				.select({
					id: patientInvoices.id,
					status: patientInvoices.status,
					totalPriceKopecks: patientInvoices.totalPriceKopecks,
					createdAt: patientInvoices.createdAt,
				})
				.from(patientInvoices)
				.where(
					and(
						eq(patientInvoices.organizationId, orgId),
						eq(patientInvoices.patientId, patientId),
					),
				)
				.orderBy(desc(patientInvoices.createdAt))
				.limit(20);

			const paymentRows = await tx
				.select({
					id: payments.id,
					amountKopecks: payments.amountKopecks,
					method: payments.method,
					status: payments.status,
					paidAt: payments.paidAt,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						eq(payments.patientId, patientId),
					),
				)
				.orderBy(desc(payments.paidAt))
				.limit(20);

			let totalInvoicedKop = 0n;
			for (const inv of invoiceRows) {
				if (inv.status !== "cancelled" && inv.status !== "refunded" && inv.status !== "voided") {
					totalInvoicedKop += inv.totalPriceKopecks;
				}
			}

			let totalPaidKop = 0n;
			for (const pay of paymentRows) {
				if (pay.status === "paid") {
					totalPaidKop += pay.amountKopecks;
				}
			}

			const balanceDueKop =
				totalInvoicedKop > totalPaidKop ? totalInvoicedKop - totalPaidKop : 0n;

			return {
				success: true,
				patientId,
				totalInvoicedKopecks: totalInvoicedKop.toString(),
				totalInvoicedFormatted: formatKopecksToRub(totalInvoicedKop),
				totalPaidKopecks: totalPaidKop.toString(),
				totalPaidFormatted: formatKopecksToRub(totalPaidKop),
				balanceDueKopecks: balanceDueKop.toString(),
				balanceDueFormatted: formatKopecksToRub(balanceDueKop),
				invoices: invoiceRows.map((inv) => ({
					id: inv.id,
					status: inv.status,
					totalPriceKopecks: inv.totalPriceKopecks.toString(),
					totalPriceFormatted: formatKopecksToRub(inv.totalPriceKopecks),
					createdAt: inv.createdAt.toISOString(),
				})),
				recentPayments: paymentRows.map((pay) => ({
					id: pay.id,
					amountKopecks: pay.amountKopecks.toString(),
					amountFormatted: formatKopecksToRub(pay.amountKopecks),
					method: pay.method,
					status: pay.status,
					paidAt: pay.paidAt.toISOString(),
				})),
				message:
					balanceDueKop > 0n
						? `Счетов: ${invoiceRows.length}, оплачено ${formatKopecksToRub(totalPaidKop)}, к оплате ${formatKopecksToRub(balanceDueKop)}.`
						: `Счетов: ${invoiceRows.length}, оплачено ${formatKopecksToRub(totalPaidKop)}, задолженности нет.`,
			};
		},
		{ readOnly: true },
	);
}

export const getPatientBillingTool: DentalToolEntry<typeof getPatientBillingSchema> = {
	name: "get_patient_billing_and_debts",
	description:
		"Сводка счетов, оплат и остатка к оплате по пациенту из базы клиники (точные суммы в копейках).",
	schema: getPatientBillingSchema,
	destructive: false,
	titleRu: "Счета и баланс пациента",
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"get_patient_billing_and_debts",
		"Запрос счетов, платежей и задолженности пациента.",
		getPatientBillingSchema,
	),
	handler: handleGetPatientBilling,
};

export const getClinicOpsSnapshotSchema = z
	.object({
		sections: z
			.array(z.enum(["lab_orders", "low_stock", "tasks", "alerts"]))
			.optional()
			.describe("Какие разделы включить (по умолчанию все: lab_orders, low_stock, tasks, alerts)"),
		limitPerSection: z
			.number()
			.int()
			.min(1)
			.max(25)
			.default(10)
			.describe("Максимум записей в каждом разделе"),
	})
	.strict();

export type GetClinicOpsSnapshotInput = z.infer<typeof getClinicOpsSnapshotSchema>;

export interface ClinicOpsSnapshotResult {
	readonly success: boolean;
	readonly labOrders: readonly {
		readonly id: string;
		readonly orderNumber: string | null;
		readonly patientName: string | null;
		readonly toothFdi: string | null;
		readonly material: string | null;
		readonly status: string;
		readonly dueDate: string | null;
	}[];
	readonly lowStockItems: readonly {
		readonly id: string;
		readonly name: string;
		readonly unit: string;
		readonly currentQty: string;
		readonly minQty: string;
	}[];
	readonly openTasks: readonly {
		readonly id: string;
		readonly patientId: string;
		readonly patientName: string | null;
		readonly title: string;
		readonly status: string;
		readonly priority: string;
		readonly channel: string;
		readonly dueAt: string;
	}[];
	readonly activeAlerts: readonly {
		readonly id: string;
		readonly severity: string;
		readonly title: string;
		readonly message: string;
	}[];
	readonly message: string;
}

const ROLE_ALERT_ALIAS_MAP: Readonly<Record<string, string>> = {
	call_center: "call_center_operator",
	callcenter: "call_center_operator",
	operator: "call_center_operator",
	marketing: "marketer",
	smm: "marketer",
	financier: "accountant",
	finance: "accountant",
	bookkeeper: "accountant",
	lab_technician: "dental_technician",
	chief_doctor: "head_doctor",
	director: "owner",
};

const SOLO_ALLOWED_ALERT_DOMAINS: readonly string[] = [
	"unmatched_imaging",
	"emr_savior",
	"ztl_lookahead",
	"sanpin_inventory",
	"implant_osseointegration",
	"post_op_care",
	"patient_reply_urgent_pain",
	"patient_reply_complaint",
	"patient_reply_followup",
	"patient_reply_opt_out",
	"patient_reply_opt_out_review",
	"duplicate_payment_conflict",
];

const ROLE_ALLOWED_ALERT_DOMAINS: Readonly<Record<string, readonly string[]>> = {
	doctor: [
		"unmatched_imaging",
		"emr_savior",
		"ztl_lookahead",
		"implant_osseointegration",
		"post_op_care",
		"patient_reply_urgent_pain",
	],
	head_doctor: [
		"unmatched_imaging",
		"emr_savior",
		"ztl_lookahead",
		"sanpin_inventory",
		"implant_osseointegration",
		"post_op_care",
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
		"duplicate_payment_conflict",
		"refund_spike",
		"no_show_spike",
		"conversion_drop",
		"lost_handoff_sla",
	],
	senior_admin: [
		"unmatched_imaging",
		"emr_savior",
		"ztl_lookahead",
		"sanpin_inventory",
		"post_op_care",
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
		"duplicate_payment_conflict",
	],
	administrator: [
		"unmatched_imaging",
		"emr_savior",
		"ztl_lookahead",
		"post_op_care",
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
		"duplicate_payment_conflict",
	],
	registrar: [
		"unmatched_imaging",
		"emr_savior",
		"ztl_lookahead",
		"post_op_care",
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
		"duplicate_payment_conflict",
	],
	assistant: [
		"unmatched_imaging",
		"ztl_lookahead",
		"sanpin_inventory",
		"implant_osseointegration",
		"post_op_care",
	],
	senior_nurse: [
		"unmatched_imaging",
		"ztl_lookahead",
		"sanpin_inventory",
		"implant_osseointegration",
		"post_op_care",
	],
	dental_technician: ["ztl_lookahead"],
	curator: [
		"emr_savior",
		"ztl_lookahead",
		"implant_osseointegration",
		"post_op_care",
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
	],
	manager: [
		"unmatched_imaging",
		"emr_savior",
		"ztl_lookahead",
		"sanpin_inventory",
		"duplicate_payment_conflict",
		"refund_spike",
		"no_show_spike",
		"conversion_drop",
		"lost_handoff_sla",
		"nps_shield",
		"weekly_retention",
	],
	accountant: ["emr_savior", "duplicate_payment_conflict", "refund_spike"],
	marketer: [
		"weekly_retention",
		"nps_shield",
		"conversion_drop",
		"no_show_spike",
		"lost_handoff_sla",
	],
	call_center_operator: [
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
	],
	network_callcenter: [
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
	],
	system_admin: ["backup_restore_drill", "fleet_health"],
	admin: [
		"unmatched_imaging",
		"emr_savior",
		"ztl_lookahead",
		"sanpin_inventory",
		"implant_osseointegration",
		"post_op_care",
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
		"duplicate_payment_conflict",
	],
};

function resolveAlertVisibilityPolicy(
	rawRole: string,
	soloMode: boolean,
): { readonly allowedDomains: readonly string[]; readonly matchRoles: readonly string[] } | null {
	const normalizedRaw = rawRole.trim().toLowerCase();
	const canonicalRole = ROLE_ALERT_ALIAS_MAP[normalizedRaw] ?? normalizedRaw;
	if (!canonicalRole) {
		return { allowedDomains: [], matchRoles: [] };
	}
	if (soloMode) {
		const matchRoles =
			canonicalRole === "owner"
				? ["doctor", "owner"]
				: canonicalRole === "doctor"
					? ["doctor"]
					: [canonicalRole];
		return { allowedDomains: SOLO_ALLOWED_ALERT_DOMAINS, matchRoles };
	}
	if (canonicalRole === "owner") {
		return null;
	}
	const allowedDomains = ROLE_ALLOWED_ALERT_DOMAINS[canonicalRole] ?? [];
	const roleSet = new Set<string>([canonicalRole]);
	if (normalizedRaw !== canonicalRole) {
		roleSet.add(normalizedRaw);
	}
	if (canonicalRole === "administrator") {
		roleSet.add("registrar");
	}
	return { allowedDomains, matchRoles: Array.from(roleSet) };
}

export async function handleGetClinicOpsSnapshot(
	args: GetClinicOpsSnapshotInput,
	context: DentalToolContext,
): Promise<ClinicOpsSnapshotResult | ToolErrorOutcome> {
	const userRole = effectiveUserRole(context);
	if (!userRole) {
		return buildForbiddenOutcome("Роль сотрудника не определена. Авторизуйтесь для просмотра сводки клиники.");
	}
	const orgId = context.organizationId;
	const limit = args.limitPerSection ?? 10;
	const requested =
		args.sections && args.sections.length > 0
			? args.sections
			: (["lab_orders", "low_stock", "tasks", "alerts"] as const);
	const enabled = new Set<string>();
	let firstDenied: ToolErrorOutcome | null = null;
	const clinDenied =
		requested.includes("lab_orders") || requested.includes("alerts")
			? await checkToolPermissionWithOverrides(context, "clinical.read", { allowSoloDoctorOverride: true })
			: null;
	const invDenied = requested.includes("low_stock")
		? await checkToolPermissionWithOverrides(context, "inventory.read", { allowSoloDoctorOverride: true })
		: null;
	const commDenied = requested.includes("tasks")
		? await checkToolPermissionWithOverrides(context, "communications.read", { allowSoloDoctorOverride: true })
		: null;
	for (const sec of requested) {
		if (sec === "lab_orders" || sec === "alerts") {
			if (clinDenied) firstDenied = firstDenied ?? clinDenied;
			else enabled.add(sec);
		} else if (sec === "low_stock") {
			if (invDenied) firstDenied = firstDenied ?? invDenied;
			else enabled.add(sec);
		} else if (sec === "tasks") {
			if (commDenied) firstDenied = firstDenied ?? commDenied;
			else enabled.add(sec);
		}
	}
	if (enabled.size === 0) {
		return firstDenied ?? buildForbiddenOutcome("Нет прав на просмотр запрошенных разделов сводки клиники.");
	}

	return withToolTenantDb(
		context,
		async (tx) => {
			let labRows: ClinicOpsSnapshotResult["labOrders"] = [];
			if (enabled.has("lab_orders")) {
				const rawLabs = await tx
					.select({
						id: labOrders.id,
						orderNumber: labOrders.orderNumber,
						patientName: patients.fullName,
						toothFdi: labOrders.toothFdi,
						material: labOrders.material,
						status: labOrders.status,
						dueDate: labOrders.dueDate,
					})
					.from(labOrders)
					.leftJoin(patients, eq(labOrders.patientId, patients.id))
					.where(
						and(
							eq(labOrders.organizationId, orgId),
							ne(labOrders.status, "completed"),
							ne(labOrders.status, "cancelled"),
						),
					)
					.orderBy(desc(labOrders.dueDate))
					.limit(limit);
				labRows = rawLabs.map((row) => ({
					id: row.id,
					orderNumber: row.orderNumber ?? null,
					patientName: row.patientName ?? null,
					toothFdi: row.toothFdi ?? null,
					material: row.material ?? null,
					status: row.status,
					dueDate: row.dueDate ? row.dueDate.toISOString() : null,
				}));
			}

			let lowStock: ClinicOpsSnapshotResult["lowStockItems"] = [];
			if (enabled.has("low_stock")) {
				const rawStock = await tx
					.select({
						id: inventoryItems.id,
						name: inventoryItems.name,
						unit: inventoryItems.unit,
						currentQty: inventoryItems.currentQty,
						minQty: inventoryItems.minQty,
					})
					.from(inventoryItems)
					.where(
						and(
							eq(inventoryItems.organizationId, orgId),
							lte(inventoryItems.currentQty, inventoryItems.minQty),
						),
					)
					.limit(limit);
				lowStock = rawStock.map((s) => ({
					id: s.id,
					name: s.name,
					unit: s.unit,
					currentQty: String(s.currentQty),
					minQty: String(s.minQty),
				}));
			}

			let openTasks: ClinicOpsSnapshotResult["openTasks"] = [];
			if (enabled.has("tasks")) {
				const rawTasks = await tx
					.select({
						id: communicationTasks.id,
						patientId: communicationTasks.patientId,
						patientName: patients.fullName,
						title: communicationTasks.title,
						status: communicationTasks.status,
						priority: communicationTasks.priority,
						channel: communicationTasks.channel,
						dueAt: communicationTasks.dueAt,
					})
					.from(communicationTasks)
					.leftJoin(patients, eq(communicationTasks.patientId, patients.id))
					.where(
						and(
							eq(communicationTasks.organizationId, orgId),
							inArray(communicationTasks.status, ["queued", "scheduled", "needs_call"]),
						),
					)
					.orderBy(desc(communicationTasks.createdAt))
					.limit(limit);
				openTasks = rawTasks.map((t) => ({
					id: t.id,
					patientId: t.patientId,
					patientName: t.patientName ?? null,
					title: t.title,
					status: t.status,
					priority: t.priority,
					channel: t.channel,
					dueAt: t.dueAt.toISOString(),
				}));
			}

			let activeAlerts: ClinicOpsSnapshotResult["activeAlerts"] = [];
			if (enabled.has("alerts")) {
				const [orgRow] = await tx
					.select({ clinicMode: organizations.clinicMode })
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.limit(1);
				const soloMode = orgRow
					? orgRow.clinicMode === "solo_doctor"
					: context.clinicMode === "solo_doctor";
				const visibility = resolveAlertVisibilityPolicy(userRole, soloMode);
				if (visibility === null || visibility.allowedDomains.length > 0) {
					const now = new Date();
					const expiryCond = or(
						isNull(proactiveClinicalAlerts.expiresAt),
						gt(proactiveClinicalAlerts.expiresAt, now),
					);
					const alertConditions = [
						eq(proactiveClinicalAlerts.organizationId, orgId),
						eq(proactiveClinicalAlerts.status, "active"),
					];
					if (expiryCond) {
						alertConditions.push(expiryCond);
					}
					if (visibility !== null) {
						alertConditions.push(
							inArray(proactiveClinicalAlerts.alertDomain, [...visibility.allowedDomains]),
						);
						const roleSqlValues = sql.join(
							visibility.matchRoles.map((roleName) => sql`${roleName}`),
							sql`, `,
						);
						alertConditions.push(
							sql`CASE WHEN jsonb_typeof(${proactiveClinicalAlerts.payloadJson}->'targetRoles') = 'array' AND jsonb_array_length(${proactiveClinicalAlerts.payloadJson}->'targetRoles') > 0 THEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(${proactiveClinicalAlerts.payloadJson}->'targetRoles') AS target_role WHERE lower(target_role) IN (${roleSqlValues})) ELSE true END`,
						);
					}
					const rawAlerts = await tx
						.select({
							id: proactiveClinicalAlerts.id,
							severity: proactiveClinicalAlerts.severity,
							title: proactiveClinicalAlerts.title,
							message: proactiveClinicalAlerts.message,
						})
						.from(proactiveClinicalAlerts)
						.where(and(...alertConditions))
						.orderBy(desc(proactiveClinicalAlerts.createdAt))
						.limit(limit);
					activeAlerts = rawAlerts;
				}
			}

			return {
				success: true,
				labOrders: labRows,
				lowStockItems: lowStock,
				openTasks,
				activeAlerts,
				message: `Сводка клиники: в лаборатории ${labRows.length}, низкий остаток склада ${lowStock.length}, открытых задач ${openTasks.length}, активных уведомлений ${activeAlerts.length}.`,
			};
		},
		{ readOnly: true },
	);
}

export const getClinicOpsSnapshotTool: DentalToolEntry<typeof getClinicOpsSnapshotSchema> = {
	name: "get_clinic_operations_snapshot",
	description:
		"Операционная сводка клиники из базы: активные наряды зуботехнической лаборатории, позиции склада на минимуме, открытые задачи обзвона и клинические оповещения.",
	schema: getClinicOpsSnapshotSchema,
	destructive: false,
	titleRu: "Операционная сводка клиники",
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"get_clinic_operations_snapshot",
		"Запрос сводки по нарядам ЗТЛ, низким остаткам склада, открытым задачам и оповещениям клиники.",
		getClinicOpsSnapshotSchema,
	),
	handler: handleGetClinicOpsSnapshot,
};

export const createClinicFollowUpTaskSchema = z
	.object({
		patientId: z
			.string()
			.uuid("Некорректный UUID пациента")
			.optional()
			.describe("ID пациента (если опущен, берётся активный пациент из контекста)"),
		title: z.string().trim().min(2).max(200).describe("Короткий заголовок задачи"),
		body: z.string().trim().min(2).max(2000).describe("Текст задачи или сценарий звонка/напоминания"),
		channel: z
			.enum(["phone", "sms", "whatsapp", "telegram", "email", "in_person", "vk", "max"])
			.default("phone")
			.describe("Канал связи"),
		intent: z
			.enum([
				"appointment_confirmation",
				"payment_reminder",
				"post_visit_instruction",
				"recall",
				"document_ready",
				"imaging_review",
				"general",
			])
			.default("recall")
			.describe("Цель задачи"),
		priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
		dueAt: z
			.string()
			.optional()
			.describe("Срок выполнения в ISO 8601 (по умолчанию через 24 часа)"),
		assignedRole: z
			.string()
			.trim()
			.min(2)
			.max(40)
			.default("registrar")
			.describe("Ответственная роль (doctor, registrar, senior_admin, curator)"),
		confirmed: z.boolean().optional().default(false),
	})
	.strict();

export type CreateClinicFollowUpTaskInput = z.infer<typeof createClinicFollowUpTaskSchema>;

export interface CreateClinicFollowUpTaskResult {
	readonly success: boolean;
	readonly taskId: string;
	readonly patientId: string;
	readonly title: string;
	readonly dueAt: string;
	readonly status: string;
	readonly message: string;
}

export async function handleCreateClinicFollowUpTask(
	args: CreateClinicFollowUpTaskInput,
	context: DentalToolContext,
): Promise<CreateClinicFollowUpTaskResult | ToolErrorOutcome> {
	const permDenied = await checkToolPermissionWithOverrides(context, "communications.write", {
		allowSoloDoctorOverride: true,
	});
	if (permDenied) return permDenied;
	const patientId = args.patientId || context.patientId;
	if (!patientId) {
		throw new Error(
			"MISSING_PATIENT_CONTEXT: Для создания задачи укажите patientId или откройте карту пациента.",
		);
	}
	const dueDate = args.dueAt ? new Date(args.dueAt) : new Date(Date.now() + 86_400_000);
	if (Number.isNaN(dueDate.getTime())) {
		throw new Error(`Некорректная дата срока dueAt: '${args.dueAt}'`);
	}

	if (args.confirmed === false || (context.requireConfirmation && args.confirmed !== true)) {
		const tz = resolveValidIanaTimeZone(
			context.clinicTimezone ?? context.uiContext?.clinicTimezone,
		);
		return {
			success: false,
			taskId: "",
			patientId,
			title: args.title,
			dueAt: dueDate.toISOString(),
			status: "confirmation_required",
			message: `Требуется подтверждение создания задачи «${args.title}» со сроком ${formatInClinicTz(dueDate, tz, "DD.MM.YYYY HH:mm")} (${tz}).`,
		};
	}

	const created = await withToolTenantDb(context, async (tx) => {
		const [row] = await tx
			.insert(communicationTasks)
			.values({
				organizationId: context.organizationId,
				patientId,
				visitId: context.activeVisitId ?? null,
				assignedRole: args.assignedRole ?? "registrar",
				channel: args.channel ?? "phone",
				intent: args.intent ?? "recall",
				status: args.channel === "phone" ? "needs_call" : "queued",
				priority: args.priority ?? "normal",
				dueAt: dueDate,
				title: args.title,
				body: args.body,
			})
			.returning({
				id: communicationTasks.id,
				status: communicationTasks.status,
				dueAt: communicationTasks.dueAt,
			});
		return row;
	});

	if (!created) {
		throw new Error("Не удалось создать задачу клиники.");
	}

	return {
		success: true,
		taskId: created.id,
		patientId,
		title: args.title,
		dueAt: created.dueAt.toISOString(),
		status: created.status,
		message: `Задача «${args.title}» создана и добавлена в список задач клиники.`,
	};
}

export const createClinicFollowUpTaskTool: DentalToolEntry<typeof createClinicFollowUpTaskSchema> = {
	name: "create_clinic_follow_up_task",
	description:
		"Создание задачи напоминания, повторного вызова или контроля после приёма для пациента в базе клиники.",
	schema: createClinicFollowUpTaskSchema,
	destructive: true,
	titleRu: "Создание задачи клиники по пациенту",
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"create_clinic_follow_up_task",
		"Создание задачи обзвона, контроля после приёма или напоминания по пациенту.",
		createClinicFollowUpTaskSchema,
	),
	handler: handleCreateClinicFollowUpTask,
};
