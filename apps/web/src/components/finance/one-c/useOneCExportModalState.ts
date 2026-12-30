import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { generateOneCEnterpriseXml, type OneCDocumentType } from "@dental/shared";
import { rublesToKopecks, kopecksToRubles } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import {
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { parseStrictKopecksBigInt } from "../../../utils/strictNumberParsing";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import type { OneCExportItem } from "../OneCExportButton";
import { formatMoney, triggerXmlDownload } from "./types";
import { buildOneCExportParams } from "./buildOneCExportParams";

function parseOneCKopecksField(raw: unknown, fieldName: string): number | null {
	if (raw === null || raw === undefined) return null;
	if (typeof raw === "string" && raw.trim() === "") return null;
	if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "bigint") {
		clientLogger.warn("[useOneCExportModalState] Некорректный тип суммы в выгрузке 1С", {
			fieldName,
			rawType: typeof raw,
		});
		return null;
	}
	const parsed = parseStrictKopecksBigInt(raw);
	if (parsed === null || !Number.isSafeInteger(Number(parsed))) {
		clientLogger.warn("[useOneCExportModalState] Повреждённая сумма в выгрузке 1С", {
			fieldName,
			raw: String(raw),
		});
		return null;
	}
	return Number(parsed);
}

const COPY_FEEDBACK_RESET_MS = 3000;

export interface UseOneCExportModalStateParams {
	readonly isOpen?: boolean | undefined;
	readonly items: readonly OneCExportItem[];
	readonly patientId: string;
	readonly patientName: string;
	readonly patientPhone: string;
	readonly patientAddress: string;
	readonly clinicId?: string | undefined;
	readonly clinicName: string;
	readonly clinicInn: string;
	readonly clinicKpp: string;
	readonly clinicAddress?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly contractNumber: string;
	readonly contractDate?: string | undefined;
	readonly initialActNumber?: string | undefined;
	readonly initialDoctorName: string;
	readonly initialTotalRub?: number | undefined;
}

