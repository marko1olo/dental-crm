/**
 * @dental/web/components/hygiene/HygieneStudioModal.tsx
 *
 * DENTE Dental CRM — Каноническая студия профессиональной гигиены, индекса OHI-S и домашнего ухода.
 * Соответствует Мандатам: 8b (<=300 строк), 8e (Автономия врача), 8am (Ровно 1 Primary CTA), 8ze (Apple HIG).
 */

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { generateUuidV7 } from "@dental/shared";
import { formatPlural } from "@dental/shared/intl";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	CLEANING_PROTOCOLS,
	HOME_CARE_PLANS,
	computeMeasuredOhiSOrNull,
	type HygieneOhiSDisplayState,
	type CleaningProtocol,
	type HomeCarePlan,
	commitHygieneVisitProtocol,
	printHygieneHomeCareMemo,
} from "./hygieneCatalogData";
import { showToast } from "../GlobalToast";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { useDocumentBrandingStore } from "../../store/documentBrandingStore";
import { HygieneStudioOhisSection } from "./HygieneStudioOhisSection";
import { HygieneStudioProtocolSection } from "./HygieneStudioProtocolSection";
import { HygieneStudioHomeCareSection } from "./HygieneStudioHomeCareSection";
import { HygieneStudioFooter } from "./HygieneStudioFooter";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { ArrowRight } from "lucide-react";
import { DenteBadge } from "../ui/DenteBadge";
import { DenteButton } from "../ui/DenteButton";
import { DenteSegmented } from "../ui/DenteSegmented";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";

export interface HygieneStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly previousOhiS?: { ohi_s: number; date?: string } | number | null | undefined;
}

