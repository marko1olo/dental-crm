import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Filter, Plus, RotateCcw, SlidersHorizontal, UserX } from "lucide-react";
import { DenteButton } from "../../ui";

export interface PatientsToolbarActionsProps {
	readonly onOpenRecallsHub: () => void;
	readonly onOpenTactileSearch: () => void;
	readonly showLostPatientsOnly: boolean;
	readonly onToggleLostPatients: () => void;
	readonly isLoadingLost: boolean;
	readonly onOpenCreatePatient: () => void;
}

export const PatientsToolbarActions: React.FC<PatientsToolbarActionsProps> = ({
	onOpenRecallsHub,
	onOpenTactileSearch,
	showLostPatientsOnly,
	onToggleLostPatients,
	isLoadingLost,
	onOpenCreatePatient,
}) => {
	const [isFiltersOpen, setIsFiltersOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		if (!isFiltersOpen) return;
		const handlePointerDown = (event: MouseEvent) => {
			if (menuRef.current && event.target instanceof Node && !menuRef.current.contains(event.target)) {
				setIsFiltersOpen(false);
			}
		};
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setIsFiltersOpen(false);
			}
		};
		document.addEventListener("mousedown", handlePointerDown);
		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("mousedown", handlePointerDown);
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [isFiltersOpen]);

	return (
		<div className="patients-header-actions shrink-0 flex items-center gap-1.5">
			<DenteButton
				type="button"
				variant="secondary"
				className="shrink-0 min-w-0 text-xs sm:text-[13px] px-3 gap-1.5"
				onClick={onOpenTactileSearch}
				title="Поиск исследований по аппаратам и датам"
				data-testid="btn-patients-tactile-search"
				leftIcon={<Filter size={14} aria-hidden="true" className="shrink-0 text-[var(--ink-muted)]" />}
			>
				<span className="whitespace-nowrap">Снимки</span>
			</DenteButton>

			<div ref={menuRef} className="relative shrink-0">
				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => setIsFiltersOpen((prev) => !prev)}
					aria-expanded={isFiltersOpen}
					aria-haspopup="menu"
					data-testid="patients-extra-filters-btn"
					className={`shrink-0 min-w-0 text-xs sm:text-[13px] px-3 gap-1.5 ${
						showLostPatientsOnly
							? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold"
							: ""
					}`}
					leftIcon={<SlidersHorizontal size={14} aria-hidden="true" className="shrink-0" />}
					rightIcon={<ChevronDown size={14} aria-hidden="true" className="shrink-0 text-[var(--muted)]" />}
				>
					<span className="whitespace-nowrap">
						{showLostPatientsOnly ? "Фильтры (1)" : "Фильтры"}
					</span>
				</DenteButton>

				{isFiltersOpen && (
					<div
						role="menu"
						aria-label="Дополнительные фильтры картотеки"
						className="absolute right-0 top-full mt-1.5 z-40 w-60 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-lg p-1.5 flex flex-col gap-1"
					>
						<DenteButton
							type="button"
							variant="ghost"
							role="menuitem"
							data-testid="btn-recalls-hub"
							data-legacy-testid="btn-patients-recalls-hub"
							onClick={() => {
								setIsFiltersOpen(false);
								onOpenRecallsHub();
							}}
							className="w-full justify-start px-2.5 text-xs font-medium gap-2 text-left"
							leftIcon={<RotateCcw size={14} aria-hidden="true" className="shrink-0 text-[var(--muted)]" />}
						>
							<span>Профосмотры и контроль</span>
						</DenteButton>

						<DenteButton
							type="button"
							variant="ghost"
							role="menuitemcheckbox"
							aria-checked={showLostPatientsOnly}
							onClick={() => {
								setIsFiltersOpen(false);
								onToggleLostPatients();
							}}
							className={`w-full px-2.5 text-xs font-medium justify-between gap-2 text-left ${
								showLostPatientsOnly
									? "bg-[var(--primary-soft)] text-[var(--primary)] font-semibold"
									: ""
							}`}
							rightIcon={showLostPatientsOnly ? <Check size={14} aria-hidden="true" className="shrink-0" /> : undefined}
						>
							<span className="flex items-center gap-2 min-w-0">
								<UserX size={14} aria-hidden="true" className="shrink-0" />
								<span>{isLoadingLost ? "Загружаем список" : "Потерянные пациенты"}</span>
							</span>
						</DenteButton>
					</div>
				)}
			</div>

			{/* Ровно 1 залитая основная кнопка акцента --primary (#0d9488) с белым текстом */}
			<DenteButton
				type="button"
				variant="primary"
				className="patients-new-patient-btn shrink-0 min-w-0 h-9 px-3.5 rounded-lg text-sm font-medium gap-2 whitespace-nowrap"
				onClick={onOpenCreatePatient}
				title="Зарегистрировать нового пациента"
				data-testid="open-create-patient-modal-btn"
				leftIcon={<Plus size={16} aria-hidden="true" className="shrink-0" />}
			>
				<span className="whitespace-nowrap">Новый пациент</span>
			</DenteButton>
		</div>
	);
};
