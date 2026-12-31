/**
 * apps/api/src/services/reports/managerReports/assistantPayrollReports.ts
 *
 * Прозрачный расчет оплаты труда ассистентов клиники (PAY-05):
 * 1. Фиксация смен и отработанных часов по реальным назначениям в расписании (appointments.assistantUserId).
 * 2. Доплаты за снимки (RVG/ОПТГ/КЛКТ) и ассистирование на хирургических операциях.
 * 3. Расчет НДФЛ 13% и чистой выплаты на руки (Net Payout) в целочисленных копейках без float-погрешностей.
 *
 * Соответствие Мандату 8b (Sweet Spot: 80–130 строк).
 */

import { and, eq, gte, inArray, isNotNull, lte, ne, or } from "drizzle-orm";
import {
	type AssistantShiftLogItem,
	type AssistantShiftRateRule,
	calculateAssistantPeriodPayroll,
	kopecksToRubles,
	parseStrictFiniteNumber,
} from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { toPlainRecordOrNull } from "../../../lib/safeHttpJson.js";
import { withTenantReadCtx, type TenantDb } from "../../../db/rls.js";
import {
	formatDateIsoInTimeZone,
	resolveClinicTimeZone,
} from "../../../routes/payrollModules/payrollTypesAndQueries.js";
import { PayrollDatasetTooLargeError } from "../../../routes/payrollModules/payrollDatasetBatchQuery.js";
import {
	appointments,
	doctorShiftRosters,
	serviceCatalogItems,
	treatmentItems,
	users,
	visits,
} from "../../../db/schema.js";
import {
	isNotSandboxAppointmentSql,
	isNotSandboxTreatmentItemSql,
	isNotSandboxVisitSql,
} from "../../finance/trainingSandboxIsolation.js";
import type { ReportScope } from "./types.js";

export type AssistantPayrollRow = {
	readonly assistantId: string;
	readonly assistantName: string;
	readonly role: string;
	readonly rateConfigured: boolean;
	readonly appointmentsAssisted: number;
	readonly shiftsCount: number;
	readonly hoursWorked: number;
	readonly radiographCount: number;
	readonly surgeryCount: number;
	readonly baseShiftPayoutRub: number;
	readonly baseShiftPayoutKopecks: number;
	readonly radiographPayoutRub: number;
	readonly radiographPayoutKopecks: number;
	readonly surgeryPayoutRub: number;
	readonly surgeryPayoutKopecks: number;
	readonly grossPayoutRub: number;
	readonly grossPayoutKopecks: number;
	readonly ndflTaxRub: number;
	readonly ndflTaxKopecks: number;
	readonly payoutRub: number;
	readonly payoutKopecks: number;
};

export type AssistantPayrollReportData = {
	readonly period: { readonly from: string; readonly to: string };
	readonly rows: AssistantPayrollRow[];
	readonly totals: {
		readonly totalShiftsCount: number;
		readonly totalAppointmentsAssisted: number;
		readonly totalGrossPayoutRub: number;
		readonly totalGrossPayoutKopecks: number;
		readonly totalNdflTaxRub: number;
		readonly totalNdflTaxKopecks: number;
		readonly totalPayoutRub: number;
		readonly totalPayoutKopecks: number;
	};
	readonly isEmpty: boolean;
};

const NON_SURGICAL_PREFIXES = [
	"A16.07.002",
	"A16.07.051",
	"A16.07.003",
	"A16.07.004",
	"A16.07.008",
	"A16.07.025",
	"A16.07.031",
	"A16.07.032",
	"A16.07.033",
	"A16.07.050",
] as const;

const SURGERY_PREFIXES = [
	"A16.07.001",
	"A16.07.007",
	"A16.07.011",
	"A16.07.012",
	"A16.07.013",
	"A16.07.016",
	"A16.07.017",
	"A16.07.024",
	"A16.07.026",
	"A16.07.038",
	"A16.07.040",
	"A16.07.041",
	"A16.07.042",
	"A16.07.043",
	"A16.07.044",
	"A16.07.045",
	"A16.07.054",
	"A16.07.055",
	"A16.07.058",
	"A16.07.089",
	"A16.07.090",
	"A16.07.096",
] as const;

const HH_MM_TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

