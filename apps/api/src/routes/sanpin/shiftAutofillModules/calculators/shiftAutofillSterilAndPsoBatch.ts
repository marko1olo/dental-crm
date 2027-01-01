import crypto from "node:crypto";
import { wallClockToUtcInTimeZone } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";

export interface ClinicSterilCycleTemplate {
	readonly deviceName?: string | undefined;
	readonly autoclaveId?: string | null | undefined;
	readonly itemsDescription?: string | null | undefined;
	readonly cycleMode?: string | null | undefined;
	readonly indicatorType?: string | null | undefined;
	readonly hour?: number | undefined;
	readonly minute?: number | undefined;
}

export function generateDailySterilAndPsoRows(
	dateStr: string,
	organizationId: string,
	operatorId: string | null,
	timeZone: string = DEFAULT_CLINIC_TIMEZONE,
	templates?: readonly ClinicSterilCycleTemplate[],
) {
	const dayStartTs =
		wallClockToUtcInTimeZone(dateStr, 0, 0, timeZone) ??
		new Date(`${dateStr}T00:00:00Z`);

	if (Array.isArray(templates) && templates.length > 0) {
		const sterilRows = templates.map((tpl, idx) => {
			const hasExplicitTime =
				typeof tpl.hour === "number" &&
				Number.isInteger(tpl.hour) &&
				tpl.hour >= 0 &&
				tpl.hour <= 23 &&
				typeof tpl.minute === "number" &&
				Number.isInteger(tpl.minute) &&
				tpl.minute >= 0 &&
				tpl.minute <= 59;
			const rowTs = hasExplicitTime
				? (wallClockToUtcInTimeZone(dateStr, tpl.hour ?? 0, tpl.minute ?? 0, timeZone) ?? dayStartTs)
				: dayStartTs;
			const cycleNumber = idx + 1;
			return {
				organizationId,
				deviceName: tpl.deviceName?.trim() ?? "",
				autoclaveId: tpl.autoclaveId?.trim() || null,
				cycleNumber,
				itemsDescription: tpl.itemsDescription?.trim() || null,
				packagingType: null,
				temperatureCelsius: null,
				pressureBar: null,
				durationMin: null,
				indicatorType: tpl.indicatorType?.trim() || null,
				cycleMode: tpl.cycleMode?.trim() || null,
				passedIndicator: false,
				status: "draft" as const,
				barcode: `DNT-STER-${dateStr.replace(/-/g, "")}-${cycleNumber}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
				operatorId,
				notes: "Черновик цикла автоклавирования — укажите фактические параметры и подтвердите оператором",
				timestamp: rowTs,
				createdAt: rowTs,
			};
		});
		return { sterilRows };
	}

	// Без шаблонов клиники не придумываем хирургические описания и время 09:30/14:30.
	const sterilRows = [
		{
			organizationId,
			deviceName: "",
			autoclaveId: null,
			cycleNumber: 1,
			itemsDescription: null,
			packagingType: null,
			temperatureCelsius: null,
			pressureBar: null,
			durationMin: null,
			indicatorType: null,
			cycleMode: null,
			passedIndicator: false,
			status: "draft" as const,
			barcode: `DNT-STER-${dateStr.replace(/-/g, "")}-1-${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
			operatorId,
			notes: "Черновик цикла автоклавирования — укажите состав загрузки, фактические параметры и индикатор",
			timestamp: dayStartTs,
			createdAt: dayStartTs,
		},
	];

	return { sterilRows };
}
