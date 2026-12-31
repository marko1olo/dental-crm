import crypto from "node:crypto";
import { wallClockToUtcInTimeZone } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";

export function generateDailySterilAndPsoRows(
	dateStr: string,
	organizationId: string,
	operatorId: string | null,
	timeZone: string = DEFAULT_CLINIC_TIMEZONE,
) {
	const morningTs = wallClockToUtcInTimeZone(dateStr, 9, 30, timeZone) ?? new Date(`${dateStr}T09:30:00Z`);
	const afternoonTs = wallClockToUtcInTimeZone(dateStr, 14, 30, timeZone) ?? new Date(`${dateStr}T14:30:00Z`);
	const sterilRows = [
		{
			organizationId,
			deviceName: "Паровой автоклав класса B",
			autoclaveId: "АК-01",
			cycleNumber: 1,
			itemsDescription: "Терапевтический инструментарий (зеркала, зонды, пинцеты, стоматологические наконечники)",
			packagingType: null,
			temperatureCelsius: null,
			pressureBar: null,
			durationMin: null,
			indicatorType: "class5_integrating",
			cycleMode: "B",
			passedIndicator: false,
			status: "draft" as const,
			barcode: `DNT-STER-${dateStr.replace(/-/g, "")}-1-${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
			operatorId,
			notes: "Черновик цикла автоклавирования — укажите фактические параметры и подтвердите оператором",
			timestamp: morningTs,
			createdAt: morningTs,
		},
		{
			organizationId,
			deviceName: "Паровой автоклав класса B",
			autoclaveId: "АК-01",
			cycleNumber: 2,
			itemsDescription: "Хирургический инструментарий (щипцы, элеваторы) и эндодонтические файлы",
			packagingType: null,
			temperatureCelsius: null,
			pressureBar: null,
			durationMin: null,
			indicatorType: "class5_integrating",
			cycleMode: "B",
			passedIndicator: false,
			status: "draft" as const,
			barcode: `DNT-STER-${dateStr.replace(/-/g, "")}-2-${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
			operatorId,
			notes: "Черновик цикла автоклавирования — укажите фактические параметры и подтвердите оператором",
			timestamp: afternoonTs,
			createdAt: afternoonTs,
		},
	];

	return { sterilRows };
}
