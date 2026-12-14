import { clientLogger } from "../../../services/logging/clientLogger";
import {
	confirmPlanPepSignatureApi,
	requestPlanPepSmsCodeApi,
} from "../../../services/treatmentPlansApi";
import { showToast } from "../../GlobalToast";

export async function requestSmsCodeApi(planId: string | null | undefined, phone: string, patientName: string): Promise<string | null> {
	if (!planId) {
		const msg = "Идентификатор плана лечения не определен. Сохраните план перед отправкой СМС-кода.";
		showToast(msg, "warning");
		return msg;
	}
	try {
		await requestPlanPepSmsCodeApi(planId, { phone, signerName: patientName });
		showToast("Проверочный СМС-код отправлен на телефон пациента", "info");
		return null;
	} catch (err) {
		clientLogger.warn("[signatureApiHandlers] requestSmsCode error", { error: String(err) });
		const errMsg =
			err instanceof Error && err.message
				? err.message
				: "Ошибка отправки проверочного СМС-кода.";
		showToast(errMsg, "warning");
		return errMsg;
	}
}

export async function confirmSignatureApi(
	planId: string | null | undefined,
	signMethod: string,
	smsCode: string,
	phone: string,
	patientName: string,
	signatureBase64: string,
): Promise<void> {
	if (!planId) {
		throw new Error("Идентификатор плана лечения не определен. Сохраните план перед подтверждением.");
	}
	await confirmPlanPepSignatureApi(planId, {
		method: signMethod === "paper" ? "paper" : signMethod === "qr" ? "qr_touch" : "sms",
		code: smsCode.trim(),
		phone,
		signerName: patientName,
		signatureBase64,
	});
}
