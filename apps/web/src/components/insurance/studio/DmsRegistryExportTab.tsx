import React from "react";
import { Download, FileSpreadsheet, Printer } from "lucide-react";
import type { DmsRegistryServiceRecord, WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
} from "../../../i18n/formatDisplayMoney.js";
import { DenteButton, DenteEmptyState, DenteVirtualTable, type DenteVirtualColumn } from "../../ui";
import { DmsRegistriesLifecycleSection } from "./DmsRegistriesLifecycleSection.js";

export interface DmsRegistryExportTabProps {
	readonly registryRecords: readonly DmsRegistryServiceRecord[];
	readonly onExportCsv: () => void;
	readonly onPrintAct: () => void;
	readonly formatDisplayRub: (rub: number) => string;
	readonly insurerKey?: string | undefined;
	readonly insurerName?: string | undefined;
	readonly todayYmd?: string | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const DmsRegistryExportTab: React.FC<DmsRegistryExportTabProps> = ({
	registryRecords,
	onExportCsv,
	onPrintAct,
	formatDisplayRub,
	insurerKey = "custom",
	insurerName = "Страховая компания",
	todayYmd = "2026-01-01",
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const formatNullableAmount = (
		kopecks: number | bigint | null | undefined,
		rub: number | null | undefined,
	): string => {
		if (typeof kopecks === "bigint") {
			return formatMinorDisplayMoney(kopecks, moneyOpts);
		}
		if (typeof kopecks === "number" && Number.isFinite(kopecks)) {
			return formatMinorDisplayMoney(kopecks, moneyOpts);
		}
		if (typeof rub === "number" && Number.isFinite(rub)) {
			return effectiveCurrency === "RUB" && currencyCode === undefined && locale === undefined
				? formatDisplayRub(rub)
				: formatMajorDisplayMoney(rub, moneyOpts);
		}
		return "—";
	};
	const columns: readonly DenteVirtualColumn<DmsRegistryServiceRecord>[] = [
		{
			key: "date",
			header: "Дата",
			widthClass: "w-[100px]",
			render: (r) => <span className="font-mono tabular-nums text-xs">{r.visitDate}</span>,
		},
		{
			key: "patient",
			header: "Пациент",
			render: (r) => <span className="font-semibold text-[var(--ink)]">{r.patientFullName}</span>,
		},
		{
			key: "service",
			header: "Услуга",
			render: (r) => <span className="text-[var(--ink)]">{r.serviceName}</span>,
		},
		{
			key: "total",
			header: "Всего",
			align: "right",
			widthClass: "w-[110px]",
			render: (r) => (
				<span className="dente-money font-sans tabular-nums">
					{formatNullableAmount(
						r.totalPriceKopecks ?? r.totalKopecks ?? r.totalBillKopecks,
						r.totalPriceRub ?? r.totalRubles,
					)}
				</span>
			),
		},
		{
			key: "dms",
			header: "ДМС",
			align: "right",
			widthClass: "w-[110px]",
			render: (r) => (
				<span className="dente-money font-sans tabular-nums font-semibold text-[var(--primary-text)]">
					{formatNullableAmount(
						r.dmsCoveredKopecks ?? r.dmsAcceptedKopecks ?? r.insuranceCoveredKopecks,
						r.dmsCoveredRub ?? r.insuranceCoveredRubles,
					)}
				</span>
			),
		},
		{
			key: "patientPaid",
			header: "Пациент",
			align: "right",
			widthClass: "w-[110px]",
			render: (r) => (
				<span className="dente-money font-sans tabular-nums font-semibold text-[var(--warn-fg)]">
					{formatNullableAmount(
						r.patientPaidKopecks ?? r.patientOutOfPocketKopecks,
						r.patientPaidRub ?? r.patientOutOfPocketRubles,
					)}
				</span>
			),
		},
	];

	return (
		<div className="flex flex-col gap-3.5">
			<div className="flex flex-wrap items-center justify-between gap-2.5">
				<div className="text-sm font-semibold text-[var(--ink)]">
					Оказанные услуги по ДМС за текущий период
				</div>
				<div className="flex flex-wrap gap-2">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onExportCsv}
						leftIcon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
					>
						Экспорт реестра в CSV
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onPrintAct}
						leftIcon={<Printer className="w-3.5 h-3.5" strokeWidth={1.75} />}
					>
						Печать акта для страховой
					</DenteButton>
				</div>
			</div>

			<DenteVirtualTable<DmsRegistryServiceRecord>
				rows={[...registryRecords]}
				columns={columns}
				getRowKey={(r) => r.id ?? `${r.visitDate}-${r.patientFullName}-${r.serviceName}`}
				rowHeightPx={52}
				containerHeightPx={380}
				emptyState={
					<DenteEmptyState
						icon={<FileSpreadsheet className="w-10 h-10 text-[var(--ink-muted)]" strokeWidth={1.5} />}
						title="Нет услуг по ДМС за выбранный период"
					/>
				}
				renderMobileCard={(r) => (
					<div className="space-y-1.5">
						<div className="flex items-center justify-between gap-2">
							<span className="font-semibold text-sm text-[var(--ink)] truncate">{r.patientFullName}</span>
							<span className="text-xs font-mono tabular-nums text-[var(--ink-muted)]">{r.visitDate}</span>
						</div>
						<div className="text-xs text-[var(--ink-muted)]">{r.serviceName}</div>
						<div className="flex items-center justify-between gap-2 text-xs font-sans tabular-nums pt-1">
							<span>
								Всего:{" "}
								{formatNullableAmount(
									r.totalPriceKopecks ?? r.totalKopecks ?? r.totalBillKopecks,
									r.totalPriceRub ?? r.totalRubles,
								)}
							</span>
							<span className="font-semibold text-[var(--primary-text)]">
								ДМС:{" "}
								{formatNullableAmount(
									r.dmsCoveredKopecks ?? r.dmsAcceptedKopecks ?? r.insuranceCoveredKopecks,
									r.dmsCoveredRub ?? r.insuranceCoveredRubles,
								)}
							</span>
							<span className="font-semibold text-[var(--warn-fg)]">
								Пациент:{" "}
								{formatNullableAmount(
									r.patientPaidKopecks ?? r.patientOutOfPocketKopecks,
									r.patientPaidRub ?? r.patientOutOfPocketRubles,
								)}
							</span>
						</div>
					</div>
				)}
			/>

			<DmsRegistriesLifecycleSection
				insurerKey={insurerKey}
				insurerName={insurerName}
				todayYmd={todayYmd}
				registryRecords={registryRecords}
				currencyCode={currencyCode}
				locale={locale}
			/>
		</div>
	);
};

DmsRegistryExportTab.displayName = "DmsRegistryExportTab";
