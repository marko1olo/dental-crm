/**
 * @dental/web/components/hygiene/HygieneStudioModal.tsx
 *
 * DENTE Dental CRM — Каноническая студия профессиональной гигиены, индекса OHI-S и домашнего ухода.
 * Соответствует Мандатам: 8b (<=300 строк), 8e (Автономия врача), 8am (Ровно 1 Primary CTA), 8ze (Apple HIG).
 */

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { generateUuidV7 } from "@dental/shared";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	CLEANING_PROTOCOLS,
	HOME_CARE_PLANS,
	createIdealOhiSTeethScores,
	computeCanonicalOhiS,
	type OhiSPreset,
	type CleaningProtocol,
	type HomeCarePlan,
	commitHygieneVisitProtocol,
	printHygieneHomeCareMemo,
} from "./hygieneCatalogData";
import { showToast } from "../GlobalToast";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { HygieneStudioOhisSection } from "./HygieneStudioOhisSection";
import { HygieneStudioProtocolSection } from "./HygieneStudioProtocolSection";
import { HygieneStudioHomeCareSection } from "./HygieneStudioHomeCareSection";
import { HygieneStudioFooter } from "./HygieneStudioFooter";
import { DenteButton } from "../ui/DenteButton";

export interface HygieneStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly previousOhiS?: { ohi_s: number; date?: string } | number | null | undefined;
}

