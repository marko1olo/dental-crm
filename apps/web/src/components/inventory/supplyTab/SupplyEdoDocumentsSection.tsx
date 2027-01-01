/**
 * SupplyEdoDocumentsSection.tsx — Обмен документами ЭДО (Диадок / СБИС), разбор/проведение УПД и сканирование имплантатов.
 *
 * Покрывает все 8 маршрутов `supplyEdoApi`:
 * - GET  /api/supply/edo/:provider/inbound
 * - POST /api/supply/edo/:provider/probe
 * - POST /api/supply/edo/:provider/send
 * - POST /api/supply/edo/upd/parse
 * - POST /api/supply/edo/upd/validate
 * - POST /api/supply/edo/upd/generate
 * - POST /api/supply/edo/upd/commit
 * - POST /api/supply/implants/scan-margin
 */

import {
	todayDateKeyInTimeZone,
	type ParsedEdoUpdResult,
	type WorldCurrencyCode,
} from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	formatMajorStringDisplayMoney,
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../i18n/formatDisplayMoney";
import {
	CheckCircle2,
	ChevronDown,
	ChevronUp,
	FileCode2,
	Inbox,
	PackageCheck,
	ScanBarcode,
	Send,
	Upload,
	Wifi,
} from "lucide-react";
import type React from "react";
import { useRef, useState } from "react";
import {
	commitEdoUpdApi,
	fetchEdoInboundDocumentsApi,
	generateEdoUpdApi,
	parseEdoUpdApi,
	probeEdoProviderApi,
	scanImplantMarginApi,
	sendEdoUpdApi,
	validateEdoUpdApi,
	type CommitEdoUpdResult,
	type EdoInboundResponse,
	type EdoProbeResponse,
	type EdoProviderCodeClient,
	type EdoValidatedUpdResponse,
	type ImplantScanMarginResult,
} from "../../../services/supplyEdoApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { parseStrictKopecksBigInt } from "../../../utils/strictNumberParsing";
import { showToast } from "../../GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteHiddenFileInput,
	DenteInput,
	DenteSelect,
	DenteTextarea,
} from "../../ui";

