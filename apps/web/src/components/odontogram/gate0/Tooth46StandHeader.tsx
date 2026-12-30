import React from "react";
import { DenteButton, DenteSegmented } from "../../ui";

export interface Tooth46StandHeaderProps {
	zoom: number;
	isDark: boolean;
	onZoomChange: (zoom: number) => void;
	onToggleTheme: () => void;
	standMode?: "single" | "arch32" | "mandible";
	onSelectStandMode?: (mode: "single" | "arch32" | "mandible") => void;
}

export const Tooth46StandHeader: React.FC<Tooth46StandHeaderProps> = ({
	zoom,
	isDark,
	onZoomChange,
	onToggleTheme,
	standMode = "single",
	onSelectStandMode,
}) => {
	return (
		<header className="w-full max-w-5xl flex flex-wrap items-center justify-between gap-2 sm:gap-3 pb-2 sm:pb-3 border-b border-current/10">
			<div className="min-w-0">
				<h1 className="text-base sm:text-lg font-bold tracking-tight flex items-center gap-2">
					<span>DENTE Gate 0 First Article</span>
					<span className="text-[11px] sm:text-xs px-2 py-0.5 rounded-full bg-[var(--teal-soft)] text-[var(--primary-text)] font-mono shrink-0">
						{standMode === "arch32" ? "Анатомическая формула 32" : "Зуб 46 (Моляр 1)"}
					</span>
				</h1>
				<p className="text-[11px] sm:text-xs opacity-70">
					{standMode === "arch32"
						? "Клиническая анатомическая одонтограмма Wheeler 2.5D"
						: "FDI 46 · 2.5D Wheeler · 6 материалов · Эндо · Патология"}
				</p>
			</div>

			{/* Mode Switcher */}
			{onSelectStandMode && (
				<DenteSegmented<"single" | "arch32" | "mandible">
					size="sm"
					value={standMode}
					onChange={onSelectStandMode}
					ariaLabel="Режим стенда"
					options={[
						{ value: "single", label: "Детальный зуб 4.6" },
						{ value: "arch32", label: "Формула 32" },
						{ value: "mandible", label: "Нижняя челюсть" },
					]}
				/>
			)}

			<div className="flex items-center gap-2">
				{standMode === "single" && (
					<div className="flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-xs font-semibold gap-0.5">
						{([1, 2, 4] as const).map((z) => (
							<DenteButton
								key={z}
								type="button"
								variant={zoom === z ? "primary" : "ghost"}
								size="sm"
								onClick={() => onZoomChange(z)}
							>
								{z}x
							</DenteButton>
						))}
					</div>
				)}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onToggleTheme}
					aria-label="Переключить тему оформления"
				>
					{isDark ? "Тёмная" : "Светлая"}
				</DenteButton>
			</div>
		</header>
	);
};
