import React, { useState } from "react";
import { generateUuidV7, type StaffRole } from "@dental/shared";
import { MoreHorizontal } from "lucide-react";
import {
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { DenteButton, DenteFileDropzone, ResponsiveModalSurface } from "../../ui";
import { AccountingPeriodsModal } from "./AccountingPeriodsModal.js";
import { FinanceToolbarMenuItems } from "./FinanceToolbarMenuItems.js";

export interface FinanceToolbarMenuProps {
	readonly isFinanceOptionsOpen: boolean;
	readonly onToggleFinanceOptions: () => void;
	readonly onCloseFinanceOptions: () => void;
	readonly onOpenPnl: () => void;
	readonly onGoToDocuments: () => void;
	readonly onOpenCashbox: () => void;
	readonly onOpenBillingAct?: (() => void) | undefined;
	readonly onOpenQuickExpense?: (() => void) | undefined;
	readonly onOpenTaxCertificate?: (() => void) | undefined;
	readonly onOpenT13Timesheet?: (() => void) | undefined;
	readonly onOpenFamilyBilling?: (() => void) | undefined;
	readonly onOpenSplitPayment?: (() => void) | undefined;
	readonly onOpenCashFlow?: (() => void) | undefined;
	readonly onOpenAccountingExport?: (() => void) | undefined;
	readonly isCashShiftOpen: boolean;
	readonly onToggleCashShift: () => void;
	readonly onOpenInvoices?: (() => void) | undefined;
	readonly userRole?: StaffRole | undefined;
}

export function FinanceToolbarMenu(p: FinanceToolbarMenuProps): React.JSX.Element {
	const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
	const [isAccountingPeriodsOpen, setIsAccountingPeriodsOpen] = useState(false);
	const [isUploading, setIsUploading] = useState(false);

	const handleUploadBankStatementFiles = async (files: File[]) => {
		const file = files[0];
		if (!file) return;
		setIsUploading(true);

		try {
			const content = await file.text();
			const response = await fetch("/api/finance/bank-statements/upload", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({ content }),
			});

			if (!response.ok) {
				const msg = await readApiErrorMessage(response, `Ошибка сервера: ${response.status}`);
				throw new Error(msg);
			}

			const rawJson: unknown = await response.json();
			const unwrapped = unwrapApiEnvelope(rawJson);
			const record = isPlainRecord(unwrapped) ? unwrapped : {};
			const count = typeof record.count === "number" ? record.count : 0;
			const totalReceivedRub =
				typeof record.totalReceivedRub === "number" ? record.totalReceivedRub : 0;
			showToast(
				`Выписка 1С загружена: ${count} платежей на сумму ${totalReceivedRub} ₽`,
				"success",
			);
			setIsUploadModalOpen(false);
		} catch (err: unknown) {
			clientLogger.warn("[FinanceToolbarMenu] Bank statement upload failed", err);
			const msg = err instanceof Error ? err.message : "Не удалось разобрать файл выписки 1С";
			showToast(msg, "error");
		} finally {
			setIsUploading(false);
		}
	};

	return (
		<div className="relative shrink-0">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={p.onToggleFinanceOptions}
				data-testid="finance-toolbar-options-btn"
				className="px-2"
				title="Дополнительные финансовые отчёты и документы"
				aria-label="Дополнительные действия"
				aria-expanded={p.isFinanceOptionsOpen}
				leftIcon={<MoreHorizontal className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
			/>
			{p.isFinanceOptionsOpen && (
				<div
					className="absolute right-0 top-full mt-1 w-56 py-1.5 px-1 bg-[var(--paper)] border border-[var(--line)] rounded-xl shadow-lg z-50 flex flex-col gap-1 text-left"
					role="menu"
				>
					<FinanceToolbarMenuItems
						{...p}
						onTriggerBankStatementUpload={() => setIsUploadModalOpen(true)}
						onOpenAccountingPeriods={() => setIsAccountingPeriodsOpen(true)}
					/>
				</div>
			)}
			<ResponsiveModalSurface
				open={isUploadModalOpen}
				onClose={() => setIsUploadModalOpen(false)}
				title="Загрузка банковской выписки 1С"
				subtitle="Выберите файл выписки в формате .txt или .csv"
				size="sm"
				testId="bank-statement-upload-modal"
			>
				<DenteFileDropzone
					accept=".txt,.csv"
					disabled={isUploading}
					label={isUploading ? "Читаем выписку" : "Перетащите файл выписки 1С (.txt, .csv) или нажмите для выбора"}
					hint="Платежи автоматически сопоставятся по счетам клиники"
					onFilesSelected={(files) => void handleUploadBankStatementFiles(files)}
				/>
			</ResponsiveModalSurface>
			<AccountingPeriodsModal
				open={isAccountingPeriodsOpen}
				onClose={() => setIsAccountingPeriodsOpen(false)}
			/>
		</div>
	);
}
