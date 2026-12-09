import React from "react";
import { Banknote, CalendarCheck, Settings } from "lucide-react";
import { DenteSegmented, DenteSelect } from "../../ui";

export interface MarketingAttributionHeaderProps {
	readonly activeSection: "attribution" | "romi" | "field_settings";
	readonly onSelectSection: (s: "attribution" | "romi" | "field_settings") => void;
	readonly rightAction?: React.ReactNode | undefined;
	readonly hideMobileSelect?: boolean | undefined;
}

export const MarketingAttributionHeader: React.FC<MarketingAttributionHeaderProps> = ({
	activeSection,
	onSelectSection,
	rightAction,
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
			icon: <CalendarCheck className="hidden sm:inline-block w-3.5 h-3.5 text-[var(--primary)]" />,
			testId: "tab-online-vs-admin",
		},
		{
			value: "romi",
			label: "Окупаемость",
			icon: <Banknote className="hidden sm:inline-block w-3.5 h-3.5 text-[var(--primary)]" />,
			testId: "tab-romi-table",
		},
		{
			value: "field_settings",
			label: "Поля записи",
			icon: <Settings className="hidden sm:inline-block w-3.5 h-3.5 text-[var(--primary)]" />,
			testId: "tab-field-requirements",
		},
	];

	return (
		<header className="flex flex-wrap items-center justify-between gap-2">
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
				<div className="md:hidden w-full">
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
			)}
			{rightAction ? <div className="hidden md:flex items-center gap-2 shrink-0">{rightAction}</div> : null}
		</header>
	);
};