function parseStrictTimeToMinutes(raw: string | null | undefined): number | null {
	if (typeof raw !== "string") return null;
	const match = HH_MM_TIME_RE.exec(raw.trim());
	if (!match) return null;
	const hours = Number(match[1]);
	const minutes = Number(match[2]);
	if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
	return hours * 60 + minutes;
}

function parseNonNegativeRateKop(raw: unknown, field: string): number | null {
	if (raw === undefined || raw === null || raw === "") return null;
	const parsed = parseStrictFiniteNumber(raw);
	if (parsed === null || parsed < 0) return null;
	return requireSafeKopecksNumber(Math.round(parsed), field);
}

/**
 * Resolves assistant shift/bonus rates from `users.ui_preferences.payroll` without
 * hardcoded fallback rates (Mandate 8n / 8bi). Unconfigured assistants yield 0 kopecks
 * with `rateConfigured: false`.
 */
export function resolveAssistantShiftRateRule(uiPreferences: unknown): {
	readonly rule: AssistantShiftRateRule;
	readonly rateConfigured: boolean;
} {
	const prefs = toPlainRecordOrNull(uiPreferences);
	const payrollRaw = toPlainRecordOrNull(prefs?.payroll) ?? prefs;
	const baseRaw =
		payrollRaw?.baseShiftRateKop ??
		payrollRaw?.defaultShiftRateKop ??
		payrollRaw?.shiftRateKop;
	const baseShiftRateKop = parseNonNegativeRateKop(baseRaw, "assistant.baseShiftRateKop");
	const radiographBonusKop = parseNonNegativeRateKop(
		payrollRaw?.radiographBonusKop,
		"assistant.radiographBonusKop",
	);
	const surgeryAssistanceBonusKop = parseNonNegativeRateKop(
		payrollRaw?.surgeryAssistanceBonusKop,
		"assistant.surgeryAssistanceBonusKop",
	);
	const overtimeHourlyRateKop = parseNonNegativeRateKop(
		payrollRaw?.overtimeHourlyRateKop,
		"assistant.overtimeHourlyRateKop",
	);

	const rateConfigured =
		baseShiftRateKop !== null ||
		radiographBonusKop !== null ||
		surgeryAssistanceBonusKop !== null ||
		overtimeHourlyRateKop !== null;

	return {
		rateConfigured,
		rule: {
			baseShiftRateKop: baseShiftRateKop ?? 0,
			radiographBonusKop: radiographBonusKop ?? 0,
			surgeryAssistanceBonusKop: surgeryAssistanceBonusKop ?? 0,
			overtimeHourlyRateKop: overtimeHourlyRateKop ?? 0,
		},
	};
}

