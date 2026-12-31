import React from "react";
import { ShieldCheck } from "lucide-react";
import { extractCityFromAddress } from "../consents/consentCatalogData";
import type { ToothData } from "../odontogram/ToothChart";
import { getToothStateLabelRu } from "../odontogram/chart/types/toothStateLabels";
import { WheelerToothArch } from "../odontogram/WheelerToothArch";
import { TreatmentPlanQrCode } from "./qr/TreatmentPlanQrCode";
import type { TreatmentPlanTier } from "./types";

const CONTRACT_TOOTH_STATE_FALLBACK_RU: Readonly<Record<string, string>> = {
	filling: "пломба",
	endo: "лечены каналы",
	endodontics: "лечены каналы",
	root_canal: "лечены каналы",
	extraction: "удаление",
	extracted: "удалён",
	periodontal: "пародонтит",
	prosthetic: "коронка",
	orthodontic: "ортодонтическая конструкция",
	temp_crown: "временная коронка",
	temporary_crown: "временная коронка",
	bridge_abutment: "опора моста",
	impacted: "ретинированный",
	fracture: "перелом зуба",
	mobility: "подвижность",
	recession: "рецессия десны",
	pocket: "пародонтальный карман",
	bleeding: "кровоточивость",
	gingivitis: "гингивит",
	resection: "резекция верхушки",
	primary: "молочный зуб",
};

export function formatContractToothStateRu(state?: string | null): string {
	if (!state) return "здоров";
	const trimmed = state.trim();
	if (!trimmed) return "здоров";
	const lower = trimmed.toLowerCase();
	if (lower === "healthy" || lower === "sound" || lower === "intact") {
		return "здоров";
	}
	const fallback = CONTRACT_TOOTH_STATE_FALLBACK_RU[lower];
	if (fallback) return fallback;
	const label = getToothStateLabelRu(trimmed);
	if (label && label !== "интактный") {
		return label === "удален" ? "удалён" : label === "легкий пародонтит" ? "лёгкий пародонтит" : label === "тяжелый пародонтит" ? "тяжёлый пародонтит" : label;
	}
	return /[а-яё]/i.test(trimmed) ? trimmed.toLowerCase() : "требует осмотра";
}

export interface TreatmentPlanContractClinicPatientInfoProps {
	readonly clinicName: string;
	readonly clinicLegalName?: string | undefined;
	readonly clinicInn?: string | undefined;
	readonly clinicOgrn?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly clinicLicense?: string | undefined;
	readonly displayContractNumber: string;
	readonly todayRu: string;
	readonly qrPayload: string;
	readonly doctorFullName: string;
	readonly patientName: string;
	readonly patientBirthDate?: string | undefined;
	readonly patientId: string;
	readonly patientPhone?: string | undefined;
	readonly tier: TreatmentPlanTier;
	readonly teethData?: readonly ToothData[] | undefined;
	readonly plannedToothNumbers?: readonly number[] | undefined;
}

