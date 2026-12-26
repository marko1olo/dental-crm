import crypto from "node:crypto";

export function generateDailySterilAndPsoRows(dateStr: string, organizationId: string, operatorId: string | null) {
	const sterilRows = [
		{
			organizationId,
			deviceName: "Паровой автоклав класса B",
			autoclaveId: "АК-01",
			cycleNumber: 1,
			itemsDescription: "Терапевтический инструментарий (зеркала, зонды, пинцеты, стоматологические наконечники)",
			packagingType: "kraft_heat_sealed",
			temperatureCelsius: "134",
			pressureBar: "2.15",
			durationMin: 5,
			indicatorType: "class5_integrating",
			cycleMode: "B",
			passedIndicator: true,
			status: "passed" as const,
			barcode: `DNT-STER-${dateStr.replace(/-/g, "")}-1-${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
			operatorId,
			notes: "Автопилот месяца: норма СанПиН 3.3686-21, химический контроль пройден",
			createdAt: new Date(`${dateStr}T09:30:00Z`),
		},
		{
			organizationId,
			deviceName: "Паровой автоклав класса B",
			autoclaveId: "АК-01",
			cycleNumber: 2,
			itemsDescription: "Хирургический инструментарий (щипцы, элеваторы) и эндодонтические файлы",
			packagingType: "kraft_self_adhesive",
			temperatureCelsius: "134",
			pressureBar: "2.15",
			durationMin: 5,
			indicatorType: "class5_integrating",
			cycleMode: "B",
			passedIndicator: true,
			status: "passed" as const,
			barcode: `DNT-STER-${dateStr.replace(/-/g, "")}-2-${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
			operatorId,
			notes: "Автопилот месяца: норма СанПиН 3.3686-21, химический контроль пройден",
			createdAt: new Date(`${dateStr}T14:30:00Z`),
		},
	];

	return { sterilRows };
}
