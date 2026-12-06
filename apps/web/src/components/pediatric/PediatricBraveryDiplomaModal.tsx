import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, Printer, Send, MessageCircle } from "lucide-react";
import { DenteButton, ResponsiveModalSurface } from "../ui";
import { generateUuidV7 } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { useOptionalClinicBranding } from "../../providers/ClinicBrandingProvider";
import { resolveBraveryDiplomaRequisites } from "../../utils/pediatric/braveryDiplomaGenerator";
import { printBraveryDiploma } from "./diploma/diplomaPrint";
import { PediatricBraveryDiplomaPreview } from "./diploma/PediatricBraveryDiplomaPreview";

export interface PediatricBraveryDiplomaModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly patientPhone?: string | undefined;
	readonly patientAgeYears?: number | undefined;
	readonly doctorName?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly visitDate?: string | undefined;
}

export const PediatricBraveryDiplomaModal: React.FC<PediatricBraveryDiplomaModalProps> = ({
	isOpen,
	onClose,
	patientId,
	patientName,
	patientPhone,
	patientAgeYears = 6,
	doctorName,
	clinicName,
	visitDate,
}) => {
	const clinicBrandingCtx = useOptionalClinicBranding();
	const effectiveClinicProp = clinicName || clinicBrandingCtx?.branding.clinicName || undefined;
	const resolved = useMemo(
		() => resolveBraveryDiplomaRequisites({ patientName, patientAgeYears, doctorName, clinicName: effectiveClinicProp }),
		[patientName, patientAgeYears, doctorName, effectiveClinicProp],
	);
	const effectiveDoctorName = resolved.doctorName;
	const effectiveClinicName = resolved.clinicName;
	const effectiveDate = useMemo(
		() => visitDate || new Date().toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" }),
		[visitDate],
	);

	const [heroName, setHeroName] = useState<string>(patientName?.trim() || resolved.patientName || "Юный пациент");
	useEffect(() => {
		if (patientName?.trim()) setHeroName(patientName.trim());
	}, [patientName]);

	const praiseText = "Награждается за невероятную храбрость, ослепительную улыбку и дружбу с Зубной Феей на приеме у врача-стоматолога!";

	const persistBraveryDiploma = useCallback(async () => {
		if (!patientId || !patientId.trim()) return;
		const idempotencyKey = generateUuidV7();
		try {
			const res = await fetch(`/api/patients/${encodeURIComponent(patientId.trim())}/pediatric/bravery-diploma`, {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": idempotencyKey,
				}),
				credentials: "include",
				body: JSON.stringify({
					patientName: heroName.trim() || resolved.patientName || "Юный пациент",
					patientAgeYears,
					doctorName: effectiveDoctorName,
					clinicName: effectiveClinicName,
					awardReasonRu: praiseText,
					awardedDateIso: new Date().toISOString(),
				}),
			});
			if (!res.ok) {
				clientLogger.warn("[diploma] Server returned error saving bravery diploma", { status: res.status }, { module: "PediatricBraveryDiplomaModal" });
				showToast("Диплом напечатан локально (сервер временно недоступен)", "info");
			}
		} catch (err) {
			clientLogger.warn("[diploma] Failed to persist bravery diploma", err, { module: "PediatricBraveryDiplomaModal" });
			showToast("Диплом напечатан локально (сервер временно недоступен)", "info");
		}
	}, [patientId, heroName, resolved.patientName, patientAgeYears, effectiveDoctorName, effectiveClinicName, praiseText]);

	const heroDisplay = useMemo(() => {
		const t = heroName.trim();
		return !t ? "Герой: Юный пациент" : t.startsWith("Герой:") ? t : `Герой: ${t}`;
	}, [heroName]);

	const doctorDisplay = useMemo(() => {
		const t = effectiveDoctorName.trim();
		return !t ? "Доктор: Врач-стоматолог" : t.startsWith("Доктор:") ? t : `Доктор: ${t}`;
	}, [effectiveDoctorName]);

	const diplomaSummaryText = useMemo(() => {
		return `Диплом за храбрость № ${resolved.diplomaNumber}\n${heroDisplay}\n${praiseText}\n${doctorDisplay} • ${effectiveClinicName} • ${effectiveDate}`;
	}, [resolved.diplomaNumber, heroDisplay, praiseText, doctorDisplay, effectiveClinicName, effectiveDate]);

	const handleCopyDiplomaText = useCallback(() => {
		if (typeof navigator !== "undefined" && navigator.clipboard) {
			navigator.clipboard.writeText(diplomaSummaryText).then(() => {
				showToast("Текст диплома скопирован в буфер обмена", "success");
			}).catch((err) => {
				clientLogger.warn("[diploma] Failed to copy diploma text", err, { module: "PediatricBraveryDiplomaModal" });
				showToast("Не удалось скопировать текст", "warning");
			});
		}
	}, [diplomaSummaryText]);

	const handleWhatsApp = useCallback(() => {
		void persistBraveryDiploma();
		const cleanPhone = (patientPhone || "").replace(/\D/g, "");
		const encoded = encodeURIComponent(diplomaSummaryText);
		const url = cleanPhone ? `https://wa.me/${cleanPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
		if (typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer");
		showToast("Диплом отправлен в WhatsApp!", "success");
	}, [persistBraveryDiploma, diplomaSummaryText, patientPhone]);

	const handleTelegram = useCallback(() => {
		void persistBraveryDiploma();
		const encoded = encodeURIComponent(diplomaSummaryText);
		const url = `https://t.me/share/url?url=&text=${encoded}`;
		if (typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer");
		showToast("Диплом подготовлен для отправки в Telegram!", "success");
	}, [persistBraveryDiploma, diplomaSummaryText]);

	const handlePrint = useCallback(() => {
		void persistBraveryDiploma();
		printBraveryDiploma({
			heroName,
			effectiveDoctorName,
			doctorName: effectiveDoctorName,
			effectiveClinicName,
			clinicName: effectiveClinicName,
			effectiveDate,
			visitDate: effectiveDate,
			praiseText,
			diplomaNumber: resolved.diplomaNumber,
		});
	}, [persistBraveryDiploma, effectiveClinicName, effectiveDate, effectiveDoctorName, heroName, praiseText, resolved.diplomaNumber]);

	useEffect(() => {
		if (!isOpen) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
			if (e.key === "Enter" && !e.shiftKey && e.target instanceof HTMLElement && e.target.tagName !== "TEXTAREA") {
				e.preventDefault();
				handlePrint();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [isOpen, onClose, handlePrint]);

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Диплом за храбрость"
			size="lg"
			mobilePresentation="bottom-sheet"
			testId="pediatric-bravery-diploma-modal"
			footer={
				<div className="flex w-full items-center justify-end gap-3">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onClose}
						className="shrink-0"
						data-testid="btn-modal-cancel-diploma"
					>
						Отмена
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						onClick={handlePrint}
						leftIcon={<Printer className="h-4 w-4 shrink-0" />}
						className="max-sm:flex-1 px-4 select-none"
						data-testid="btn-modal-print-diploma"
					>
						Распечатать диплом
					</DenteButton>
				</div>
			}
		>
			<div data-testid="pediatric-hero-diploma-modal" className="space-y-4">
				<PediatricBraveryDiplomaPreview
					effectiveClinicName={effectiveClinicName}
					heroDisplay={heroDisplay}
					praiseText={praiseText}
					doctorDisplay={doctorDisplay}
					effectiveDate={effectiveDate}
					diplomaNumber={resolved.diplomaNumber}
				/>

				<div className="pt-2 flex flex-wrap items-center justify-between gap-3">
					<div className="flex items-center gap-2 w-full sm:w-auto">
						<label htmlFor="diploma-hero-input" className="text-xs font-medium text-[var(--ink-muted)] shrink-0">
							Имя героя:
						</label>
						<input
							id="diploma-hero-input"
							type="text"
							value={heroName}
							onChange={(e) => setHeroName(e.target.value)}
							className="h-9 max-md:h-11 max-md:min-h-[44px] px-3 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-sm font-medium text-[var(--ink)] w-full sm:w-52"
							placeholder="Имя ребенка"
							data-testid="diploma-hero-name-input"
						/>
					</div>

					<div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
						<DenteButton
							variant="secondary"
							size="md"
							onClick={handleWhatsApp}
							leftIcon={<MessageCircle className="w-4 h-4 shrink-0" />}
							className="text-xs"
							data-testid="btn-whatsapp-diploma"
							title="Отправить родителям в WhatsApp"
						>
							WhatsApp
						</DenteButton>

						<DenteButton
							variant="secondary"
							size="md"
							onClick={handleTelegram}
							leftIcon={<Send className="w-4 h-4 shrink-0" />}
							className="text-xs"
							data-testid="btn-telegram-diploma"
							title="Отправить в Telegram"
						>
							Telegram
						</DenteButton>

						<DenteButton
							variant="secondary"
							size="md"
							onClick={handleCopyDiplomaText}
							leftIcon={<Copy className="w-4 h-4 shrink-0" />}
							className="text-xs"
							data-testid="btn-copy-diploma-text"
						>
							Копировать
						</DenteButton>
					</div>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};

export default PediatricBraveryDiplomaModal;