export const HygieneStudioModal: React.FC<HygieneStudioModalProps> = ({
	isOpen,
	onClose,
	patientId,
	visitId,
	patientName = "",
	doctorName,
	clinicName,
	previousOhiS,
}) => {
	const brandingClinicName = useDocumentBrandingStore((s) => s.clinicName);
	const [dynamicPreviousOhiS, setDynamicPreviousOhiS] = useState<{ ohi_s: number; date?: string } | number | null>(null);

	useEffect(() => {
		const cleanPatientId = patientId?.trim();
		if (!isOpen || !cleanPatientId || previousOhiS !== undefined) return;
		const targetPatientId = cleanPatientId;
		let isCancelled = false;
		async function loadLatest() {
			try {
				const res = await fetch(`/api/patients/${encodeURIComponent(targetPatientId)}/hygiene-indices/latest`, {
					headers: getDenteAuthHeaders(),
				});
				if (!res.ok) {
					clientLogger.warn("Failed to load latest hygiene indices", { status: res.status }, { module: "HygieneStudioModal" });
					return;
				}
				const json: unknown = unwrapApiEnvelope(await res.json());
				const latestRaw = isPlainRecord(json) && "latest" in json ? json.latest : json;
				if (!isCancelled && isPlainRecord(latestRaw) && typeof latestRaw.ohi_s === "number") {
					const parsedLatest: { ohi_s: number; date?: string } = {
						ohi_s: latestRaw.ohi_s,
						...(typeof latestRaw.date === "string" ? { date: latestRaw.date } : {}),
					};
					setDynamicPreviousOhiS(parsedLatest);
				}
			} catch (err) {
				clientLogger.warn("Failed to load latest hygiene indices", err, { module: "HygieneStudioModal" });
			}
		}
		void loadLatest();
		return () => { isCancelled = true; };
	}, [isOpen, patientId, previousOhiS]);

	const effectivePreviousOhiS = previousOhiS !== undefined ? previousOhiS : dynamicPreviousOhiS;

	// День 1 (8bi / ROT-034): стартуем с неизмеренного состояния — норму 0.0 врач ставит осознанной кнопкой
	const [ohisTeeth, setOhisTeeth] = useState<Record<number, { debris?: number | undefined; calculus?: number | undefined }>>({});
	const calculatedOhiS = useMemo<HygieneOhiSDisplayState>(() => computeMeasuredOhiSOrNull(ohisTeeth), [ohisTeeth]);
	const selectedOhiS = calculatedOhiS;

	const [selectedProtocol, setSelectedProtocol] = useState<CleaningProtocol>(CLEANING_PROTOCOLS[0]);
	const [selectedCarePlan, setSelectedCarePlan] = useState<HomeCarePlan>(HOME_CARE_PLANS[0]);
	const [activeSection, setActiveSection] = useState<"protocol" | "homecare">("protocol");
	const [mobilePane, setMobilePane] = useState<"ohis" | "protocol" | "homecare">("ohis");
	const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
	const commitIdempotencyKeyRef = useRef<string | null>(null);
	const warehouseIdempotencyKeyRef = useRef<string | null>(null);
	const protocolEmittedRef = useRef<boolean>(false);
	const wasOpenRef = useRef<boolean>(isOpen);

	const resetDraft = useCallback(() => {
		setOhisTeeth({});
		setSelectedProtocol(CLEANING_PROTOCOLS[0]);
		setSelectedCarePlan(HOME_CARE_PLANS[0]);
		setActiveSection("protocol");
		setMobilePane("ohis");
		setDynamicPreviousOhiS(null);
		commitIdempotencyKeyRef.current = null;
		warehouseIdempotencyKeyRef.current = null;
		protocolEmittedRef.current = false;
	}, []);

	const handleCloseModal = useCallback(() => {
		resetDraft();
		onClose();
	}, [resetDraft, onClose]);

	useEffect(() => {
		if (wasOpenRef.current && !isOpen) {
			resetDraft();
		}
		wasOpenRef.current = isOpen;
	}, [isOpen, resetDraft]);

	const previousScore = useMemo<number | null>(() => {
		if (effectivePreviousOhiS === null || effectivePreviousOhiS === undefined) return null;
		if (typeof effectivePreviousOhiS === "number") return effectivePreviousOhiS;
		return typeof effectivePreviousOhiS.ohi_s === "number" ? effectivePreviousOhiS.ohi_s : null;
	}, [effectivePreviousOhiS]);

	const dynamicsInfo = useMemo(() => {
		if (previousScore === null || selectedOhiS.score === null) return null;
		const diff = previousScore - selectedOhiS.score;
		if (diff > 0) {
			const pct = previousScore > 0 ? Math.round((diff / previousScore) * 100) : 0;
			return {
				prev: previousScore.toFixed(1),
				curr: selectedOhiS.score.toFixed(1),
				badgeText: `Улучшение на ${pct}%`,
				tone: "success" as const,
			};
		}
		if (diff < 0) {
			return {
				prev: previousScore.toFixed(1),
				curr: selectedOhiS.score.toFixed(1),
				badgeText: "Увеличение отложений",
				tone: "warning" as const,
			};
		}
		return {
			prev: previousScore.toFixed(1),
			curr: selectedOhiS.score.toFixed(1),
			badgeText: "Без изменений",
			tone: "neutral" as const,
		};
	}, [previousScore, selectedOhiS.score]);

	const handleCommit = useCallback(async () => {
		setIsSubmitting(true);
		try {
			// Сначала сохраняем индексы на сервере, и только после подтверждения однократно пишем SOAP/счёт/склад.
			if (visitId?.trim() && selectedOhiS.score !== null) {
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
						showToast(`Не удалось сохранить индексы гигиены на сервере (${res.status}). Повторите попытку.`, "error", 4500);
						return;
					}
					commitIdempotencyKeyRef.current = null;
				} catch (netErr) {
					clientLogger.warn("Network error while persisting hygiene indices", netErr, { module: "HygieneStudioModal" });
					showToast("Нет связи с сервером — индексы гигиены не сохранены. Проверьте сеть и повторите попытку.", "error", 5000);
					return;
				}
			}

			if (!warehouseIdempotencyKeyRef.current) {
				warehouseIdempotencyKeyRef.current = generateUuidV7();
			}
			let commitResult;
			try {
				commitResult = await commitHygieneVisitProtocol({
					ohiS: selectedOhiS,
					protocol: selectedProtocol,
					carePlan: selectedCarePlan,
					patientId,
					visitId,
					patientName: patientName.trim(),
					doctorName,
					warehouseIdempotencyKey: warehouseIdempotencyKeyRef.current,
					skipSyncSideEffects: protocolEmittedRef.current,
				});
			} catch (commitErr) {
				clientLogger.warn("Failed to commit hygiene visit protocol", commitErr, { module: "HygieneStudioModal" });
				showToast("Не удалось зафиксировать протокол гигиены. Окно остаётся открытым — повторите попытку.", "error", 5000);
				return;
			}
			protocolEmittedRef.current = true;
			if (!commitResult.ok || commitResult.warehouseStatus === "failed") {
				return;
			}
			warehouseIdempotencyKeyRef.current = null;
			protocolEmittedRef.current = false;
			handleCloseModal();
		} finally {
			setIsSubmitting(false);
		}
	}, [selectedOhiS, selectedProtocol, selectedCarePlan, patientId, patientName, doctorName, visitId, handleCloseModal]);

	const trimmedPatientName = patientName.trim();

	const handlePrint = useCallback(() => {
		const resolvedClinicName = clinicName?.trim() || brandingClinicName?.trim() || "";
		printHygieneHomeCareMemo({
			patientName: trimmedPatientName,
			doctorName: doctorName?.trim() || "",
			...(resolvedClinicName ? { clinicName: resolvedClinicName } : {}),
			carePlan: selectedCarePlan,
			ohiS: selectedOhiS,
		});
	}, [trimmedPatientName, doctorName, clinicName, brandingClinicName, selectedCarePlan, selectedOhiS]);

	const handleCopyMemo = useCallback(() => {
		const text = [
			trimmedPatientName
				? `Рекомендации по домашнему уходу — ${trimmedPatientName}`
				: "Рекомендации по домашнему уходу",
			selectedOhiS.score !== null
				? `Индекс гигиены OHI-S: ${selectedOhiS.score} (${selectedOhiS.label})`
				: "Индекс гигиены OHI-S: не измерено",
			`1. Основная щетка: ${selectedCarePlan.toothbrush}`,
			`2. Монопучковая: ${selectedCarePlan.monotuft}`,
			`3. Ершики: ${selectedCarePlan.interdental}`,
			`4. Паста: ${selectedCarePlan.toothpaste}`,
			`5. Ирригатор: ${selectedCarePlan.irrigator}`,
			`Контрольный осмотр через ${formatPlural("ru-RU", selectedCarePlan.recallMonths, { one: "{count} месяц", few: "{count} месяца", many: "{count} месяцев", other: "{count} месяца" })}.`,
		].join("\n");

		void copyToClinicClipboard(text).then((ok) => {
			showToast(
				ok ? "Памятка домашнего ухода скопирована в буфер" : "Не удалось скопировать памятку в буфер",
				ok ? "success" : "error",
				2500,
			);
		});
	}, [trimmedPatientName, selectedOhiS, selectedCarePlan]);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleCloseModal}
			title="Профессиональная гигиена и профилактика"
			mobileTitle="Профгигиена и уход"
			subtitle={
				trimmedPatientName
					? `${trimmedPatientName} • Индекс OHI-S, чистка и домашний уход`
					: "Индекс OHI-S, чистка и домашний уход"
			}
			size="studio"
			mobilePresentation="fullscreen-sheet"
			testId="hygiene-studio-modal"
			footer={
				<HygieneStudioFooter
					onClose={handleCloseModal}
					handlePrint={handlePrint}
					handleCopyMemo={handleCopyMemo}
					handleCommit={handleCommit}
					isSubmitting={isSubmitting}
				/>
			}
		>
			{/* Dynamics Banner */}
			{dynamicsInfo && (
				<div
					className="px-4 sm:px-5 py-2 rounded-xl bg-[var(--primary-soft)] border border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-xs"
					data-testid="ohi-s-dynamics-banner"
				>
					<span className="inline-flex flex-wrap items-center gap-1.5 font-medium text-[var(--ink)]">
						<span>Динамика гигиены между приёмами: Было: {dynamicsInfo.prev}</span>
						<ArrowRight className="w-3.5 h-3.5 shrink-0 text-[var(--ink-2)]" aria-hidden="true" />
						<span>Текущий OHI-S: {dynamicsInfo.curr}</span>
						<DenteBadge tone={dynamicsInfo.tone} dot>
							{dynamicsInfo.badgeText}
						</DenteBadge>
					</span>
					<span className="text-[var(--ink-muted)] hidden sm:inline">
						Предыдущий замер сохранён в ЭМК
					</span>
				</div>
			)}

			<div className="space-y-2.5 pb-4">
				{/* Sub-navigation tabs */}
				<div
					role="radiogroup"
					aria-label="Разделы гигиены"
					className="sm:hidden p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] grid grid-cols-3 gap-1"
				>
					{(
						[
							{ value: "ohis", label: "Индекс OHI-S" },
							{ value: "protocol", label: "Протокол" },
							{ value: "homecare", label: "Памятка" },
						] as const
					).map((item) => {
						const isActive = mobilePane === item.value;
						return (
							<DenteButton
								key={item.value}
								type="button"
								role="radio"
								aria-checked={isActive}
								variant={isActive ? "secondary" : "ghost"}
								size="sm"
								onClick={() => {
									setMobilePane(item.value);
									if (item.value === "protocol" || item.value === "homecare") {
										setActiveSection(item.value);
									}
								}}
								className={`w-full justify-center max-md:px-1.5 max-md:text-xs ${
									isActive ? "font-semibold text-[var(--ink)] shadow-xs" : ""
								}`}
							>
								{item.label}
							</DenteButton>
						);
					})}
				</div>
				<div className="hidden sm:block">
					<DenteSegmented
						options={[
							{ value: "protocol", label: "Протокол чистки у кресла" },
							{ value: "homecare", label: "Памятка домашнего ухода" },
						]}
						value={activeSection}
						onChange={setActiveSection}
						size="sm"
						ariaLabel="Разделы студии гигиены"
					/>
				</div>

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
		</ResponsiveModalSurface>
	);
};

HygieneStudioModal.displayName = "HygieneStudioModal";
export default HygieneStudioModal;
