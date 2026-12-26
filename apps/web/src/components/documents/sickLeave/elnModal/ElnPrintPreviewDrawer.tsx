import React from "react";
import { Printer } from "lucide-react";
import { sanitizePrintHtml } from "@dental/shared";
import { DenteButton } from "../../../ui/index.js";
import { generateSickLeavePatientMemoHtml } from "../sickLeaveElnEngine";
import type { ElnPrintPreviewDrawerProps } from "./types";

export function ElnPrintPreviewDrawer({
	formState,
	patientData,
	onPrintMemo
}: ElnPrintPreviewDrawerProps) {
	return (
		<div className="sick-leave-body">
			<div className="flex items-center justify-between pb-2">
				<h4 className="sick-leave-section-title">
					<Printer size={16} />
					Печатная справка и памятка пациенту (А5 и А4)
				</h4>
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={onPrintMemo}
					leftIcon={<Printer className="w-4 h-4" />}
				>
					Печать справки
				</DenteButton>
			</div>
			<div
				className="sick-leave-memo-preview-wrap"
				dangerouslySetInnerHTML={{
					__html: sanitizePrintHtml(generateSickLeavePatientMemoHtml(formState, patientData))
				}}
			/>
		</div>
	);
}
