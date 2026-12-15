import React from "react";
import { Barcode, Cpu, Mic, Printer, Scan, Tag } from "lucide-react";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { DenteButton, DenteSelect } from "../../ui";

export type HardwareDomainTab = "workstation" | "imaging" | "kkt" | "scanners" | "labels" | "audio";

interface Props {
	activeDomain: HardwareDomainTab;
	onSelectDomain: (domain: HardwareDomainTab) => void;
	hideWorkstationTab?: boolean | undefined;
}

export const HardwareDomainTabs: React.FC<Props> = ({
	activeDomain,
	onSelectDomain,
	hideWorkstationTab = false,
}) => {
	const isMobile = useIsMobile(768);
	const allOptions = [
		{
			value: "workstation" as const,
			label: "Рабочее место",
			shortLabel: "Станция",
			icon: <Cpu className="w-4 h-4 shrink-0" aria-hidden="true" />,
			testId: "domain-tab-workstation",
		},
		{
			value: "imaging" as const,
			label: "Рентген и снимки",
			shortLabel: "Рентген",
			icon: <Scan className="w-4 h-4 shrink-0" aria-hidden="true" />,
			testId: "domain-tab-imaging",
		},
		{
			value: "kkt" as const,
			label: "Касса и чеки",
			shortLabel: "Касса",
			icon: <Printer className="w-4 h-4 shrink-0" aria-hidden="true" />,
			testId: "domain-tab-kkt",
		},
		{
			value: "scanners" as const,
			label: "Сканеры",
			shortLabel: "Сканеры",
			icon: <Barcode className="w-4 h-4 shrink-0" aria-hidden="true" />,
			testId: "domain-tab-scanners",
		},
		{
			value: "labels" as const,
			label: "Этикетки",
			shortLabel: "Этикетки",
			icon: <Tag className="w-4 h-4 shrink-0" aria-hidden="true" />,
			testId: "domain-tab-labels",
		},
		{
			value: "audio" as const,
			label: "Микрофоны",
			shortLabel: "Звук",
			icon: <Mic className="w-4 h-4 shrink-0" aria-hidden="true" />,
			testId: "domain-tab-audio",
		},
	];
	const options = hideWorkstationTab
		? allOptions.filter((opt) => opt.value !== "workstation")
		: allOptions;

	if (isMobile) {
		return (
			<div className="hw-domain-tabs-wrap w-full max-w-full pb-1">
				<DenteSelect
					ariaLabel="Раздел аппаратного обеспечения"
					value={activeDomain}
					onChange={(val) => {
						if (
							val === "workstation" ||
							val === "imaging" ||
							val === "kkt" ||
							val === "scanners" ||
							val === "labels" ||
							val === "audio"
						) {
							onSelectDomain(val);
						}
					}}
					options={options.map((o) => ({ value: o.value, label: o.label }))}
				/>
			</div>
		);
	}

	return (
		<div
			className="hw-domain-tabs-wrap flex flex-wrap items-center gap-1.5 w-full max-w-full"
			role="group"
			aria-label="Разделы аппаратного обеспечения"
		>
			{options.map((opt) => {
				const isSelected = activeDomain === opt.value;
				return (
					<DenteButton
						key={opt.value}
						type="button"
						variant={isSelected ? "secondary" : "ghost"}
						size="sm"
						aria-pressed={isSelected}
						onClick={() => onSelectDomain(opt.value)}
						data-testid={opt.testId}
						leftIcon={opt.icon}
						className={
							isSelected
								? "border-[var(--primary)] bg-[var(--paper-soft)] font-semibold text-[var(--ink)]"
								: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
						}
					>
						{opt.label}
					</DenteButton>
				);
			})}
		</div>
	);
};
