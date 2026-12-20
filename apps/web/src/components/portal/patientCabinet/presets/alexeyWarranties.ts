import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import type { PatientWarrantyCard } from "../patientCabinetEngine";
import { isPlainRecord } from "../../../../lib/apiResponseHandler.js";
import { clientLogger } from "../../../../services/logging/clientLogger.js";
import { fetchPortalPatientWarrantiesApi } from "../../../../services/portalApi.js";

function readWarrantyString(obj: Record<string, unknown>, ...keys: string[]): string | undefined {
	for (const key of keys) {
		const val = Reflect.get(obj, key);
		if (typeof val === "string" && val.length > 0) return val;
	}
	return undefined;
}

const DEMO_ALEXEY_WARRANTIES: readonly PatientWarrantyCard[] = [
	{
		certificateId: "WAR-2026-8842-01",
		issueDateIso: "2026-06-25",
		expirationDateIso: "2031-06-25",
		adjustedWarrantyMonths: 60,
		doctorName: "Д-р Смирнов А. В.",
		status: "active",
		nextCheckupDueDateIso: "2026-10-05",
		checkupIntervalMonths: 6,
		checkupScheduleCount: 10,
		verificationUrl: "https://dente-clinic.ru/portal/warranty?cert=WAR-2026-8842-01&card=К-8842",
		items: [
			{
				toothFdi: "1.6",
				workTitleRu: "Дентальный имплантат с формирователем десны",
				materialName: "Медицинский титан высокой чистоты",
				manufacturer: "Сертифицированный производитель имплантационных систем",
				lotNumber: "Серия OSS-883419",
			},
			{
				toothFdi: "2.6",
				workTitleRu: "Дентальный имплантат с формирователем десны",
				materialName: "Медицинский титан высокой чистоты",
				manufacturer: "Сертифицированный производитель имплантационных систем",
				lotNumber: "Серия OSS-883420",
			},
		],
	},
	{
		certificateId: "WAR-2026-8842-02",
		issueDateIso: "2026-08-10",
		expirationDateIso: "2028-08-10",
		adjustedWarrantyMonths: 24,
		doctorName: "Д-р Смирнов А. В.",
		status: "active",
		nextCheckupDueDateIso: "2026-10-05",
		checkupIntervalMonths: 6,
		checkupScheduleCount: 4,
		verificationUrl: "https://dente-clinic.ru/portal/warranty?cert=WAR-2026-8842-02&card=К-8842",
		items: [
			{
				toothFdi: "1.1, 1.2, 2.1, 2.2",
				workTitleRu: "Цельнокерамические виниры",
				materialName: "Высокопрочная стеклокерамика",
				manufacturer: "Европейский производитель стоматологической керамики",
				vitaShade: "A1",
				lotNumber: "Серия EMX-4410",
			},
			{
				toothFdi: "1.6",
				workTitleRu: "Коронка из диоксида циркония на имплантат",
				materialName: "Высокопрочный диоксид циркония",
				manufacturer: "Японский производитель стоматологической керамики",
				vitaShade: "A2",
				lotNumber: "Серия KTN-9912",
			},
		],
	},
];

export const ALEXEY_WARRANTIES: readonly PatientWarrantyCard[] = DEMO_ALEXEY_WARRANTIES;

export async function fetchPatientWarranties(
	patientId: string,
	clinicTimezone: string = DEFAULT_CLINIC_TIMEZONE,
): Promise<PatientWarrantyCard[]> {
	if (!patientId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patientId)) {
		return [];
	}
	try {
		const rawCertificates = await fetchPortalPatientWarrantiesApi(patientId);
		const todayIso = getClinicTodayYmd(clinicTimezone);
		return rawCertificates.map((c) => {
			const issuedAt = Reflect.get(c, "issuedAt");
			const expiresAt = Reflect.get(c, "expiresAt");
			const nextRecallDate = Reflect.get(c, "nextRecallDate");
			const issueDateIso = issuedAt ? formatDateIsoInTimeZone(String(issuedAt), clinicTimezone) || todayIso : todayIso;
			const expirationDateIso = expiresAt ? formatDateIsoInTimeZone(String(expiresAt), clinicTimezone) || issueDateIso : issueDateIso;
			const nextCheckupDueDateIso = nextRecallDate ? formatDateIsoInTimeZone(String(nextRecallDate), clinicTimezone) || issueDateIso : issueDateIso;
			const rawStatus = String(Reflect.get(c, "status") || "active");
			const status: "active" | "at_risk" | "expired" =
				rawStatus === "expired" || rawStatus === "voided"
					? "expired"
					: rawStatus === "at_risk" || rawStatus === "conditional"
						? "at_risk"
						: "active";

			const certNum = readWarrantyString(c, "certificateNumber", "id") || "WAR-001";
			const notes = Reflect.get(c, "notes");
			const itemsRaw = Reflect.get(c, "itemsJson");
			const mappedItems = Array.isArray(itemsRaw)
				? itemsRaw.filter(isPlainRecord).map((it) => ({
						toothFdi: readWarrantyString(it, "toothNumber") || "—",
						workTitleRu: readWarrantyString(it, "clinicalWorkTitle", "workTitle") || "Стоматологическая работа",
						materialName: readWarrantyString(it, "materialName") || "Стоматологический материал",
						manufacturer: readWarrantyString(it, "manufacturer") || "Сертифицированный производитель",
						lotNumber: readWarrantyString(it, "lotNumber"),
					}))
				: [];

			return {
				certificateId: certNum,
				issueDateIso,
				expirationDateIso,
				adjustedWarrantyMonths: Number(Reflect.get(c, "warrantyMonths") || 12),
				doctorName:
					typeof notes === "string" && notes.includes("Врач:")
						? notes.split("Врач:")[1]?.split(".")[0]?.trim() || "Лечащий врач"
						: "Лечащий врач",
				status,
				nextCheckupDueDateIso,
				checkupIntervalMonths: 6,
				checkupScheduleCount: 4,
				verificationUrl: `https://dente-clinic.ru/portal/warranty?cert=${certNum}`,
				items: mappedItems,
			};
		});
	} catch (err) {
		clientLogger.warn("[alexeyWarranties] Failed to fetch patient warranties:", err);
		return [];
	}
}
