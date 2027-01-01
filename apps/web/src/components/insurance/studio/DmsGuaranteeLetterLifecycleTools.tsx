import React, { useState } from "react";
import type { DmsGuaranteeLetter, WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import {
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../i18n/formatDisplayMoney.js";
import {
	CheckCircle2,
	FileSearch,
	RefreshCw,
	Send,
	Trash2,
	Zap,
} from "lucide-react";
import {
	cancelGuaranteeLetterApi,
	fetchGuaranteeLetterDetailApi,
	parseDmsGuaranteeDocumentApi,
	quickAttachDmsPolicyApi,
	requestDmsPreAuthApi,
	transitionDmsLetterStatusApi,
	updateGuaranteeLetterApi,
} from "../../../services/insuranceApi.js";
import { showToast } from "../../GlobalToast.js";
import {
	DenteBadge,
	DenteButton,
	DenteCheckbox,
	DenteInput,
	DenteTextarea,
} from "../../ui";

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DmsGuaranteeLetterLifecycleToolsProps {
	readonly patientId: string;
	readonly patientFullName: string;
	readonly patientPolicyNumber?: string | undefined;
	readonly selectedInsurerKey: string;
	readonly selectedInsurerTitle: string;
	readonly selectedLetter?: DmsGuaranteeLetter | undefined;
	readonly onLetterMutated?: (() => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const DmsGuaranteeLetterLifecycleTools: React.FC<
	DmsGuaranteeLetterLifecycleToolsProps
> = ({
	patientId,
	patientFullName,
	patientPolicyNumber,
	selectedInsurerKey,
	selectedInsurerTitle,
	selectedLetter,
	onLetterMutated,
	currencyCode,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const [busyAction, setBusyAction] = useState<string | null>(null);
	const [updatedLimitRub, setUpdatedLimitRub] = useState(
		selectedLetter ? String(selectedLetter.maxCoverageRub ?? 50000) : "50000",
	);

	// Quick attach state
	const [quickPolicyNum, setQuickPolicyNum] = useState(
		patientPolicyNumber || "",
	);
	const [quickEmergency, setQuickEmergency] = useState(false);

	// Pre-auth curator state
	const [curatorName, setCuratorName] = useState(
		selectedLetter?.curatorFullName || "",
	);
	const [curatorPhone, setCuratorPhone] = useState(
		selectedLetter?.curatorPhone || "",
	);
	const [preAuthNotes, setPreAuthNotes] = useState("");

	// Document parser state
	const [rawDocText, setRawDocText] = useState("");

	const hasServerLetter = Boolean(
		selectedLetter?.id && UUID_REGEX.test(selectedLetter.id),
	);
	const hasServerPatient = Boolean(patientId && UUID_REGEX.test(patientId));

	const runAction = async (key: string, fn: () => Promise<void>) => {
		setBusyAction(key);
		try {
			await fn();
		} catch (err) {
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось выполнить операцию с гарантийным письмом",
				"error",
			);
		} finally {
			setBusyAction(null);
		}
	};

	const handleRefreshLetter = () => {
		if (!selectedLetter?.id || !hasServerLetter) {
			showToast("Выберите сохранённое в системе гарантийное письмо", "warning");
			return;
		}
		void runAction("refresh", async () => {
			await fetchGuaranteeLetterDetailApi(selectedLetter.id);
			showToast("Данные гарантийного письма обновлены", "success");
			onLetterMutated?.();
		});
	};

	const handleUpdateLimit = () => {
		if (!selectedLetter?.id || !hasServerLetter) {
			showToast("Выберите сохранённое гарантийное письмо для изменения лимита", "warning");
			return;
		}
		const parsedLimit = parseNonNegativeMajorDraft(updatedLimitRub, effectiveCurrency);
		if (parsedLimit.kind !== "valid" || parsedLimit.minorUnits <= 0n) {
			showToast("Укажите корректный лимит покрытия больше нуля", "warning");
			return;
		}
		void runAction("update", async () => {
			await updateGuaranteeLetterApi(selectedLetter.id, {
				maxCoverageKopecks: Number(parsedLimit.minorUnits),
			});
			showToast("Лимит гарантийного письма обновлён", "success");
			onLetterMutated?.();
		});
	};

	const handleTransitionStatus = (targetStatus: "approved" | "billed") => {
		if (!selectedLetter?.id || !hasServerLetter) {
			showToast("Выберите сохранённое гарантийное письмо", "warning");
			return;
		}
		void runAction(`status-${targetStatus}`, async () => {
			await transitionDmsLetterStatusApi({
				letterId: selectedLetter.id,
				status: targetStatus,
				resolutionReason:
					targetStatus === "approved"
						? "Подтверждено клиникой"
						: "Включено в счёт страховой",
			});
			showToast("Статус гарантийного письма обновлён", "success");
			onLetterMutated?.();
		});
	};

	const handleCancelLetter = () => {
		if (!selectedLetter?.id || !hasServerLetter) {
			showToast("Выберите сохранённое гарантийное письмо", "warning");
			return;
		}
		void runAction("cancel", async () => {
			await cancelGuaranteeLetterApi(selectedLetter.id);
			showToast("Гарантийное письмо аннулировано", "info");
			onLetterMutated?.();
		});
	};

	const handleQuickAttach = () => {
		if (!hasServerPatient) {
			showToast("Для привязки полиса выберите пациента из базы клиники", "warning");
			return;
		}
		const policy = quickPolicyNum.trim();
		if (!policy) {
			showToast("Введите номер полиса ДМС", "warning");
			return;
		}
		void runAction("quick-attach", async () => {
			await quickAttachDmsPolicyApi({
				patientId,
				insurerKey: selectedInsurerKey || "custom",
				policyNumber: policy,
				patientFullName,
				isEmergency: quickEmergency,
			});
			showToast("Полис ДМС прикреплён к карте пациента", "success");
			onLetterMutated?.();
		});
	};

	const handlePreAuth = () => {
		if (!hasServerPatient) {
			showToast("Для запроса согласования выберите пациента из базы клиники", "warning");
			return;
		}
		void runAction("pre-auth", async () => {
			await requestDmsPreAuthApi({
				patientId,
				...(hasServerLetter && selectedLetter ? { letterId: selectedLetter.id } : {}),
				insurerKey: selectedInsurerKey || "custom",
				insurerName: selectedInsurerTitle,
				policyNumber: quickPolicyNum.trim() || patientPolicyNumber || undefined,
				curatorFullName: curatorName.trim() || undefined,
				curatorPhone: curatorPhone.trim() || undefined,
				notes: preAuthNotes.trim() || "Запрос согласования стоматологического лечения",
			});
			showToast("Запрос на предварительное согласование сохранён", "success");
			onLetterMutated?.();
		});
	};

	const handleParseDocument = () => {
		if (!hasServerPatient) {
			showToast("Выберите пациента из базы, чтобы привязать распознанное письмо", "warning");
			return;
		}
		const trimmed = rawDocText.trim();
		if (trimmed.length < 10) {
			showToast("Вставьте текст гарантийного письма от страховой (минимум 10 символов)", "warning");
			return;
		}
		void runAction("parse-doc", async () => {
			await parseDmsGuaranteeDocumentApi({
				patientId,
				mimeType: "text/plain",
				documentText: trimmed,
			});
			setRawDocText("");
			showToast("Гарантийное письмо распознано и прикреплено", "success");
			onLetterMutated?.();
		});
	};

	return (
		<div className="space-y-3" data-testid="dms-letter-lifecycle-tools">
			{selectedLetter && (
				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 space-y-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="text-sm font-semibold text-[var(--ink)]">
							Текущее письмо: {selectedLetter.letterNumber}
						</div>
						<DenteBadge tone="info">{selectedLetter.status || "active"}</DenteBadge>
					</div>

					<div className="flex flex-wrap items-end gap-2">
						<DenteInput
							label={`Новый лимит покрытия, ${inputMeta.symbol}`}
							type="number"
							min="0"
							step={inputMeta.step}
							inputMode={inputMeta.inputMode}
							placeholder={inputMeta.placeholder}
							value={updatedLimitRub}
							onChange={(e) => setUpdatedLimitRub(e.target.value)}
							containerClassName="w-44"
							data-testid="input-dms-update-limit"
						/>
						<DenteButton
							variant="secondary"
							size="sm"
							type="button"
							onClick={handleUpdateLimit}
							disabled={busyAction !== null}
							clinicalAutonomy
							data-testid="btn-dms-update-limit"
						>
							Обновить лимит
						</DenteButton>
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
							onClick={handleRefreshLetter}
							disabled={busyAction !== null}
							clinicalAutonomy
							data-testid="btn-dms-refresh-letter"
						>
							Обновить остаток
						</DenteButton>
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
							onClick={() => handleTransitionStatus("billed")}
							disabled={busyAction !== null}
							clinicalAutonomy
							data-testid="btn-dms-mark-billed"
						>
							Передать в счёт
						</DenteButton>
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							leftIcon={<Trash2 className="w-3.5 h-3.5" />}
							onClick={handleCancelLetter}
							disabled={busyAction !== null}
							clinicalAutonomy
							data-testid="btn-dms-cancel-letter"
						>
							Аннулировать
						</DenteButton>
					</div>
				</div>
			)}

			<details className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5 space-y-3">
				<summary className="cursor-pointer select-none text-sm font-semibold text-[var(--ink)]">
					Экспресс-привязка полиса и запрос согласования куратору
				</summary>
				<div className="pt-3 border-t border-[var(--line-subtle)] space-y-3">
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
						<DenteInput
							label="Номер полиса ДМС"
							value={quickPolicyNum}
							onChange={(e) => setQuickPolicyNum(e.target.value)}
							placeholder="Например, 0012-4455-9988"
							data-testid="input-dms-quick-policy"
						/>
						<DenteCheckbox
							label="Экстренный приём (острая боль, письмо дошлёт страховая)"
							checked={quickEmergency}
							onCheckedChange={setQuickEmergency}
						/>
					</div>
					<div>
						<DenteButton
							variant="secondary"
							size="sm"
							type="button"
							leftIcon={<Zap className="w-3.5 h-3.5" />}
							onClick={handleQuickAttach}
							disabled={busyAction !== null}
							clinicalAutonomy
							data-testid="btn-dms-quick-attach"
						>
							Быстро привязать полис
						</DenteButton>
					</div>

					<div className="pt-3 border-t border-[var(--line-subtle)] grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
						<DenteInput
							label="Куратор страховой"
							value={curatorName}
							onChange={(e) => setCuratorName(e.target.value)}
							placeholder="ФИО куратора"
						/>
						<DenteInput
							label="Телефон куратора"
							value={curatorPhone}
							onChange={(e) => setCuratorPhone(e.target.value)}
							placeholder="+7 495 000-00-00"
						/>
						<DenteInput
							label="Комментарий к запросу"
							value={preAuthNotes}
							onChange={(e) => setPreAuthNotes(e.target.value)}
							placeholder="Лечение зуба 16, снимок"
						/>
					</div>
					<div>
						<DenteButton
							variant="secondary"
							size="sm"
							type="button"
							leftIcon={<Send className="w-3.5 h-3.5" />}
							onClick={handlePreAuth}
							disabled={busyAction !== null}
							clinicalAutonomy
							data-testid="btn-dms-request-preauth"
						>
							Запросить согласование
						</DenteButton>
					</div>
				</div>
			</details>

			<details className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5 space-y-3">
				<summary className="cursor-pointer select-none text-sm font-semibold text-[var(--ink)]">
					Распознать текст гарантийного письма из почты
				</summary>
				<div className="pt-3 border-t border-[var(--line-subtle)] space-y-3">
					<DenteTextarea
						label="Текст письма от страховой компании"
						rows={3}
						value={rawDocText}
						onChange={(e) => setRawDocText(e.target.value)}
						placeholder="Вставьте текст гарантийного письма: номер, полис, лимит и согласованные услуги"
						data-testid="textarea-dms-parse-document"
					/>
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						leftIcon={<FileSearch className="w-3.5 h-3.5" />}
						onClick={handleParseDocument}
						disabled={busyAction !== null}
						clinicalAutonomy
						data-testid="btn-dms-parse-document"
					>
						Распознать и прикрепить письмо
					</DenteButton>
				</div>
			</details>
		</div>
	);
};