export function useOneCExportModalState(p: UseOneCExportModalStateParams) {
	const todayIso = useMemo(() => getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE), []);
	const monthStartIso = useMemo(() => `${todayIso.slice(0, 7)}-01`, [todayIso]);
	const [startDateIso, setStartDateIso] = useState<string>(monthStartIso);
	const [endDateIso, setEndDateIso] = useState<string>(todayIso);
	const [docType, setDocType] = useState<OneCDocumentType>("act");
	const [docDate, setDocDate] = useState<string>(todayIso);
	const [actNumber, setActNumber] = useState<string>(
		p.initialActNumber || `${todayIso.replace(/-/g, "")}-001`,
	);
	const [selectedContract, setSelectedContract] = useState<string>(p.contractNumber);
	const [selectedContractDate, setSelectedContractDate] = useState<string>(p.contractDate || todayIso);
	const [customDoctorName, setCustomDoctorName] = useState<string>(p.initialDoctorName);
	const [activeSubTab, setActiveSubTab] = useState<"items" | "xml" | "requisites">("items");
	const [isXmlCopied, setIsXmlCopied] = useState(false);
	const copiedTimerRef = useRef<number | null>(null);

	useEffect(() => {
		return () => {
			if (copiedTimerRef.current !== null) {
				window.clearTimeout(copiedTimerRef.current);
				copiedTimerRef.current = null;
			}
		};
	}, []);
	const [isEditingRequisites, setIsEditingRequisites] = useState(false);
	const [serverExportLoading, setServerExportLoading] = useState(false);
	const [serverExportError, setServerExportError] = useState<string | null>(null);
	const [serverXml, setServerXml] = useState<string | null>(null);
	const [serverSha256, setServerSha256] = useState<string | null>(null);
	const [serverItems, setServerItems] = useState<readonly OneCExportItem[]>([]);
	const [serverTotalKop, setServerTotalKop] = useState<number>(0);
	const requestSeqRef = useRef(0);
	const loadedPeriodRef = useRef<string | null>(null);

	const loadServerCommerceMl = useCallback(
		async (fromIso = startDateIso, toIso = endDateIso) => {
			const reqId = requestSeqRef.current + 1;
			requestSeqRef.current = reqId;
			const periodKey = `${fromIso}|${toIso}`;
			setServerExportLoading(true);
			setServerExportError(null);
			try {
				const url = `/api/v1/integrations/1c/commerceml/export?startDateIso=${encodeURIComponent(fromIso)}&endDateIso=${encodeURIComponent(toIso)}&format=json`;
				const res = await fetch(url, { headers: denteClinicalReadHeaders() });
				if (requestSeqRef.current !== reqId) return;
				if (!res.ok) {
					const fallbackMessage =
						res.status === 401
							? "Сессия истекла. Выбранный период сохранён — войдите снова и нажмите «Повторить»."
							: res.status === 403
								? "Недостаточно прав для выгрузки в 1С. Выбранный период сохранён — обратитесь к руководителю клиники."
								: "Не удалось загрузить выгрузку для 1С. Выбранный период сохранён — нажмите «Повторить».";
					const msg = await readApiErrorMessage(res, fallbackMessage);
					if (requestSeqRef.current !== reqId) return;
					if (loadedPeriodRef.current !== periodKey) {
						setServerXml(null);
						setServerSha256(null);
						setServerItems([]);
						setServerTotalKop(0);
						loadedPeriodRef.current = null;
					}
					setServerExportError(msg);
					return;
				}
				const rawJson: unknown = await res.json();
				if (requestSeqRef.current !== reqId) return;
				const payload = unwrapApiEnvelope(rawJson);
				const rec = isPlainRecord(payload) ? payload : {};
				const xml = typeof rec.xml === "string" ? rec.xml : null;
				const sha256 = typeof rec.sha256 === "string" ? rec.sha256 : null;
				const pkg = isPlainRecord(rec.package) ? rec.package : null;
				const rawActs = pkg && Array.isArray(pkg.medicalActs) ? pkg.medicalActs : [];
				const extractedItems: OneCExportItem[] = [];
				let actsTotalKop = 0;
				for (const rawAct of rawActs) {
					if (!isPlainRecord(rawAct)) continue;
					const actKop = parseOneCKopecksField(rawAct.totalKopecks, "medicalAct.totalKopecks");
					if (actKop !== null) actsTotalKop += actKop;
					const rawItems = Array.isArray(rawAct.items) ? rawAct.items : [];
					for (const it of rawItems) {
						if (!isPlainRecord(it)) continue;
						const kop = parseOneCKopecksField(
							it.priceKopecks ?? it.totalKopecks,
							"medicalAct.item.priceKopecks",
						);
						extractedItems.push({
							id: typeof it.id === "string" ? it.id : `act-${extractedItems.length + 1}`,
							name: typeof it.name === "string" ? it.name : "Стоматологическая услуга",
							code804n: typeof it.code804n === "string" ? it.code804n : undefined,
							toothNumber: typeof it.toothNumber === "number" ? it.toothNumber : undefined,
							quantity: typeof it.quantity === "number" ? it.quantity : 1,
							priceRub: kop !== null ? kopecksToRubles(kop) : 0,
							discountRub: 0,
						});
					}
				}
				const retailDoc = pkg && isPlainRecord(pkg.retailSalesDocument) ? pkg.retailSalesDocument : null;
				const retailTotalKop = parseOneCKopecksField(
					retailDoc?.totalKopecks,
					"retailSalesDocument.totalKopecks",
				);

				loadedPeriodRef.current = periodKey;
				setServerXml(xml);
				setServerSha256(sha256);
				setServerItems(extractedItems);
				setServerTotalKop(
					actsTotalKop > 0
						? actsTotalKop
						: retailTotalKop !== null
							? Math.max(0, retailTotalKop)
							: 0,
				);
			} catch (err: unknown) {
				if (requestSeqRef.current !== reqId) return;
				clientLogger.warn("useOneCExportModalState export failed", err);
				if (loadedPeriodRef.current !== periodKey) {
					setServerXml(null);
					setServerSha256(null);
					setServerItems([]);
					setServerTotalKop(0);
					loadedPeriodRef.current = null;
				}
				setServerExportError(
					"Нет связи с сервером — не удалось загрузить выгрузку для 1С. Выбранный период сохранён, нажмите «Повторить».",
				);
			} finally {
				if (requestSeqRef.current === reqId) {
					setServerExportLoading(false);
				}
			}
		},
		[endDateIso, startDateIso],
	);

	useEffect(() => {
		if (p.isOpen && p.items.length === 0) {
			void loadServerCommerceMl(startDateIso, endDateIso);
		}
	}, [p.isOpen, p.items.length, loadServerCommerceMl, startDateIso, endDateIso]);

	const effectiveItems = p.items.length > 0 ? p.items : serverItems;

	const calculatedTotalKopecks = useMemo(() => {
		if (effectiveItems.length > 0) {
			return effectiveItems.reduce((sum, it) => {
				const rawQty = it.quantity;
				const qty = typeof rawQty === "number" && Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1;
				const unitPriceKop = rublesToKopecks(it.priceRub);
				const discKop = rublesToKopecks(it.discountRub || 0);
				return sum + Math.max(0, unitPriceKop * qty - discKop);
			}, 0);
		}
		if (serverTotalKop > 0 && Number.isFinite(serverTotalKop)) {
			return Math.max(0, Math.round(serverTotalKop));
		}
		if (typeof p.initialTotalRub === "number" && Number.isFinite(p.initialTotalRub) && p.initialTotalRub > 0) {
			return Math.max(0, rublesToKopecks(p.initialTotalRub));
		}
		return 0;
	}, [effectiveItems, serverTotalKop, p.initialTotalRub]);

	const calculatedTotalRub = useMemo(
		() => kopecksToRubles(calculatedTotalKopecks),
		[calculatedTotalKopecks],
	);

	const generatedXml = useMemo(() => {
		if (serverXml && p.items.length === 0) {
			return serverXml;
		}
		try {
			if (!p.patientId.trim()) {
				return "<!-- Укажите пациента для формирования индивидуального XML 1С (или обновите пакет из БД за период) -->";
			}
			if (!p.clinicName.trim()) {
				return "<!-- Укажите название клиники в настройках для формирования XML 1С -->";
			}
			const exportParams = buildOneCExportParams({
				actNumber, docDate, docType,
				...(p.clinicId !== undefined ? { clinicId: p.clinicId } : {}),
				clinicName: p.clinicName, clinicInn: p.clinicInn,
				clinicKpp: p.clinicKpp,
				...(p.clinicAddress !== undefined ? { clinicAddress: p.clinicAddress } : {}),
				...(p.clinicPhone !== undefined ? { clinicPhone: p.clinicPhone } : {}),
				patientId: p.patientId, patientName: p.patientName,
				patientPhone: p.patientPhone, patientAddress: p.patientAddress, items: effectiveItems,
				calculatedTotalRub, selectedContract, selectedContractDate, customDoctorName,
			});
			return generateOneCEnterpriseXml(exportParams);
		} catch (err) {
			return `<!-- Ошибка формирования XML: ${err instanceof Error ? err.message : String(err)} -->`;
		}
	}, [serverXml, actNumber, calculatedTotalRub, p, effectiveItems, customDoctorName, docDate, docType, selectedContract, selectedContractDate]);

	const handleCopyXml = () => {
		void copyToClinicClipboard(generatedXml).then((ok) => {
			if (ok) {
				setIsXmlCopied(true);
				showToast("XML-документ CommerceML 2.09 скопирован в буфер", "success", 2500);
				if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
				copiedTimerRef.current = window.setTimeout(() => {
					copiedTimerRef.current = null;
					setIsXmlCopied(false);
				}, COPY_FEEDBACK_RESET_MS);
			} else {
				showToast("Не удалось скопировать XML-документ в буфер", "warning", 2500);
			}
		});
	};

	const handleCopyAccountantSummary = () => {
		const docName = docType === "act" ? "Акт выполненных работ" : "Счет / Заказ";
		const summaryText = `ВЫГРУЗКА В 1С:ПРЕДПРИЯТИЕ 8.3\nДокумент: ${docName} № ${actNumber} от ${docDate}\nКлиника: ${p.clinicName} (ИНН ${p.clinicInn} / КПП ${p.clinicKpp})\nПациент: ${p.patientName} (Договор ${selectedContract} от ${selectedContractDate})\nВрач: ${customDoctorName}\nПозиций: ${effectiveItems.length}\nИтого: ${formatMoney(calculatedTotalRub)} (Без НДС - пп. 2 п. 2 ст. 149 НК РФ)`;
		void copyToClinicClipboard(summaryText).then((ok) => {
			if (ok) {
				showToast("Сводка для бухгалтерии скопирована в буфер", "success", 2500);
			} else {
				showToast("Не удалось скопировать сводку для бухгалтерии", "warning", 2500);
			}
		});
	};

	const handleDownloadXml = () => {
		if (!generatedXml || generatedXml.startsWith("<!-- Ошибка")) {
			showToast("Ошибка в структуре XML для 1С", "error");
			return;
		}
		const isClientExport = !(serverXml && p.items.length === 0);
		if (isClientExport && !p.patientId.trim()) {
			showToast("Не указан идентификатор пациента для выгрузки в 1С", "warning");
			return;
		}
		if (isClientExport && !p.clinicName.trim()) {
			showToast("Укажите название клиники в настройках перед выгрузкой в 1С", "warning");
			return;
		}
		const filename =
			serverXml && p.items.length === 0
				? `1C_CommerceML_${startDateIso}_${endDateIso}.xml`
				: `1C_Export_${actNumber.replace(/[^a-zA-Z0-9_-]/g, "_")}_${docDate}.xml`;
		triggerXmlDownload(generatedXml, filename);
		showToast(`Файл выгрузки 1С:Предприятие (${filename}) сформировали и скачали`, "success", 5000);
	};

	return {
		todayIso, startDateIso, setStartDateIso, endDateIso, setEndDateIso,
		docType, setDocType, docDate, setDocDate, actNumber, setActNumber,
		selectedContract, setSelectedContract, selectedContractDate, setSelectedContractDate,
		customDoctorName, setCustomDoctorName, activeSubTab, setActiveSubTab,
		isXmlCopied, isEditingRequisites, setIsEditingRequisites, calculatedTotalKopecks, calculatedTotalRub,
		effectiveItems, serverExportLoading, serverExportError, serverSha256, loadServerCommerceMl,
		generatedXml, handleCopyXml, handleCopyAccountantSummary, handleDownloadXml,
	};
}
