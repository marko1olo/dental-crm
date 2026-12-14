import React from "react";
import { FileText, Globe, Database, Activity, Camera } from "lucide-react";
import type { TabKind } from "./diagnosticDrawerTypes";
import { DenteSegmented } from "../../ui";

interface DiagnosticDrawerTabsProps {
	activeTab: TabKind;
	setActiveTab: (tab: TabKind) => void;
	logsCount: number;
	networkLogsCount: number;
	pendingMutationCount: number;
}

export const DiagnosticDrawerTabs: React.FC<DiagnosticDrawerTabsProps> = ({
	activeTab,
	setActiveTab,
}) => {
	return (
		<div className="dente-diagnostic-tabs">
			<DenteSegmented
				ariaLabel="Разделы диагностики"
				size="sm"
				fullWidth
				value={activeTab}
				onChange={setActiveTab}
				options={[
					{ value: "logs", label: "Журнал", icon: <FileText size={14} /> },
					{ value: "network", label: "Сеть", icon: <Globe size={14} /> },
					{ value: "offline", label: "Офлайн", icon: <Database size={14} /> },
					{ value: "system", label: "Система", icon: <Activity size={14} /> },
					{ value: "imaging", label: "Снимки", icon: <Camera size={14} />, testId: "tab-diagnostic-imaging" },
				]}
			/>
		</div>
	);
};
