import React from "react";
import { Barcode, Cpu, Mic, Printer, Scan, Tag } from "lucide-react";
import { DenteSegmented } from "../../ui";

export type HardwareDomainTab = "workstation" | "imaging" | "kkt" | "scanners" | "labels" | "audio";

interface Props {
	activeDomain: HardwareDomainTab;
	onSelectDomain: (domain: HardwareDomainTab) => void;
}

export const HardwareDomainTabs: React.FC<Props> = ({ activeDomain, onSelectDomain }) => {
	return (
		<div className="hw-domain-tabs-wrap w-full max-w-full pb-1">
			<DenteSegmented<HardwareDomainTab>
				value={activeDomain}
				onChange={onSelectDomain}
				size="sm"
				mobileLayout="grid2"
				ariaLabel="Разделы аппаратного обеспечения"
				options={[
					{
						value: "workstation",
						label: "Рабочее место",
						shortLabel: "Станция",
						icon: <Cpu className="w-4 h-4 shrink-0" aria-hidden="true" />,
						testId: "domain-tab-workstation",
					},
					{
						value: "imaging",
						label: "Рентген и снимки",
						shortLabel: "Рентген",
						icon: <Scan className="w-4 h-4 shrink-0" aria-hidden="true" />,
						testId: "domain-tab-imaging",
					},
					{
						value: "kkt",
						label: "Касса и чеки",
						shortLabel: "Касса",
						icon: <Printer className="w-4 h-4 shrink-0" aria-hidden="true" />,
						testId: "domain-tab-kkt",
					},
					{
						value: "scanners",
						label: "Сканеры",
						shortLabel: "Сканеры",
						icon: <Barcode className="w-4 h-4 shrink-0" aria-hidden="true" />,
						testId: "domain-tab-scanners",
					},
					{
						value: "labels",
						label: "Этикетки",
						shortLabel: "Этикетки",
						icon: <Tag className="w-4 h-4 shrink-0" aria-hidden="true" />,
						testId: "domain-tab-labels",
					},
					{
						value: "audio",
						label: "Микрофоны",
						shortLabel: "Звук",
						icon: <Mic className="w-4 h-4 shrink-0" aria-hidden="true" />,
						testId: "domain-tab-audio",
					},
				]}
			/>
		</div>
	);
};