export const TreatmentPlanContractClinicPatientInfo: React.FC<TreatmentPlanContractClinicPatientInfoProps> = (props) => {
	const { clinicName, clinicLegalName, clinicInn, clinicOgrn, clinicAddress, clinicLicense, displayContractNumber, todayRu, qrPayload, doctorFullName, patientName, patientBirthDate, patientId, patientPhone, tier, teethData = [], plannedToothNumbers = [] } = props;
	const nonHealthyTeeth = teethData.filter(
		(t) =>
			t.toothNumber >= 11 &&
			t.toothNumber <= 85 &&
			String(t.state).toLowerCase() !== "healthy" &&
			String(t.state).toLowerCase() !== "sound",
	);

	const trimmedClinicName = clinicName.trim();
	const trimmedClinicLegalName = clinicLegalName?.trim() ?? "";
	const cityLabel = extractCityFromAddress(clinicAddress);
	const executorDisplay =
		trimmedClinicLegalName && trimmedClinicName && trimmedClinicLegalName !== trimmedClinicName
			? `${trimmedClinicLegalName} (${trimmedClinicName})`
			: trimmedClinicLegalName || trimmedClinicName;

	return (
		<>
			{/* Top Header: Clinic & Patient Info */}
			<div className="flex items-start justify-between border-b pb-4 border-[var(--line)] print:border-slate-300 gap-4">
				<div className="space-y-1 max-w-sm">
					{trimmedClinicName && (
						<h1 className="text-base sm:text-lg font-bold tracking-tight text-[var(--ink)] print:text-slate-900">{trimmedClinicName}</h1>
					)}
					<div className="text-[10px] text-[var(--ink-muted)] print:text-slate-600 space-y-0.5">
						{trimmedClinicLegalName && <div className="font-semibold text-[var(--ink)] print:text-slate-800">{trimmedClinicLegalName}</div>}
						{(clinicInn || clinicOgrn) && (
							<div>
								{clinicInn && <span>ИНН: {clinicInn}</span>}
								{clinicInn && clinicOgrn && <span className="text-[var(--ink-muted)] print:text-slate-400"> · </span>}
								{clinicOgrn && <span>ОГРН: {clinicOgrn}</span>}
							</div>
						)}
						{clinicAddress && <div>Адрес: {clinicAddress}</div>}
						{clinicLicense && <div>Лицензия: {clinicLicense}</div>}
					</div>
				</div>

				<div className="flex items-center gap-3">
					<div className="text-right space-y-1">
						<div className="inline-block px-3 py-1 bg-[var(--paper-soft)] print:bg-slate-100 rounded-lg font-mono font-bold text-[var(--ink)] print:text-slate-800">
							Договор № {displayContractNumber}
						</div>
						<p className="text-[10px] text-[var(--ink-muted)] print:text-slate-500 m-0">{cityLabel ? `${cityLabel} · ${todayRu} г.` : `${todayRu} г.`}</p>
					</div>
					<div className="p-1.5 rounded-xl bg-[var(--paper)] print:bg-white border border-[var(--line)] print:border-slate-300 shadow-xs shrink-0 text-center">
						<TreatmentPlanQrCode value={qrPayload} size={64} />
					</div>
				</div>
			</div>

			{/* Document Title & Regulatory Compliance Strip */}
			<div className="text-center space-y-1.5 py-1">
				<div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-[var(--paper-soft)] print:bg-slate-100 text-[var(--ink-2)] print:text-slate-700 text-[10px] font-medium tracking-normal">
					<ShieldCheck size={12} className="text-[var(--primary-text)] print:text-teal-700" />
					<span>Клинические стандарты и протоколы СтАР</span>
				</div>
				<h2 className="text-sm sm:text-base font-bold text-[var(--ink)] print:text-slate-900 m-0">
					Договор на оказание платных медицинских услуг и согласованный план лечения
				</h2>
				<p className="text-[10.5px] text-[var(--ink-muted)] print:text-slate-500 m-0">
					План составлен по клиническим стандартам и Закону об охране здоровья граждан
				</p>
			</div>

			{/* Parties Details */}
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl bg-[var(--paper-soft)] print:bg-slate-50/80 border border-[var(--line)] print:border-slate-200 text-[11px]">
				<div>
					<strong className="text-[var(--ink)] print:text-slate-900 block mb-1">Исполнитель (Клиника):</strong>
					<p className="text-[var(--ink-2)] print:text-slate-700 m-0 leading-relaxed">
						{executorDisplay && <>{executorDisplay}<br /></>}
						{clinicAddress && <>Адрес: {clinicAddress}<br /></>}
						Лечащий врач: <strong>{doctorFullName}</strong>
					</p>
				</div>
				<div>
					<strong className="text-[var(--ink)] print:text-slate-900 block mb-1">Пациент (Заказчик):</strong>
					<p className="text-[var(--ink-2)] print:text-slate-700 m-0 leading-relaxed">
						ФИО: <strong>{patientName}</strong><br />
						{patientBirthDate ? `Дата рождения: ${patientBirthDate}` : `Номер медкарты: ${patientId}`}<br />
						Телефон: {patientPhone}
					</p>
				</div>
			</div>

			{/* Section 1: Subject */}
			<div className="space-y-1.5">
				<h3 className="font-bold text-[var(--ink)] print:text-slate-900 tracking-normal text-[11px]">
					1. Предмет договора и согласованный вариант лечения
				</h3>
				<p className="text-[var(--ink-2)] print:text-slate-700 text-justify m-0">
					1.1. Исполнитель обязуется оказать Пациенту комплекс платных стоматологических услуг надлежащего качества по утверждённому варианту: <strong>«{tier.title}»</strong>{tier.materialsHeadline?.trim() ? ` (${tier.materialsHeadline.trim()})` : ""}, а Пациент обязуется принять и оплатить медицинские услуги в порядке и на условиях, установленных настоящим Договором и приложениями к нему.
				</p>
				<p className="text-[var(--ink-2)] print:text-slate-700 text-justify m-0">
					1.2. До заключения Договора Пациент уведомлен о возможности получения бесплатной медицинской помощи в рамках государственных гарантий по полису ОМС в государственных и муниципальных учреждениях здравоохранения.
				</p>
			</div>

			{/* Section 1.3: Patient Dental Formula / Odontogram from Examination */}
			<div className="p-3.5 rounded-xl bg-[var(--paper)] print:bg-white border border-[var(--line)] print:border-slate-200 space-y-2 break-inside-avoid" data-testid="contract-print-odontogram">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h3 className="font-bold text-[var(--ink)] print:text-slate-900 tracking-normal text-[11px] m-0">
						1.3. Зубная формула пациента по результатам осмотра
					</h3>
					<span className="text-[10px] text-[var(--ink-muted)] print:text-slate-500 font-mono">
						{nonHealthyTeeth.length > 0 ? `Выявлено изменений: ${nonHealthyTeeth.length}` : plannedToothNumbers.length > 0 ? `Плановые зубы: ${plannedToothNumbers.join(", ")}` : "Исходный клинический статус"}
					</span>
				</div>
				<div className="overflow-x-auto no-scrollbar print:overflow-visible [scrollbar-width:none] [&::-webkit-scrollbar]:hidden py-1">
					<WheelerToothArch
						patientId={patientId}
						teethData={teethData}
						selectedTeeth={plannedToothNumbers.length > 0 ? [...plannedToothNumbers] : undefined}
						mode="compact_preview"
						zoom={0.35}
						hidePerspectiveSwitcher
						hideRenderModeSwitcher
						showHistoryChronicleOnSelect={false}
					/>
				</div>
				{nonHealthyTeeth.length > 0 && (
					<div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
						{nonHealthyTeeth.slice(0, 16).map((tooth) => (
							<span key={tooth.toothNumber} className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-mono">
								{`Зуб ${tooth.toothNumber}: ${formatContractToothStateRu(tooth.state)}${tooth.surfaces && tooth.surfaces.length > 0 ? ` (${tooth.surfaces.join("")})` : ""}`}
							</span>
						))}
					</div>
				)}
			</div>
		</>
	);
};
