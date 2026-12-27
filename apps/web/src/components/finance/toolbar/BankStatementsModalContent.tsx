import React, { useCallback, useEffect, useState } from "react";
import { formatDateRu, formatKopecksToRub } from "@dental/shared";
import { ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import {
	fetchBankStatementDetailApi,
	fetchBankStatementsApi,
	uploadBankStatementApi,
	type BankStatementHeaderDto,
	type BankStatementTransactionDto,
} from "../../../services/financeAccountingApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { DenteBadge, DenteButton, DenteFileDropzone } from "../../ui";

export interface BankStatementsModalContentProps {
	readonly open: boolean;
}

const TX_PAGE_SIZE = 50;

function formatPeriodRange(start: string | null, end: string | null): string {
	const formattedStart = start ? formatDateRu(start) : null;
	const formattedEnd = end ? formatDateRu(end) : null;
	if (formattedStart && formattedStart !== "—" && formattedEnd && formattedEnd !== "—") {
		return `${formattedStart} — ${formattedEnd}`;
	}
	if (formattedStart && formattedStart !== "—") return `с ${formattedStart}`;
	if (formattedEnd && formattedEnd !== "—") return `по ${formattedEnd}`;
	return "Период не указан";
}

function encodeBytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	const chunkSize = 0x8000;
	for (let i = 0; i < bytes.length; i += chunkSize) {
		binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
	}
	return btoa(binary);
}

export function encodeBankStatementFilePayload(
	buffer: ArrayBuffer | Uint8Array,
	filename: string,
): {
	readonly content: string;
	readonly filename: string;
	readonly contentEncoding: "utf-8" | "base64-windows-1251";
} {
	const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
	try {
		const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		return { content: decoded, filename, contentEncoding: "utf-8" };
	} catch (err: unknown) {
		clientLogger.warn(
			"[BankStatementsModalContent] File is not valid UTF-8, uploading as base64-windows-1251",
			err,
		);
		return {
			content: encodeBytesToBase64(bytes),
			filename,
			contentEncoding: "base64-windows-1251",
		};
	}
}

function resolveCounterparty(tx: BankStatementTransactionDto): string {
	if (tx.direction === "income") {
		return tx.payerName.trim() || tx.receiverName.trim() || "Контрагент не указан";
	}
	return tx.receiverName.trim() || tx.payerName.trim() || "Контрагент не указан";
}