export interface SupplyEdoDocumentsSectionProps {
	readonly clinicTimezone?: string | null | undefined;
	readonly onStockMutated?: (() => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const SupplyEdoDocumentsSection: React.FC<SupplyEdoDocumentsSectionProps> = ({
	clinicTimezone,
	onStockMutated,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const currencyMeta = getCurrencyInputMeta(effectiveCurrency);
	const moneyOpts = { currencyCode: effectiveCurrency, locale: effectiveLocale };
	const [provider, setProvider] = useState<EdoProviderCodeClient>("diadoc");
	const [probeResult, setProbeResult] = useState<EdoProbeResponse | null>(null);
	const [inboundData, setInboundData] = useState<EdoInboundResponse | null>(null);

	const [xmlText, setXmlText] = useState("");
	const [loadedFileName, setLoadedFileName] = useState<string | null>(null);
	const [showRawXmlEditor, setShowRawXmlEditor] = useState(false);
	const [showOutgoingComposer, setShowOutgoingComposer] = useState(false);

	const [validationResult, setValidationResult] =
		useState<EdoValidatedUpdResponse | null>(null);
	const [parsedUpd, setParsedUpd] = useState<ParsedEdoUpdResult | null>(null);
	const [commitResult, setCommitResult] = useState<CommitEdoUpdResult | null>(null);

	const [counterpartyBoxId, setCounterpartyBoxId] = useState("");
	const [sendComment, setSendComment] = useState("");
	const [genDocNumber, setGenDocNumber] = useState("");
	const [genSellerName, setGenSellerName] = useState("");
	const [genBuyerName, setGenBuyerName] = useState("");
	const [genSignatory, setGenSignatory] = useState("");
	const [genItemName, setGenItemName] = useState("");
	const [genPriceRub, setGenPriceRub] = useState("");

	const [implantVisitId, setImplantVisitId] = useState("");
	const [implantDataMatrix, setImplantDataMatrix] = useState("");
	const [implantToothFdi, setImplantToothFdi] = useState("");
	const [implantResult, setImplantResult] = useState<ImplantScanMarginResult | null>(
		null,
	);

	const [busyAction, setBusyAction] = useState<string | null>(null);
	const [errorText, setErrorText] = useState<string | null>(null);
	const lastFailedActionRef = useRef<(() => void) | null>(null);
	const xmlFileInputRef = useRef<HTMLInputElement | null>(null);

	const runAction = async (key: string, fn: () => Promise<void>) => {
		setBusyAction(key);
		setErrorText(null);
		try {
			await fn();
			lastFailedActionRef.current = null;
		} catch (err: unknown) {
			lastFailedActionRef.current = () => {
				void runAction(key, fn);
			};
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось выполнить операцию обмена документами.";
			setErrorText(msg);
			showToast(msg, "error");
		} finally {
			setBusyAction(null);
		}
	};

	const handleXmlFileSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
		const file = event.target.files?.[0];
		if (!file) return;
		const reader = new FileReader();
		reader.onload = () => {
			const content = typeof reader.result === "string" ? reader.result : "";
			setXmlText(content);
			setLoadedFileName(file.name);
			setValidationResult(null);
			setParsedUpd(null);
			setErrorText(null);
			showToast(`Файл «${file.name}» загружен для проверки`, "success");
		};
		reader.onerror = () => {
			setErrorText("Не удалось прочитать выбранный XML-файл. Попробуйте загрузить его снова.");
		};
		reader.readAsText(file, "utf-8");
		event.target.value = "";
	};

	const handleProbe = () =>
		void runAction("probe", async () => {
			const res = await probeEdoProviderApi(provider);
			setProbeResult(res);
			showToast(res.humanMessageRu, res.ok ? "success" : "error");
		});

	const handleLoadInbound = () =>
		void runAction("inbound", async () => {
			const res = await fetchEdoInboundDocumentsApi(provider, { limit: 20 });
			setInboundData(res);
			showToast(`Получено входящих документов: ${res.count}`, "success");
		});

	const handleValidateXml = () =>
		void runAction("validate", async () => {
			const res = await validateEdoUpdApi(xmlText);
			setValidationResult(res);
			showToast(`УПД №${res.documentNumber} прошёл проверку`, "success");
		});

	const handleParseXml = () =>
		void runAction("parse", async () => {
			const res = await parseEdoUpdApi({ xmlContent: xmlText });
			setParsedUpd(res);
			showToast(
				`Разобрано строк: ${res.lines.length} (не сопоставлено: ${res.unmatchedCount})`,
				"success",
			);
		});

	const handleCommitParsed = () =>
		void runAction("commit", async () => {
			if (!parsedUpd) {
				throw new Error("Сначала загрузите и разберите файл накладной УПД.");
			}
			const matchedLines = parsedUpd.lines
				.filter((line) => line.match.inventoryItemId !== null)
				.map((line) => ({
					lineNumber: line.lineNumber,
					supplierSku: line.supplierSku,
					supplierItemName: line.supplierItemName,
					inventoryItemId: line.match.inventoryItemId ?? "",
					packMultiplier: line.match.packMultiplier,
					docQuantity: line.docQuantity,
					lineTotalWithVatKopecks: line.lineTotalWithVatKopecks,
					batchNumber: line.batchNumber,
					expiryDate: line.expiryDate,
					gtin: line.gtin,
					...(line.kizCodes.length > 0 ? { kizCodes: line.kizCodes } : {}),
					saveSkuMapping: true,
				}));
			if (matchedLines.length === 0) {
				throw new Error("В документе нет сопоставленных позиций склада для оприходования.");
			}
			const res = await commitEdoUpdApi({
				...(parsedUpd.supplier.matchedSupplierId
					? { supplierId: parsedUpd.supplier.matchedSupplierId }
					: {}),
				supplierName: parsedUpd.supplier.name,
				supplierInn: parsedUpd.supplier.inn,
				supplierKpp: parsedUpd.supplier.kpp,
				edoUpdNumber: parsedUpd.updNumber,
				edoUpdDate: parsedUpd.updDate,
				edoXmlSha256: parsedUpd.edoXmlSha256,
				lines: matchedLines,
			});
			setCommitResult(res);
			showToast(`Оприходовано единиц: ${res.totalBaseUnitsAdded}`, "success");
			onStockMutated?.();
		});

	const handleGenerateUpd = () =>
		void runAction("generate", async () => {
			if (
				!genDocNumber.trim() ||
				!genSellerName.trim() ||
				!genBuyerName.trim() ||
				!genSignatory.trim() ||
				!genItemName.trim()
			) {
				throw new Error(
					"Заполните номер документа, продавца, покупателя, подписанта и позицию.",
				);
			}
			const parsedPrice = parseNonNegativeMajorDraft(genPriceRub, effectiveCurrency);
			if (parsedPrice.kind === "invalid") {
				throw new Error(`Укажите сумму документа цифрами, например ${currencyMeta.example}.`);
			}
			const priceKop = parsedPrice.kind === "valid" ? Number(parsedPrice.minorUnits) : 0;
			const todayIso = todayDateKeyInTimeZone(clinicTimezone ?? undefined);
			const res = await generateEdoUpdApi({
				documentFunction: "СЧФДОП",
				documentNumber: genDocNumber.trim(),
				documentDateIso: todayIso,
				seller: { kind: "legal", name: genSellerName.trim() },
				buyer: { kind: "legal", name: genBuyerName.trim() },
				signatoryName: genSignatory.trim(),
				lines: [
					{
						lineNumber: 1,
						name: genItemName.trim(),
						quantity: 1,
						unitPriceExclVatKopecks: priceKop,
						netExclVatKopecks: priceKop,
						vatRateLabel: "без НДС",
						vatAmountKopecks: 0,
						totalWithVatKopecks: priceKop,
					},
				],
			});
			setXmlText(res.xml);
			setLoadedFileName(`${res.fileId}.xml`);
			showToast(`Сформирован файл УПД ${res.fileId}`, "success");
		});

	const handleSendUpd = () =>
		void runAction("send", async () => {
			if (!counterpartyBoxId.trim() || !xmlText.trim()) {
				throw new Error("Укажите ящик контрагента и загрузите или сформируйте файл УПД.");
			}
			const sent = await sendEdoUpdApi(provider, {
				counterpartyBoxId: counterpartyBoxId.trim(),
				updXml: xmlText,
				comment: sendComment.trim() || undefined,
			});
			showToast(`Документ отправлен контрагенту (номер ${sent.documentId})`, "success");
		});

	const handleScanImplant = (event: React.FormEvent) => {
		event.preventDefault();
		void runAction("implant", async () => {
			if (!implantVisitId.trim() || !implantDataMatrix.trim()) {
				throw new Error("Укажите номер приёма и код маркировки имплантата.");
			}
			const toothNum = Number.parseInt(implantToothFdi, 10);
			const res = await scanImplantMarginApi({
				visitId: implantVisitId.trim(),
				rawDataMatrix: implantDataMatrix.trim(),
				...(Number.isInteger(toothNum) && toothNum >= 11 && toothNum <= 85
					? { toothNumberFdi: toothNum }
					: {}),
			});
			setImplantResult(res);
			setImplantDataMatrix("");
			showToast(`Имплантат «${res.inventoryItemName}» учтён в себестоимости`, "success");
			onStockMutated?.();
		});
	};

	return (
		<div className="space-y-4" data-testid="supply-edo-documents-section">
			{errorText ? (
				<div
					className="rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--bad-fg)]"
					role="alert"
				>
					<span>{errorText} Остатки склада не затронуты.</span>
					{lastFailedActionRef.current ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => lastFailedActionRef.current?.()}
							data-testid="btn-edo-retry-action"
						>
							Повторить
						</DenteButton>
					) : null}
				</div>
			) : null}

			<DenteCard
				title="Приёмка накладной УПД из XML-файла"
				subtitle="Шаг 1: загрузите файл накладной. Шаг 2: проверьте и сопоставьте позиции. Шаг 3: проведите партии на склад."
			>
				<div className="space-y-3">
					<DenteHiddenFileInput
						ref={xmlFileInputRef}
						accept=".xml,text/xml"
						className="hidden"
						onChange={handleXmlFileSelected}
						testId="edo-upd-file-input"
					/>

					<div className="flex flex-wrap items-center gap-2">
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							clinicalAutonomy={true}
							onClick={() => xmlFileInputRef.current?.click()}
							className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
							leftIcon={<Upload className="w-4 h-4 shrink-0" />}
							data-testid="btn-edo-upload-xml"
						>
							Загрузить XML-файл
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={busyAction === "validate"}
							onClick={handleValidateXml}
							leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
							data-testid="btn-edo-validate-upd"
						>
							Проверить формат
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={busyAction === "parse"}
							onClick={handleParseXml}
							leftIcon={<FileCode2 className="w-4 h-4 shrink-0" />}
							data-testid="btn-edo-parse-upd"
						>
							Сопоставить позиции
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={busyAction === "commit"}
							onClick={handleCommitParsed}
							leftIcon={<PackageCheck className="w-4 h-4 shrink-0" />}
							data-testid="btn-edo-commit-upd"
						>
							Провести на склад
						</DenteButton>
					</div>

					<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
						<span>
							{loadedFileName ? (
								<>
									Загружен файл:{" "}
									<strong className="text-[var(--ink)]">{loadedFileName}</strong>
								</>
							) : xmlText.trim() ? (
								"XML-документ готов к проверке и разбору"
							) : (
								"Файл XML не выбран"
							)}
						</span>
						<div className="flex flex-wrap gap-2">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setShowRawXmlEditor((prev) => !prev)}
								rightIcon={
									showRawXmlEditor ? (
										<ChevronUp className="w-3.5 h-3.5 shrink-0" />
									) : (
										<ChevronDown className="w-3.5 h-3.5 shrink-0" />
									)
								}
							>
								{showRawXmlEditor ? "Скрыть текст XML" : "Вставить XML вручную"}
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setShowOutgoingComposer((prev) => !prev)}
								rightIcon={
									showOutgoingComposer ? (
										<ChevronUp className="w-3.5 h-3.5 shrink-0" />
									) : (
										<ChevronDown className="w-3.5 h-3.5 shrink-0" />
									)
								}
								data-testid="btn-edo-toggle-outgoing"
							>
								{showOutgoingComposer ? "Скрыть исходящий УПД" : "Создать и отправить УПД"}
							</DenteButton>
						</div>
					</div>

					{showRawXmlEditor ? (
						<DenteTextarea
							aria-label="Содержимое документа УПД в формате XML"
							rows={4}
							value={xmlText}
							onChange={(e) => setXmlText(e.target.value)}
							placeholder="Вставьте содержимое файла УПД в формате XML"
							data-testid="edo-upd-xml-textarea"
						/>
					) : null}

					{validationResult ? (
						<p className="m-0 text-xs text-[var(--ok-fg)]">
							Проверен УПД №{validationResult.documentNumber}: {validationResult.lines.length}{" "}
							позиций на сумму{" "}
							<span className="dente-money font-sans tabular-nums font-semibold">
								{formatMajorStringDisplayMoney(validationResult.totalWithVatRubString, moneyOpts)}
							</span>
							.
						</p>
					) : null}

					{parsedUpd ? (
						<p className="m-0 text-xs text-[var(--ink)]">
							Разобрано позиций: {parsedUpd.lines.length}, итого{" "}
							<span className="dente-money font-sans tabular-nums font-semibold">
								{formatMinorDisplayMoney(parsedUpd.totalWithVatKopecks, moneyOpts)}
							</span>
							.
						</p>
					) : null}

					{commitResult ? (
						<p className="m-0 text-xs text-[var(--ok-fg)]">
							Оприходовано строк: {commitResult.receivedLinesCount}, базовых единиц:{" "}
							{commitResult.totalBaseUnitsAdded}.
						</p>
					) : null}

					{showOutgoingComposer ? (
						<div className="space-y-3 pt-3 border-t border-[var(--line)]">
							<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
								<DenteInput
									label="Номер исходящего УПД"
									value={genDocNumber}
									onChange={(e) => setGenDocNumber(e.target.value)}
									placeholder="Например, 142"
								/>
								<DenteInput
									label="Продавец"
									value={genSellerName}
									onChange={(e) => setGenSellerName(e.target.value)}
									placeholder="Название организации-продавца"
								/>
								<DenteInput
									label="Покупатель"
									value={genBuyerName}
									onChange={(e) => setGenBuyerName(e.target.value)}
									placeholder="Название компании-покупателя"
								/>
								<DenteInput
									label="Подписант"
									value={genSignatory}
									onChange={(e) => setGenSignatory(e.target.value)}
									placeholder="ФИО ответственного сотрудника"
								/>
								<DenteInput
									label="Позиция в документе"
									value={genItemName}
									onChange={(e) => setGenItemName(e.target.value)}
									placeholder="Наименование материала или услуги"
								/>
								<DenteInput
									label={`Сумма, ${currencyMeta.symbol}`}
									type="text"
									inputMode={currencyMeta.inputMode}
									value={genPriceRub}
									onChange={(e) => setGenPriceRub(e.target.value)}
									placeholder={currencyMeta.example}
								/>
							</div>
							<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 items-end">
								<DenteInput
									label="Ящик контрагента"
									value={counterpartyBoxId}
									onChange={(e) => setCounterpartyBoxId(e.target.value)}
									placeholder="Ящик контрагента в системе обмена"
								/>
								<DenteInput
									label="Комментарий к отправке (необязательно)"
									value={sendComment}
									onChange={(e) => setSendComment(e.target.value)}
									placeholder="Например, поставка за декабрь"
								/>
								<div className="flex flex-wrap gap-2">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={busyAction === "generate"}
										onClick={handleGenerateUpd}
										data-testid="btn-edo-generate-upd"
									>
										Сформировать УПД
									</DenteButton>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={busyAction === "send"}
										onClick={handleSendUpd}
										leftIcon={<Send className="w-4 h-4 shrink-0" />}
										data-testid="btn-edo-send-upd"
									>
										Отправить контрагенту
									</DenteButton>
								</div>
							</div>
						</div>
					) : null}
				</div>
			</DenteCard>

			<DenteCard
				title="Обмен электронными накладными с поставщиками"
				subtitle="Проверка связи с оператором, загрузка входящих накладных и отправка документов."
			>
				<div className="space-y-3">
					<div className="flex flex-wrap items-end gap-3">
						<div className="w-full sm:w-52 flex flex-col gap-1.5">
							<span className="text-xs font-medium text-[var(--ink-2)]">
								Оператор обмена
							</span>
							<DenteSelect
								ariaLabel="Оператор обмена"
								value={provider}
								onChange={(val) => {
									if (val === "diadoc" || val === "sbis") setProvider(val);
								}}
								options={[
									{ value: "diadoc", label: "Контур.Диадок" },
									{ value: "sbis", label: "СБИС" },
								]}
							/>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={busyAction === "probe"}
							onClick={handleProbe}
							className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
							leftIcon={<Wifi className="w-4 h-4 shrink-0" />}
							data-testid="btn-edo-probe"
						>
							Проверить связь
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							clinicalAutonomy={true}
							loading={busyAction === "inbound"}
							onClick={handleLoadInbound}
							className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
							leftIcon={<Inbox className="w-4 h-4 shrink-0" />}
							data-testid="btn-edo-fetch-inbound"
						>
							Загрузить входящие УПД
						</DenteButton>
					</div>

					{probeResult ? (
						<div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink)]">
							<DenteBadge tone={probeResult.ok ? "success" : "danger"}>
								{probeResult.ok ? "Подключено" : "Нет связи"}
							</DenteBadge>
							<span>{probeResult.humanMessageRu}</span>
						</div>
					) : null}

					{inboundData ? (
						inboundData.items.length === 0 ? (
							<DenteEmptyState
								compact
								icon={<Inbox className="w-8 h-8" />}
								title="Новых входящих накладных нет"
								description="Когда поставщик пришлёт накладную через выбранного оператора, она появится здесь для оприходования."
							/>
						) : (
							<div className="space-y-2">
								{inboundData.items.map((doc) => (
									<div
										key={doc.externalDocumentId}
										className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
									>
										<div>
											<div className="font-semibold text-[var(--ink)]">
												УПД №{doc.parsedUpd.documentNumber} от {doc.parsedUpd.documentDateRu}
											</div>
											<div className="text-[var(--ink-muted)]">
												{doc.parsedUpd.sellerName} · Позиций: {doc.parsedUpd.linesCount}
											</div>
										</div>
										<div className="dente-money font-sans tabular-nums font-semibold text-[var(--ink)]">
											{(() => {
												const parsedKop = parseStrictKopecksBigInt(
													doc.parsedUpd.totalWithVatKopecksString,
												);
												if (parsedKop === null || !Number.isSafeInteger(Number(parsedKop))) {
													clientLogger.warn(
														"[SupplyEdoDocumentsSection] Повреждённая сумма УПД в списке входящих",
														{
															externalDocumentId: doc.externalDocumentId,
															raw: doc.parsedUpd.totalWithVatKopecksString,
														},
													);
													return "—";
												}
												return formatMinorDisplayMoney(parsedKop, moneyOpts);
											})()}
										</div>
									</div>
								))}
							</div>
						)
					) : (
						<DenteEmptyState
							compact
							icon={<Inbox className="w-8 h-8" />}
							title="Входящие накладные ещё не загружены"
							description="Выберите оператора и нажмите «Загрузить входящие УПД», чтобы получить свежие документы от поставщиков."
						/>
					)}
				</div>
			</DenteCard>

			<DenteCard
				title="Учёт имплантата по маркировке и пересчёт маржи"
				subtitle="Отсканируйте код с упаковки имплантата — система спишет партию со склада и обновит себестоимость приёма."
			>
				<form onSubmit={handleScanImplant} className="space-y-3">
					<div className="grid grid-cols-1 md:grid-cols-3 gap-3">
						<DenteInput
							label="Номер приёма"
							value={implantVisitId}
							onChange={(e) => setImplantVisitId(e.target.value)}
							placeholder="Номер или код приёма"
						/>
						<DenteInput
							label="Код маркировки упаковки"
							value={implantDataMatrix}
							onChange={(e) => setImplantDataMatrix(e.target.value)}
							placeholder="Код маркировки GS1 (пример: 0104601234567890)"
							data-testid="implant-datamatrix-input"
						/>
						<DenteInput
							label="Номер зуба (необязательно)"
							type="number"
							min={11}
							max={85}
							value={implantToothFdi}
							onChange={(e) => setImplantToothFdi(e.target.value)}
							placeholder="Укажите номер зуба (11–48)"
						/>
					</div>
					<div className="flex flex-wrap items-center justify-between gap-2">
						{implantResult ? (
							<span className="text-xs text-[var(--ink)] font-sans tabular-nums">
								{implantResult.inventoryItemName}: себестоимость{" "}
								{formatMinorDisplayMoney(implantResult.implantUnitCostKopecks, moneyOpts)}
							</span>
						) : (
							<span className="text-xs text-[var(--ink-muted)]">
								Партия спишется по сроку годности без остановки приёма.
							</span>
						)}
						<DenteButton
							type="submit"
							variant="secondary"
							size="sm"
							loading={busyAction === "implant"}
							className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
							leftIcon={<ScanBarcode className="w-4 h-4 shrink-0" />}
							data-testid="btn-scan-implant-margin"
						>
							Учесть имплантат
						</DenteButton>
					</div>
				</form>
			</DenteCard>
		</div>
	);
};