export const HygieneStudioModal: React.FC<HygieneStudioModalProps> = ({
	isOpen,
	onClose,
	patientId,
	visitId,
	patientName = "Пациент приёма",
	doctorName,
	previousOhiS,
}) => {
	const [dynamicPreviousOhiS, setDynamicPreviousOhiS] = useState<{ ohi_s: number; date?: string } | number | null>(null);

	useEffect(() => {
		const cleanPatientId = patientId?.trim();
		if (!cleanPatientId || previousOhiS !== undefined) return;
		const targetPatientId = cleanPatientId;
		let isCancelled = false;
		async function loadLatest() {
			try {
				const res = await fetch(`/api/patients/${encodeURIComponent(targetPatientId)}/hygiene-indices/latest`, {
					headers: getDenteAuthHeaders(),
				});
				if (!res.ok) {
					// 404 — у пациента ещё нет сохранённых индексов; остальные статусы — честный лог (мандат 8d/8zr).
					if (res.status !== 404) {
						clientLogger.warn(
							"[HygieneStudioModal] Не удалось загрузить предыдущий OHI-S",
							{ status: res.status },
							{ module: "Hygiene" },
						);
					}
					return;
				}
				const json = await res.json();
				if (!isCancelled && json?.latest?.ohi_s != null) {
					setDynamicPreviousOhiS(json.latest);
				}
			} catch (err) {
				clientLogger.warn("Failed to load latest hygiene indices", err, { module: "HygieneStudioModal" });
			}
		}
		void loadLatest();
		return () => { isCancelled = true; };
	}, [patientId, previousOhiS]);

	const effectivePreviousOhiS = previousOhiS !== undefined ? previousOhiS : dynamicPreviousOhiS;

	// Начальный расчет OHI-S: честная физиологическая норма (0.0) без симуляций
	const [ohisTeeth, setOhisTeeth] = useState<Record<number, { debris: number; calculus: number }>>(() => {
		return createIdealOhiSTeethScores();
	});
	const calculatedOhiS = useMemo(() => computeCanonicalOhiS(ohisTeeth), [ohisTeeth]);
	const [selectedOhiS, setSelectedOhiS] = useState<OhiSPreset>(calculatedOhiS);

	useEffect(() => {
		setSelectedOhiS(calculatedOhiS);
	}, [calculatedOhiS]);

	const [selectedProtocol, setSelectedProtocol] = useState<CleaningProtocol>(CLEANING_PROTOCOLS[0]);
	const [selectedCarePlan, setSelectedCarePlan] = useState<HomeCarePlan>(HOME_CARE_PLANS[0]);
	const [activeSection, setActiveSection] = useState<"protocol" | "homecare">("protocol");
	const [mobilePane, setMobilePane] = useState<"ohis" | "protocol" | "homecare">("ohis");
	const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
	const commitIdempotencyKeyRef = useRef<string | null>(null);
	const warehouseIdempotencyKeyRef = useRef<string | null>(null);

	useEffect(() => {
		if (!isOpen) {
			commitIdempotencyKeyRef.current = null;
			warehouseIdempotencyKeyRef.current = null;
		}
	}, [isOpen]);

	const previousScore = useMemo<number | null>(() => {
		if (effectivePreviousOhiS === null || effectivePreviousOhiS === undefined) return null;
		if (typeof effectivePreviousOhiS === "number") return effectivePreviousOhiS;
		return typeof effectivePreviousOhiS.ohi_s === "number" ? effectivePreviousOhiS.ohi_s : null;
	}, [effectivePreviousOhiS]);

	const dynamicsInfo = useMemo(() => {
		if (previousScore === null) return null;
		const diff = previousScore - selectedOhiS.score;
		if (diff > 0) {
			const pct = previousScore > 0 ? Math.round((diff / previousScore) * 100) : 0;
			return {
				text: `Было: ${previousScore.toFixed(1)} ➔ Текущий OHI-S: ${selectedOhiS.score.toFixed(1)} (Улучшение на ${pct}% 🟢)`,
				isPositive: true,
			};
		}
		if (diff < 0) {
			return {
				text: `Было: ${previousScore.toFixed(1)} ➔ Текущий OHI-S: ${selectedOhiS.score.toFixed(1)} (Увеличение отложений ⚠️)`,
				isPositive: false,
			};
		}
		return {
			text: `Было: ${previousScore.toFixed(1)} ➔ Текущий OHI-S: ${selectedOhiS.score.toFixed(1)} (Без изменений)`,
			isPositive: true,
		};
	}, [previousScore, selectedOhiS.score]);

	const handleCommit = useCallback(async () => {
		setIsSubmitting(true);
		try {
			if (!warehouseIdempotencyKeyRef.current) {
				warehouseIdempotencyKeyRef.current = generateUuidV7();
			}
			commitHygieneVisitProtocol({
				ohiS: selectedOhiS,
				protocol: selectedProtocol,
				carePlan: selectedCarePlan,
				patientId,
				visitId,
				patientName,
				doctorName,
				warehouseIdempotencyKey: warehouseIdempotencyKeyRef.current,
			});

			if (visitId?.trim()) {
				try {
					if (!commitIdempotencyKeyRef.current) {
						commitIdempotencyKeyRef.current = generateUuidV7();
					}
					const idempotencyKey = commitIdempotencyKeyRef.current;
					const res = await fetch(`/api/visits/${encodeURIComponent(visitId)}/hygiene-indices`, {
						method: "POST",
						headers: getDenteAuthHeaders({
							"Content-Type": "application/json",
							"Idempotency-Key": idempotencyKey,
						}),
						body: JSON.stringify({
							ohi_s: selectedOhiS.score,
							debris: selectedOhiS.debris,
							calculus: selectedOhiS.calculus,
							date: new Date().toISOString(),
							rating: selectedOhiS.id,
							protocolId: selectedProtocol.id,
							carePlanId: selectedCarePlan.id,
						}),
					});
					if (!res.ok) {
						clientLogger.warn("Failed to persist hygiene indices on server", { status: res.status, statusText: res.statusText }, { module: "HygieneStudioModal" });
						showToast("Индексы гигиены зафиксированы в карте приёма (ошибка сохранения на сервере: " + res.status + ")", "error", 4000);
					} else {
						commitIdempotencyKeyRef.current = null;
					}
				} catch (netErr) {
					clientLogger.warn("Network/offline persistence fallback", netErr, { module: "HygieneStudioModal" });
					showToast("Индексы гигиены зафиксированы в локальной карте приёма", "info", 3000);
				}
			}
			warehouseIdempotencyKeyRef.current = null;
			onClose();
		} finally {
			setIsSubmitting(false);
		}
	}, [selectedOhiS, selectedProtocol, selectedCarePlan, patientId, patientName, doctorName, visitId, onClose]);

	const handlePrint = useCallback(() => {
		printHygieneHomeCareMemo({
			patientName: patientName || "Пациент приёма",
			doctorName: doctorName || "Лечащий врач",
			carePlan: selectedCarePlan,
			ohiS: selectedOhiS,
		});
	}, [patientName, doctorName, selectedCarePlan, selectedOhiS]);

	const handleCopyMemo = useCallback(() => {
		const text = [
			`Рекомендации по домашнему уходу — ${patientName}`,
			`Индекс гигиены OHI-S: ${selectedOhiS.score} (${selectedOhiS.label})`,
			`1. Основная щетка: ${selectedCarePlan.toothbrush}`,
			`2. Монопучковая: ${selectedCarePlan.monotuft}`,
			`3. Ершики: ${selectedCarePlan.interdental}`,
			`4. Паста: ${selectedCarePlan.toothpaste}`,
			`5. Ирригатор: ${selectedCarePlan.irrigator}`,
			`Контрольный осмотр через ${selectedCarePlan.recallMonths} месяцев.`,
		].join("\n");

		if (typeof navigator !== "undefined" && navigator.clipboard) {
			void navigator.clipboard.writeText(text);
			showToast("Памятка домашнего ухода скопирована в буфер", "success", 2500);
		}
	}, [patientName, selectedOhiS, selectedCarePlan]);

	if (!isOpen) return null;

	return (
		<div
			className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4 overflow-y-auto animate-in fade-in duration-200"
			data-testid="hygiene-studio-modal"
			role="dialog"
			aria-modal="true"
		>
			<div className="w-full sm:max-w-4xl max-h-[94dvh] sm:max-h-[88vh] flex flex-col bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line)] rounded-t-[24px] sm:rounded-2xl shadow-2xl overflow-hidden">
				{/* Apple HIG Drag Handle for Mobile */}
				<div className="flex sm:hidden justify-center pt-2 pb-0.5 w-full bg-[var(--paper-soft)] cursor-grab">
					<div
						className="w-9 h-1.5 rounded-full bg-[var(--line)]"
						data-testid="hygiene-drag-handle"
					/>
				</div>

				{/* Header */}
				<div className="flex items-center justify-between px-4 sm:px-6 py-2 sm:py-3 border-b border-[var(--line)] bg-[var(--paper)] gap-2">
					<div className="min-w-0 flex-1">
						<div className="flex items-center gap-2">
							<span className="w-2 h-2 rounded-full bg-[var(--primary-strong)] shrink-0 animate-pulse" />
							<h2 className="text-sm sm:text-base font-semibold text-[var(--ink)] leading-tight">
								Профессиональная гигиена и профилактика
							</h2>
						</div>
						<p className="text-xs text-[var(--ink-muted)] mt-0.5 leading-snug">
							<span className="font-medium text-[var(--ink)]">{patientName}</span>
							<span className="hidden sm:inline"> • Индекс OHI-S • Экспресс-протоколы чистки • Памятка ухода</span>
							<span className="sm:hidden"> • OHI-S и профилактика</span>
						</p>
					</div>

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClose}
						className="w-8 h-8 sm:w-9 sm:h-9 min-h-0 px-0 shrink-0 rounded-lg border-none text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
						aria-label="Закрыть студию гигиены"
					>
						✕
					</DenteButton>
				</div>

				{/* Dynamics Banner */}
				{dynamicsInfo && (
					<div
						className="px-4 sm:px-6 py-2 bg-[var(--primary-soft)] border-b border-[var(--line)] flex items-center justify-between text-xs"
						data-testid="ohi-s-dynamics-banner"
					>
						<span className="font-medium text-[var(--ink)]">
							Динамика гигиены между приёмами: {dynamicsInfo.text}
						</span>
						<span className="text-[var(--ink-muted)] hidden sm:inline">
							Предыдущий замер сохранён в ЭМК
						</span>
					</div>
				)}

				{/* Sub-navigation tabs */}
				<div className="hidden sm:flex flex-wrap border-b border-[var(--line)] px-4 sm:px-6 bg-[var(--paper)] gap-2 shrink-0">
					<DenteButton
						type="button"
						variant="ghost"
						size="md"
						onClick={() => setActiveSection("protocol")}
						className={`py-2 sm:py-2.5 px-3 h-auto min-h-0 rounded-none text-xs sm:text-sm font-semibold border-0 border-b-2 bg-transparent hover:bg-transparent ${
							activeSection === "protocol"
								? "border-[var(--primary)] text-[var(--primary)]"
								: "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
						}`}
					>
						Протокол чистки у кресла
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="md"
						onClick={() => setActiveSection("homecare")}
						className={`py-2 sm:py-2.5 px-3 h-auto min-h-0 rounded-none text-xs sm:text-sm font-semibold border-0 border-b-2 bg-transparent hover:bg-transparent ${
							activeSection === "homecare"
								? "border-[var(--primary)] text-[var(--primary)]"
								: "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
						}`}
					>
						Памятка домашнего ухода
					</DenteButton>
				</div>
				<div className="grid grid-cols-3 gap-1 p-1.5 bg-[var(--paper)] border-b border-[var(--line)] sm:hidden shrink-0" role="tablist" aria-label="Разделы гигиены">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="tab"
						aria-selected={mobilePane === "ohis"}
						onClick={() => setMobilePane("ohis")}
						className={`min-h-[44px] h-auto px-2 py-1 rounded-lg text-xs font-semibold ${mobilePane === "ohis" ? "bg-[var(--paper-soft)] text-[var(--ink)] shadow-xs" : "text-[var(--ink-muted)]"}`}
					>
						Индекс OHI-S
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="tab"
						aria-selected={mobilePane === "protocol"}
						onClick={() => { setMobilePane("protocol"); setActiveSection("protocol"); }}
						className={`min-h-[44px] h-auto px-2 py-1 rounded-lg text-xs font-semibold ${mobilePane === "protocol" ? "bg-[var(--paper-soft)] text-[var(--ink)] shadow-xs" : "text-[var(--ink-muted)]"}`}
					>
						Протокол
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="tab"
						aria-selected={mobilePane === "homecare"}
						onClick={() => { setMobilePane("homecare"); setActiveSection("homecare"); }}
						className={`min-h-[44px] h-auto px-2 py-1 rounded-lg text-xs font-semibold ${mobilePane === "homecare" ? "bg-[var(--paper-soft)] text-[var(--ink)] shadow-xs" : "text-[var(--ink-muted)]"}`}
					>
						Памятка
					</DenteButton>
				</div>

				{/* Scrollable Content */}
				<div className="flex-1 min-h-0 overflow-y-auto p-2 sm:p-3.5 space-y-1.5 sm:space-y-2.5">
					<div className={mobilePane === "ohis" ? "block" : "hidden sm:block"}>
						<HygieneStudioOhisSection
							ohisTeeth={ohisTeeth}
							setOhisTeeth={setOhisTeeth}
							selectedOhiS={selectedOhiS}
						/>
					</div>

					{activeSection === "protocol" ? (
						<div className={mobilePane === "protocol" ? "block" : "hidden sm:block"}>
							<HygieneStudioProtocolSection
								selectedProtocol={selectedProtocol}
								setSelectedProtocol={setSelectedProtocol}
							/>
						</div>
					) : (
						<div className={mobilePane === "homecare" ? "block" : "hidden sm:block"}>
							<HygieneStudioHomeCareSection
								selectedCarePlan={selectedCarePlan}
								setSelectedCarePlan={setSelectedCarePlan}
							/>
						</div>
					)}
				</div>

				{/* Floating Bottom Bar (Mandate 8am: Exactly ONE Primary CTA) */}
				<HygieneStudioFooter
					onClose={onClose}
					handlePrint={handlePrint}
					handleCopyMemo={handleCopyMemo}
					handleCommit={handleCommit}
					isSubmitting={isSubmitting}
				/>
			</div>
		</div>
	);
};

HygieneStudioModal.displayName = "HygieneStudioModal";
export default HygieneStudioModal;