export async function assistantPayrollReport(
	scope: ReportScope,
	executor?: TenantDb,
): Promise<AssistantPayrollReportData> {
	const runQuery = async (tx: TenantDb): Promise<AssistantPayrollReportData> => {
		const clinicTimeZone = scope.timeZone ?? (await resolveClinicTimeZone(tx, scope.organizationId));
		// 1. Ассистенты и медицинские сестры клиники из штатного расписания
		const assistantUsers = await tx
			.select({
				id: users.id,
				fullName: users.fullName,
				role: users.role,
				uiPreferences: users.uiPreferences,
			})
			.from(users)
			.where(
				and(
					eq(users.organizationId, scope.organizationId),
					or(eq(users.role, "assistant"), eq(users.role, "nurse")),
				),
			);

		// 2. Все проведенные приёмы с назначенными ассистентами за период (исключая отмененные и неявки)
		const MAX_ASSISTANT_APPOINTMENTS_PER_REPORT = 50_000;
		const assistantAppointments = await tx
			.select({
				assistantUserId: appointments.assistantUserId,
				assistantName: users.fullName,
				assistantRole: users.role,
				assistantUiPreferences: users.uiPreferences,
				appointmentId: appointments.id,
				status: appointments.status,
				startsAt: appointments.startsAt,
				endsAt: appointments.endsAt,
				reason: appointments.reason,
				clinicalStage: appointments.clinicalStage,
			})
			.from(appointments)
			.leftJoin(users, and(eq(appointments.assistantUserId, users.id), eq(users.organizationId, scope.organizationId)))
			.where(
				and(
					eq(appointments.organizationId, scope.organizationId),
					isNotNull(appointments.assistantUserId),
					ne(appointments.status, "cancelled"),
					ne(appointments.status, "no_show"),
					gte(appointments.startsAt, scope.from),
					lte(appointments.startsAt, scope.to),
					isNotSandboxAppointmentSql(),
				),
			)
			.limit(MAX_ASSISTANT_APPOINTMENTS_PER_REPORT + 1);
		if (assistantAppointments.length > MAX_ASSISTANT_APPOINTMENTS_PER_REPORT) {
			throw new PayrollDatasetTooLargeError(
				`Слишком большой период для расчёта ассистентов (более ${MAX_ASSISTANT_APPOINTMENTS_PER_REPORT} записей) — сузьте диапазон дат.`,
			);
		}

		// 3. Смены из графика дежурств и табеля doctor_shift_rosters
		const fromDateIso = formatDateIsoInTimeZone(scope.from, clinicTimeZone);
		const toDateIso = formatDateIsoInTimeZone(scope.to, clinicTimeZone);
		const rosterShifts = await tx
			.select({
				doctorId: doctorShiftRosters.doctorId,
				doctorName: doctorShiftRosters.doctorName,
				dateIso: doctorShiftRosters.dateIso,
				startTime: doctorShiftRosters.startTime,
				endTime: doctorShiftRosters.endTime,
				role: doctorShiftRosters.role,
			})
			.from(doctorShiftRosters)
			.where(
				and(
					eq(doctorShiftRosters.organizationId, scope.organizationId),
					gte(doctorShiftRosters.dateIso, fromDateIso),
					lte(doctorShiftRosters.dateIso, toDateIso),
				),
			);

		const assistantsMap = new Map<
			string,
			{ name: string; role: string; rateRule: AssistantShiftRateRule; rateConfigured: boolean }
		>();
		for (const u of assistantUsers) {
			const resolvedRate = resolveAssistantShiftRateRule(u.uiPreferences);
			assistantsMap.set(u.id, {
				name: u.fullName?.trim() ?? "",
				role: u.role === "nurse" ? "Медицинская сестра" : "Ассистент стоматолога",
				rateRule: resolvedRate.rule,
				rateConfigured: resolvedRate.rateConfigured,
			});
		}

		for (const s of rosterShifts) {
			const isAstRole = s.role === "assistant" || s.role === "nurse";
			if (isAstRole || assistantsMap.has(s.doctorId)) {
				if (!assistantsMap.has(s.doctorId)) {
					const emptyRate = resolveAssistantShiftRateRule(null);
					assistantsMap.set(s.doctorId, {
						name: s.doctorName?.trim() ?? "",
						role: s.role === "nurse" ? "Медицинская сестра" : "Ассистент стоматолога",
						rateRule: emptyRate.rule,
						rateConfigured: emptyRate.rateConfigured,
					});
				}
			}
		}

		const apptsByAssistant = new Map<string, typeof assistantAppointments>();
		for (const appt of assistantAppointments) {
			const astId = appt.assistantUserId;
			if (!astId) continue;
			if (!assistantsMap.has(astId)) {
				const resolvedRate = resolveAssistantShiftRateRule(appt.assistantUiPreferences);
				assistantsMap.set(astId, {
					name: appt.assistantName?.trim() ?? "",
					role: appt.assistantRole === "nurse" ? "Медицинская сестра" : "Ассистент стоматолога",
					rateRule: resolvedRate.rule,
					rateConfigured: resolvedRate.rateConfigured,
				});
			}
			const list = apptsByAssistant.get(astId) ?? [];
			list.push(appt);
			apptsByAssistant.set(astId, list);
		}

		// Реляционная выборка услуг наряда по справочнику и кодам 804н
		const allApptIds = assistantAppointments.map((a) => a.appointmentId);
		const apptVisits = allApptIds.length > 0
			? await tx
					.select({
						id: visits.id,
						appointmentId: visits.appointmentId,
					})
					.from(visits)
					.where(
						and(
							eq(visits.organizationId, scope.organizationId),
							inArray(visits.appointmentId, allApptIds),
							isNotSandboxVisitSql(),
						),
					)
			: [];

		const visitIds = apptVisits.map((v) => v.id);
		const visitToAppt = new Map(apptVisits.map((v) => [v.id, v.appointmentId]));
		const apptServicesMap = new Map<string, { radiographs: number; surgeries: number }>();

		if (visitIds.length > 0) {
			const items = await tx
				.select({
					visitId: treatmentItems.visitId,
					code: serviceCatalogItems.code,
					order804nCode: serviceCatalogItems.order804nCode,
					category: serviceCatalogItems.category,
				})
				.from(treatmentItems)
				.leftJoin(
					serviceCatalogItems,
					and(
						eq(treatmentItems.serviceId, serviceCatalogItems.id),
						eq(serviceCatalogItems.organizationId, scope.organizationId),
					),
				)
				.where(
					and(
						eq(treatmentItems.organizationId, scope.organizationId),
						inArray(treatmentItems.visitId, visitIds),
						ne(treatmentItems.status, "cancelled"),
						isNotSandboxTreatmentItemSql(),
					),
				);

			for (const it of items) {
				const apptId = it.visitId ? visitToAppt.get(it.visitId) : undefined;
				if (!apptId) continue;

				const code = (it.order804nCode || it.code || "").toUpperCase();
				const cat = String(it.category || "").toLowerCase();
				const isRad = code.startsWith("A06") || cat === "xray" || cat === "radiology";
				const isNonSurgicalCode = NON_SURGICAL_PREFIXES.some((prefix) =>
					code.startsWith(prefix),
				);
				const isSurg =
					!isNonSurgicalCode &&
					(SURGERY_PREFIXES.some((prefix) => code.startsWith(prefix)) || cat === "surgery");

				const cur = apptServicesMap.get(apptId) ?? { radiographs: 0, surgeries: 0 };
				if (isRad) cur.radiographs += 1;
				if (isSurg) cur.surgeries += 1;
				apptServicesMap.set(apptId, cur);
			}
		}

		const rows: AssistantPayrollRow[] = [];
		let totalShiftsCount = 0;
		let totalAppointmentsAssisted = 0;
		let totalGrossPayoutKopecks = 0;
		let totalNdflTaxKopecks = 0;
		let totalPayoutKopecks = 0;

		const periodLabel = `${fromDateIso} — ${toDateIso}`;

		for (const [astId, meta] of assistantsMap.entries()) {
			const appts = apptsByAssistant.get(astId) ?? [];
			totalAppointmentsAssisted += appts.length;

			const dayMap = new Map<string, { minutes: number; radiographs: number; surgeries: number }>();
			let totalRadiographs = 0;
			let totalSurgeries = 0;

			for (const appt of appts) {
				const dayKey = formatDateIsoInTimeZone(appt.startsAt, clinicTimeZone);
				const durationMin = Math.max(
					15,
					Math.round((appt.endsAt.getTime() - appt.startsAt.getTime()) / 60000),
				);

				const relCounts = apptServicesMap.get(appt.appointmentId);
				const radCount = relCounts?.radiographs ?? 0;
				const surgCount = relCounts?.surgeries ?? 0;

				totalRadiographs += radCount;
				totalSurgeries += surgCount;

				const dayData = dayMap.get(dayKey) ?? { minutes: 0, radiographs: 0, surgeries: 0 };
				dayData.minutes += durationMin;
				dayData.radiographs += radCount;
				dayData.surgeries += surgCount;
				dayMap.set(dayKey, dayData);
			}

			for (const rShift of rosterShifts) {
				if (rShift.doctorId !== astId) continue;
				const dayKey = rShift.dateIso.slice(0, 10);
				const startMin = parseStrictTimeToMinutes(rShift.startTime);
				const endMin = parseStrictTimeToMinutes(rShift.endTime);
				if (startMin === null || endMin === null) {
					scope.logger?.warn(
						{
							organizationId: scope.organizationId,
							assistantId: astId,
							dateIso: dayKey,
							startTime: rShift.startTime,
							endTime: rShift.endTime,
						},
						"Skipping assistant roster shift with invalid HH:mm time bounds",
					);
					continue;
				}
				const rawDurationMin =
					endMin > startMin ? endMin - startMin : endMin < startMin ? endMin + 1440 - startMin : 0;
				if (rawDurationMin <= 0) {
					continue;
				}
				const shiftDurationMin = Math.max(60, rawDurationMin);

				const dayData = dayMap.get(dayKey) ?? { minutes: 0, radiographs: 0, surgeries: 0 };
				dayData.minutes = Math.max(dayData.minutes, shiftDurationMin);
				dayMap.set(dayKey, dayData);
			}

			const shiftLogs: AssistantShiftLogItem[] = Array.from(dayMap.entries()).map(
				([dateIso, d], idx) => {
					const hoursWorked = Math.max(1, Number((d.minutes / 60).toFixed(1)));
					const shiftType = hoursWorked > 8 ? "full_12h" : "standard_6h";
					return {
						id: `shift-${astId}-${idx}`,
						dateIso,
						shiftType,
						hoursWorked,
						radiographsTakenCount: d.radiographs,
						surgeriesAssistedCount: d.surgeries,
					};
				},
			);

			totalShiftsCount += shiftLogs.length;

			const calc = calculateAssistantPeriodPayroll(
				astId,
				meta.name,
				periodLabel,
				shiftLogs,
				meta.rateRule,
			);

			const baseShiftPayoutKopecks = requireSafeKopecksNumber(
				calc.baseShiftPayoutKop,
				"assistantPayroll.baseShiftPayoutKopecks",
			);
			const radiographPayoutKopecks = requireSafeKopecksNumber(
				calc.radiographPayoutKop,
				"assistantPayroll.radiographPayoutKopecks",
			);
			const surgeryPayoutKopecks = requireSafeKopecksNumber(
				calc.surgeryPayoutKop,
				"assistantPayroll.surgeryPayoutKopecks",
			);
			const grossPayoutKopecks = requireSafeKopecksNumber(
				calc.totalGrossPayoutKop,
				"assistantPayroll.grossPayoutKopecks",
			);
			const ndflTaxKopecks = requireSafeKopecksNumber(
				calc.ndflTaxKop ?? calc.ndfl13TaxKop,
				"assistantPayroll.ndflTaxKopecks",
			);
			const payoutKopecks = requireSafeKopecksNumber(
				calc.netPayoutToAssistantKop,
				"assistantPayroll.payoutKopecks",
			);

			totalGrossPayoutKopecks = requireSafeKopecksNumber(
				totalGrossPayoutKopecks + grossPayoutKopecks,
				"assistantPayroll.totalGrossPayoutKopecks",
			);
			totalNdflTaxKopecks = requireSafeKopecksNumber(
				totalNdflTaxKopecks + ndflTaxKopecks,
				"assistantPayroll.totalNdflTaxKopecks",
			);
			totalPayoutKopecks = requireSafeKopecksNumber(
				totalPayoutKopecks + payoutKopecks,
				"assistantPayroll.totalPayoutKopecks",
			);

			const hoursWorkedTotal =
				Math.round(shiftLogs.reduce((acc, s) => acc + s.hoursWorked, 0) * 10) / 10;

			rows.push({
				assistantId: astId,
				assistantName: meta.name,
				role: meta.role,
				rateConfigured: meta.rateConfigured,
				appointmentsAssisted: appts.length,
				shiftsCount: shiftLogs.length,
				hoursWorked: hoursWorkedTotal,
				radiographCount: totalRadiographs,
				surgeryCount: totalSurgeries,
				baseShiftPayoutRub: kopecksToRubles(baseShiftPayoutKopecks),
				baseShiftPayoutKopecks,
				radiographPayoutRub: kopecksToRubles(radiographPayoutKopecks),
				radiographPayoutKopecks,
				surgeryPayoutRub: kopecksToRubles(surgeryPayoutKopecks),
				surgeryPayoutKopecks,
				grossPayoutRub: kopecksToRubles(grossPayoutKopecks),
				grossPayoutKopecks,
				ndflTaxRub: kopecksToRubles(ndflTaxKopecks),
				ndflTaxKopecks,
				payoutRub: kopecksToRubles(payoutKopecks),
				payoutKopecks,
			});
		}

		rows.sort((a, b) => b.payoutKopecks - a.payoutKopecks);

		return {
			period: {
				from: scope.from.toISOString(),
				to: scope.to.toISOString(),
			},
			rows,
			totals: {
				totalShiftsCount,
				totalAppointmentsAssisted,
				totalGrossPayoutRub: kopecksToRubles(totalGrossPayoutKopecks),
				totalGrossPayoutKopecks,
				totalNdflTaxRub: kopecksToRubles(totalNdflTaxKopecks),
				totalNdflTaxKopecks,
				totalPayoutRub: kopecksToRubles(totalPayoutKopecks),
				totalPayoutKopecks,
			},
			isEmpty: rows.length === 0 || totalPayoutKopecks === 0,
		};
	};

	if (executor) return runQuery(executor);
	return withTenantReadCtx(scope.organizationId, runQuery);
}
