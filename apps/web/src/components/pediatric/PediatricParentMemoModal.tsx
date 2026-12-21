import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { DenteButton } from "../ui/DenteButton";
import { showToast } from "../GlobalToast";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	fetchParentMemosApi,
	formatPediatricApiError,
	isAbortError,
	isIgnorableHydrationStatus,
	saveParentMemoApi,
	type ParentMemoRecordDto,
} from "../../services/pediatric/pediatricApi";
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
	const [pulpotomyTooth, setPulpotomyTooth] = useState<number | undefined>(initialPulpotomy?.toothNumber);
	const [hasFissureSealing, setHasFissureSealing] = useState<boolean>(Boolean(initialFissureSealing));
	const [fissureTeeth, setFissureTeeth] = useState<string>((initialFissureSealing?.teethNumbers ?? [16, 26, 36, 46]).join(", "));
	const [hasSilvering, setHasSilvering] = useState<boolean>(Boolean(initialSilvering));
	const [silveringTeeth, setSilveringTeeth] = useState<string>((initialSilvering?.teethNumbers ?? [51, 52, 61, 62]).join(", "));
	const [hasTrauma, setHasTrauma] = useState<boolean>(initialTrauma);
	const [hasSpaceMaintainer, setHasSpaceMaintainer] = useState<boolean>(initialSpaceMaintainer);
	const [customNotes, setCustomNotes] = useState<string>("");
	const [lastSavedMemo, setLastSavedMemo] = useState<ParentMemoRecordDto | null>(null);
	const [hydrateError, setHydrateError] = useState<string | null>(null);
	const [hydrateAttempt, setHydrateAttempt] = useState<number>(0);
	const isDirtyRef = useRef<boolean>(false);
	const trimmedPatientId = patientId?.trim() ?? "";
	const hasExplicitInitialProcedures = Boolean(
		initialPulpotomy ||
			initialFissureSealing ||
			initialSilvering ||
			initialTrauma ||
			initialSpaceMaintainer,
	);

	const applySavedMemo = useCallback((memo: ParentMemoRecordDto) => {
		if (memo.franklRating === 1 || memo.franklRating === 2 || memo.franklRating === 3 || memo.franklRating === 4) {
			setFrankl(memo.franklRating);
		}
		if (memo.hasAnesthesia !== undefined) setHasAnesthesia(memo.hasAnesthesia);
		if (memo.hasPulpotomy !== undefined) setHasPulpotomy(memo.hasPulpotomy);
		if (memo.pulpotomyTooth !== undefined) setPulpotomyTooth(memo.pulpotomyTooth);
		if (memo.hasFissureSealing !== undefined) setHasFissureSealing(memo.hasFissureSealing);
		if (memo.fissureTeeth !== undefined) setFissureTeeth(memo.fissureTeeth);
		if (memo.hasSilvering !== undefined) setHasSilvering(memo.hasSilvering);
		if (memo.silveringTeeth !== undefined) setSilveringTeeth(memo.silveringTeeth);
		if (memo.customNotes !== undefined) setCustomNotes(memo.customNotes);
	}, []);

	const initialFissureTeethKey = (initialFissureSealing?.teethNumbers ?? [16, 26, 36, 46]).join(", ");
	const initialSilveringTeethKey = (initialSilvering?.teethNumbers ?? [51, 52, 61, 62]).join(", ");
	const initialPulpotomyFlag = Boolean(initialPulpotomy);
	const initialPulpotomyToothNum = initialPulpotomy?.toothNumber;
	const initialFissureFlag = Boolean(initialFissureSealing);
	const initialSilveringFlag = Boolean(initialSilvering);

	const resetDraft = useCallback(() => {
		isDirtyRef.current = false;
		setFrankl(initialFrankl);
		setHasAnesthesia(true);
		setHasPulpotomy(initialPulpotomyFlag);
		setPulpotomyTooth(initialPulpotomyToothNum);
		setHasFissureSealing(initialFissureFlag);
		setFissureTeeth(initialFissureTeethKey);
		setHasSilvering(initialSilveringFlag);
		setSilveringTeeth(initialSilveringTeethKey);
		setHasTrauma(initialTrauma);
		setHasSpaceMaintainer(initialSpaceMaintainer);
		setCustomNotes("");
		setLastSavedMemo(null);
		setHydrateError(null);
	}, [
		initialFrankl,
		initialPulpotomyFlag,
		initialPulpotomyToothNum,
		initialFissureFlag,
		initialFissureTeethKey,
		initialSilveringFlag,
		initialSilveringTeethKey,
		initialTrauma,
		initialSpaceMaintainer,
	]);

	const handleClose = useCallback(() => {
		resetDraft();
		onClose();
	}, [resetDraft, onClose]);

	const prevPatientIdRef = useRef<string>(trimmedPatientId);
	useEffect(() => {
		if (prevPatientIdRef.current !== trimmedPatientId) {
			prevPatientIdRef.current = trimmedPatientId;
			resetDraft();
		}
	}, [trimmedPatientId, resetDraft]);

	useEffect(() => {
		if (!isOpen) {
			resetDraft();
			return;
		}
		if (!trimmedPatientId) return;
		const controller = new AbortController();
		setHydrateError(null);

		fetchParentMemosApi(trimmedPatientId, controller.signal)
			.then((memos) => {
				if (controller.signal.aborted) return;
				const latest = memos[0];
				if (!latest) {
					setLastSavedMemo(null);
					return;
				}
				setLastSavedMemo(latest);
				if (!isDirtyRef.current && !hasExplicitInitialProcedures) {
					applySavedMemo(latest);
				}
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted || isAbortError(err) || isIgnorableHydrationStatus(err)) {
					return;
				}
				clientLogger.warn("[parent-memo] Failed to hydrate saved parent memos", err, { module: "PediatricParentMemoModal" });
				setHydrateError(
					formatPediatricApiError(
						err,
						"Не удалось загрузить прошлую памятку. Можно заполнить новую или повторить попытку.",
					),
				);
			});

		return () => {
			controller.abort();
		};
	}, [isOpen, trimmedPatientId, hydrateAttempt, hasExplicitInitialProcedures, applySavedMemo, resetDraft]);

	const handleSetFrankl = useCallback((value: FranklRating) => {
		isDirtyRef.current = true;
		setFrankl(value);
	}, []);
	const handleSetHasAnesthesia = useCallback((value: boolean) => {
		isDirtyRef.current = true;
		setHasAnesthesia(value);
	}, []);
	const handleSetHasPulpotomy = useCallback((value: boolean) => {
		isDirtyRef.current = true;
		setHasPulpotomy(value);
	}, []);
	const handleSetPulpotomyTooth = useCallback((value: number | undefined) => {
		isDirtyRef.current = true;
		setPulpotomyTooth(value);
	}, []);
	const handleSetHasFissureSealing = useCallback((value: boolean) => {
		isDirtyRef.current = true;
		setHasFissureSealing(value);
	}, []);
	const handleSetFissureTeeth = useCallback((value: string) => {
		isDirtyRef.current = true;
		setFissureTeeth(value);
	}, []);
	const handleSetHasSilvering = useCallback((value: boolean) => {
		isDirtyRef.current = true;
		setHasSilvering(value);
	}, []);
	const handleSetSilveringTeeth = useCallback((value: string) => {
		isDirtyRef.current = true;
		setSilveringTeeth(value);
	}, []);
	const handleSetHasTrauma = useCallback((value: boolean) => {
		isDirtyRef.current = true;
		setHasTrauma(value);
	}, []);
	const handleSetHasSpaceMaintainer = useCallback((value: boolean) => {
		isDirtyRef.current = true;
		setHasSpaceMaintainer(value);
	}, []);
	const handleSetCustomNotes = useCallback((value: string) => {
		isDirtyRef.current = true;
		setCustomNotes(value);
	}, []);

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
		if (!trimmedPatientId) return;
		const idempotencyKey = generateUuidV7();
		try {
			const persisted = await saveParentMemoApi(
				trimmedPatientId,
				{
					patientName,
					patientPhone,
					patientAgeYears,
					doctorName,
					clinicName: effectiveClinicName,
					clinicPhone: effectiveClinicPhone,
					franklRating: frankl,
					hasAnesthesia,
					hasPulpotomy,
					pulpotomyTooth: hasPulpotomy && pulpotomyTooth !== undefined ? pulpotomyTooth : undefined,
					hasFissureSealing,
					fissureTeeth: hasFissureSealing ? fissureTeeth : undefined,
					hasSilvering,
					silveringTeeth: hasSilvering ? silveringTeeth : undefined,
					customNotes: customNotes.trim() ? customNotes : undefined,
					memoText,
					issuedDateIso: new Date().toISOString(),
				},
				idempotencyKey,
			);
			setLastSavedMemo(persisted);
		} catch (err: unknown) {
			clientLogger.warn("[parent-memo] Failed to persist parent memo", err, { module: "PediatricParentMemoModal" });
			showToast(
				formatPediatricApiError(
					err,
					"Не удалось сохранить памятку на сервере. Текст остался в окне — можно напечатать или повторить.",
				),
				"warning",
			);
		}
	}, [trimmedPatientId, patientName, patientPhone, patientAgeYears, doctorName, effectiveClinicName, effectiveClinicPhone, frankl, hasAnesthesia, hasPulpotomy, pulpotomyTooth, hasFissureSealing, fissureTeeth, hasSilvering, silveringTeeth, customNotes, memoText]);

	const handleCopy = useCallback(() => {
		void copyToClinicClipboard(memoText).then((ok) => {
			if (ok) {
				showToast("Текст памятки скопирован в буфер обмена", "success");
			} else {
				clientLogger.warn("[parent-memo] Failed to copy memo text", undefined, { module: "PediatricParentMemoModal" });
				showToast("Не удалось скопировать текст памятки", "warning");
			}
		});
	}, [memoText]);

	const handleWhatsApp = useCallback(() => {
		void persistParentMemo();
		const cleanPhone = (patientPhone || "").replace(/\D/g, "");
		const encoded = encodeURIComponent(memoText);
		const url = cleanPhone ? `https://wa.me/${cleanPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
		if (typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer");
		showToast("Памятка открыта для отправки в WhatsApp", "success");
	}, [memoText, patientPhone, persistParentMemo]);

	const handleTelegram = useCallback(() => {
		void persistParentMemo();
		const encoded = encodeURIComponent(memoText);
		const url = `https://t.me/share/url?url=&text=${encoded}`;
		if (typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer");
		showToast("Памятка подготовлена для отправки в Telegram", "success");
	}, [memoText, persistParentMemo]);

	const handlePrint = useCallback(() => {
		void persistParentMemo();
		printParentMemo({ patientName, memoText, clinicName: effectiveClinicName, doctorName, clinicPhone: effectiveClinicPhone });
		if (onApplyFrankl) onApplyFrankl(frankl);
	}, [effectiveClinicName, effectiveClinicPhone, doctorName, frankl, memoText, onApplyFrankl, patientName, persistParentMemo]);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleClose}
			title="Памятка родителям после приёма"
			size="lg"
			closeOnBackdrop={false}
			footer={
				<PediatricParentMemoFooter onCopy={handleCopy} onWhatsApp={handleWhatsApp} onTelegram={handleTelegram} onPrint={handlePrint} />
			}
		>
			<div className="space-y-3">
				{hydrateError && (
					<div
						role="alert"
						data-testid="parent-memo-hydrate-error"
						className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink-2)]"
					>
						<span className="min-w-0 flex-1">{hydrateError}</span>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => setHydrateAttempt((prev) => prev + 1)}
							data-testid="parent-memo-hydrate-retry-btn"
						>
							Повторить
						</DenteButton>
					</div>
				)}
				{lastSavedMemo && !hydrateError && (
					<div
						data-testid="parent-memo-last-saved-info"
						className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-2)]"
					>
						<span>Последняя памятка выдана: {lastSavedMemo.issueDateRu}</span>
						{(hasExplicitInitialProcedures || isDirtyRef.current) && (
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => {
									isDirtyRef.current = true;
									applySavedMemo(lastSavedMemo);
								}}
								data-testid="parent-memo-load-previous-btn"
							>
								Подставить прошлую
							</DenteButton>
						)}
					</div>
				)}
				<PediatricParentMemoForm
					frankl={frankl}
					setFrankl={handleSetFrankl}
					hasAnesthesia={hasAnesthesia}
					setHasAnesthesia={handleSetHasAnesthesia}
					hasPulpotomy={hasPulpotomy}
					setHasPulpotomy={handleSetHasPulpotomy}
					pulpotomyTooth={pulpotomyTooth}
					setPulpotomyTooth={handleSetPulpotomyTooth}
					hasFissureSealing={hasFissureSealing}
					setHasFissureSealing={handleSetHasFissureSealing}
					fissureTeeth={fissureTeeth}
					setFissureTeeth={handleSetFissureTeeth}
					hasSilvering={hasSilvering}
					setHasSilvering={handleSetHasSilvering}
					silveringTeeth={silveringTeeth}
					setSilveringTeeth={handleSetSilveringTeeth}
					hasTrauma={hasTrauma}
					setHasTrauma={handleSetHasTrauma}
					hasSpaceMaintainer={hasSpaceMaintainer}
					setHasSpaceMaintainer={handleSetHasSpaceMaintainer}
					customNotes={customNotes}
					setCustomNotes={handleSetCustomNotes}
				/>
			</div>
		</ResponsiveModalSurface>
	);
};

export default PediatricParentMemoModal;
