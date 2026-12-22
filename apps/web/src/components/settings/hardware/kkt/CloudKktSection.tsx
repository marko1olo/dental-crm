import React, { useState } from "react";
import { Cloud, ReceiptText, RefreshCw, Wifi } from "lucide-react";
import {
	dispatchCloudKktReceiptApi,
	fetchCloudKktReceiptStatusApi,
	probeCloudKktProviderApi,
	type CloudKktDispatchResponse,
	type CloudKktProbeResponse,
	type CloudKktProviderCodeClient,
	type CloudKktStatusResponse,
} from "../../../../services/cashboxApi.js";
import { showToast } from "../../../GlobalToast.js";
import { DenteBadge, DenteButton, DenteInput, DenteSelect } from "../../../ui";

const CLOUD_KKT_OPTIONS: readonly {
	readonly value: CloudKktProviderCodeClient;
	readonly label: string;
}[] = [
	{ value: "cloud_kassir", label: "CloudKassir" },
	{ value: "komtet_kassa", label: "КОМТЕТ Касса" },
	{ value: "modul_kassa", label: "МодульКасса" },
	{ value: "life_pay", label: "LIFE PAY" },
];

function isCloudKktProvider(val: string): val is CloudKktProviderCodeClient {
	return (
		val === "cloud_kassir" ||
		val === "komtet_kassa" ||
		val === "modul_kassa" ||
		val === "life_pay"
	);
}

export interface CloudKktSectionProps {
	readonly cashierName?: string | undefined;
}

