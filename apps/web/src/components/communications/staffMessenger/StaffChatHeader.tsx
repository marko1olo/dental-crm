import { ArrowLeft } from "lucide-react";
import type React from "react";
import { DenteButton, DenteSelect } from "../../ui";
import type { StaffChatHeaderProps } from "./types";

export const StaffChatHeader: React.FC<StaffChatHeaderProps> = ({
	activeChannel,
	selectedLocation,
	locations,
	onBackToChannels,
	onLocationChange,
}) => {
	return (
		<div className="p-3 sm:p-4 border-b border-[var(--line)] flex items-center justify-between gap-2 bg-[var(--paper-soft)]/50">
			<div className="flex items-center gap-2 min-w-0 flex-1">
				{/* Кнопка «Назад к каналам» для смартфонов */}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onBackToChannels}
					className="md:hidden !px-2 shrink-0"
					title="Назад к каналам"
					aria-label="Назад к каналам"
					leftIcon={<ArrowLeft className="w-4 h-4 shrink-0 text-current" />}
				/>

				<div className="min-w-0 flex-1">
					<div className="flex items-center gap-2">
						<h3 className="text-sm sm:text-base font-bold text-[var(--ink)] flex items-center gap-1 truncate">
							{activeChannel?.type === "channel" ? "#" : "@"}
							{activeChannel?.name || "Выберите канал"}
						</h3>
						{activeChannel?.isDefault && (
							<span className="hidden sm:inline-block text-[10px] px-2 py-0.5 rounded-md bg-[var(--teal-surface)] border border-[var(--line)] text-[var(--teal-text)] font-semibold shrink-0">
								Клинический канал
							</span>
						)}
					</div>
					{activeChannel?.description && (
						<p className="text-[11px] sm:text-xs text-[var(--muted)] truncate">
							{activeChannel.description}
						</p>
					)}
				</div>
			</div>

			{/* Селектор рабочего места врача */}
			<div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
				<span className="text-[11px] text-[var(--ink-muted)] font-medium hidden sm:inline shrink-0">
					Мой кабинет:
				</span>
				<div className="min-w-[125px] max-w-[180px]">
					<DenteSelect
						value={selectedLocation}
						onChange={onLocationChange}
						options={locations.map((loc) => ({
							value: loc.name,
							label: loc.name,
						}))}
						ariaLabel="Выберите рабочее место для подстановки в вызов интеркома"
						testId="chairside-location-selector"
					/>
				</div>
			</div>
		</div>
	);
};
