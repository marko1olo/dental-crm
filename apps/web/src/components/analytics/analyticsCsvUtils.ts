/**
 * apps/web/src/components/analytics/analyticsCsvUtils.ts
 *
 * Канонические утилиты генерации RFC 4180 CSV с UTF-8 BOM для безупречного открытия в Excel.
 * Sweet Spot: 60-90 строк (Мандат 8b).
 */

import { escapeCsvCell, formatInitialsOnly } from "@dental/shared";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";

export function safeDivide(
	numerator: unknown,
	denominator: unknown,
	fallback: number | null = null,
): number | null {
	const num = Number(numerator);
	const den = Number(denominator);
	if (
		numerator === null ||
		numerator === undefined ||
		denominator === null ||
		denominator === undefined ||
		Number.isNaN(num) ||
		Number.isNaN(den) ||
		!Number.isFinite(num) ||
		!Number.isFinite(den) ||
		den === 0
	) {
		return fallback;
	}
	return num / den;
}

export function safePercentWidth(
	value: unknown,
	total: unknown,
	minPercent = 2,
	maxPercent = 100,
): number {
	const ratio = safeDivide(value, total, 0) ?? 0;
	if (ratio <= 0) return minPercent;
	const pct = Math.round(ratio * 100);
	return Math.min(maxPercent, Math.max(minPercent, pct));
}

export function escapeCsvField(value: unknown): string {
	if (value === null || value === undefined) {
		return "";
	}
	if (
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean"
	) {
		return escapeCsvCell(value);
	}
	return escapeCsvCell(String(value));
}

export function formatCsvRow(fields: readonly unknown[], delimiter = ";"): string {
	return fields
		.map((field) => {
			if (field === null || field === undefined) return "";
			if (
				typeof field === "string" ||
				typeof field === "number" ||
				typeof field === "boolean"
			) {
				return escapeCsvCell(field, { delimiter });
			}
			return escapeCsvCell(String(field), { delimiter });
		})
		.join(delimiter);
}

export function buildRfc4180Csv(
	rows: readonly (readonly unknown[])[],
	delimiter = ";",
): string {
	const bom = "\uFEFF";
	const content = rows.map((r) => formatCsvRow(r, delimiter)).join("\r\n");
	return `${bom}${content}\r\n`;
}

export function triggerCsvDownload(csvContent: string, fileName: string): void {
	if (typeof window === "undefined" || !window.document) return;
	const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.setAttribute("href", url);
	link.setAttribute("download", fileName);
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
	URL.revokeObjectURL(url);
}

export interface ManagerReportsDataBundle {
	readonly period: { readonly from: string; readonly to: string };
	readonly summary: {
		readonly revenue?: { readonly totalRub?: number; readonly points?: readonly { readonly bucket: string; readonly revenueRub: number; readonly paymentCount: number; readonly payingPatients: number }[] };
		readonly appointments?: { readonly total?: number; readonly completionRate?: number | null; readonly noShowRate?: number | null };
		readonly doctors?: { readonly rows?: readonly { readonly doctorName: string; readonly revenueRub: number; readonly appointmentsTotal: number; readonly appointmentsCompleted: number; readonly appointmentsCancelled: number; readonly appointmentsNoShow: number; readonly completionRate?: number | null; readonly averageTicketRub?: number | null }[]; readonly unattributedRevenueRub?: number };
		readonly chairs?: { readonly rows?: readonly { readonly chairName: string; readonly appointments: number; readonly bookedMinutes: number; readonly utilization?: number | null }[] };
	} | null;
	readonly services: {
		readonly rows?: readonly { readonly title: string; readonly quantity: number; readonly plannedRub: number; readonly averagePriceRub: number; readonly discountRub: number }[];
		readonly plannedTotalRub?: number;
		readonly discountTotalRub?: number;
	} | null;
	readonly receivables: {
		readonly rows?: readonly { readonly patientName: string; readonly debtRub: number; readonly bucket: string; readonly oldestChargeAt?: string | null }[];
		readonly totalDebtRub?: number;
		readonly prepayments?: readonly { readonly patientName: string; readonly prepaidRub: number }[];
		readonly totalPrepaidRub?: number;
	} | null;
	readonly scheduleLoad: unknown;
}

export interface ManagerReportsCsvOptions {
	readonly clinicTimezone?: string | null | undefined;
	readonly exportedAt?: Date | string | number | undefined;
}

