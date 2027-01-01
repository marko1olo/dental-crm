/**
 * QuickClinicalInsertBar.tsx — Панель быстрой вставки свободных окон врача, сметы в 3 вариантах, оплаты по СБП и адреса клиники.
 * Все всплывающие меню рендерятся через DentePopover (createPortal) без обрезки.
 */

import React, { useEffect, useRef, useState } from "react";
import { generateUuidV7, kopecksToRubles } from "@dental/shared";
import { getClinicDayBoundsUtc, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { CalendarClock, FileText, MapPin, QrCode, RefreshCw } from "lucide-react";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMinorDisplayMoney, getCurrencyInputMeta } from "../../../i18n/formatDisplayMoney";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { parseJsonResponse } from "../../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { createPlanBudgetPublicLinkApi } from "../../../services/treatmentPlansApi";
import { fetchNextFreeAppointmentSlotsApi } from "../../../services/visitApi";
import { parseStrictRublesToKopecks } from "../../../utils/strictNumberParsing";
import { fetchSbpDynamicQr } from "../../billing/sbpQrEngine";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import { DenteMoney } from "../../ui/DenteMoney";
import { DentePopover } from "../../ui/DentePopover";

interface FreeSlotOption {
	readonly actualDate: string;
	readonly localTime: string;
	readonly doctorName: string;
	readonly chairName: string;
}

export interface QuickClinicalInsertBarProps {
	readonly patientId: string | null;
	readonly patientName: string;
	readonly onInsertText: (text: string) => void;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return typeof val === "object" && val !== null && !Array.isArray(val);
}

function readSlotField(obj: Record<string, unknown>, key: string): string {
	const v = obj[key];
	return typeof v === "string" ? v.trim() : "";
}

function parseFreeSlots(payload: unknown): FreeSlotOption[] {
	const root = isPlainRecord(payload) && isPlainRecord(payload.data)
		? payload.data
		: isPlainRecord(payload)
			? payload
			: {};
	const rawList = Array.isArray(root.slots)
		? root.slots
		: Array.isArray(root.data)
			? root.data
			: [];
	const slots: FreeSlotOption[] = [];
	for (const item of rawList) {
		if (!isPlainRecord(item)) continue;
		const actualDate = readSlotField(item, "actualDate");
		const localTime = readSlotField(item, "localTime");
		if (!actualDate || !localTime) continue;
		slots.push({
			actualDate,
			localTime,
			doctorName: readSlotField(item, "doctorName"),
			chairName: readSlotField(item, "chairName") || "Кабинет",
		});
		if (slots.length >= 6) break;
	}
	return slots;
}

export function formatSlotDateRu(dateIso: string, clinicTimezone?: string | null): string {
	const trimmed = dateIso.trim();
	if (!trimmed) return dateIso;
	const tz = resolveClinicTimeZone(clinicTimezone);
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		try {
			const { startUtc } = getClinicDayBoundsUtc(trimmed, tz);
			return startUtc.toLocaleDateString("ru-RU", {
				weekday: "short",
				day: "numeric",
				month: "short",
				timeZone: tz,
			});
		} catch (err: unknown) {
			clientLogger.warn("[QuickClinicalInsertBar] Некорректная дата слота YYYY-MM-DD", { dateIso, err });
			return dateIso;
		}
	}
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return dateIso;
	return parsed.toLocaleDateString("ru-RU", {
		weekday: "short",
		day: "numeric",
		month: "short",
		timeZone: tz,
	});
}

