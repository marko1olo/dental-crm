import React, { useState, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { showToast } from "../GlobalToast";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { useOptionalClinicBranding } from "../../providers/ClinicBrandingProvider";
import {
	generateUuidV7,
	type FranklRating,
	type PediatricSilveringOptions,
	type PediatricFissureSealingOptions,
	type PediatricPulpotomyOptions,
} from "@dental/shared";
import { buildParentMemoText } from "./parentMemo/parentMemoTextGenerator";
import { printParentMemo } from "./parentMemo/parentMemoPrint";
import { PediatricParentMemoForm } from "./parentMemo/PediatricParentMemoForm";
import { PediatricParentMemoFooter } from "./parentMemo/PediatricParentMemoFooter";

export interface PediatricParentMemoModalProps {
	isOpen: boolean;
	onClose: () => void;
	patientId?: string | undefined;
	patientName?: string | undefined;
	patientPhone?: string | undefined;
	patientAgeYears?: number | undefined;
	doctorName?: string | undefined;
	clinicName?: string | undefined;
	clinicPhone?: string | undefined;
	initialFrankl?: FranklRating | undefined;
	initialSilvering?: PediatricSilveringOptions | undefined;
	initialFissureSealing?: PediatricFissureSealingOptions | undefined;
	initialPulpotomy?: PediatricPulpotomyOptions | undefined;
	initialTrauma?: boolean | undefined;
	initialSpaceMaintainer?: boolean | undefined;
	onApplyFrankl?: ((rating: FranklRating, note?: string) => void) | undefined;
	onBack?: (() => void) | undefined;
}

export const PediatricParentMemoModal: React.FC<PediatricParentMemoModalProps> = ({
	isOpen,
	onClose,
	patientId,
	patientName = "Юный пациент",
	patientPhone,
	patientAgeYears = 7,
	doctorName = "Врач-стоматолог детский",
	clinicName,
	clinicPhone,
	initialFrankl = 3,
	initialSilvering,
	initialFissureSealing,
	initialPulpotomy,
	initialTrauma = false,
	initialSpaceMaintainer = false,
	onApplyFrankl,
}) => {
	const clinicBrandingCtx = useOptionalClinicBranding();
	const effectiveClinicName = clinicName || clinicBrandingCtx?.branding.clinicName || "Стоматологическая клиника";
	const effectiveClinicPhone = clinicPhone ?? (clinicBrandingCtx?.branding.clinicPhone || undefined);
	const [frankl, setFrankl] = useState<FranklRating>(initialFrankl);
	const [hasAnesthesia, setHasAnesthesia] = useState<boolean>(true);
	const [hasPulpotomy, setHasPulpotomy] = useState<boolean>(Boolean(initialPulpotomy));
	const [pulpotomyTooth, setPulpotomyTooth] = useState<number>(initialPulpotomy?.toothNumber ?? 51);
	const [hasFissureSealing, setHasFissureSealing] = useState<boolean>(Boolean(initialFissureSealing));
	const [fissureTeeth, setFissureTeeth] = useState<string>((initialFissureSealing?.teethNumbers ?? [16, 26, 36, 46]).join(", "));
	const [hasSilvering, setHasSilvering] = useState<boolean>(Boolean(initialSilvering));
	const [silveringTeeth, setSilveringTeeth] = useState<string>((initialSilvering?.teethNumbers ?? [51, 52, 61, 62]).join(", "));
	const [hasTrauma, setHasTrauma] = useState<boolean>(initialTrauma);
	const [hasSpaceMaintainer, setHasSpaceMaintainer] = useState<boolean>(initialSpaceMaintainer);
	const [customNotes, setCustomNotes] = useState<string>("");

	const memoText = useMemo(() => {
		const parsedFissure = fissureTeeth.split(",").map((s) => Number.parseInt(s.trim(), 10)).filter((n) => !Number.isNaN(n));
		const parsedSilvering = silveringTeeth.split(",").map((s) => Number.parseInt(s.trim(), 10)).filter((n) => !Number.isNaN(n));
		return buildParentMemoText({
			patientName,
			patientAgeYears,
			clinicName: effectiveClinicName,
			doctorName,
			frankl,
			hasPulpotomy,
			pulpotomyTooth,
			hasFissureSealing,
			parsedFissureTeeth: parsedFissure,
			hasSilvering,
			parsedSilveringTeeth: parsedSilvering,
			hasTrauma,
			hasSpaceMaintainer,
			customNotes,
			hasAnesthesia,
		});
	}, [customNotes, doctorName, effectiveClinicName, fissureTeeth, frankl, hasAnesthesia, hasFissureSealing, hasPulpotomy, hasSilvering, hasTrauma, hasSpaceMaintainer, patientAgeYears, patientName, pulpotomyTooth, silveringTeeth]);

	const persistParentMemo = useCallback(async () => {
		if (!patientId || !patientId.trim()) return;
		const idempotencyKey = generateUuidV7();
		try {
			const res = await fetch(`/api/patients/${encodeURIComponent(patientId.trim())}/pediatric/parent-memo`, {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": idempotencyKey,
				}),
				credentials: "include",
				body: JSON.stringify({
					patientName,
					patientPhone,
					patientAgeYears,
					doctorName,
					clinicName: effectiveClinicName,
					clinicPhone: effectiveClinicPhone,
					franklRating: frankl,
					hasAnesthesia,
					hasPulpotomy,
					pulpotomyTooth: hasPulpotomy ? pulpotomyTooth : undefined,
					hasFissureSealing,
					fissureTeeth: hasFissureSealing ? fissureTeeth : undefined,
					hasSilvering,
					silveringTeeth: hasSilvering ? silveringTeeth : undefined,
					customNotes: customNotes.trim() ? customNotes : undefined,
					memoText,
					issuedDateIso: new Date().toISOString(),
				}),
			});
			if (!res.ok) {
				clientLogger.warn("[parent-memo] Server returned error saving parent memo", { status: res.status }, { module: "PediatricParentMemoModal" });
				showToast("Памятка напечатана локально (сервер временно недоступен)", "info");
			}
		} catch (err) {
			clientLogger.warn("[parent-memo] Failed to persist parent memo", err, { module: "PediatricParentMemoModal" });
			showToast("Памятка напечатана локально (сервер временно недоступен)", "info");
		}
	}, [patientId, patientName, patientPhone, patientAgeYears, doctorName, effectiveClinicName, effectiveClinicPhone, frankl, hasAnesthesia, hasPulpotomy, pulpotomyTooth, hasFissureSealing, fissureTeeth, hasSilvering, silveringTeeth, customNotes, memoText]);

	const handleCopy = useCallback(() => {
		if (typeof navigator === "undefined" || !navigator.clipboard) {
			showToast("Буфер обмена недоступен", "warning");
			return;
		}
		navigator.clipboard
			.writeText(memoText)
			.then(() => {
				showToast("Текст памятки скопирован в буфер обмена", "success");
			})
			.catch((err) => {
				clientLogger.warn("[parent-memo] Failed to copy memo text", err, { module: "PediatricParentMemoModal" });
				showToast("Не удалось скопировать текст памятки", "warning");
			});
	}, [memoText]);

	const handleWhatsApp = useCallback(() => {
		void persistParentMemo();
		const cleanPhone = (patientPhone || "").replace(/\D/g, "");
		const encoded = encodeURIComponent(memoText);
		const url = cleanPhone ? `https://wa.me/${cleanPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
		if (typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer");
		showToast("Памятка открыта для отправки в WhatsApp!", "success");
	}, [memoText, patientPhone, persistParentMemo]);

	const handleTelegram = useCallback(() => {
		void persistParentMemo();
		const encoded = encodeURIComponent(memoText);
		const url = `https://t.me/share/url?url=&text=${encoded}`;
		if (typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer");
		showToast("Памятка подготовлена для отправки в Telegram!", "success");
	}, [memoText, persistParentMemo]);

	const handlePrint = useCallback(() => {
		void persistParentMemo();
		printParentMemo({ patientName, memoText, clinicName: effectiveClinicName, doctorName, clinicPhone: effectiveClinicPhone });
		if (onApplyFrankl) onApplyFrankl(frankl);
	}, [effectiveClinicName, effectiveClinicPhone, doctorName, frankl, memoText, onApplyFrankl, patientName, persistParentMemo]);

	if (!isOpen) return null;

	const content = (
		<div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
			<div className="relative w-full max-w-2xl rounded-3xl border border-[var(--line)] bg-[var(--paper)] p-5 sm:p-6 shadow-2xl flex flex-col max-h-[92dvh] overflow-y-auto">
				<div className="flex items-center justify-between pb-3 mb-3 border-b border-[var(--line)]">
					<h3 className="text-base sm:text-lg font-semibold text-[var(--ink)]">Памятка родителям после приёма</h3>
					<DenteButton
						variant="ghost"
						size="md"
						onClick={onClose}
						className="min-h-[44px] min-w-[44px] h-11 w-11 rounded-full p-0"
						aria-label="Закрыть"
					>
						<X className="h-5 w-5" />
					</DenteButton>
				</div>
				<PediatricParentMemoForm
					frankl={frankl}
					setFrankl={setFrankl}
					hasAnesthesia={hasAnesthesia}
					setHasAnesthesia={setHasAnesthesia}
					hasPulpotomy={hasPulpotomy}
					setHasPulpotomy={setHasPulpotomy}
					pulpotomyTooth={pulpotomyTooth}
					setPulpotomyTooth={setPulpotomyTooth}
					hasFissureSealing={hasFissureSealing}
					setHasFissureSealing={setHasFissureSealing}
					fissureTeeth={fissureTeeth}
					setFissureTeeth={setFissureTeeth}
					hasSilvering={hasSilvering}
					setHasSilvering={setHasSilvering}
					silveringTeeth={silveringTeeth}
					setSilveringTeeth={setSilveringTeeth}
					hasTrauma={hasTrauma}
					setHasTrauma={setHasTrauma}
					hasSpaceMaintainer={hasSpaceMaintainer}
					setHasSpaceMaintainer={setHasSpaceMaintainer}
					customNotes={customNotes}
					setCustomNotes={setCustomNotes}
				/>
				<PediatricParentMemoFooter onCopy={handleCopy} onWhatsApp={handleWhatsApp} onTelegram={handleTelegram} onPrint={handlePrint} />
			</div>
		</div>
	);

	return typeof document !== "undefined" ? createPortal(content, document.body) : content;
};

export default PediatricParentMemoModal;
