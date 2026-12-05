/**
 * QuickClinicalInsertBar.tsx — Панель быстрой вставки свободных окон врача, сметы (3 варианта), QR СБП и адреса клиники.
 * Все всплывающие меню рендерятся через DentePopover (createPortal) без обрезки.
 */

import React, { useState } from "react";
import { generateUuidV7, rublesToKopecks } from "@dental/shared";
import { CalendarClock, FileText, MapPin, QrCode, RefreshCw } from "lucide-react";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { parseJsonResponse, readApiErrorMessage } from "../../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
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
			doctorName: readSlotField(item, "doctorName") || "Дежурный врач",
			chairName: readSlotField(item, "chairName") || "Кабинет",
		});
		if (slots.length >= 6) break;
	}
	return slots;
}

function formatSlotDateRu(dateIso: string): string {
	const ms = Date.parse(`${dateIso}T12:00:00`);
	if (!Number.isFinite(ms)) return dateIso;
	return new Date(ms).toLocaleDateString("ru-RU", {
		weekday: "short",
		day: "numeric",
		month: "short",
	});
}

export const QuickClinicalInsertBar: React.FC<QuickClinicalInsertBarProps> = ({
	patientId,
	patientName,
	onInsertText,
}) => {
	const appLogic = useOptionalAppLogicContext();
	const clinicProfile = appLogic?.dashboard?.clinicSettings?.profile;

	const [slotsOpen, setSlotsOpen] = useState(false);
	const [slotsLoading, setSlotsLoading] = useState(false);
	const [freeSlots, setFreeSlots] = useState<FreeSlotOption[]>([]);
	const [slotsError, setSlotsError] = useState<string | null>(null);

	const [sbpOpen, setSbpOpen] = useState(false);
	const [sbpAmountRubInput, setSbpAmountRubInput] = useState("2500");
	const [sbpLoading, setSbpLoading] = useState(false);
	const [sbpError, setSbpError] = useState<string | null>(null);

	const loadFreeSlots = async () => {
		setSlotsLoading(true);
		setSlotsError(null);
		try {
			const res = await fetch(
				"/api/appointments/next-free-slots?offsetsDays=0,1,2,3&durationMinutes=30",
				{ headers: getDenteAuthHeaders() },
			);
			const json = await parseJsonResponse<Record<string, unknown>>(
				res,
				isPlainRecord,
				"Не удалось получить окна расписания",
			);
			const parsed = parseFreeSlots(json);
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
		try {
			const portalRes = await fetch(`/api/patients/${encodeURIComponent(patientId)}/portal`, {
				headers: getDenteAuthHeaders(),
			});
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
					const linkRes = await fetch(`/api/treatment-plans/${encodeURIComponent(planId)}/create-budget-link`, {
						method: "POST",
						headers: {
							...getDenteAuthHeaders({ "Content-Type": "application/json" }),
							"Idempotency-Key": generateUuidV7(),
						},
						body: JSON.stringify({}),
					});
					if (linkRes.ok) {
						const linkData = await parseJsonResponse<Record<string, unknown>>(
							linkRes,
							isPlainRecord,
							"Не удалось сформировать ссылку на смету",
						);
						const url = typeof linkData.url === "string"
							? linkData.url
							: typeof linkData.shareUrl === "string"
								? linkData.shareUrl
								: null;
						if (url) {
							onInsertText(`Ваш план лечения «${planTitle}» (3 варианта): ${url}`);
							return;
						}
					}
				}
			}
			onInsertText(
				`Подготовили обновлённую смету лечения в 3 вариантах. Можем отправить расчёт и подобрать удобное время визита.`,
			);
		} catch (err) {
			clientLogger.warn("QuickClinicalInsertBar estimate link failed", {
				message: err instanceof Error ? err.message : String(err),
			});
			showToast("Не удалось сформировать ссылку на смету", "warning");
		}
	};

	const handleGenerateSbp = async (close: () => void) => {
		const amountRub = Number(sbpAmountRubInput.replace(",", "."));
		if (!Number.isFinite(amountRub) || amountRub <= 0) {
			setSbpError("Укажите сумму больше нуля");
			return;
		}
		setSbpLoading(true);
		setSbpError(null);
		try {
			const res = await fetch("/api/sbp/generate-qr", {
				method: "POST",
				headers: {
					...getDenteAuthHeaders({ "Content-Type": "application/json" }),
					"Idempotency-Key": generateUuidV7(),
				},
				body: JSON.stringify({
					amountKopecks: rublesToKopecks(amountRub),
					patientId: patientId ?? undefined,
					purpose: "Оплата стоматологических услуг",
				}),
			});
			if (!res.ok) {
				const msg = await readApiErrorMessage(res, "Оплата по СБП не подключена в настройках кассы");
				setSbpError(msg);
				return;
			}
			const okData = await parseJsonResponse<Record<string, unknown>>(
				res,
				isPlainRecord,
				"Не удалось сформировать ссылку СБП",
			);
			const payUrl = typeof okData.payloadUrl === "string"
				? okData.payloadUrl
				: typeof okData.qrUrl === "string"
					? okData.qrUrl
					: typeof okData.paymentUrl === "string"
						? okData.paymentUrl
						: null;
			if (!payUrl) {
				setSbpError("Платёжная ссылка СБП не получена");
				return;
			}
			onInsertText(`Ссылка для быстрой оплаты по СБП (${Math.round(amountRub)} ₽): ${payUrl}`);
			close();
		} catch (err) {
			const message = err instanceof Error ? err.message : "Сбой при запросе СБП";
			clientLogger.warn("QuickClinicalInsertBar SBP error", { message });
			setSbpError(message);
		} finally {
			setSbpLoading(false);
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

	const parsedSbpKopecks = Number.isFinite(Number(sbpAmountRubInput)) && Number(sbpAmountRubInput) > 0
		? rublesToKopecks(Number(sbpAmountRubInput))
		: null;

	return (
		<div
			className="px-3 py-1.5 border-t border-[var(--line)] bg-[var(--paper-soft)] flex flex-wrap items-center gap-1.5 shrink-0"
			data-testid="quick-clinical-insert-bar"
		>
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
						leftIcon={<CalendarClock className="w-3.5 h-3.5 text-[var(--primary)]" />}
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
							<DenteButton variant="ghost" size="sm" type="button" onClick={() => void loadFreeSlots()}>
								<RefreshCw className={`w-3.5 h-3.5 ${slotsLoading ? "animate-spin" : ""}`} />
							</DenteButton>
						</div>
						{slotsError && <p className="text-xs text-[var(--bad-fg)]">{slotsError}</p>}
						{slotsLoading ? (
							<p className="text-xs text-[var(--ink-muted)] py-2">Подбираем окна в расписании...</p>
						) : freeSlots.length === 0 ? (
							<p className="text-xs text-[var(--ink-muted)] py-2">На ближайшие дни свободных окон не найдено.</p>
						) : (
							<div className="space-y-1.5 max-h-56 overflow-y-auto">
								{freeSlots.map((slot) => {
									const label = `${formatSlotDateRu(slot.actualDate)}, ${slot.localTime} · ${slot.doctorName}`;
									return (
										<button
											key={`${slot.actualDate}-${slot.localTime}-${slot.doctorName}`}
											type="button"
											onClick={() => {
												onInsertText(`Можем предложить свободное окно для записи: ${formatSlotDateRu(slot.actualDate)} в ${slot.localTime} (${slot.doctorName}). Подходит ли вам это время?`);
												close();
											}}
											className="w-full text-left px-2.5 py-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-xs transition-colors cursor-pointer"
										>
											<div className="font-medium text-[var(--ink)]">{label}</div>
											<div className="text-[11px] text-[var(--ink-muted)]">{slot.chairName}</div>
										</button>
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
				leftIcon={<FileText className="w-3.5 h-3.5 text-[var(--primary)]" />}
				onClick={() => void handleInsertEstimate()}
				data-testid="quick-insert-plan-btn"
			>
				Смета (3 варианта)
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
						leftIcon={<QrCode className="w-3.5 h-3.5 text-[var(--primary)]" />}
						data-testid="quick-insert-sbp-btn"
					>
						QR СБП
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
							label="Сумма к оплате, ₽"
							type="number"
							min={1}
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
				variant="ghost"
				size="sm"
				type="button"
				leftIcon={<MapPin className="w-3.5 h-3.5" />}
				onClick={handleInsertAddress}
				data-testid="quick-insert-address-btn"
			>
				Адрес
			</DenteButton>
		</div>
	);
};
