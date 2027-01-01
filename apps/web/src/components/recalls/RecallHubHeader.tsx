import type React from "react";
import { PhoneCall, ShieldCheck, Users, X } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";

export type RecallHubActiveTab = "task_calls" | "registry";

export interface RecallHubTabSwitcherProps {
	readonly activeTab: RecallHubActiveTab;
	readonly onTabChange: (tab: RecallHubActiveTab) => void;
}

export const RecallHubTabSwitcher: React.FC<RecallHubTabSwitcherProps> = ({
	activeTab,
	onTabChange,
}) => (
	<div className="recall-view-mode-tabs dente-segmented-bar" role="tablist">
		<DenteButton
			variant="ghost"
			size="sm"
			role="tab"
			data-testid="tab-task-calls"
			aria-selected={activeTab === "task_calls"}
			leftIcon={<PhoneCall size={16} />}
			className={`recall-tab-btn ${activeTab === "task_calls" ? "active" : ""}`}
			onClick={() => onTabChange("task_calls")}
			title="Очередь сервисных звонков администратора"
		>
			<span className="recall-tab-label-full">Очередь звонков</span>
			<span className="recall-tab-label-short">Звонки</span>
		</DenteButton>

		<DenteButton
			variant="ghost"
			size="sm"
			role="tab"
			data-testid="tab-registry"
			aria-selected={activeTab === "registry"}
			leftIcon={<Users size={16} />}
			className={`recall-tab-btn ${activeTab === "registry" ? "active" : ""}`}
			onClick={() => onTabChange("registry")}
			title="Реестр планового наблюдения и профилактических осмотров"
		>
			<span className="recall-tab-label-full">Реестр обзвона</span>
			<span className="recall-tab-label-short">Реестр</span>
		</DenteButton>
	</div>
);

export interface RecallHubHeaderProps {
	readonly activeTab: RecallHubActiveTab;
	readonly onTabChange: (tab: RecallHubActiveTab) => void;
	readonly onClose?: (() => void) | undefined;
}

export const RecallHubHeader: React.FC<RecallHubHeaderProps> = ({
	activeTab,
	onTabChange,
	onClose,
}) => {
	return (
		<header className="recall-header">
			<div className="recall-header-title-wrap">
				<div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
					<div className="recall-header-icon" aria-hidden="true">
						<ShieldCheck size={22} />
					</div>
					<div>
						<h2 id="recalls-hub-title" className="recall-header-title">
							Плановые профосмотры и профгигиена
						</h2>
						<p className="recall-header-subtitle">
							Плановые осмотры, профессиональная гигиена и контроль лечения
						</p>
					</div>
				</div>
			</div>

			<div className="recall-header-controls">
				<RecallHubTabSwitcher activeTab={activeTab} onTabChange={onTabChange} />
				{onClose ? (
					<DenteButton
						variant="ghost"
						size="md"
						className="recall-close-btn p-0"
						onClick={onClose}
						aria-label="Закрыть окно профосмотров"
						leftIcon={<X size={20} className="shrink-0 text-current" />}
					/>
				) : null}
			</div>
		</header>
	);
};
