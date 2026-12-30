import React from "react";
import { Banknote, CalendarCheck, Settings } from "lucide-react";
import { DenteSegmented, DenteSelect } from "../../ui";
import type { OnlineBookingPeriod } from "../onlineBookingModules/onlineBookingTypes";

export const ATTRIBUTION_PERIOD_OPTIONS: ReadonlyArray<{ value: OnlineBookingPeriod; label: string }> = [
	{ value: "7d", label: "7 дней" },
	{ value: "30d", label: "30 дней" },
	{ value: "90d", label: "Квартал" },
	{ value: "all", label: "Всё время" },
];

export interface MarketingAttributionHeaderProps {
	readonly activeSection: "attribution" | "romi" | "field_settings";
	readonly onSelectSection: (s: "attribution" | "romi" | "field_settings") => void;
	readonly period?: OnlineBookingPeriod | undefined;
	readonly onPeriodChange?: ((p: OnlineBookingPeriod) => void) | undefined;
	readonly rightAction?: React.ReactNode | undefined;
	readonly mobileRightAction?: React.ReactNode | undefined;
	readonly hideMobileSelect?: boolean | undefined;
}

export const MarketingAttributionHeader: React.FC<MarketingAttributionHeaderProps> = ({
	activeSection,
	onSelectSection,
	period = "30d",
	onPeriodChange,
	rightAction,
	mobileRightAction,
	hideMobileSelect = false,
}) => {
	const sectionOptions: Array<{
		value: "attribution" | "romi" | "field_settings";
		label: string;
		icon: React.ReactNode;
		testId: string;
	}> = [
		{
			value: "attribution",
			label: "Онлайн-запись",
			icon: <CalendarCheck className="hidden sm:inline-block w-3.5 h-3.5 text-[var(--primary-text)]" />,
			testId: "tab-online-vs-admin",
		},
		{
			value: "romi",
			label: "Окупаемость",
			icon: <Banknote className="hidden sm:inline-block w-3.5 h-3.5 text-[var(--primary-text)]" />,
			testId: "tab-romi-table",
		},
		{
			value: "field_settings",
			label: "Поля записи",
			icon: <Settings className="hidden sm:inline-block w-3.5 h-3.5 text-[var(--primary-text)]" />,
			testId: "tab-field-requirements",
		},
	];

	return (
		<div role="region" aria-label="Фильтры маркетинга" className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
			<div className="hidden md:block">
				<DenteSegmented
					options={sectionOptions}
					value={activeSection}
					onChange={onSelectSection}
					size="sm"
					ariaLabel="Аналитика маркетинга и каналов записи"
				/>
			</div>
			{!hideMobileSelect && (
				<div className="md:hidden flex items-center gap-1.5 w-full min-w-0">
					<div className="flex-1 min-w-0">
						<DenteSelect
							ariaLabel="Раздел маркетинга"
							value={activeSection}
							onChange={(val) => {
								const matched = sectionOptions.find((o) => o.value === val);
								if (matched) onSelectSection(matched.value);
							}}
							options={sectionOptions.map((o) => ({ value: o.value, label: o.label }))}
						/>
					</div>
					{activeSection === "attribution" && onPeriodChange && (
						<div className="w-[106px] shrink-0">
							<DenteSelect
								ariaLabel="Период отчёта"
								value={period}
								onChange={(val) => {
									const matched = ATTRIBUTION_PERIOD_OPTIONS.find((p) => p.value === val);
									if (matched) onPeriodChange(matched.value);
								}}
								options={[...ATTRIBUTION_PERIOD_OPTIONS]}
							/>
						</div>
					)}
					{mobileRightAction}
				</div>
			)}
			<div className="hidden md:flex items-center gap-2 shrink-0 ml-auto">
				{activeSection === "attribution" && onPeriodChange && (
					<DenteSegmented
						options={[...ATTRIBUTION_PERIOD_OPTIONS]}
						value={period}
						onChange={onPeriodChange}
						size="sm"
						ariaLabel="Период отчёта"
					/>
				)}
				{rightAction}
			</div>
		</div>
	);
};
