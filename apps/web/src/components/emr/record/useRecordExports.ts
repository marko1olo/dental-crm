import { useCallback } from "react";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import type { MedicalRecordData } from "../types/recordDataTypes";
import {
	generateMedicalRecordPrintHtml,
	generateMedicalRecordXmlCda,
	generateMedicalRecordJsonExport,
	generateMedicalRecordPlainText,
} from "../clinicalDiaryMath";

interface UseRecordExportsParams {
	formData: MedicalRecordData;
	effectiveIsDraft: boolean;
	setCopiedToast: React.Dispatch<React.SetStateAction<boolean>>;
}

export function useRecordExports({ formData, effectiveIsDraft, setCopiedToast }: UseRecordExportsParams) {
	const handlePrint = useCallback(() => {
		const html = generateMedicalRecordPrintHtml(formData, {
			scaleRatio: 1.0,
			isLocked: !effectiveIsDraft,
			isDraft: effectiveIsDraft,
			status: effectiveIsDraft ? "draft" : "signed",
		});
		const printFrame = document.createElement("iframe");
		printFrame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:none;";
		document.body.appendChild(printFrame);
		const doc = printFrame.contentWindow?.document;
		if (doc) {
			doc.open();
			doc.write(html);
			doc.close();
			printFrame.contentWindow?.focus();
			setTimeout(() => {
				printFrame.contentWindow?.print();
				setTimeout(() => document.body.removeChild(printFrame), 1500);
			}, 400);
		}
	}, [formData, effectiveIsDraft]);

	const handleExportXml = useCallback(() => {
		const blob = new Blob([generateMedicalRecordXmlCda(formData)], { type: "application/xml;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");
		try {
			link.href = url;
			link.download = `MedicalRecord_${formData.passport.medicalCardNumber}_EGISZ.xml`;
			document.body.appendChild(link);
			link.click();
		} finally {
			link.remove();
			URL.revokeObjectURL(url);
		}
	}, [formData]);

	const handleExportJson = useCallback(() => {
		const blob = new Blob([generateMedicalRecordJsonExport(formData)], { type: "application/json;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");
		try {
			link.href = url;
			link.download = `MedicalRecord_${formData.passport.medicalCardNumber}.json`;
			document.body.appendChild(link);
			link.click();
		} finally {
			link.remove();
			URL.revokeObjectURL(url);
		}
	}, [formData]);

	const handleCopyText = useCallback(() => {
		void copyToClinicClipboard(generateMedicalRecordPlainText(formData)).then((ok) => {
			if (!ok) {
				clientLogger.warn("EMR plain text clipboard copy failed");
				showToast("Не удалось скопировать текст медицинской карты в буфер обмена", "error", 3500);
				return;
			}
			setCopiedToast(true);
			setTimeout(() => setCopiedToast(false), 2500);
		});
	}, [formData, setCopiedToast]);

	return { handlePrint, handleExportXml, handleExportJson, handleCopyText };
}
