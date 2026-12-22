import type { OneCDocumentType, OneCExportParams } from "@dental/shared";
import { rublesToKopecks } from "@dental/shared";
import type { OneCExportItem } from "../OneCExportButton";

export interface BuildOneCExportParamsInput {
	readonly actNumber: string;
	readonly docDate: string;
	readonly docType: OneCDocumentType;
	readonly clinicId?: string | undefined;
	readonly clinicName: string;
	readonly clinicInn: string;
	readonly clinicKpp: string;
	readonly clinicAddress?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly exportId?: string | undefined;
	readonly patientId: string;
	readonly patientName: string;
	readonly patientPhone?: string | undefined;
	readonly patientAddress?: string | undefined;
	readonly items: readonly OneCExportItem[];
	readonly calculatedTotalRub: number;
	readonly selectedContract?: string | undefined;
	readonly selectedContractDate?: string | undefined;
	readonly customDoctorName: string;
}

export function buildOneCExportParams(p: BuildOneCExportParamsInput): OneCExportParams {
	const resolvedClinicName = p.clinicName.trim();
	const resolvedClinicId = p.clinicId?.trim() || p.clinicInn.trim() || "clinic";
	const resolvedClinicAddress = p.clinicAddress?.trim() || "";
	const resolvedClinicPhone = p.clinicPhone?.trim() || "";
	const resolvedExportId =
		p.exportId?.trim() ||
		(typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
			? crypto.randomUUID()
			: `00000000-0000-4000-8000-${String(Date.now()).padStart(12, "0").slice(-12)}`);

	return {
		exportId: resolvedExportId,
		generatedAt: new Date().toISOString(),
		clinic: {
			id: resolvedClinicId,
			name: resolvedClinicName || "Стоматологическая клиника",
			fullName: resolvedClinicName || "Стоматологическая клиника",
			inn: p.clinicInn,
			kpp: p.clinicKpp,
			isLegalEntity: true,
			phone: resolvedClinicPhone,
			...(resolvedClinicAddress ? { address: resolvedClinicAddress } : {}),
		},
		documents: [
			{
				id: `doc-${p.actNumber}`,
				number: p.actNumber,
				documentDate: p.docDate,
				documentTime: "12:00:00",
				docType: p.docType,
				operationName: p.docType === "act" ? "Реализация медицинских услуг" : "Заказ покупателя",
				patient: {
					id: p.patientId,
					name: p.patientName,
					fullName: p.patientName,
					phone: p.patientPhone || null,
					address: p.patientAddress || null,
					isLegalEntity: false,
				},
				items: p.items.map((it, idx) => {
					const qty = it.quantity && it.quantity > 0 ? it.quantity : 1;
					const unitPriceKop = rublesToKopecks(it.priceRub);
					const discKop = rublesToKopecks(it.discountRub || 0);
					const grossKop = unitPriceKop * qty;
					return {
						id: it.id || `item-${idx + 1}`,
						code804n: it.code804n || null,
						name: it.name,
						toothNumber: it.toothNumber ? Number(it.toothNumber) : null,
						quantity: qty,
						priceKopecks: unitPriceKop,
						discountPercent: grossKop > 0 && discKop > 0 ? Math.min(100, Math.round((discKop / grossKop) * 100)) : 0,
						totalKopecks: Math.max(0, grossKop - discKop),
						vatRate: "Без НДС",
						vatAmountKopecks: 0,
					};
				}),
				totalKopecks: rublesToKopecks(p.calculatedTotalRub),
				contractNumber: p.selectedContract || null,
				contractDate: p.selectedContractDate || null,
				attendingDoctorName: p.customDoctorName,
				comment: `Выгрузка: ${p.actNumber}`,
			},
		],
	};
}
