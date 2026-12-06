import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, Crown, MessageCircle, Printer, Rocket, Send, Sparkles } from "lucide-react";
import { generateUuidV7 } from "@dental/shared";
import { DenteButton, DenteInput, DenteTextarea, ResponsiveModalSurface } from "../ui";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { useOptionalClinicBranding } from "../../providers/ClinicBrandingProvider";
import { resolveBraveryDiplomaRequisites } from "../../utils/pediatric/braveryDiplomaGenerator";
import { printBraveryDiploma } from "./diploma/diplomaPrint";
import { PediatricBraveryDiplomaPreview } from "./diploma/PediatricBraveryDiplomaPreview";
import {
	BRAVERY_DIPLOMA_THEME_LIST,
	BRAVERY_PRAISE_PRESETS,
	DEFAULT_DIPLOMA_PRAISE_ID,
	DEFAULT_DIPLOMA_THEME_ID,
	declineRussianChildNameToDative,
	getBraveryDiplomaTheme,
	stripDoctorPrefix,
	stripHeroPrefix,
	type BraveryDiplomaThemeId,
	type BraveryPraisePresetId,
} from "./diploma/diplomaThemes";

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

const THEME_ICONS: Readonly<Record<BraveryDiplomaThemeId, React.ReactNode>> = {
	fairy: <Sparkles className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
	space: <Rocket className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
	lion: <Crown className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
};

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
	const effectiveDoctorName = stripDoctorPrefix(resolved.doctorName) || "Врач-стоматолог";
	const effectiveClinicName = resolved.clinicName;
	const effectiveDate = useMemo(
		() => visitDate || new Date().toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" }),
		[visitDate],
	);

	const defaultPraise = BRAVERY_PRAISE_PRESETS[0]?.text
		?? "За удивительную смелость, спокойствие в кресле у доктора и ослепительную улыбку!";

	const resolvedInitialHero = stripHeroPrefix(patientName?.trim() || resolved.patientName || "Юный пациент");
	const [heroName, setHeroName] = useState<string>(resolvedInitialHero);
	const [hasEditedHeroName, setHasEditedHeroName] = useState<boolean>(false);
	const [themeId, setThemeId] = useState<BraveryDiplomaThemeId>(DEFAULT_DIPLOMA_THEME_ID);
	const [praisePresetId, setPraisePresetId] = useState<BraveryPraisePresetId | null>(DEFAULT_DIPLOMA_PRAISE_ID);
	const [praiseText, setPraiseText] = useState<string>(defaultPraise);

	useEffect(() => {
		if (!isOpen) {
			setHasEditedHeroName(false);
			setThemeId(DEFAULT_DIPLOMA_THEME_ID);
			setPraisePresetId(DEFAULT_DIPLOMA_PRAISE_ID);
			setPraiseText(defaultPraise);
			return;
		}
		if (!hasEditedHeroName) {
			const nextHero = stripHeroPrefix(patientName?.trim() || resolved.patientName || "Юный пациент");
			setHeroName(nextHero);
		}
	}, [isOpen, patientName, resolved.patientName, hasEditedHeroName, defaultPraise]);

	const cleanHeroName = stripHeroPrefix(heroName) || "Юный пациент";
	const activeTheme = getBraveryDiplomaTheme(themeId);

	const handleSelectPraisePreset = useCallback((presetId: BraveryPraisePresetId) => {
		const preset = BRAVERY_PRAISE_PRESETS.find((item) => item.id === presetId);
		if (!preset) return;
		setPraisePresetId(presetId);
		setPraiseText(preset.text);
	}, []);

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
					patientName: cleanHeroName,
					patientAgeYears,
					doctorName: effectiveDoctorName,
					clinicName: effectiveClinicName,
					awardReasonRu: praiseText.trim() || defaultPraise,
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
	}, [patientId, cleanHeroName, patientAgeYears, effectiveDoctorName, effectiveClinicName, praiseText, defaultPraise]);

	const diplomaSummaryText = useMemo(() => {
		const dativeName = declineRussianChildNameToDative(cleanHeroName);
		return [
			`Диплом за храбрость № ${resolved.diplomaNumber}`,
			`Вручается ${dativeName} (${activeTheme.badgeRu})`,
			praiseText.trim() || defaultPraise,
			`${effectiveDoctorName} • ${effectiveClinicName} • ${effectiveDate}`,
		].join("\n");
	}, [resolved.diplomaNumber, cleanHeroName, activeTheme.badgeRu, praiseText, defaultPraise, effectiveDoctorName, effectiveClinicName, effectiveDate]);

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
		showToast("Диплом подготовлен для отправки в WhatsApp", "success");
	}, [persistBraveryDiploma, diplomaSummaryText, patientPhone]);

	const handleTelegram = useCallback(() => {
		void persistBraveryDiploma();
		const encoded = encodeURIComponent(diplomaSummaryText);
		const url = `https://t.me/share/url?url=&text=${encoded}`;
		if (typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer");
		showToast("Диплом подготовлен для отправки в Telegram", "success");
	}, [persistBraveryDiploma, diplomaSummaryText]);

	const handlePrint = useCallback(() => {
		void persistBraveryDiploma();
		printBraveryDiploma({
			heroName: cleanHeroName,
			patientAgeYears,
			effectiveDoctorName,
			doctorName: effectiveDoctorName,
			effectiveClinicName,
			clinicName: effectiveClinicName,
			effectiveDate,
			visitDate: effectiveDate,
			praiseText: praiseText.trim() || defaultPraise,
			diplomaNumber: resolved.diplomaNumber,
			themeId,
		});
	}, [
		persistBraveryDiploma,
		cleanHeroName,
		patientAgeYears,
		effectiveDoctorName,
		effectiveClinicName,
		effectiveDate,
		praiseText,
		defaultPraise,
		resolved.diplomaNumber,
		themeId,
	]);

	useEffect(() => {
		if (!isOpen) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Enter" && !e.shiftKey && e.target instanceof HTMLElement && e.target.tagName !== "TEXTAREA") {
				e.preventDefault();
				handlePrint();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [isOpen, handlePrint]);

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Диплом за храбрость"
			subtitle="Праздничный именной сертификат ребёнку после приёма"
			size="xl"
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
			<div
				data-testid="pediatric-hero-diploma-modal"
				className="grid grid-cols-1 lg:grid-cols-[310px_minmax(0,1fr)] gap-5 items-start"
			>
				{/* Live polygraphic certificate preview (first on mobile, right on desktop) */}
				<div className="order-1 lg:order-2 min-w-0">
					<PediatricBraveryDiplomaPreview
						effectiveClinicName={effectiveClinicName}
						heroName={cleanHeroName}
						patientAgeYears={patientAgeYears}
						praiseText={praiseText.trim() || defaultPraise}
						doctorName={effectiveDoctorName}
						effectiveDate={effectiveDate}
						diplomaNumber={resolved.diplomaNumber}
						themeId={themeId}
					/>
				</div>

				{/* Compact lazy-doctor controls (left on desktop, below preview on mobile) */}
				<div className="order-2 lg:order-1 min-w-0 flex flex-col gap-3.5 pb-2">
					<div className="order-2 lg:order-1">
						<DenteInput
							id="diploma-hero-input"
							label="Имя ребёнка"
							value={heroName}
							onChange={(e) => {
								setHasEditedHeroName(true);
								setHeroName(e.target.value);
							}}
							onClear={() => {
								setHasEditedHeroName(true);
								setHeroName("");
							}}
							placeholder="Например, Артём Смирнов"
							data-testid="diploma-hero-name-input"
						/>
					</div>

					<div className="order-1 lg:order-2 space-y-1.5">
						<span className="block text-xs font-medium leading-4 text-[var(--ink-2)]">
							Оформление диплома
						</span>
						<div className="flex flex-wrap gap-1.5" role="group" aria-label="Оформление диплома">
							{BRAVERY_DIPLOMA_THEME_LIST.map((themeItem) => {
								const isSelected = themeItem.id === themeId;
								return (
									<DenteButton
										key={themeItem.id}
										variant="secondary"
										size="sm"
										aria-pressed={isSelected}
										leftIcon={THEME_ICONS[themeItem.id]}
										onClick={() => setThemeId(themeItem.id)}
										className={
											isSelected
												? "max-sm:!px-2.5 max-sm:!text-[13px] max-sm:!gap-1 border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--ink)] font-semibold"
												: "max-sm:!px-2.5 max-sm:!text-[13px] max-sm:!gap-1"
										}
										data-testid={`diploma-theme-btn-${themeItem.id}`}
									>
										{themeItem.label}
									</DenteButton>
								);
							})}
						</div>
					</div>

					<div className="order-4 lg:order-3 space-y-1.5">
						<span className="block text-xs font-medium leading-4 text-[var(--ink-2)]">
							Повод награждения
						</span>
						<div className="flex flex-wrap gap-1.5" role="group" aria-label="Повод награждения">
							{BRAVERY_PRAISE_PRESETS.map((preset) => {
								const isSelected = preset.id === praisePresetId;
								return (
									<DenteButton
										key={preset.id}
										variant="secondary"
										size="sm"
										aria-pressed={isSelected}
										onClick={() => handleSelectPraisePreset(preset.id)}
										className={
											isSelected
												? "max-sm:!px-2.5 max-sm:!text-[13px] border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--ink)] font-semibold"
												: "max-sm:!px-2.5 max-sm:!text-[13px]"
										}
										data-testid={`diploma-praise-btn-${preset.id}`}
									>
										{preset.label}
									</DenteButton>
								);
							})}
						</div>
					</div>

					<div className="order-3 lg:order-4">
						<DenteTextarea
							id="diploma-praise-textarea"
							label="Поздравление от врача"
							rows={3}
							value={praiseText}
							onChange={(e) => {
								setPraisePresetId(null);
								setPraiseText(e.target.value);
							}}
							placeholder="Тёплые слова ребёнку за смелость"
							data-testid="diploma-praise-input"
						/>
					</div>

					<div className="order-5 space-y-1.5 pt-1">
						<span className="block text-xs font-medium leading-4 text-[var(--ink-2)]">
							Отправить родителям
						</span>
						<div className="flex flex-wrap items-center gap-2">
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={handleWhatsApp}
								leftIcon={<MessageCircle className="w-3.5 h-3.5 shrink-0" />}
								data-testid="btn-whatsapp-diploma"
								title="Отправить родителям в WhatsApp"
							>
								WhatsApp
							</DenteButton>

							<DenteButton
								variant="secondary"
								size="sm"
								onClick={handleTelegram}
								leftIcon={<Send className="w-3.5 h-3.5 shrink-0" />}
								data-testid="btn-telegram-diploma"
								title="Отправить в Telegram"
							>
								Telegram
							</DenteButton>

							<DenteButton
								variant="secondary"
								size="sm"
								onClick={handleCopyDiplomaText}
								leftIcon={<Copy className="w-3.5 h-3.5 shrink-0" />}
								data-testid="btn-copy-diploma-text"
							>
								Копировать
							</DenteButton>
						</div>
					</div>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};

export default PediatricBraveryDiplomaModal;
