import React, { useMemo } from "react";
import { generateQrCodeSvg } from "@dental/shared";
import { detectMutuallyExclusiveToothProcedures } from "../starProtocolValidationEngine";
import { SignatureLegalAndConflicts } from "./SignatureLegalAndConflicts";
import { SignatureMethodTabs } from "./SignatureMethodTabs";
import { SignatureModalFooter } from "./SignatureModalFooter";
import { SignaturePaperBlock } from "./SignaturePaperBlock";
import { SignaturePlanSummary } from "./SignaturePlanSummary";
import { SignatureQrBlock } from "./SignatureQrBlock";
import { SignatureSmsBlock } from "./SignatureSmsBlock";
import { ResponsiveModalSurface } from "../../ui/ResponsiveModalSurface";
import type { TreatmentPlanSignatureModalProps } from "./types";
import { useSignatureModalLogic } from "./useSignatureModalLogic";
import { clientLogger } from "../../../services/logging/clientLogger";

export const TreatmentPlanSignatureModalView: React.FC<TreatmentPlanSignatureModalProps> = (props) => {
	const { isOpen, tier, patientName, patientId, planId, onClose, doctorFullName = "Лечащий врач стоматолог", clinicName = "Стоматологическая клиника ДЕНТЕ" } = props;

	const logic = useSignatureModalLogic(props);

	const allItems = useMemo(() => (tier?.stages ? tier.stages.flatMap((s) => s.items) : []), [tier]);
	const conflicts = useMemo(() => detectMutuallyExclusiveToothProcedures(allItems), [allItems]);

	const qrSvg = useMemo(() => {
		try {
			const targetPlanId = planId || tier.tierId || "draft";
			const verifyUrl = `https://dente.clinic/portal/sign?planId=${encodeURIComponent(targetPlanId)}&patientId=${encodeURIComponent(patientId)}`;
			return generateQrCodeSvg(verifyUrl, { size: 160 });
		} catch (err) {
			clientLogger.warn("[TreatmentPlanSignatureModalView] Failed to render verification QR SVG", err);
			return "";
		}
	}, [planId, tier?.tierId, patientId]);

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			size="lg"
			title="Подписание плана лечения"
			subtitle="Информированное добровольное согласие пациента на лечение"
			testId="treatment-plan-signature-modal"
			footer={
				<SignatureModalFooter
					isSubmitting={logic.isSubmitting}
					signMethod={logic.signMethod}
					smsSent={logic.smsSent}
					hasConflicts={conflicts.length > 0}
					onClose={onClose}
					onPaperConfirm={logic.handlePaperConfirm}
					onConfirmAgreement={() => logic.handleConfirmAgreement()}
				/>
			}
		>
			<SignaturePlanSummary tier={tier} patientName={patientName} />

			<SignatureMethodTabs
				signMethod={logic.signMethod}
				onSelectMethod={(method) => {
					logic.setSignMethod(method);
					logic.setErrorText(null);
				}}
			/>

			{logic.signMethod === "sms" && (
				<SignatureSmsBlock
					phone={logic.phone}
					setPhone={logic.setPhone}
					smsCode={logic.smsCode}
					setSmsCode={logic.setSmsCode}
					smsSent={logic.smsSent}
					countdown={logic.countdown}
					isRequestingSms={logic.isRequestingSms}
					onRequestSmsCode={logic.handleRequestSmsCode}
				/>
			)}

			{logic.signMethod === "qr" && <SignatureQrBlock qrSvg={qrSvg} />}

			{logic.signMethod === "paper" && <SignaturePaperBlock signatureBase64={logic.signatureBase64} />}

			<SignatureLegalAndConflicts
				clinicName={clinicName}
				doctorFullName={doctorFullName}
				conflicts={conflicts}
				termsAccepted={logic.termsAccepted}
				setTermsAccepted={logic.setTermsAccepted}
				errorText={logic.errorText}
			/>
		</ResponsiveModalSurface>
	);
};
