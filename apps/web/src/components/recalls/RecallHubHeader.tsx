import type React from "react";
import { BarChart3, Lightbulb, Phone, PhoneCall, ShieldCheck, Users, X } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";

export type RecallHubActiveTab = "task_calls" | "registry";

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
							<Phone
								size={14}
								style={{ display: "inline", verticalAlign: "middle", marginRight: "4px" }}
								aria-hidden="true"
							/>
							<Lightbulb
								size={14}
								style={{ display: "inline", verticalAlign: "middle", marginRight: "4px" }}
								aria-hidden="true"
							/>
							Плановые осмотры, профессиональная гигиена и контроль лечения
						</p>
					</div>
				</div>

				{onClose ? (
					<DenteButton
						variant="ghost"
						size="md"
						className="recall-close-btn recall-close-btn--mobile p-0"
						onClick={onClose}
						aria-label="Закрыть модальное окно"
						leftIcon={<X size={20} className="shrink-0 text-current" />}
					/>
				) : null}
			</div>

			<div className="recall-header-controls">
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
						title="Очередь задач сервисных звонков куратора и администратора"
					>
						<span className="recall-tab-label-full">1. Очередь на сегодня (Задачи звонков)</span>
						<span className="recall-tab-label-short">Очередь звонков</span>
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
						<span className="recall-tab-label-full">2. Реестр плановых визитов (Список на обзвон)</span>
						<span className="recall-tab-label-short">Реестр обзвона</span>
					</DenteButton>
				</div>

				{onClose ? (
					<DenteButton
						variant="ghost"
						size="md"
						className="recall-close-btn recall-close-btn--desktop p-0"
						onClick={onClose}
						aria-label="Закрыть модальное окно"
						leftIcon={<X size={20} className="shrink-0 text-current" />}
					/>
				) : null}
			</div>
		</header>
	);
};
