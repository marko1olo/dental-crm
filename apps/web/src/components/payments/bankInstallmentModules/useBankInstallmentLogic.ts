import { useMemo, useState } from "react";
import { generateUuidV7, kopecksToRubles } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import { createInstallmentContractRawRequest } from "../../../services/cashboxApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	BANK_INSTALLMENT_PROVIDERS,
	type BankInstallmentCalculationResult,
	type BankInstallmentProviderId,
	calculateBankInstallment,
	generateBankInstallmentDeepLink,
} from "../bankInstallmentEngine";
import type { BankInstallmentQrModalProps } from "./types";

export const useBankInstallmentLogic = (props: BankInstallmentQrModalProps) => {
	const {
		stageTitle = "Комплексный этап лечения",
		stageNumber,
		stageAmountKopecks,
		patientId = "",
		patientName = "",
		patientPhone = "",
		clinicName = "",
		clinicInn = "",
		planId,
	} = props;

	const [selectedProvider, setSelectedProvider] =
		useState<BankInstallmentProviderId>("sberbank");
	const [selectedTerm, setSelectedTerm] = useState<number>(12);
	const [isCopied, setIsCopied] = useState<boolean>(false);
	const [isSmsSent, setIsSmsSent] = useState<boolean>(false);
	const [isApprovedState, setIsApprovedState] = useState<boolean>(false);

	const clinicLocale = useClinicLocale();
	const clinicTimezone = useEffectiveClinicTimezone();
	const effectiveCurrency = props.currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		props.locale ??
		(props.currencyCode !== undefined && props.currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const activeProviderConfig = BANK_INSTALLMENT_PROVIDERS[selectedProvider];

	const calculation: BankInstallmentCalculationResult = useMemo(() => {
		return calculateBankInstallment(
			stageAmountKopecks,
			selectedProvider,
			selectedTerm,
			{
				clinicTimezone,
				currencyCode: effectiveCurrency,
				...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
			},
		);
	}, [stageAmountKopecks, selectedProvider, selectedTerm, clinicTimezone, effectiveCurrency, effectiveLocale]);

	const linkData = useMemo(() => {
		return generateBankInstallmentDeepLink({
			providerId: selectedProvider,
			amountRub: calculation.totalRub,
			stageTitle,
			stageNumber,
			patientId,
			patientName,
			patientPhone,
			clinicInn,
			clinicName,
			planId,
			termMonths: selectedTerm,
			currencyCode: effectiveCurrency,
			...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
		});
	}, [
		selectedProvider,
		calculation.totalRub,
		stageTitle,
		stageNumber,
		patientId,
		patientName,
		patientPhone,
		clinicInn,
		clinicName,
		planId,
		selectedTerm,
		effectiveCurrency,
		effectiveLocale,
	]);

	const handleProviderChange = (providerId: BankInstallmentProviderId) => {
		setSelectedProvider(providerId);
		const cfg = BANK_INSTALLMENT_PROVIDERS[providerId];
		setSelectedTerm(cfg.defaultTermMonths);
		setIsApprovedState(false);
	};

	const handleCopyLink = async () => {
		const textToCopy = linkData.deepLinkUrl || linkData.formattedSmsText;
		const ok = await copyToClinicClipboard(textToCopy);
		if (ok) {
			setIsCopied(true);
			showToast(
				linkData.deepLinkUrl
					? "Ссылка на банковскую рассрочку скопирована в буфер обмена"
					: "Текст с расчётом рассрочки скопирован в буфер обмена",
				"success",
			);
			setTimeout(() => setIsCopied(false), 2500);
		} else {
			showToast(
				linkData.deepLinkUrl ? "Не удалось скопировать ссылку" : "Не удалось скопировать текст",
				"error",
			);
		}
	};

	const handleSendSms = async () => {
		const cleanPhone = patientPhone?.trim() ?? "";
		if (!cleanPhone) {
			showToast(
				"Укажите номер телефона пациента в карточке для отправки ссылки",
				"warning",
				3500,
			);
			return;
		}
		if (!patientId?.trim()) {
			const copied = await copyToClinicClipboard(linkData.formattedSmsText);
			showToast(
				copied
					? `СМС-отправка доступна из карты пациента. Текст со ссылкой для ${cleanPhone} скопирован в буфер обмена`
					: `СМС-отправка доступна из карты пациента. Не удалось скопировать текст для ${cleanPhone}`,
				copied ? "info" : "warning",
				4000,
			);
			return;
		}
		try {
			const res = await fetch("/api/chat/sms/send", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					patientId,
					message: linkData.formattedSmsText,
				}),
			});
			if (res.ok) {
				setIsSmsSent(true);
				showToast(
					`Ссылка на оформление рассрочки отправлена на номер ${cleanPhone}`,
					"success",
					4000,
				);
				setTimeout(() => setIsSmsSent(false), 4000);
			} else {
				const copied = await copyToClinicClipboard(linkData.formattedSmsText);
				showToast(
					copied
						? `СМС-шлюз офлайн. Текст со ссылкой для ${cleanPhone} скопирован в буфер обмена`
						: `СМС-шлюз офлайн. Не удалось скопировать текст для ${cleanPhone}`,
					copied ? "info" : "warning",
					4000,
				);
			}
		} catch {
			const copied = await copyToClinicClipboard(linkData.formattedSmsText);
			showToast(
				copied
					? `СМС-шлюз офлайн. Текст со ссылкой для ${cleanPhone} скопирован в буфер обмена`
					: `СМС-шлюз офлайн. Не удалось скопировать текст для ${cleanPhone}`,
				copied ? "info" : "warning",
				4000,
			);
		}
	};

	const [isSubmittingApproval, setIsSubmittingApproval] = useState<boolean>(false);

	const handleApproveInstallment = async () => {
		if (isSubmittingApproval) return;
		const cleanPatientId = patientId?.trim() ?? "";
		const isUuidPatient =
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
				cleanPatientId,
			);
		if (!isUuidPatient) {
			showToast(
				"Выберите пациента из карты клиники, чтобы зарегистрировать одобренную банком рассрочку.",
				"warning",
				4000,
			);
			return;
		}
		setIsSubmittingApproval(true);
		try {
			const mutationId = generateUuidV7();
			const allowedTerms = [3, 6, 10, 12, 18, 24] as const;
			const normalizedMonths =
				allowedTerms.reduce((best, curr) =>
					Math.abs(curr - selectedTerm) < Math.abs(best - selectedTerm)
						? curr
						: best,
				);
			const res = await createInstallmentContractRawRequest(
				{
					patientId: cleanPatientId,
					totalAmountRub: Math.max(1, kopecksToRubles(stageAmountKopecks)),
					downPaymentRub: 0,
					monthsCount: normalizedMonths,
					notes: `Банковская рассрочка (${activeProviderConfig.name}): ${stageTitle}`,
				},
				{
					idempotencyKey: mutationId,
					headers: { "X-Idempotency-Key": mutationId },
				},
			);
			let parsedBody: {
				data?: { contract?: { id?: string; contractNumber?: string } };
				contract?: { id?: string; contractNumber?: string };
				message?: string;
			} | null = null;
			try {
				const raw: unknown = await res.json();
				const extractContractRef = (
					value: unknown,
				): { id?: string; contractNumber?: string } | undefined => {
					if (!value || typeof value !== "object") return undefined;
					const ref: { id?: string; contractNumber?: string } = {};
					if ("id" in value && typeof value.id === "string") ref.id = value.id;
					if ("contractNumber" in value && typeof value.contractNumber === "string") {
						ref.contractNumber = value.contractNumber;
					}
					return ref;
				};
				if (raw && typeof raw === "object") {
					const dataField = "data" in raw ? raw.data : undefined;
					const dataContract =
						dataField && typeof dataField === "object" && "contract" in dataField
							? extractContractRef(dataField.contract)
							: undefined;
					const rootContract =
						"contract" in raw ? extractContractRef(raw.contract) : undefined;
					const messageField =
						"message" in raw && typeof raw.message === "string"
							? raw.message
							: undefined;
					parsedBody = {
						...(dataContract ? { data: { contract: dataContract } } : {}),
						...(rootContract ? { contract: rootContract } : {}),
						...(messageField !== undefined ? { message: messageField } : {}),
					};
				}
			} catch (parseErr) {
				clientLogger.warn("[useBankInstallmentLogic] Failed to parse bank installment JSON:", parseErr);
			}
			if (!res.ok) {
				throw new Error(
					parsedBody?.message ||
						`Сервер отклонил подтверждение рассрочки (HTTP ${res.status})`,
				);
			}
			const contract = parsedBody?.data?.contract ?? parsedBody?.contract;
			const serverApprovalId = contract?.contractNumber || contract?.id;
			if (!serverApprovalId) {
				throw new Error("Сервер не вернул номер договора рассрочки");
			}
			setIsApprovedState(true);
			if (props.onInstallmentApproved) {
				props.onInstallmentApproved({
					providerId: selectedProvider,
					approvalId: serverApprovalId,
					approvedAmountKopecks: stageAmountKopecks,
					monthlyPaymentRub: calculation.monthlyPaymentRub,
				});
			}
			showToast(
				`Рассрочка от ${activeProviderConfig.name} (${serverApprovalId}) зафиксирована!`,
				"success",
				3500,
			);
		} catch (err: unknown) {
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось подтвердить банковскую рассрочку на сервере",
				"error",
			);
		} finally {
			setIsSubmittingApproval(false);
		}
	};

	return {
		selectedProvider,
		selectedTerm,
		setSelectedTerm,
		isCopied,
		isSmsSent,
		isApprovedState,
		setIsApprovedState,
		activeProviderConfig,
		calculation,
		linkData,
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		handleProviderChange,
		handleCopyLink,
		handleSendSms,
		handleApproveInstallment,
	};
};
