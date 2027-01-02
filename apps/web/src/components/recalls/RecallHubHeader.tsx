import type React from "react";
import { ShieldCheck, X } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteSegmented } from "../ui/DenteSegmented";

export type RecallHubActiveTab = "task_calls" | "registry";

export interface RecallHubTabSwitcherProps {
	readonly activeTab: RecallHubActiveTab;
	readonly onTabChange: (tab: RecallHubActiveTab) => void;
}

export const RecallHubTabSwitcher: React.FC<RecallHubTabSwitcherProps> = ({
	activeTab,
	onTabChange,
}) => (
	<DenteSegmented
		ariaLabel="Разделы профосмотров"
		size="sm"
		mobileLayout="grid2"
		className="md:w-fit shrink-0 ring-1 ring-inset ring-[var(--line-strong)]/80"
		value={activeTab}
		onChange={onTabChange}
		options={[
			{
				value: "task_calls",
				label: "Обзвон",
				title: "Задачи сервисных звонков администратора",
				testId: "tab-task-calls",
			},
			{
				value: "registry",
				label: "Плановые осмотры",
				title: "Реестр плановых профилактических осмотров",
				testId: "tab-registry",
			},
		]}
	/>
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
							Профосмотры и гигиена
						</h2>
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
