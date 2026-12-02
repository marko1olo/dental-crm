import React from "react";
import { Bot, Calendar, Clock, FileText, MessageSquare, Search } from "lucide-react";
import { DenteButton, DenteSegmented } from "../../ui";
import type { ActiveSection } from "./types";

export interface MessengerHeaderBarProps {
	activeSection: ActiveSection;
	setActiveSection: (sec: ActiveSection) => void;
	dialogsCount: number;
	tasksCount: number;
	eventsCount: number;
	isSearchOpen: boolean;
	setIsSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
	onGoToSchedule?: (() => void) | undefined;
}

export const MessengerHeaderBar: React.FC<MessengerHeaderBarProps> = ({
	activeSection,
	setActiveSection,
	dialogsCount,
	tasksCount,
	eventsCount,
	isSearchOpen,
	setIsSearchOpen,
	onGoToSchedule,
}) => {
	return (
		<header className="mobile-messenger-header">
			<div className="mobile-messenger-header-top">
				<div className="mobile-messenger-title-group">
					<h1 className="mobile-messenger-title">Связь с пациентами</h1>
					<div
						className="mobile-messenger-telemetry-badge"
						title="Шлюзы WhatsApp / Telegram / SMS активны"
					>
						<span className="mobile-messenger-telemetry-dot" />
						<span>На связи</span>
					</div>
				</div>

				<div className="mobile-messenger-header-actions">
					{activeSection === "dialogs" && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							className="mobile-touch-btn"
							onClick={() => setIsSearchOpen((prev) => !prev)}
							aria-label="Поиск диалогов"
							title="Поиск"
							data-testid="btn-mobile-messenger-search-toggle"
						>
							<Search className="w-4 h-4 shrink-0" />
						</DenteButton>
					)}
					{onGoToSchedule && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							className="mobile-touch-btn"
							onClick={onGoToSchedule}
							aria-label="Перейти в расписание"
							title="Расписание"
							data-testid="btn-mobile-messenger-schedule"
						>
							<Calendar className="w-4 h-4 shrink-0 text-[var(--primary)]" />
						</DenteButton>
					)}
				</div>
			</div>

			{/* ─── Apple Segmented Bar ─── */}
			<DenteSegmented<ActiveSection>
				size="sm"
				fullWidth
				value={activeSection}
				onChange={setActiveSection}
				ariaLabel="Разделы коммуникаций"
				className="mobile-segmented-bar"
				options={[
					{
						value: "dialogs",
						label: "Диалоги",
						count: dialogsCount,
						icon: <MessageSquare className="w-4 h-4 shrink-0" />,
						testId: "tab-mobile-dialogs",
					},
					{
						value: "tasks",
						label: "Задачи",
						count: tasksCount,
						icon: <Clock className="w-4 h-4 shrink-0" />,
						testId: "tab-mobile-tasks",
					},
					{
						value: "journal",
						label: "Журнал",
						count: eventsCount,
						icon: <FileText className="w-4 h-4 shrink-0" />,
						testId: "tab-mobile-journal",
					},
					{
						value: "bots",
						label: "Боты",
						icon: <Bot className="w-4 h-4 shrink-0" />,
						testId: "tab-mobile-bots",
					},
				]}
			/>
		</header>
	);
};
