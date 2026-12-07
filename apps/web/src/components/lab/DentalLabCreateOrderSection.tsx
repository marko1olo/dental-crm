/**
 * apps/web/src/components/lab/DentalLabCreateOrderSection.tsx
 *
 * DENTE Dental CRM — Компактный экспресс-наряд у кресла с закреплённой кнопкой создания.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Printer, Truck } from "lucide-react";
import { DenteButton } from "../ui/index.js";
import {
	CANONICAL_LAB_MATERIALS,
	LOWER_JAW_TEETH,
	UPPER_JAW_TEETH,
	VITA_SHADES_SSOT,
	formatKopecksToRubles,
	formatRuDate,
} from "./dentalLabCatalogData.js";
import { VitaShadePicker } from "./VitaShadePicker";

const QUICK_SHADE_CODES = ["A1", "A2", "A3", "B1", "BL2"] as const;

export interface DentalLabCreateOrderSectionProps {
	readonly activeMainTab: string;
	readonly patientInput: string;
	readonly setPatientInput: (v: string) => void;
	readonly availablePatients: readonly { id: string; fullName: string }[];
	readonly selectedTeeth: readonly number[];
	readonly setSelectedTeeth: React.Dispatch<React.SetStateAction<number[]>>;
	readonly toggleTooth: (tooth: number) => void;
	readonly selectedMaterialId: string;
	readonly setSelectedMaterialId: (id: string) => void;
	readonly selectedShade: string;
	readonly setSelectedShade: (shade: string) => void;
	readonly selectedLab: string;
	readonly setSelectedLab: (lab: string) => void;
	readonly allLaboratories: readonly string[];
	readonly customLabs: readonly string[];
	readonly setCustomLabs: React.Dispatch<React.SetStateAction<string[]>>;
	readonly effectiveDueDate: string;
	readonly setCustomDueDate: (date: string) => void;
	readonly isUrgent: boolean;
	readonly setIsUrgent: (urgent: boolean) => void;
	readonly isWarrantyRework?: boolean | undefined;
	readonly setIsWarrantyRework?: ((warranty: boolean) => void) | undefined;
	readonly onOpen3DScan?: (() => void) | undefined;
	readonly notes: string;
	readonly setNotes: (notes: string) => void;
	readonly teethCount: number;
	readonly totalLabCostKopecks: number;
	readonly totalPatientPriceKopecks: number;
	readonly netClinicRevenueKopecks: number;
	readonly handleCreateOrder: () => void;
	readonly handlePrintA5Blank: () => void;
	readonly handleCourierBlank: () => void;
}

export const DentalLabCreateOrderSection: React.FC<DentalLabCreateOrderSectionProps> = ({
	activeMainTab,
	patientInput,
	setPatientInput,
	availablePatients,
	selectedTeeth,
	setSelectedTeeth,
	toggleTooth,
	selectedMaterialId,
	setSelectedMaterialId,
	selectedShade,
	setSelectedShade,
	selectedLab,
	setSelectedLab,
	allLaboratories,
	customLabs,
	setCustomLabs,
	effectiveDueDate,
	setCustomDueDate,
	isUrgent,
	setIsUrgent,
	isWarrantyRework = false,
	setIsWarrantyRework,
	onOpen3DScan,
	notes,
	setNotes,
	teethCount,
	totalLabCostKopecks,
	totalPatientPriceKopecks,
	netClinicRevenueKopecks,
	handleCreateOrder,
	handlePrintA5Blank,
	handleCourierBlank,
}) => {
	const [customLabInput, setCustomLabInput] = useState("");
	const [isAddingCustomLab, setIsAddingCustomLab] = useState(false);
	const [showTeethGrid, setShowTeethGrid] = useState(false);
	const [showFullPalette, setShowFullPalette] = useState(false);
	const [showExtras, setShowExtras] = useState(false);
	const extendedPaletteRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		if (!showFullPalette) return;
		const el = extendedPaletteRef.current;
		if (el && typeof el.scrollIntoView === "function") {
			el.scrollIntoView({ behavior: "smooth", block: "start" });
		}
	}, [showFullPalette]);

	const quickShades = useMemo(() => {
		const baseList = QUICK_SHADE_CODES.map(
			(code) => VITA_SHADES_SSOT.find((v) => v.code === code),
		).filter((item): item is (typeof VITA_SHADES_SSOT)[number] => Boolean(item));
		const hasSelectedInQuick = baseList.some((s) => s.code === selectedShade);
		if (!hasSelectedInQuick && selectedShade) {
			const customSelected = VITA_SHADES_SSOT.find((v) => v.code === selectedShade);
			if (customSelected) {
				return [...baseList, customSelected];
			}
		}
		return baseList;
	}, [selectedShade]);

	const teethSummary = selectedTeeth.length > 0 ? selectedTeeth.join(", ") : "16";
	const extrasSummaryParts = [
		formatRuDate(effectiveDueDate),
		isUrgent ? "Срочно" : null,
		isWarrantyRework ? "Гарантия" : null,
		formatKopecksToRubles(totalLabCostKopecks),
	].filter(Boolean);

	return (
		<aside
			className={`dental-lab-left-column ${activeMainTab === "new_order" ? "mobile-visible" : "mobile-hidden"}`}
			data-testid="lab-order-create-panel"
		>
			<div className="flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-10 space-y-3">
				<div className="flex items-center justify-between">
					<h3 className="text-xs font-semibold text-[var(--ink-muted)]">
						Экспресс-наряд у кресла
					</h3>
				</div>

				{/* Пациент */}
				<div className="space-y-1">
					<label htmlFor="lab-patient-input" className="text-xs font-semibold text-[var(--ink)] block">
						Пациент
					</label>
					<input
						id="lab-patient-input"
						data-testid="lab-patient-input"
						list="lab-patients-datalist"
						value={patientInput}
						onChange={(e) => setPatientInput(e.target.value)}
						placeholder="ФИО пациента..."
						className="w-full h-9 text-sm px-3 rounded-lg border border-[var(--line)] bg-[var(--paper-strong)] text-[var(--ink)]"
					/>
					<datalist id="lab-patients-datalist">
						{availablePatients.map((p) => (
							<option key={p.id} value={p.fullName} />
						))}
					</datalist>
				</div>

				{/* Компактный выбор зубов (сетка 11–48 раскрывается только при клике "Изменить") */}
				<div className="space-y-2">
					<div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--paper-strong)]">
						<span className="text-xs font-medium text-[var(--ink)]" data-testid="lab-teeth-summary-chip">
							Зубы:{" "}
							<strong className="font-semibold text-[var(--primary)]">{teethSummary}</strong>
						</span>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							data-testid="toggle-teeth-grid-btn"
							onClick={() => setShowTeethGrid((prev) => !prev)}
							className="h-7 max-md:min-h-[44px] px-2 text-xs text-[var(--primary)]"
							rightIcon={
								showTeethGrid ? (
									<ChevronUp className="w-3.5 h-3.5" />
								) : (
									<ChevronDown className="w-3.5 h-3.5" />
								)
							}
						>
							Изменить
						</DenteButton>
					</div>

					{showTeethGrid && (
						<div
							className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5"
							data-testid="lab-teeth-grid-expanded"
						>
							<div className="flex items-center justify-between">
								<span className="text-xs font-medium text-[var(--ink-muted)]">Верхняя челюсть</span>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setSelectedTeeth([16])}
									className="h-6 px-1.5 text-xs text-[var(--primary)]"
								>
									Сбросить
								</DenteButton>
							</div>
							<div className="dental-lab-teeth-grid">
								{UPPER_JAW_TEETH.map((tooth) => (
									<DenteButton
										key={tooth}
										type="button"
										variant="ghost"
										size="sm"
										data-testid={`tooth-chip-${tooth}`}
										onClick={() => toggleTooth(tooth)}
										className={`dental-lab-tooth-chip ${selectedTeeth.includes(tooth) ? "selected" : ""}`}
									>
										{tooth}
									</DenteButton>
								))}
							</div>
							<div className="text-xs font-medium text-[var(--ink-muted)] pt-0.5">Нижняя челюсть</div>
							<div className="dental-lab-teeth-grid">
								{LOWER_JAW_TEETH.map((tooth) => (
									<DenteButton
										key={tooth}
										type="button"
										variant="ghost"
										size="sm"
										data-testid={`tooth-chip-${tooth}`}
										onClick={() => toggleTooth(tooth)}
										className={`dental-lab-tooth-chip ${selectedTeeth.includes(tooth) ? "selected" : ""}`}
									>
										{tooth}
									</DenteButton>
								))}
							</div>
						</div>
					)}
				</div>

				{/* Быстрые пресеты ортопедии */}
				<div className="space-y-1.5">
					<div className="text-xs font-medium text-[var(--ink-muted)]">
						Быстрые шаблоны ортопедии:
					</div>
					<div className="flex flex-wrap gap-1.5">
						{[
							{ id: "zirconia_crown_express", label: "Цирконий ZrO2", mat: "zirconia_multilayer", shade: "A2" },
							{ id: "emax_crown_express", label: "E.max Press", mat: "emax_press", shade: "A2" },
							{ id: "pfm_duceram_express", label: "Металлокерамика", mat: "metal_ceramic_cocr", shade: "A3" },
							{ id: "pmma_temporary_express", label: "PMMA временная", mat: "pmma_temp", shade: "A2" },
						].map((p) => (
							<DenteButton
								key={p.id}
								type="button"
								variant="secondary"
								size="sm"
								data-testid={`lab-preset-btn-${p.id}`}
								onClick={() => {
									setSelectedMaterialId(p.mat);
									setSelectedShade(p.shade);
								}}
								className={`dente-btn-pill rounded-full h-8 max-md:min-h-[44px] px-2.5 text-xs font-medium ${
									selectedMaterialId === p.mat
										? "is-active bg-[var(--primary)]/10 text-[var(--primary)] border-[var(--primary)]"
										: ""
								}`}
							>
								{p.label}
							</DenteButton>
						))}
					</div>
				</div>

				{/* Конструкция */}
				<div className="space-y-1">
					<label htmlFor="lab-material-select" className="text-xs font-semibold text-[var(--ink)] block">
						Вид конструкции
					</label>
					<select
						id="lab-material-select"
						data-testid="lab-material-select"
						value={selectedMaterialId}
						onChange={(e) => setSelectedMaterialId(e.target.value)}
						className="w-full h-9 text-xs font-medium px-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-strong)] text-[var(--ink)]"
					>
						{CANONICAL_LAB_MATERIALS.map((mat) => (
							<option key={mat.id} value={mat.id} data-testid={`quick-construction-${mat.id}`}>
								{mat.titleRu.split(" (")[0]} ({mat.defaultDurationDays} раб. дн.)
							</option>
						))}
					</select>
				</div>

				{/* Оттенок VITA: 5 ходовых оттенков в 1 строку + раскрытие только VitaShadePicker */}
				<div className="space-y-1.5">
					<div className="flex items-center justify-between gap-2">
						<span className="text-xs font-semibold text-[var(--ink)]">
							Оттенок: <strong className="text-[var(--primary)]">{selectedShade}</strong>
						</span>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							data-testid="toggle-full-shade-palette-btn"
							onClick={() => setShowFullPalette((prev) => !prev)}
							className="h-7 max-md:min-h-[44px] px-2 text-xs text-[var(--primary)]"
							rightIcon={
								showFullPalette ? (
									<ChevronUp className="w-3.5 h-3.5" />
								) : (
									<ChevronDown className="w-3.5 h-3.5" />
								)
							}
						>
							{showFullPalette ? "Свернуть оттенки" : "По зонам / другие оттенки"}
						</DenteButton>
					</div>

					{showFullPalette ? (
						<div ref={extendedPaletteRef} data-testid="extended-shade-picker-wrapper" className="pb-2">
							<VitaShadePicker
								selectedShade={selectedShade}
								onSelectShade={(s) => setSelectedShade(s)}
								showZones={true}
							/>
						</div>
					) : (
						<div className="flex flex-wrap gap-1.5" data-testid="quick-shades-row">
							{quickShades.map((v) => {
								const isSelected = selectedShade === v.code;
								return (
									<DenteButton
										key={v.code}
										type="button"
										variant="secondary"
										size="sm"
										data-testid={`shade-chip-${v.code}`}
										onClick={() => setSelectedShade(v.code)}
										title={v.label}
										className={`h-8 max-md:min-h-[44px] px-2.5 gap-1.5 ${
											isSelected
												? "border-[var(--primary)] ring-1 ring-[var(--primary)]/30 font-semibold text-[var(--primary)]"
												: "bg-[var(--paper-strong)]"
										}`}
										leftIcon={
											<span
												className="inline-block w-3 h-3 rounded-full border border-[var(--line-strong)] shrink-0"
												style={{ backgroundColor: v.approxHex }}
											/>
										}
									>
										{v.code}
									</DenteButton>
								);
							})}
						</div>
					)}
				</div>

				{/* Лаборатория и техник */}
				<div className="space-y-1">
					<div className="flex items-center justify-between">
						<label htmlFor="lab-partner-select" className="text-xs font-semibold text-[var(--ink)] block">
							Лаборатория
						</label>
						{!isAddingCustomLab && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setIsAddingCustomLab(true)}
								className="h-6 px-1.5 text-xs text-[var(--primary)]"
							>
								+ Своя
							</DenteButton>
						)}
					</div>
					{isAddingCustomLab ? (
						<div className="flex gap-1.5 items-center">
							<input
								type="text"
								data-testid="lab-custom-name-input"
								value={customLabInput}
								onChange={(e) => setCustomLabInput(e.target.value)}
								placeholder="Название лаборатории или техника..."
								className="flex-1 h-9 text-xs font-medium px-2.5 rounded-lg border border-[var(--primary)] bg-[var(--paper-strong)] text-[var(--ink)]"
							/>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => {
									const trimmed = customLabInput.trim();
									if (trimmed) {
										if (!customLabs.includes(trimmed)) {
											setCustomLabs([...customLabs, trimmed]);
										}
										setSelectedLab(trimmed);
										setCustomLabInput("");
										setIsAddingCustomLab(false);
									}
								}}
							>
								ОК
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setIsAddingCustomLab(false)}
							>
								Отмена
							</DenteButton>
						</div>
					) : (
						<select
							id="lab-partner-select"
							data-testid="lab-partner-select"
							value={selectedLab}
							onChange={(e) => {
								if (e.target.value === "__custom__") {
									setIsAddingCustomLab(true);
								} else {
									setSelectedLab(e.target.value);
								}
							}}
							className="w-full h-9 text-xs font-medium px-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-strong)] text-[var(--ink)]"
						>
							{allLaboratories.map((lab) => (
								<option key={lab} value={lab}>
									{lab}
								</option>
							))}
							<option value="__custom__">+ Добавить свою лабораторию...</option>
						</select>
					)}
				</div>

				{/* Спойлер дополнительных параметров (свёрнут по умолчанию для работы без прокрутки) */}
				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-strong)] overflow-hidden">
					<button
						type="button"
						data-testid="toggle-lab-order-extras-btn"
						onClick={() => setShowExtras((prev) => !prev)}
						className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[var(--paper-soft)] transition-colors"
					>
						<div className="min-w-0">
							<div className="text-xs font-semibold text-[var(--ink)]">
								Дополнительно (срок, скан, заметка)
							</div>
							<div className="text-xs text-[var(--ink-muted)] truncate">
								{extrasSummaryParts.join(" · ")}
							</div>
						</div>
						{showExtras ? (
							<ChevronUp className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
						) : (
							<ChevronDown className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
						)}
					</button>

					{showExtras && (
						<div
							className="p-3 pt-2 border-t border-[var(--line)] space-y-2.5"
							data-testid="lab-order-extras-content"
						>
							<div className="grid grid-cols-2 gap-2 items-end">
								<div>
									<label htmlFor="lab-due-date-input" className="text-xs font-medium text-[var(--ink-muted)] block mb-1">
										Срок сдачи
									</label>
									<input
										id="lab-due-date-input"
										type="date"
										value={effectiveDueDate}
										onChange={(e) => setCustomDueDate(e.target.value)}
										className="w-full h-9 text-xs px-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
									/>
								</div>
								<div className="flex flex-col justify-center gap-1.5">
									<label className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink)] cursor-pointer">
										<input
											type="checkbox"
											checked={isUrgent}
											onChange={(e) => setIsUrgent(e.target.checked)}
											className="rounded text-[var(--primary)]"
										/>
										<span>Срочный наряд</span>
									</label>
									{setIsWarrantyRework && (
										<label className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink)] cursor-pointer">
											<input
												type="checkbox"
												data-testid="lab-warranty-rework-checkbox"
												checked={isWarrantyRework}
												onChange={(e) => setIsWarrantyRework(e.target.checked)}
												className="rounded text-[var(--primary)]"
											/>
											<span className="text-[var(--warning-ink,#b45309)]">Гарантия (0 ₽)</span>
										</label>
									)}
								</div>
							</div>

							{onOpen3DScan && (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									fullWidth
									data-testid="btn-open-order-3d-scan"
									onClick={onOpen3DScan}
								>
									3D интраоральный скан (STL, PLY)
								</DenteButton>
							)}

							<div className="space-y-1">
								<label htmlFor="lab-notes-input" className="text-xs font-medium text-[var(--ink-muted)] block">
									Указания технику
								</label>
								<textarea
									id="lab-notes-input"
									rows={2}
									value={notes}
									onChange={(e) => setNotes(e.target.value)}
									placeholder="Уступ круговой 0.8 мм, плотные контакты..."
									className="w-full text-xs p-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] resize-none"
								/>
							</div>

							<div className="bg-[var(--paper-soft)] border border-[var(--line)] rounded-lg p-2.5 space-y-1 text-xs">
								<div className="flex justify-between text-[var(--ink-muted)]">
									<span>Себестоимость ({teethCount} ед.):</span>
									<strong className="text-[var(--ink)] dente-money">{formatKopecksToRubles(totalLabCostKopecks)}</strong>
								</div>
								<div className="flex justify-between text-[var(--ink-muted)]">
									<span>Прайс пациенту:</span>
									<strong className="text-[var(--ink)] dente-money">{formatKopecksToRubles(totalPatientPriceKopecks)}</strong>
								</div>
								<div className="flex justify-between border-t border-[var(--line)] pt-1 text-[var(--primary)] font-semibold">
									<span>Маржа клиники:</span>
									<span className="dente-money">+{formatKopecksToRubles(netClinicRevenueKopecks)}</span>
								</div>
							</div>
						</div>
					)}
				</div>
			</div>

			{/* Закреплённый (sticky) футер — главная кнопка всегда на экране без прокрутки */}
			<div
				className="shrink-0 sticky bottom-0 z-10 px-4 py-3 border-t border-[var(--line)] bg-[var(--paper-strong)] flex items-center gap-2"
				data-testid="lab-create-order-sticky-footer"
			>
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					data-testid="submit-lab-order-button"
					id="submit-lab-order-button"
					onClick={handleCreateOrder}
					className="flex-1 h-10 max-md:min-h-[44px] dental-lab-primary-cta submit-lab-order-btn"
				>
					Создать заказ-наряд
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					data-testid="print-lab-order-a5-btn"
					aria-label="Печать наряда А5"
					title="Печать наряда А5"
					onClick={handlePrintA5Blank}
					leftIcon={<Printer className="w-4 h-4" />}
					className="h-9 max-md:min-h-[44px] px-2.5 shrink-0 text-xs text-[var(--ink-muted)] hover:text-[var(--ink)]"
				>
					А5
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					data-testid="courier-blank-btn"
					aria-label="Бланк курьеру"
					title="Бланк курьеру"
					onClick={handleCourierBlank}
					leftIcon={<Truck className="w-4 h-4" />}
					className="h-9 max-md:min-h-[44px] px-2.5 shrink-0 text-xs text-[var(--ink-muted)] hover:text-[var(--ink)]"
				>
					Курьеру
				</DenteButton>
			</div>
		</aside>
	);
};