export const QuickClinicalInsertBar: React.FC<QuickClinicalInsertBarProps> = ({
	patientId,
	patientName,
	onInsertText,
}) => {
	const appLogic = useOptionalAppLogicContext();
	const clinicLocale = useClinicLocale();
	const currencyMeta = getCurrencyInputMeta(clinicLocale.currencyCode);
	const clinicProfile = appLogic?.dashboard?.clinicSettings?.profile;
	const resolvedClinicTz = useEffectiveClinicTimezone();

	const [slotsOpen, setSlotsOpen] = useState(false);
	const [slotsLoading, setSlotsLoading] = useState(false);
	const [freeSlots, setFreeSlots] = useState<FreeSlotOption[]>([]);
	const [slotsError, setSlotsError] = useState<string | null>(null);

	const [sbpOpen, setSbpOpen] = useState(false);
	const [sbpAmountRubInput, setSbpAmountRubInput] = useState("");
	const [sbpLoading, setSbpLoading] = useState(false);
	const [sbpError, setSbpError] = useState<string | null>(null);
	const portalAbortRef = useRef<AbortController | null>(null);
	const sbpAbortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		portalAbortRef.current?.abort();
		sbpAbortRef.current?.abort();
		setFreeSlots([]);
		setSlotsError(null);
		setSbpAmountRubInput("");
		setSbpError(null);
		setSbpOpen(false);
		setSlotsOpen(false);
	}, [patientId]);

	useEffect(() => {
		return () => {
			portalAbortRef.current?.abort();
			sbpAbortRef.current?.abort();
		};
	}, []);

	const loadFreeSlots = async () => {
		setSlotsLoading(true);
		setSlotsError(null);
		try {
			const params = new URLSearchParams({
				offsetsDays: "0,1,2,3",
				durationMinutes: "30",
			});
			const rawSlots = await fetchNextFreeAppointmentSlotsApi(params);
			const parsed = parseFreeSlots({ slots: rawSlots });
			setFreeSlots(parsed);
		} catch (err) {
			const message = err instanceof Error ? err.message : "Ошибка загрузки окон";
			clientLogger.warn("QuickClinicalInsertBar slots failed", { message });
			setSlotsError(message);
		} finally {
			setSlotsLoading(false);
		}
	};

	const handleToggleSlots = (nextOpen: boolean) => {
		setSlotsOpen(nextOpen);
		if (nextOpen) {
			void loadFreeSlots();
		}
	};

	const handleInsertEstimate = async () => {
		if (!patientId) {
			onInsertText(
				`Добрый день${patientName ? `, ${patientName}` : ""}! Подготовили для вас 3 варианта плана лечения (Базовый, Оптимальный, Премиум). Подскажите, когда удобно обсудить детали с врачом?`,
			);
			return;
		}
		portalAbortRef.current?.abort();
		const ac = new AbortController();
		portalAbortRef.current = ac;
		try {
			const portalRes = await fetch(`/api/patients/${encodeURIComponent(patientId)}/portal`, {
				headers: denteClinicalReadHeaders(),
				signal: ac.signal,
			});
			if (ac.signal.aborted) return;
			if (portalRes.ok) {
				const portalData = await parseJsonResponse<Record<string, unknown>>(
					portalRes,
					isPlainRecord,
					"Не удалось прочитать планы лечения",
				);
				const plans = Array.isArray(portalData.plans) ? portalData.plans : [];
				const firstPlan = plans.find(isPlainRecord);
				const planId = firstPlan && typeof firstPlan.id === "string" ? firstPlan.id : null;
				const planTitle = firstPlan && typeof firstPlan.title === "string" ? firstPlan.title : "План лечения";
				if (planId) {
					const shareUrl = await createPlanBudgetPublicLinkApi(planId);
					if (shareUrl) {
						onInsertText(`Ваш план лечения «${planTitle}» (3 варианта): ${shareUrl}`);
						return;
					}
				}
			} else {
				showToast("Не удалось загрузить смету пациента — вставили общий текст.", "warning");
			}
			onInsertText(
				`Подготовили обновлённую смету лечения в 3 вариантах. Можем отправить расчёт и подобрать удобное время визита.`,
			);
		} catch (err) {
			if (ac.signal.aborted) return;
			clientLogger.warn("QuickClinicalInsertBar estimate link failed", {
				message: err instanceof Error ? err.message : String(err),
			});
			showToast("Не удалось сформировать ссылку на смету", "warning");
		}
	};

	const handleGenerateSbp = async (close: () => void) => {
		const amountKopecks = parseStrictRublesToKopecks(sbpAmountRubInput);
		if (amountKopecks === null || amountKopecks <= 0) {
			setSbpError("Укажите сумму больше нуля");
			return;
		}
		const trimmedPatientId = patientId?.trim() ?? "";
		if (
			!trimmedPatientId ||
			!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmedPatientId)
		) {
			setSbpError("Выберите карточку пациента, чтобы создать ссылку оплаты по СБП");
			return;
		}
		const operationId = generateUuidV7();
		sbpAbortRef.current?.abort();
		const ac = new AbortController();
		sbpAbortRef.current = ac;
		setSbpLoading(true);
		setSbpError(null);
		try {
			const qrRes = await fetchSbpDynamicQr({
				operationId,
				sumRub: kopecksToRubles(amountKopecks),
				patientId: trimmedPatientId,
				patientName,
				purpose: "Оплата стоматологических услуг",
				signal: ac.signal,
			});
			if (ac.signal.aborted) return;
			if (!qrRes.qr?.nspkUrl) {
				setSbpError(qrRes.errorRu || "Оплата по СБП не подключена в настройках кассы");
				return;
			}
			onInsertText(`Ссылка для быстрой оплаты по СБП (${formatMinorDisplayMoney(amountKopecks, { currencyCode: clinicLocale.currencyCode, trimWholeFraction: true })}): ${qrRes.qr.nspkUrl}`);
			setSbpAmountRubInput("");
			close();
		} catch (err) {
			if (ac.signal.aborted) return;
			const message = err instanceof Error ? err.message : "Сбой при запросе СБП";
			clientLogger.warn("QuickClinicalInsertBar SBP error", { message });
			setSbpError(message);
		} finally {
			if (!ac.signal.aborted) setSbpLoading(false);
		}
	};

	const handleInsertAddress = () => {
		const clinicName = clinicProfile?.clinicName?.trim() || "Наша клиника";
		const address = clinicProfile?.address?.trim();
		const phone = clinicProfile?.phone?.trim();
		const parts = [clinicName];
		if (address) parts.push(`Адрес: ${address}`);
		if (phone) parts.push(`Телефон регистратуры: ${phone}`);
		onInsertText(`${parts.join(". ")}. Будем рады видеть вас!`);
	};

	const parsedSbpRawKopecks = parseStrictRublesToKopecks(sbpAmountRubInput);
	const parsedSbpKopecks = parsedSbpRawKopecks !== null && parsedSbpRawKopecks > 0
		? parsedSbpRawKopecks
		: null;

	return (
		<div
			className="relative border-t border-[var(--line)] bg-[var(--paper-soft)] shrink-0"
			data-testid="quick-clinical-insert-bar"
		>
			<div className="px-3 py-1.5 flex flex-nowrap md:flex-wrap overflow-x-auto no-scrollbar items-center gap-2 max-md:pr-7">
			<DentePopover
				open={slotsOpen}
				onOpenChange={handleToggleSlots}
				align="start"
				side="top"
				widthPx={320}
				ariaLabel="Выбор свободного окна врача"
				trigger={
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						className="flex-none shrink-0 whitespace-nowrap w-auto max-md:min-h-[44px]"
						leftIcon={<CalendarClock className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
						data-testid="quick-insert-slots-btn"
					>
						Свободные окна
					</DenteButton>
				}
			>
				{(close) => (
					<div className="p-3 space-y-2.5">
						<div className="flex items-center justify-between gap-2">
							<span className="text-xs font-semibold text-[var(--ink)]">Ближайшие свободные окна</span>
							<DenteButton
								variant="ghost"
								size="sm"
								type="button"
								onClick={() => void loadFreeSlots()}
								aria-label="Обновить список свободных окон"
								title="Обновить свободные окна"
								leftIcon={<RefreshCw className={`w-3.5 h-3.5 shrink-0 text-current ${slotsLoading ? "animate-spin" : ""}`} />}
							/>
						</div>
						{slotsError && <p className="text-xs text-[var(--bad-fg)]">{slotsError}</p>}
						{slotsLoading ? (
							<p className="text-xs text-[var(--ink-muted)] py-2">Подбираем окна в расписании</p>
						) : freeSlots.length === 0 ? (
							<p className="text-xs text-[var(--ink-muted)] py-2">На ближайшие дни свободных окон не найдено.</p>
						) : (
							<div className="space-y-1.5 max-h-56 overflow-y-auto">
								{freeSlots.map((slot) => {
									const formattedDate = formatSlotDateRu(slot.actualDate, resolvedClinicTz);
									const label = slot.doctorName
										? `${formattedDate}, ${slot.localTime} · ${slot.doctorName}`
										: `${formattedDate}, ${slot.localTime}`;
									return (
										<DenteButton
											key={`${slot.actualDate}-${slot.localTime}-${slot.doctorName || slot.chairName}`}
											type="button"
											variant="secondary"
											size="sm"
											multiline
											onClick={() => {
												onInsertText(`Можем предложить свободное окно для записи: ${formattedDate} в ${slot.localTime}${slot.doctorName ? ` (${slot.doctorName})` : ""}. Подходит ли вам это время?`);
												close();
											}}
											className="w-full"
										>
											<div className="font-medium text-[var(--ink)]">{label}</div>
											<div className="text-[11px] text-[var(--ink-muted)]">{slot.chairName}</div>
										</DenteButton>
									);
								})}
							</div>
						)}
					</div>
				)}
			</DentePopover>

			<DenteButton
				variant="secondary"
				size="sm"
				type="button"
				className="flex-none shrink-0 whitespace-nowrap w-auto max-md:min-h-[44px]"
				leftIcon={<FileText className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
				onClick={() => void handleInsertEstimate()}
				data-testid="quick-insert-plan-btn"
			>
				Смета в 3 вариантах
			</DenteButton>

			<DentePopover
				open={sbpOpen}
				onOpenChange={setSbpOpen}
				align="start"
				side="top"
				widthPx={300}
				ariaLabel="Сформировать ссылку оплаты СБП"
				trigger={
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						className="flex-none shrink-0 whitespace-nowrap w-auto max-md:min-h-[44px]"
						leftIcon={<QrCode className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
						data-testid="quick-insert-sbp-btn"
					>
						Оплата по СБП
					</DenteButton>
				}
			>
				{(close) => (
					<div className="p-3 space-y-2.5">
						<div className="flex items-center justify-between gap-2">
							<span className="text-xs font-semibold text-[var(--ink)]">Ссылка оплаты по СБП</span>
							{parsedSbpKopecks !== null && <DenteMoney kopecks={parsedSbpKopecks} size="xs" />}
						</div>
						<DenteInput
							label={`Сумма к оплате, ${currencyMeta.symbol}`}
							type="text"
							inputMode={currencyMeta.inputMode}
							placeholder={`Например, ${currencyMeta.example}`}
							value={sbpAmountRubInput}
							onChange={(e) => setSbpAmountRubInput(e.target.value)}
						/>
						{sbpError && <p className="text-xs text-[var(--bad-fg)]">{sbpError}</p>}
						<div className="flex justify-end gap-2">
							<DenteButton variant="ghost" size="sm" type="button" onClick={close}>
								Отмена
							</DenteButton>
							<DenteButton
								variant="primary"
								size="sm"
								type="button"
								loading={sbpLoading}
								onClick={() => void handleGenerateSbp(close)}
							>
								Вставить ссылку
							</DenteButton>
						</div>
					</div>
				)}
			</DentePopover>

			<DenteButton
				variant="secondary"
				size="sm"
				type="button"
				className="flex-none shrink-0 whitespace-nowrap w-auto max-md:min-h-[44px]"
				leftIcon={<MapPin className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
				onClick={handleInsertAddress}
				data-testid="quick-insert-address-btn"
			>
				Адрес
			</DenteButton>
			</div>
			<div
				aria-hidden="true"
				className="md:hidden pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-[var(--paper-soft)] to-transparent"
			/>
		</div>
	);
};