export function buildManagerReportsRows(
	bundle: ManagerReportsDataBundle,
	options?: ManagerReportsCsvOptions,
): unknown[][] {
	const tz = resolveClinicTimeZone(options?.clinicTimezone);
	const exportedInstant =
		options?.exportedAt !== undefined ? new Date(options.exportedAt) : new Date();
	const exportedAtLabel = Number.isNaN(exportedInstant.getTime())
		? "—"
		: formatInClinicTz(exportedInstant, tz, "DD.MM.YYYY HH:mm");
	const rows: unknown[][] = [];
	rows.push(["Отчёт руководителя клиники (DENTE CRM)"]);
	rows.push(["Период", `${bundle.period.from} — ${bundle.period.to}`]);
	rows.push(["Дата выгрузки", exportedAtLabel]);
	rows.push([]);

	if (bundle.summary) {
		rows.push(["--- Выручка и пациентопоток ---"]);
		rows.push(["Итого выручка (руб)", bundle.summary.revenue?.totalRub ?? 0]);
		rows.push([
			"Всего приёмов",
			bundle.summary.appointments?.total ?? 0,
			"Доля завершённых",
			bundle.summary.appointments?.completionRate != null
				? `${Math.round(bundle.summary.appointments.completionRate * 100)}%`
				: "—",
			"Доля неявок",
			bundle.summary.appointments?.noShowRate != null
				? `${Math.round(bundle.summary.appointments.noShowRate * 100)}%`
				: "—",
		]);
		rows.push([]);

		if (bundle.summary.revenue?.points?.length) {
			rows.push(["Период/Дата", "Выручка (руб)", "Оплат", "Платящих пациентов"]);
			for (const p of bundle.summary.revenue.points) {
				rows.push([p.bucket, p.revenueRub, p.paymentCount, p.payingPatients]);
			}
			rows.push([]);
		}

		if (bundle.summary.doctors?.rows?.length) {
			rows.push(["--- Врачи и выработка ---"]);
			rows.push(["Врач", "Выручка (руб)", "Всего приёмов", "Завершено", "Отменено", "Неявки", "Доходимость", "Средний чек"]);
			for (const d of bundle.summary.doctors.rows) {
				rows.push([
					d.doctorName,
					d.revenueRub,
					d.appointmentsTotal,
					d.appointmentsCompleted,
					d.appointmentsCancelled,
					d.appointmentsNoShow,
					d.completionRate != null ? `${Math.round(d.completionRate * 100)}%` : "—",
					d.averageTicketRub != null ? Math.round(d.averageTicketRub) : "—",
				]);
			}
			const unattributed = bundle.summary.doctors.unattributedRevenueRub ?? 0;
			if (unattributed > 0) {
				rows.push(["Без указания врача", unattributed]);
			}
			rows.push([]);
		}

		if (bundle.summary.chairs?.rows?.length) {
			rows.push(["--- Загрузка кресел ---"]);
			rows.push(["Кресло", "Приёмов", "Занято (минут)", "Загрузка %"]);
			for (const c of bundle.summary.chairs.rows) {
				rows.push([
					c.chairName,
					c.appointments,
					c.bookedMinutes,
					c.utilization != null ? `${Math.round(c.utilization * 100)}%` : "—",
				]);
			}
			rows.push([]);
		}
	}

	if (bundle.services?.rows?.length) {
		rows.push(["--- Топ продаваемых услуг ---"]);
		rows.push(["Услуга", "Количество", "Назначено (руб)", "Средняя цена (руб)", "Скидки (руб)"]);
		for (const s of bundle.services.rows) {
			rows.push([s.title, s.quantity, s.plannedRub, s.averagePriceRub, s.discountRub]);
		}
		rows.push(["Итого услуг", "", bundle.services.plannedTotalRub, "", bundle.services.discountTotalRub]);
		rows.push([]);
	}

	if (bundle.receivables?.rows?.length) {
		rows.push(["--- Дебиторская задолженность (пациенты-должники) ---"]);
		rows.push(["Пациент", "Сумма долга (руб)", "Срок долга", "Дата первой задолженности"]);
		for (const r of bundle.receivables.rows) {
			rows.push([formatInitialsOnly(r.patientName), r.debtRub, r.bucket, r.oldestChargeAt ?? "—"]);
		}
		rows.push(["Итого долг", bundle.receivables.totalDebtRub]);
		rows.push([]);
	}

	if (bundle.receivables?.prepayments?.length) {
		rows.push(["--- Авансы и переплаты пациентов ---"]);
		rows.push(["Пациент", "Аванс на счёте (руб)"]);
		for (const p of bundle.receivables.prepayments) {
			rows.push([formatInitialsOnly(p.patientName), p.prepaidRub]);
		}
		rows.push(["Итого авансов", bundle.receivables.totalPrepaidRub]);
		rows.push([]);
	}

	return rows;
}

export function generateManagerReportsCsv(
	bundle: ManagerReportsDataBundle,
	options?: ManagerReportsCsvOptions,
): string {
	const rows = buildManagerReportsRows(bundle, options);
	return buildRfc4180Csv(rows, ";");
}