export const CloudKktSection: React.FC<CloudKktSectionProps> = ({
	cashierName,
}) => {
	const [provider, setProvider] =
		useState<CloudKktProviderCodeClient>("cloud_kassir");
	const [customerContact, setCustomerContact] = useState("patient@clinic.local");
	const [receiptIdInput, setReceiptIdInput] = useState("");
	const [probeResult, setProbeResult] = useState<CloudKktProbeResponse | null>(
		null,
	);
	const [lastDispatch, setLastDispatch] =
		useState<CloudKktDispatchResponse | null>(null);
	const [lastStatus, setLastStatus] = useState<CloudKktStatusResponse | null>(
		null,
	);
	const [isProbing, setIsProbing] = useState(false);
	const [isDispatching, setIsDispatching] = useState(false);
	const [isCheckingStatus, setIsCheckingStatus] = useState(false);

	const handleProbe = async () => {
		setIsProbing(true);
		try {
			const res = await probeCloudKktProviderApi(provider);
			setProbeResult(res);
			showToast(
				res.humanMessageRu ||
					(res.ok
						? "Облачная касса отвечает и готова к печати чеков"
						: "Облачная касса не отвечает"),
				res.ok ? "success" : "warning",
			);
		} catch (err) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось проверить связь с облачной кассой";
			setProbeResult({ ok: false, humanMessageRu: msg });
			showToast(msg, "error");
		} finally {
			setIsProbing(false);
		}
	};

	const handleSendTestReceipt = async () => {
		const contact = customerContact.trim();
		if (contact.length < 3) {
			showToast("Укажите почту или телефон для отправки тестового чека", "warning");
			return;
		}
		setIsDispatching(true);
		try {
			const res = await dispatchCloudKktReceiptApi({
				provider,
				operationType: "income",
				cashierName: cashierName?.trim() || undefined,
				customerContact: contact,
				tenders: { cardKopecks: 1000 },
				items: [
					{
						name: "Тестовый осмотр стоматолога",
						unitPriceKopecks: 1000,
						quantity: 1,
						vatRate: "vat_none",
						isMedicalArt149: true,
					},
				],
			});
			setLastDispatch(res);
			if (res.providerReceiptId) {
				setReceiptIdInput(res.providerReceiptId);
			}
			showToast(
				res.success
					? `Тестовый чек отправлен в облачную кассу (${res.status})`
					: res.errorMessage || "Облачная касса вернула ошибку при отправке чека",
				res.success ? "success" : "warning",
			);
		} catch (err) {
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось отправить тестовый чек в облачную кассу",
				"error",
			);
		} finally {
			setIsDispatching(false);
		}
	};

	const handleCheckReceiptStatus = async () => {
		const id = receiptIdInput.trim();
		if (!id) {
			showToast("Укажите номер чека для проверки статуса", "warning");
			return;
		}
		setIsCheckingStatus(true);
		try {
			const res = await fetchCloudKktReceiptStatusApi(provider, id);
			setLastStatus(res);
			showToast(`Статус облачного чека: ${res.status}`, "success");
		} catch (err) {
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось получить статус облачного чека",
				"error",
			);
		} finally {
			setIsCheckingStatus(false);
		}
	};

	return (
		<details
			className="p-4 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-3"
			data-testid="cloud-kkt-section"
		>
			<summary className="cursor-pointer select-none flex items-center justify-between gap-3 text-sm font-semibold text-[var(--ink)]">
				<span className="inline-flex items-center gap-2">
					<Cloud className="w-4 h-4 text-[var(--primary)] shrink-0" />
					<span>Облачная касса (онлайн-чеки)</span>
				</span>
				{probeResult && (
					<DenteBadge tone={probeResult.ok ? "success" : "warning"}>
						{probeResult.ok ? "Подключена" : "Недоступна"}
					</DenteBadge>
				)}
			</summary>

			<div className="pt-3 border-t border-[var(--line-subtle)] space-y-3">
				<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
					<DenteSelect
						label="Сервис облачной кассы"
						value={provider}
						onChange={(val) => {
							if (isCloudKktProvider(val)) setProvider(val);
						}}
						options={[...CLOUD_KKT_OPTIONS]}
						testId="select-cloud-kkt-provider"
					/>
					<DenteInput
						label="Контакт для тестового чека"
						value={customerContact}
						onChange={(e) => setCustomerContact(e.target.value)}
						placeholder="patient@clinic.local"
						data-testid="input-cloud-kkt-contact"
					/>
					<DenteInput
						label="Номер чека в облаке"
						value={receiptIdInput}
						onChange={(e) => setReceiptIdInput(e.target.value)}
						placeholder="Заполняется после отправки"
						data-testid="input-cloud-kkt-receipt-id"
					/>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						leftIcon={<Wifi className="w-4 h-4" />}
						onClick={() => void handleProbe()}
						disabled={isProbing}
						clinicalAutonomy
						data-testid="btn-cloud-kkt-probe"
					>
						{isProbing ? "Проверяем связь" : "Проверить связь"}
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						leftIcon={<ReceiptText className="w-4 h-4" />}
						onClick={() => void handleSendTestReceipt()}
						disabled={isDispatching}
						clinicalAutonomy
						data-testid="btn-cloud-kkt-dispatch"
					>
						{isDispatching ? "Отправляем чек" : "Отправить тестовый чек"}
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						leftIcon={<RefreshCw className="w-4 h-4" />}
						onClick={() => void handleCheckReceiptStatus()}
						disabled={isCheckingStatus}
						clinicalAutonomy
						data-testid="btn-cloud-kkt-status"
					>
						{isCheckingStatus ? "Обновляем статус" : "Проверить статус чека"}
					</DenteButton>
				</div>

				{probeResult?.humanMessageRu && (
					<p className="text-xs text-[var(--ink-muted)] m-0">
						{probeResult.humanMessageRu}
					</p>
				)}

				{(lastDispatch || lastStatus) && (
					<div
						className="px-3 py-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line-subtle)] text-xs text-[var(--ink)] space-y-1"
						data-testid="cloud-kkt-status-box"
					>
						{lastDispatch && (
							<div>
								Отправленный чек: <strong>{lastDispatch.status}</strong>
								{lastDispatch.providerReceiptId
									? ` · № ${lastDispatch.providerReceiptId}`
									: ""}
							</div>
						)}
						{lastStatus && (
							<div>
								Текущий статус: <strong>{lastStatus.status}</strong>
								{lastStatus.fiscalDocumentNumber
									? ` · ФД ${lastStatus.fiscalDocumentNumber}`
									: ""}
							</div>
						)}
					</div>
				)}
			</div>
		</details>
	);
};
