import React from "react";
import { Barcode, Mic, Printer, Scan, Tag } from "lucide-react";
import { DenteButton } from "../../ui";

export type HardwareDomainTab = "imaging" | "kkt" | "scanners" | "labels" | "audio";

interface Props {
	activeDomain: HardwareDomainTab;
	onSelectDomain: (domain: HardwareDomainTab) => void;
}

export const HardwareDomainTabs: React.FC<Props> = ({ activeDomain, onSelectDomain }) => {
	const tabs: Array<{ id: HardwareDomainTab; label: string; icon: React.ReactNode; testId: string }> = [
		{ id: "imaging", label: "Рентген и визиографы", icon: <Scan size={14} className="shrink-0" />, testId: "domain-tab-imaging" },
		{ id: "kkt", label: "Касса и чеки", icon: <Printer size={14} className="shrink-0" />, testId: "domain-tab-kkt" },
		{ id: "scanners", label: "Сканеры маркировки", icon: <Barcode size={14} className="shrink-0" />, testId: "domain-tab-scanners" },
		{ id: "labels", label: "Принтеры этикеток", icon: <Tag size={14} className="shrink-0" />, testId: "domain-tab-labels" },
		{ id: "audio", label: "Микрофоны (DSP)", icon: <Mic size={14} className="shrink-0" />, testId: "domain-tab-audio" },
	];

	return (
		<div
			className="hw-studio-domain-tabs"
			role="tablist"
			aria-label="Разделы аппаратного обеспечения"
		>
			{tabs.map((tab) => (
				<DenteButton
					key={tab.id}
					type="button"
					variant={activeDomain === tab.id ? "primary" : "secondary"}
					size="sm"
					leftIcon={tab.icon}
					role="tab"
					aria-selected={activeDomain === tab.id}
					className={`hw-studio-category-tab ${activeDomain === tab.id ? "active" : ""}`}
					onClick={() => onSelectDomain(tab.id)}
					data-testid={tab.testId}
				>
					<span>{tab.label}</span>
				</DenteButton>
			))}
		</div>
	);
};
