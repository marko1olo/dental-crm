import React from "react";
import { Calendar, Search } from "lucide-react";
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
		<div className="mobile-messenger-header">
			<div className="mobile-messenger-header-top">
				<div className="mobile-messenger-title-group">
					<h1 className="mobile-messenger-title">Связь с пациентами</h1>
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
				value={activeSection}
				onChange={setActiveSection}
				ariaLabel="Разделы коммуникаций"
				className="w-full [&_[role=tablist]]:w-full [&_[role=tab]]:flex-1 [&_[role=tab]]:min-w-0 [&_[role=tab]]:px-1 [&_[role=tab]]:text-[11px] [&_[role=tab]]:gap-1"
				options={[
					{
						value: "dialogs",
						label: "Диалоги",
						shortLabel: "Чаты",
						...(dialogsCount > 0 ? { count: dialogsCount } : {}),
						testId: "tab-mobile-dialogs",
					},
					{
						value: "tasks",
						label: "Задачи",
						...(tasksCount > 0 ? { count: tasksCount } : {}),
						testId: "tab-mobile-tasks",
					},
					{
						value: "journal",
						label: "Журнал",
						...(eventsCount > 0 ? { count: eventsCount } : {}),
						testId: "tab-mobile-journal",
					},
					{
						value: "bots",
						label: "Боты",
						testId: "tab-mobile-bots",
					},
					{
						value: "autopilot",
						label: "Автопилот",
						shortLabel: "Авто",
						testId: "tab-mobile-autopilot",
					},
				]}
			/>
		</div>
	);
};
