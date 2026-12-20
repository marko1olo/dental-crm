import { useEffect, useRef, useState } from "react";
import {
	SickLeaveFormState,
	SickLeavePatientData,
	SickLeaveValidationResult,
	generateSickLeavePatientMemoHtml,
	generateEmrDiarySnippet
} from "../sickLeaveElnEngine";
import { showToast } from "../../../GlobalToast";
import { copyToClinicClipboard } from "../../../ui/CopyableValue";
import { DentePrintEngine } from "../../../print/DentePrintEngine";

interface UseSickLeaveActionsParams {
	formState: SickLeaveFormState;
	patientData: SickLeavePatientData;
	validation: SickLeaveValidationResult;
	onClose: () => void;
	onApplyToDiary?: ((diarySnippet: string, form: SickLeaveFormState) => void) | undefined;
}

const COPY_FEEDBACK_RESET_MS = 2000;

export function useSickLeaveActions({
	formState,
	patientData,
	validation,
	onClose,
	onApplyToDiary
}: UseSickLeaveActionsParams) {
	const [isCopiedDiary, setIsCopiedDiary] = useState<boolean>(false);
	const [isSfrSent, setIsSfrSent] = useState<boolean>(false);
	const copyResetTimerRef = useRef<number | null>(null);

	useEffect(() => {
		return () => {
			if (copyResetTimerRef.current !== null) {
				window.clearTimeout(copyResetTimerRef.current);
				copyResetTimerRef.current = null;
			}
		};
	}, []);

	const handleCopyDiarySnippet = () => {
		const isDraft = !validation.isValid;
		const snippet = generateEmrDiarySnippet(formState, patientData, isDraft);
		void copyToClinicClipboard(snippet).then(
			(ok) => {
				if (!ok) {
					showToast("Не удалось скопировать запись ЭЛН в буфер обмена", "error");
					return;
				}
				setIsCopiedDiary(true);
				if (copyResetTimerRef.current !== null) {
					window.clearTimeout(copyResetTimerRef.current);
				}
				copyResetTimerRef.current = window.setTimeout(() => {
					copyResetTimerRef.current = null;
					setIsCopiedDiary(false);
				}, COPY_FEEDBACK_RESET_MS);
				if (isDraft) {
					showToast("Черновик записи ЭЛН скопирован в буфер (требуется завершить оформление)", "info");
				} else {
					showToast("Запись ЭЛН скопирована в буфер обмена", "success");
				}
			},
			() => {
				showToast("Не удалось скопировать запись ЭЛН в буфер обмена", "error");
			},
		);
	};

	const handleApplyDiary = () => {
		const isDraft = !validation.isValid;
		const snippet = generateEmrDiarySnippet(formState, patientData, isDraft);
		if (onApplyToDiary) {
			onApplyToDiary(snippet, formState);
		}
		if (isDraft) {
			showToast("В дневник приёма вставлен черновик ЭЛН (требуется завершить оформление)", "info");
		} else {
			showToast("Запись об ЭЛН успешно вставлена в дневник приёма", "success");
		}
		onClose();
	};

	const handlePrintMemo = () => {
		const html = generateSickLeavePatientMemoHtml(formState, patientData);
		DentePrintEngine.printHtml(html, {
			iframeId: "dente-sick-leave-print-iframe",
			title: "Справка о временной нетрудоспособности",
		});
		showToast("Справка о временной нетрудоспособности отправлена на печать", "success");
	};

	const handleSendSfr = () => {
		setIsSfrSent(true);
		showToast("Листок нетрудоспособности зарегистрирован", "success");
		setTimeout(() => setIsSfrSent(false), 3000);
	};

	return {
		isCopiedDiary,
		isSfrSent,
		handleCopyDiarySnippet,
		handleApplyDiary,
		handlePrintMemo,
		handleSendSfr
	};
}