export const BankStatementsModalContent: React.FC<BankStatementsModalContentProps> = ({
	open,
}) => {
	const [isUploading, setIsUploading] = useState(false);
	const [statements, setStatements] = useState<readonly BankStatementHeaderDto[]>([]);
	const [isLoadingList, setIsLoadingList] = useState(false);
	const [listError, setListError] = useState<string | null>(null);

	const [expandedId, setExpandedId] = useState<string | null>(null);
	const [detailById, setDetailById] = useState<
		Readonly<Record<string, readonly BankStatementTransactionDto[]>>
	>({});
	const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
	const [detailError, setDetailError] = useState<string | null>(null);
	const [visibleCount, setVisibleCount] = useState<number>(TX_PAGE_SIZE);

	const loadStatements = useCallback(async (signal?: AbortSignal) => {
		setIsLoadingList(true);
		setListError(null);
		try {
			const rows = await fetchBankStatementsApi({ signal });
			if (signal?.aborted) return;
			setStatements(rows);
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn("[BankStatementsModalContent] Failed to list bank statements", err);
			setListError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить историю банковских выписок. Повторите попытку.",
			);
		} finally {
			if (!signal?.aborted) {
				setIsLoadingList(false);
			}
		}
	}, []);

	useEffect(() => {
		if (!open) {
			setExpandedId(null);
			setDetailError(null);
			setVisibleCount(TX_PAGE_SIZE);
			return;
		}
		const controller = new AbortController();
		void loadStatements(controller.signal);
		return () => controller.abort();
	}, [open, loadStatements]);

	const loadStatementDetail = useCallback(async (statementId: string) => {
		setLoadingDetailId(statementId);
		setDetailError(null);
		setVisibleCount(TX_PAGE_SIZE);
		try {
			const detail = await fetchBankStatementDetailApi(statementId);
			setDetailById((prev) => ({ ...prev, [statementId]: detail.transactions }));
		} catch (err: unknown) {
			clientLogger.warn("[BankStatementsModalContent] Failed to load statement detail", err);
			setDetailError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить операции выписки. Повторите попытку.",
			);
		} finally {
			setLoadingDetailId(null);
		}
	}, []);

	const handleToggleExpand = (statementId: string) => {
		if (expandedId === statementId) {
			setExpandedId(null);
			setDetailError(null);
			return;
		}
		setExpandedId(statementId);
		setVisibleCount(TX_PAGE_SIZE);
		if (!detailById[statementId]) {
			void loadStatementDetail(statementId);
		}
	};

	const handleUploadFiles = async (files: File[]) => {
		const file = files[0];
		if (!file) return;
		setIsUploading(true);
		try {
			const buffer = await file.arrayBuffer();
			const payload = encodeBankStatementFilePayload(buffer, file.name);
			const result = await uploadBankStatementApi(payload);
			const receivedFormatted = formatKopecksToRub(result.totalReceivedKopecks);
			showToast(
				`Выписка 1С загружена: ${result.count} операций, поступления ${receivedFormatted}`,
				"success",
			);
			await loadStatements();
			if (result.statementId) {
				setExpandedId(result.statementId);
				await loadStatementDetail(result.statementId);
			}
		} catch (err: unknown) {
			clientLogger.warn("[BankStatementsModalContent] Upload failed", err);
			const msg =
				err instanceof Error ? err.message : "Не удалось разобрать файл выписки 1С";
			showToast(msg, "error");
		} finally {
			setIsUploading(false);
		}
	};

	return (
		<div className="space-y-4">
			<DenteFileDropzone
				accept=".txt,.csv"
				disabled={isUploading}
				title={
					isUploading
						? "Читаем файл выписки"
						: "Выберите выписку 1С (.txt, .csv) с устройства"
				}
				selectLabel={isUploading ? "Загрузка" : "Выбрать файл"}
				hint="Система сверит операции из файла с расходами и счетами клиники."
				onFilesSelected={(files) => void handleUploadFiles(files)}
			/>

			<section className="space-y-2" aria-label="Загруженные банковские выписки">
				<div className="flex items-center justify-between gap-2">
					<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
						Загруженные выписки
					</h4>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="max-[769px]:min-h-[44px] max-[769px]:h-11 px-3"
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />}
						onClick={() => void loadStatements()}
						data-testid="btn-refresh-bank-statements"
					>
						Обновить
					</DenteButton>
				</div>

				{isLoadingList ? (
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-4 text-xs text-[var(--ink-muted)]">
						Загружаем историю выписок
					</div>
				) : listError ? (
					<div
						role="alert"
						data-testid="bank-statements-list-error"
						className="rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-4 space-y-2"
					>
						<p className="text-xs text-[var(--bad-fg)] m-0">{listError}</p>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="max-[769px]:min-h-[44px] max-[769px]:h-11 px-3"
							onClick={() => void loadStatements()}
							data-testid="btn-retry-bank-statements"
						>
							Повторить
						</DenteButton>
					</div>
				) : statements.length === 0 ? (
					<div
						data-testid="bank-statements-empty"
						className="rounded-xl border border-dashed border-[var(--line)] bg-[var(--paper-soft)]/30 p-4 text-xs text-[var(--ink-muted)]"
					>
						Загруженных выписок пока нет. Добавьте файл 1С выше, чтобы сверить банковские операции.
					</div>
				) : (
					<div className="space-y-2">
						{statements.map((stmt) => {
							const isExpanded = expandedId === stmt.id;
							const txs = detailById[stmt.id];
							const isLoadingDetail = loadingDetailId === stmt.id;
							const visibleTxs = txs ? txs.slice(0, visibleCount) : [];
							const hasMoreTxs = Boolean(txs && txs.length > visibleCount);

							return (
								<div
									key={stmt.id}
									data-testid={`bank-statement-card-${stmt.id}`}
									className="rounded-xl border border-[var(--line)] bg-[var(--paper)] overflow-hidden"
								>
									<DenteButton
										type="button"
										variant="ghost"
										size="md"
										fullWidth
										multiline
										onClick={() => handleToggleExpand(stmt.id)}
										aria-expanded={isExpanded}
										data-testid={`btn-expand-bank-statement-${stmt.id}`}
										className="w-full h-auto rounded-none text-left px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-[var(--paper-soft)]/60 max-[769px]:min-h-[44px]"
									>
										<div className="flex items-start gap-2 min-w-0">
											{isExpanded ? (
												<ChevronDown className="w-4 h-4 shrink-0 text-[var(--ink-muted)] mt-0.5" aria-hidden="true" />
											) : (
												<ChevronRight className="w-4 h-4 shrink-0 text-[var(--ink-muted)] mt-0.5" aria-hidden="true" />
											)}
											<div className="min-w-0 space-y-0.5">
												<div className="text-sm font-semibold text-[var(--ink)] break-words">
													{formatPeriodRange(stmt.periodStart, stmt.periodEnd)}
												</div>
												<div className="text-xs text-[var(--ink-muted)] break-words">
													{stmt.sourceFilename}
													{stmt.bankAccountNumber ? ` · Счёт ${stmt.bankAccountNumber}` : ""}
												</div>
											</div>
										</div>

										<div className="flex flex-wrap items-center gap-2 shrink-0 pl-6 sm:pl-0">
											<DenteBadge tone={stmt.unmatchedCount === 0 ? "success" : "warning"}>
												Сверено {stmt.matchedCount} / {stmt.matchedCount + stmt.unmatchedCount}
											</DenteBadge>
											<span className="dente-money text-xs font-semibold text-[var(--ok-fg)]">
												+{formatKopecksToRub(stmt.totalIncomingKopecks)}
											</span>
											<span className="dente-money text-xs font-semibold text-[var(--ink)]">
												−{formatKopecksToRub(stmt.totalOutgoingKopecks)}
											</span>
										</div>
									</DenteButton>

									{isExpanded && (
										<div
											data-testid={`bank-statement-detail-${stmt.id}`}
											className="border-t border-[var(--line)] bg-[var(--paper-soft)]/30 px-3.5 py-3 space-y-2.5"
										>
											<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
												<span>
													Входящий остаток:{" "}
													<strong className="dente-money text-[var(--ink)]">
														{formatKopecksToRub(stmt.openingBalanceKopecks)}
													</strong>
												</span>
												<span>
													Исходящий остаток:{" "}
													<strong className="dente-money text-[var(--ink)]">
														{formatKopecksToRub(stmt.closingBalanceKopecks)}
													</strong>
												</span>
											</div>

											{isLoadingDetail ? (
												<div className="text-xs text-[var(--ink-muted)] py-2">
													Загружаем транзакции выписки
												</div>
											) : detailError ? (
												<div
													role="alert"
													data-testid="bank-statement-detail-error"
													className="rounded-lg border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 space-y-2"
												>
													<p className="text-xs text-[var(--bad-fg)] m-0">{detailError}</p>
													<DenteButton
														type="button"
														variant="secondary"
														size="sm"
														className="max-[769px]:min-h-[44px] max-[769px]:h-11 px-3"
														onClick={() => void loadStatementDetail(stmt.id)}
														data-testid="btn-retry-bank-statement-detail"
													>
														Повторить
													</DenteButton>
												</div>
											) : !txs || txs.length === 0 ? (
												<div className="text-xs text-[var(--ink-muted)] py-2">
													В этой выписке нет сохранённых операций.
												</div>
											) : (
												<div className="space-y-2">
													<div className="divide-y divide-[var(--line)] rounded-lg border border-[var(--line)] bg-[var(--paper)] max-h-[300px] overflow-y-auto">
														{visibleTxs.map((tx) => {
															const isMatched = tx.matchStatus === "matched";
															const isIncome = tx.direction === "income";
															return (
																<div
																	key={tx.id}
																	data-testid={`bank-tx-row-${tx.id}`}
																	className="px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
																>
																	<div className="min-w-0 space-y-0.5">
																		<div className="flex items-center gap-2 flex-wrap">
																			<span className="text-xs font-semibold text-[var(--ink)] break-words">
																				{resolveCounterparty(tx)}
																			</span>
																			<DenteBadge tone={isMatched ? "success" : "neutral"}>
																				{isMatched ? "Сверено" : "Не сверено"}
																			</DenteBadge>
																		</div>
																		<p className="text-xs text-[var(--ink-muted)] m-0 break-words">
																			{formatDateRu(tx.documentDate)}
																			{tx.documentNumber ? ` · №${tx.documentNumber}` : ""}
																			{tx.paymentPurpose ? ` · ${tx.paymentPurpose}` : ""}
																		</p>
																	</div>

																	<div
																		className={`dente-money text-xs font-semibold shrink-0 ${
																			isIncome ? "text-[var(--ok-fg)]" : "text-[var(--ink)]"
																		}`}
																	>
																		{isIncome ? "+" : "−"}
																		{formatKopecksToRub(tx.amountKopecks)}
																	</div>
																</div>
															);
														})}
													</div>

													{hasMoreTxs && (
														<div className="flex justify-center">
															<DenteButton
																type="button"
																variant="secondary"
																size="sm"
																className="max-[769px]:min-h-[44px] max-[769px]:h-11 px-3"
																onClick={() =>
																	setVisibleCount((prev) => prev + TX_PAGE_SIZE)
																}
																data-testid="btn-bank-statement-load-more"
															>
																Показать ещё ({txs.length - visibleCount})
															</DenteButton>
														</div>
													)}
												</div>
											)}
										</div>
									)}
								</div>
							);
						})}
					</div>
				)}
			</section>
		</div>
	);
};
