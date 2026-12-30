/**
 * ImplantPassportCard.tsx — Канонический гарантийный паспорт дентального имплантата (DENTE CRM).
 * Официальный клиентский документ формата А5, QR-код верификации, формула FDI (Мандаты 8e, 8x, 8am).
 */

import React, { useMemo } from "react";
import { Activity, Award, Copy, Printer, QrCode, Send, Share2, ShieldCheck, TriangleAlert } from "lucide-react";
import { escapeHtml, generateCode128Svg, generateQrCodeSvg, sanitizeSignatureSvg } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import {
	buildPublicImplantPassportUrl,
	buildWarrantyPortalUrl,
	extractTokenFromQrPublicPath,
	isValidPublicImplantPassportToken,
} from "../../lib/publicPortalRoute";
import { useOptionalClinicBranding } from "../../providers/ClinicBrandingProvider";
import { useDocumentBrandingStore } from "../../store/documentBrandingStore";
import { DentePrintEngine } from "../print/DentePrintEngine";
import { clientLogger } from "../../services/logging/clientLogger";
import { DenteButton } from "../ui/DenteButton";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { showToast } from "../GlobalToast";
import { DentalImplant } from "../icons/DentalIcons";
import type { FastImplantPassportData } from "./implantQuickPresets";
import "./implants.css";

export const UPPER_JAW_TEETH = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28] as const;
export const LOWER_JAW_TEETH = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38] as const;

export function getToothCoords(index: number, isUpper: boolean): { x: number; y: number } {
	const isRightQuadrant = index < 8;
	const x = isRightQuadrant ? 24 + index * 27 : 260 + (index - 8) * 27;
	const dist = Math.abs(x - 242) / 220;
	const curveOffset = Math.pow(dist, 1.8) * 16;
	const y = isUpper ? 38 - curveOffset : 72 + curveOffset;
	return { x, y };
}

export function getToothAnatomicalDescription(toothFdi: number | null | undefined): string {
	if (!toothFdi || toothFdi < 11 || toothFdi > 48) return "Область дентальной имплантации";
	const quadrant = Math.floor(toothFdi / 10);
	const num = toothFdi % 10;
	const names: Record<number, string> = {
		1: "Центральный резец", 2: "Боковой резец", 3: "Клык",
		4: "Первый премоляр", 5: "Второй премоляр", 6: "Первый моляр",
		7: "Второй моляр", 8: "Третий моляр (зуб мудрости)",
	};
	const quadNames: Record<number, string> = {
		1: "верхней челюсти справа", 2: "верхней челюсти слева",
		3: "нижней челюсти слева", 4: "нижней челюсти справа",
	};
	return `${names[num] || "Зуб"} ${quadNames[quadrant] || ""}`.trim();
}

export const AnatomicalJawArchSchema: React.FC<{
	readonly selectedFdi: number | null | undefined;
	readonly brand?: string | undefined;
	readonly diameterMm?: number | undefined;
	readonly lengthMm?: number | undefined;
}> = ({ selectedFdi, brand = "Имплантат", diameterMm, lengthMm }) => {
	const normalizedBrand = brand?.trim() || "";
	const renderTooth = (tooth: number, idx: number, isUpper: boolean) => {
		const { x, y } = getToothCoords(idx, isUpper);
		const isTarget = selectedFdi !== null && selectedFdi !== undefined && tooth === selectedFdi;
		return (
			<g key={tooth} className="tooth-node">
				{isTarget ? (
					<>
						<rect x={x - 12} y={y - 11} width="24" height="22" rx="5" fill="var(--primary)" stroke="var(--primary)" strokeWidth="1.5" />
						<circle cx={x} cy={isUpper ? y - 13 : y + 13} r="2.5" fill="var(--warning)" />
						<text x={x} y={y + 3.5} textAnchor="middle" fill="var(--primary-fg)" fontSize="10" fontWeight="900" fontFamily="monospace">
							{tooth}
						</text>
					</>
				) : (
					<>
						<rect x={x - 11} y={y - 10} width="22" height="20" rx="4" fill="var(--paper)" stroke="var(--line)" strokeWidth="1" />
						<text x={x} y={y + 3.5} textAnchor="middle" fill="var(--muted)" fontSize="9" fontWeight="700" fontFamily="monospace">
							{tooth}
						</text>
					</>
				)}
			</g>
		);
	};

	const renderMobileQuadrant = (teeth: readonly number[], label: string) => (
		<div className="space-y-1 min-w-0">
			<div className="text-[10px] font-semibold text-[var(--muted)]">{label}</div>
			<div className="grid grid-cols-8 gap-1">
				{teeth.map((tooth) => {
					const isTarget = selectedFdi !== null && selectedFdi !== undefined && tooth === selectedFdi;
					return (
						<span
							key={`mob-${tooth}`}
							className={`h-7 rounded-md text-[11px] font-semibold font-sans tabular-nums inline-flex items-center justify-center border ${
								isTarget
									? "bg-[var(--primary)] border-[var(--primary)] text-[var(--primary-fg)]"
									: "bg-[var(--paper)] border-[var(--line)] text-[var(--ink-muted)]"
							}`}
						>
							{tooth}
						</span>
					);
				})}
			</div>
		</div>
	);

	return (
		<div className="anatomical-jaw-arch-container p-2.5 sm:p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-1.5" data-testid="anatomical-jaw-arch">
			<div className="flex items-center justify-between text-xs flex-wrap gap-1">
				<span className="font-semibold text-[var(--muted)] text-[11px]">
					Зубная дуга
				</span>
				{selectedFdi ? (
					<div className="flex items-center gap-2 text-[11px] font-sans tabular-nums">
						<span className="inline-flex items-center gap-1.5 text-[var(--primary-text)] font-bold">
							<span className="w-2.5 h-2.5 rounded-xs bg-[var(--primary)] inline-block" />
							{`Имплантат #${selectedFdi}${normalizedBrand || (diameterMm && lengthMm) ? ` · ${[normalizedBrand, diameterMm && lengthMm ? `Ø${Number(diameterMm).toFixed(1)}×${lengthMm} мм` : ""].filter(Boolean).join(" ")}` : ""}`}
						</span>
					</div>
				) : null}
			</div>
			{/* Мобильная компактная 4-квадрантная сетка: 100% ширины без горизонтального и нижнего обрезания */}
			<div className="sm:hidden space-y-2 pt-0.5" role="img" aria-label={selectedFdi ? `Схема зубного ряда #${selectedFdi}` : "Схема зубного ряда (зуб не выбран)"}>
				{renderMobileQuadrant(UPPER_JAW_TEETH.slice(0, 8), "Верхняя челюсть · Право")}
				{renderMobileQuadrant(UPPER_JAW_TEETH.slice(8, 16), "Верхняя челюсть · Лево")}
				{renderMobileQuadrant(LOWER_JAW_TEETH.slice(0, 8), "Нижняя челюсть · Право")}
				{renderMobileQuadrant(LOWER_JAW_TEETH.slice(8, 16), "Нижняя челюсть · Лево")}
			</div>
			<div className="hidden sm:block w-full overflow-x-auto py-1">
				<svg viewBox="0 0 490 118" className="w-full min-w-[490px] h-auto text-[var(--ink)] select-none block" role="img" aria-label={selectedFdi ? `Схема зубного ряда #${selectedFdi}` : "Схема зубного ряда (зуб не выбран)"}>
					<path d="M 24 24 Q 242 48 460 24" fill="none" stroke="var(--line)" strokeDasharray="3 3" opacity="0.5" />
					<path d="M 24 90 Q 242 66 460 90" fill="none" stroke="var(--line)" strokeDasharray="3 3" opacity="0.5" />
					<line x1="242" y1="16" x2="242" y2="100" stroke="var(--line-strong)" strokeDasharray="2 2" opacity="0.4" />
					<text x="242" y="11" textAnchor="middle" fill="var(--muted)" fontSize="9.5" fontWeight="800" letterSpacing="0.04em">Верхняя челюсть</text>
					<text x="242" y="112" textAnchor="middle" fill="var(--muted)" fontSize="9.5" fontWeight="800" letterSpacing="0.04em">Нижняя челюсть</text>
					<text x="16" y="11" fill="var(--muted)" fontSize="9" fontWeight="700">Право</text>
					<text x="468" y="11" textAnchor="end" fill="var(--muted)" fontSize="9" fontWeight="700">Лево</text>
					{UPPER_JAW_TEETH.map((tooth, idx) => renderTooth(tooth, idx, true))}
					{LOWER_JAW_TEETH.map((tooth, idx) => renderTooth(tooth, idx, false))}
				</svg>
			</div>
		</div>
	);
};

export interface ImplantPassportCardProps {
	readonly data: FastImplantPassportData;
	readonly qrToken?: string | null | undefined;
	readonly qrPublicPath?: string | null | undefined;
	readonly className?: string | undefined;
	readonly clinicTimeZone?: string | undefined;
	readonly onCopySummary?: (() => void) | undefined;
	readonly onPrint?: (() => void) | undefined;
	readonly hidePrintButton?: boolean | undefined;
	readonly hideHeaderTitle?: boolean | undefined;
	readonly onEditParameters?: (() => void) | undefined;
}

function formatPassportDateRu(raw: string | null | undefined, clinicTimeZone?: string | null): string {
	const trimmed = typeof raw === "string" ? raw.trim() : "";
	if (!trimmed) return "Не указана";
	const parsed = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? new Date(`${trimmed}T12:00:00Z`) : new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return "Не указана";
	const safeTz = clinicTimeZone && isValidIanaTimeZone(clinicTimeZone) ? clinicTimeZone : DEFAULT_CLINIC_TIMEZONE;
	const ymd = formatDateIsoInTimeZone(parsed, safeTz);
	const parts = ymd.split("-");
	return parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : ymd;
}

function sanitizePassportDisplayId(rawId: string | null | undefined): string {
	const trimmed = typeof rawId === "string" ? rawId.trim() : "";
	if (!trimmed || /null|undefined/i.test(trimmed) || /^IMP-SSOT-/i.test(trimmed)) {
		return "";
	}
	return trimmed;
}

export interface ImplantPassportQrTarget {
	readonly url: string;
	readonly isPublicPassport: boolean;
	readonly publicToken: string | null;
}

export function resolveImplantPassportVerificationTarget(params: {
	readonly qrToken?: string | null | undefined;
	readonly qrPublicPath?: string | null | undefined;
	readonly passportId?: string | null | undefined;
	readonly origin?: string | undefined;
}): ImplantPassportQrTarget {
	const rawOrigin = params.origin?.trim() ?? "";
	const clientOrigin = rawOrigin && rawOrigin !== "null" ? rawOrigin : "";
	const tokenFromPath = extractTokenFromQrPublicPath(params.qrPublicPath);
	const trimmedToken = typeof params.qrToken === "string" ? params.qrToken.trim() : "";
	const validPathToken =
		tokenFromPath && isValidPublicImplantPassportToken(tokenFromPath)
			? tokenFromPath
			: null;
	const validDirectToken =
		trimmedToken && isValidPublicImplantPassportToken(trimmedToken)
			? trimmedToken
			: null;
	const resolvedPublicToken = validPathToken ?? validDirectToken;
	if (resolvedPublicToken) {
		const publicUrl = buildPublicImplantPassportUrl(resolvedPublicToken, clientOrigin);
		if (publicUrl) {
			return {
				url: publicUrl,
				isPublicPassport: true,
				publicToken: resolvedPublicToken,
			};
		}
	}
	const safePassportId = sanitizePassportDisplayId(params.passportId);
	if (safePassportId) {
		return {
			url: buildWarrantyPortalUrl(safePassportId, clientOrigin),
			isPublicPassport: false,
			publicToken: null,
		};
	}
	return {
		url: "",
		isPublicPassport: false,
		publicToken: null,
	};
}

export const ImplantPassportCard: React.FC<ImplantPassportCardProps> = ({
	data,
	qrToken,
	qrPublicPath,
	className = "",
	clinicTimeZone,
	onCopySummary,
	onPrint,
	hidePrintButton = false,
	hideHeaderTitle = false,
	onEditParameters,
}) => {
	const clinicBrandingCtx = useOptionalClinicBranding();
	const safePassportId = sanitizePassportDisplayId(data.passportId);
	const formattedDate = formatPassportDateRu(data.dateIso, clinicTimeZone);
	const displayPatientName = data.patientName?.trim() || "";
	const displayLot = data.lotNumber?.trim() || "";
	const displaySn = data.serialNumber?.trim() || "";
	const displayDoctor = data.doctorName?.trim() || "";
	const hasValidTooth = typeof data.toothFdi === "number" && Number.isInteger(data.toothFdi) && data.toothFdi >= 11 && data.toothFdi <= 48;
	const hasBrand = Boolean(data.brand?.trim() || data.model?.trim());
	const hasDimensions = Number(data.diameterMm) > 0 && Number(data.lengthMm) > 0;
	const hasTorque = Number(data.torqueNcm) > 0;
	const hasBoneDensity = Boolean(data.boneDensity?.trim());
	const hasCapType = data.capType === "plug" || data.capType === "fdm";
	const isBlankPassport = !hasValidTooth && !hasBrand && !hasDimensions && !hasTorque && !displayLot && !displaySn;
	const toothAnatomy = getToothAnatomicalDescription(hasValidTooth ? data.toothFdi : null);
	const capTypeShort = data.capType === "plug" ? "Винт-заглушка (2 этапа)" : "Формирователь десны";
	const barcodeSummary = [
		data.catalogArticle ? `Артикул ${data.catalogArticle}` : "",
		displayLot ? `Партия ${displayLot}` : "",
		displaySn ? `Серийный № ${displaySn}` : "",
	].filter(Boolean).join(" · ");
	const torqueText = hasTorque ? `${data.torqueNcm} Н·см` : "Не указан";
	const densityText = hasBoneDensity ? `${data.boneDensity}` : "Не указана";
	const rawIsq = data.isqDay0 ?? data.baselineIsq ?? (data.isqMean ? Math.round(data.isqMean) : null);
	const validIsq = typeof rawIsq === "number" && Number.isFinite(rawIsq) && rawIsq > 0 ? Math.round(rawIsq) : null;

	const handleCopy = () => {
		const toothLine = hasValidTooth ? `Зуб #${data.toothFdi}` : "Зуб не выбран";
		const sizeLine = hasDimensions ? ` Ø ${data.diameterMm} × ${data.lengthMm} мм` : "";
		const systemLine = hasBrand ? `${data.brand} ${data.model}`.trim() + sizeLine : "Не указана";
		const text = `Паспорт имплантата (${toothLine})\nПозиция: ${toothAnatomy}\nПациент: ${displayPatientName || "—"}\nСистема: ${systemLine}\nТорк: ${torqueText} | Плотность: ${densityText}\nДата: ${formattedDate} · Врач: ${displayDoctor || "—"}`;
		void copyToClinicClipboard(text).then((ok) => {
			if (ok) {
				onCopySummary?.();
				showToast(hasValidTooth ? `Паспорт имплантата #${data.toothFdi} скопирован` : "Данные паспорта скопированы", "success");
			} else {
				showToast("Не удалось скопировать паспорт имплантата", "warning");
			}
		});
	};

	const qrVerification = useMemo(() => {
		const rawOrigin = typeof window !== "undefined" ? window.location?.origin : "";
		return resolveImplantPassportVerificationTarget({
			qrToken,
			qrPublicPath,
			passportId: safePassportId,
			origin: rawOrigin,
		});
	}, [qrToken, qrPublicPath, safePassportId]);
	const qrVerificationUrl = qrVerification.url;

	const handleShareWhatsApp = () => {
		const toothLine = hasValidTooth ? ` (Зуб #${data.toothFdi})` : "";
		const dimsLine = hasDimensions ? ` Ø${data.diameterMm}×${data.lengthMm} мм` : "";
		const verifyLine = qrVerificationUrl ? `\nВерификация: ${qrVerificationUrl}` : "";
		const text = encodeURIComponent(
			`Паспорт имплантата${toothLine}\nПациент: ${displayPatientName || "—"}\n${hasBrand ? `Имплантат: ${data.brand}${dimsLine}\n` : ""}Торк: ${torqueText}${verifyLine}`,
		);
		window.open(`https://api.whatsapp.com/send?text=${text}`, "_blank", "noopener,noreferrer");
		showToast(hasValidTooth ? `Паспорт #${data.toothFdi} открыт в WhatsApp` : "Паспорт открыт в WhatsApp", "success");
	};

	const handleShareTelegram = () => {
		const toothLine = hasValidTooth ? ` (Зуб #${data.toothFdi})` : "";
		const dimsLine = hasDimensions ? ` Ø${data.diameterMm}×${data.lengthMm} мм` : "";
		const text = encodeURIComponent(
			`Паспорт имплантата${toothLine}\nПациент: ${displayPatientName || "—"}${hasBrand ? `\nИмплантат: ${data.brand}${dimsLine}` : ""}`,
		);
		const shareUrl = qrVerificationUrl
			? `https://t.me/share/url?url=${encodeURIComponent(qrVerificationUrl)}&text=${text}`
			: `https://t.me/share/url?text=${text}`;
		window.open(shareUrl, "_blank", "noopener,noreferrer");
		showToast(hasValidTooth ? `Паспорт #${data.toothFdi} открыт в Telegram` : "Паспорт открыт в Telegram", "success");
	};

	const handlePrint = () => {
		if (onPrint) {
			onPrint();
		} else {
			const storeBranding = useDocumentBrandingStore.getState();
			const clinicName = (
				clinicBrandingCtx?.branding.clinicLegalName ||
				clinicBrandingCtx?.branding.clinicName ||
				storeBranding.clinicLegalName ||
				storeBranding.clinicName ||
				""
			).trim();
			const clinicAddress =
				clinicBrandingCtx?.branding.clinicAddress || storeBranding.clinicAddress || "";
			const clinicPhone =
				clinicBrandingCtx?.branding.clinicPhone || storeBranding.clinicPhone || "";
			const toothLabel = hasValidTooth ? `Зуб #${data.toothFdi}` : "Зуб не выбран";

			const bodyHtml = `
				<header class="dente-print-header">
					<div class="dente-print-header-brand">
						<div>
							${clinicName ? `<div class="dente-print-clinic-name">${escapeHtml(clinicName)}</div>` : ""}
							<div class="dente-print-clinic-slogan">Паспорт имплантата</div>
						</div>
					</div>
					<div class="dente-print-requisites">
						${clinicAddress ? `<div>${escapeHtml(clinicAddress)}</div>` : ""}
						${clinicPhone ? `<div>Тел.: ${escapeHtml(clinicPhone)}</div>` : ""}
						<div>${escapeHtml(safePassportId || "Номер появится после сохранения")}</div>
					</div>
				</header>
				<h1 class="dente-print-title">Паспорт дентального имплантата (${escapeHtml(toothLabel)})</h1>
				<p class="dente-print-subtitle">${escapeHtml(toothAnatomy)} · Дата операции: ${escapeHtml(formattedDate)}</p>
				<div class="dente-print-meta-grid">
					<div><div class="dente-print-meta-label">Пациент</div><div class="dente-print-meta-value">${DentePrintEngine.formatBlank(data.patientName)}</div></div>
					<div><div class="dente-print-meta-label">Лечащий хирург</div><div class="dente-print-meta-value">${DentePrintEngine.formatBlank(data.doctorName)}</div></div>
					<div><div class="dente-print-meta-label">Система и типоразмер</div><div class="dente-print-meta-value">${escapeHtml(hasBrand ? `${data.brand} ${data.model}`.trim() + (hasDimensions ? ` · Ø ${data.diameterMm} × ${data.lengthMm} мм` : "") : "Не указана")}</div></div>
					<div><div class="dente-print-meta-label">Торк и плотность кости</div><div class="dente-print-meta-value">${escapeHtml(`${torqueText} · ${densityText}`)}</div></div>
					<div><div class="dente-print-meta-label">Артикул / Партия / Серийный №</div><div class="dente-print-meta-value">${escapeHtml(`${data.catalogArticle || "—"} · LOT ${displayLot || "—"} · SN ${displaySn || "—"}`)}</div></div>
					<div><div class="dente-print-meta-label">Формирователь / Стабильность</div><div class="dente-print-meta-value">${escapeHtml(`${hasCapType ? capTypeShort : "Не указан"}${validIsq !== null ? ` · Стабильность ${validIsq}/100` : " · ISQ не измерен"}`)}</div></div>
				</div>
				<div class="dente-print-totals" style="display:grid;grid-template-columns:1fr 1fr;gap:6mm;">
					<div>
						<div class="dente-print-meta-label">Штрихкод изделия</div>
						<div style="margin-top:2mm;">${barcodeSvg ? sanitizeSignatureSvg(barcodeSvg) : escapeHtml(barcodeRawValue)}</div>
						<div style="font-size:7.5pt;margin-top:1mm;">${escapeHtml(barcodeSummary)}</div>
					</div>
					<div style="border:1pt dashed #9ca3af;padding:3mm;text-align:center;display:flex;flex-direction:column;justify-content:center;">
						<strong style="font-size:8pt;">Место для наклейки со стерильной упаковки</strong>
						<span style="font-size:7pt;color:#4b5563;">Оригинальный стикер производителя</span>
					</div>
				</div>
				<div class="dente-print-signature-block">
					<div>
						<div><strong>Хирург-имплантолог</strong></div>
						<div class="dente-print-signature-line"></div>
						<div class="dente-print-meta-label">/ ${DentePrintEngine.formatBlank(data.doctorName)} / М.П.</div>
					</div>
					<div>
						<div><strong>Пациент (с гарантийными условиями ознакомлен)</strong></div>
						<div class="dente-print-signature-line"></div>
						<div class="dente-print-meta-label">/ ${DentePrintEngine.formatBlank(data.patientName)} /</div>
					</div>
				</div>
				${qrSvg ? `<footer class="dente-print-qr-footer"><div>Верификация паспорта: ${escapeHtml(safePassportId || "Цифровой паспорт")} · Контроль остеоинтеграции: ${escapeHtml(data.osteointegrationExpectedDate || "через 3–4 месяца")}</div><div>${sanitizeSignatureSvg(qrSvg)}</div></footer>` : ""}
			`;

			DentePrintEngine.printDocument(
				{
					title: `Паспорт имплантата — ${toothLabel}`,
					bodyHtml,
				},
				{
					iframeId: "dente-implant-passport-print-iframe",
					title: `Паспорт имплантата — ${toothLabel}`,
				},
			);
		}
		showToast(`Бланк паспорта имплантата #${data.toothFdi || ""} отправлен на печать`, "success");
	};

	const qrSvg = useMemo(() => {
		if (!qrVerificationUrl) return "";
		try {
			return generateQrCodeSvg(qrVerificationUrl, {
				size: 38,
				margin: 1,
				title: safePassportId
					? `QR-код паспорта ${safePassportId}`
					: "QR-код паспорта имплантата",
			});
		} catch (err) {
			clientLogger.warn("[ImplantPassportCard] Failed to generate QR SVG", err);
			return "";
		}
	}, [qrVerificationUrl, safePassportId]);

	const hasBarcodeValue = Boolean(data.catalogArticle?.trim() || displayLot);
	const barcodeRawValue = hasBarcodeValue
		? [data.catalogArticle?.trim(), displayLot].filter(Boolean).join("-")
		: "";
	const barcodeSvg = useMemo(() => {
		if (!barcodeRawValue) return "";
		try {
			return generateCode128Svg(barcodeRawValue, {
				height: 28,
				showText: false,
				barColor: "currentColor",
			});
		} catch (err) {
			clientLogger.warn("[ImplantPassportCard] Failed to generate Code128 SVG", err);
			return "";
		}
	}, [barcodeRawValue]);

	return (
		<div className={`implant-passport-display-card space-y-2.5 sm:space-y-3.5 ${className}`.trim()} data-testid="implant-passport-card">
			{/* Шапка карточки паспорта формата А5 */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-[var(--line)] pb-2.5 sm:pb-3 gap-2 min-w-0">
				<div className="flex items-center gap-2 min-w-0 flex-1">
					{!hideHeaderTitle && (
						<div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0 border border-[var(--teal-border)]">
							<DentalImplant size={20} />
						</div>
					)}
					<div className="min-w-0 flex-1">
						{!hideHeaderTitle && (
							<h4 className="text-sm font-black text-[var(--ink)] tracking-tight flex items-center gap-2 flex-wrap m-0 min-w-0">
								<span className="break-words min-w-0">Паспорт имплантата</span>
								<span className="text-[11px] font-normal px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--muted)] shrink-0 print:hidden">А5</span>
							</h4>
						)}
						<span className={`${hideHeaderTitle ? "text-xs" : "text-[11px]"} text-[var(--muted)] block break-words min-w-0`}>
							{safePassportId ? (
								<>
									<span className="font-mono">{safePassportId}</span> · Медицинская карта пациента
								</>
							) : (
								"Номер появится после сохранения"
							)}
						</span>
					</div>
				</div>

				<div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-nowrap sm:flex-wrap min-w-0 print:hidden">
					{!hasValidTooth && (
						<span className="px-2 py-0.5 rounded-lg text-xs font-medium bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line)] shrink-0">
							Зуб не выбран
						</span>
					)}
					<div className="flex items-center gap-1 sm:gap-1.5 flex-nowrap min-w-0 w-full sm:w-auto">
						<DenteButton
							variant="ghost"
							size="md"
							onClick={handleShareWhatsApp}
							className="text-[var(--primary-text)] max-md:min-w-[44px] max-md:min-h-[44px] shrink-0"
							title="Поделиться в WhatsApp"
							aria-label="Поделиться в WhatsApp"
							data-testid="btn-share-whatsapp"
							leftIcon={<Share2 className="w-4 h-4 shrink-0 text-current" />}
						/>
						<DenteButton
							variant="ghost"
							size="md"
							onClick={handleShareTelegram}
							className="text-[var(--primary-text)] max-md:min-w-[44px] max-md:min-h-[44px] shrink-0"
							title="Поделиться в Telegram"
							aria-label="Поделиться в Telegram"
							data-testid="btn-share-telegram"
							leftIcon={<Send className="w-4 h-4 shrink-0 text-current" />}
						/>
						<DenteButton
							variant="ghost"
							size="md"
							onClick={handleCopy}
							className="max-md:min-w-[44px] max-md:min-h-[44px] shrink-0"
							title="Скопировать данные паспорта"
							aria-label="Скопировать данные паспорта"
							data-testid="btn-copy-passport-card"
							leftIcon={<Copy className="w-4 h-4 shrink-0 text-current" />}
						/>
						{!hidePrintButton && (
							<DenteButton
								variant="secondary"
								size="md"
								onClick={handlePrint}
								title="Распечатать паспорт имплантата А5"
								data-testid="btn-print-passport-card"
								className="shrink-0 whitespace-nowrap ml-auto sm:ml-0 max-md:min-h-[44px]"
								leftIcon={<Printer size={16} className="shrink-0" />}
							>
								<span>Печать паспорта</span>
							</DenteButton>
						)}
					</div>
				</div>
			</div>

			{/* Анатомическая локализация — показываем только при выбранном зубе (0px шума в пустом паспорте) */}
			{hasValidTooth && (
				<div className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs space-y-1">
					<div className="flex items-center justify-between gap-2">
						<div className="flex items-center gap-1.5 min-w-0">
							<Award size={15} className="text-[var(--primary-text)] shrink-0" />
							<span className="text-[11px] font-medium text-[var(--muted)]">Локализация</span>
						</div>
						<span className="text-[11px] text-[var(--muted)] shrink-0">Постоянный прикус</span>
					</div>
					<strong className="text-[var(--ink)] font-bold block break-words w-full leading-snug">
						{`${data.toothFdi} — ${toothAnatomy}`}
					</strong>
				</div>
			)}

			{/* Схема зубной дуги */}
			<AnatomicalJawArchSchema selectedFdi={hasValidTooth ? data.toothFdi : null} brand={data.brand?.trim() || ""} diameterMm={hasDimensions ? data.diameterMm : undefined} lengthMm={hasDimensions ? data.lengthMm : undefined} />

			{/* Клиническая сетка */}
			{isBlankPassport ? (
				<div
					className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
					data-testid="implant-passport-empty-params"
				>
					<div className="space-y-1 min-w-0">
						<div className="text-xs font-semibold text-[var(--ink)]">
							Параметры имплантата ещё не заполнены
						</div>
						<p className="text-xs text-[var(--muted)] m-0 leading-snug">
							Укажите систему, типоразмер, торк и партию на вкладке «Протокол» — они сразу появятся в паспорте.
						</p>
					</div>
					{onEditParameters && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={onEditParameters}
							className="shrink-0 whitespace-nowrap"
							data-testid="btn-fill-implant-parameters"
						>
							Заполнить параметры имплантата
						</DenteButton>
					)}
				</div>
			) : (
				<div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
					<div className="min-w-0"><span className="text-[11px] text-[var(--muted)] block">Пациент</span><strong className="font-bold text-[var(--ink)] block truncate" title={displayPatientName || undefined}>{displayPatientName || "—"}</strong></div>
					<div className="min-w-0"><span className="text-[11px] text-[var(--muted)] block">Хирург</span><strong className="font-bold text-[var(--ink)] block truncate" title={displayDoctor || undefined}>{displayDoctor ? displayDoctor.replace(/^Д-р\s+/iu, "") : "—"}</strong></div>
					<div className="min-w-0"><span className="text-[11px] text-[var(--muted)] block">Дата операции</span><strong className="font-bold text-[var(--ink)] block">{formattedDate}</strong></div>
					{hasBrand && (
						<div className="min-w-0"><span className="text-[11px] text-[var(--muted)] block">Система</span><strong className="font-bold text-[var(--primary-text)] block break-words">{`${data.brand} ${data.model}`.trim()}</strong></div>
					)}
					{hasDimensions && (
						<div className="min-w-0"><span className="text-[11px] text-[var(--muted)] block">Типоразмер</span><strong className="font-bold text-[var(--ink)] block font-mono">Ø {data.diameterMm} × {data.lengthMm} мм</strong></div>
					)}
					{hasTorque && (
						<div className="min-w-0"><span className="text-[11px] text-[var(--muted)] block">Первичный торк</span><strong className="font-bold text-[var(--primary-text)] block font-mono">{torqueText}</strong></div>
					)}
					{hasBoneDensity && (
						<div className="min-w-0"><span className="text-[11px] text-[var(--muted)] block">Плотность кости</span><strong className="font-bold text-[var(--ink)] block font-mono">{densityText}</strong></div>
					)}
					{hasCapType && (
						<div className="min-w-0"><span className="text-[11px] text-[var(--muted)] block">Формирователь</span><strong className="font-bold text-[var(--ink)] block break-words">{capTypeShort}</strong></div>
					)}
				</div>
			)}

			{/* Клинический блок: Индекс первичной стабильности ISQ (1–100) */}
			{validIsq === null ? (
				<div
					className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-between gap-2 text-xs"
					data-testid="passport-isq-unmeasured"
				>
					<div className="flex items-center gap-2 min-w-0">
						<Activity size={16} className="text-[var(--muted)] shrink-0" />
						<span className="font-medium text-[var(--muted)]">Индекс стабильности ISQ</span>
					</div>
					<span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--paper)] border border-[var(--line)] text-[var(--muted)]">
						ISQ не измерен
					</span>
				</div>
			) : (() => {
				const isq = validIsq;
				const isLow = isq < 60;
				const isModerate = isq >= 60 && isq < 70;
				const isHigh = isq >= 70;

				const statusColorClass = isLow
					? "text-[var(--danger)] bg-[var(--danger-soft)] border-[var(--danger)]/30"
					: isModerate
						? "text-[var(--warning)] bg-[var(--warning-soft)] border-[var(--warning)]/30"
						: "text-[var(--success)] bg-[var(--success-soft)] border-[var(--success)]/30";

				const statusTitle = isLow
					? "Низкая стабильность (<60 ISQ) · Отсроченная нагрузка (двухэтапный протокол 3–6 мес.)"
					: isModerate
						? "Средняя стабильность (60–69 ISQ) · Ранняя нагрузка (6–8 недель)"
						: "Высокая первичная стабильность (≥70 ISQ) · Допустима немедленная нагрузка";

				const clampedIsq = Math.min(100, Math.max(1, isq));

				return (
					<div
						className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2 text-xs"
						data-testid="passport-isq-stability-block"
					>
						<div className="flex items-center justify-between flex-wrap gap-1">
							<div className="flex items-center gap-2">
								<Activity size={16} className="text-[var(--primary-text)] shrink-0" />
								<span className="font-semibold text-[var(--muted)] text-[11px]">
									Индекс стабильности ISQ
								</span>
							</div>
							<div className="flex items-center gap-2">
								<span className="font-mono text-sm font-black text-[var(--ink)]">
									ISQ {isq} из 100
								</span>
								<span className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${statusColorClass}`}>
									{isHigh ? "Высокая" : isModerate ? "Средняя" : "Низкая"}
								</span>
							</div>
						</div>

						{/* Графическая шкала 1–100 */}
						<div className="space-y-1">
							<div className="relative w-full h-3 rounded-full overflow-hidden flex bg-[var(--paper)] border border-[var(--line)]">
								{/* Зона <60 (красная) */}
								<div className="h-full bg-red-500/25 border-r border-[var(--line)]" style={{ width: "60%" }} title="<60 Низкая" />
								{/* Зона 60–69 (желтая) */}
								<div className="h-full bg-amber-500/25 border-r border-[var(--line)]" style={{ width: "10%" }} title="60–69 Средняя" />
								{/* Зона >=70 (зеленая) */}
								<div className="h-full bg-emerald-500/25" style={{ width: "30%" }} title="≥70 Высокая" />

								{/* Маркер фактического замера */}
								<div
									className="absolute top-0 bottom-0 w-1 bg-[var(--ink)] shadow-md"
									style={{ left: `calc(${clampedIsq}% - 2px)` }}
									title={`Фактический замер: ISQ ${isq}`}
								/>
							</div>

							<div className="flex justify-between text-[11px] text-[var(--muted)] font-mono px-0.5 gap-2">
								<span>1 (&lt;60)</span>
								<span className="text-center">60–69</span>
								<span className="text-right">≥70</span>
							</div>
						</div>

						<div className="text-[11px] text-[var(--ink)] flex items-center gap-1.5 pt-0.5">
							<span className="text-[var(--muted)]">Клиническое решение:</span>
							<strong className="font-bold">{statusTitle}</strong>
						</div>
					</div>
				);
			})()}

			{/* Идентификация изделия */}
			{!isBlankPassport && (
				<div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs pt-2 border-t border-[var(--line)]">
					<div className="min-w-0"><span className="text-[11px] text-[var(--muted)] block">Артикул</span><span className={`font-mono font-bold block truncate ${data.catalogArticle ? "text-[var(--ink)]" : "text-[var(--ink-muted)]"}`} data-testid="passport-catalog-article">{data.catalogArticle || "—"}</span></div>
					<div className="min-w-0"><span className="text-[11px] text-[var(--muted)] block">Партия</span><span className={`font-mono font-bold block truncate ${displayLot ? "text-[var(--ink)]" : "text-[var(--ink-muted)]"}`} title={displayLot || "Не указана"}>{displayLot || "—"}</span></div>
					<div className="min-w-0"><span className="text-[11px] text-[var(--muted)] block">Серийный номер</span><span className={`font-mono font-bold block truncate ${displaySn ? "text-[var(--ink)]" : "text-[var(--ink-muted)]"}`} title={displaySn || "Не указан"}>{displaySn || "—"}</span></div>
					<div className="min-w-0"><span className="text-[11px] text-[var(--muted)] block">Стерилен до</span><span className={`font-mono font-bold block truncate ${data.expirationDate ? "text-[var(--primary-text)]" : "text-[var(--ink-muted)]"}`}>{data.expirationDate || "—"}</span></div>
				</div>
			)}

			{/* Штрих-код и Место для наклейки */}
			<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
				<div className="flex flex-col justify-between space-y-1">
					<span className="text-[11px] font-bold tracking-wider text-[var(--muted)]">Идентификация изделия</span>
					<div className="p-2 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] font-mono text-center">
						{barcodeSvg ? (
							<div
								className="passport-barcode-svg w-full h-8 flex items-center justify-center [&>svg]:w-full [&>svg]:h-full [&>svg]:max-h-7"
								data-testid="passport-barcode-svg"
								dangerouslySetInnerHTML={{ __html: sanitizeSignatureSvg(barcodeSvg) }}
							/>
						) : (
							<div className="passport-barcode-svg w-full min-h-8 flex items-center justify-center text-[11px] font-sans text-[var(--ink-muted)] leading-snug" data-testid="passport-barcode-svg">
								Штрихкод появится, когда укажете партию
							</div>
						)}
						{barcodeSummary ? (
							<span className="text-[10px] tracking-wider text-[var(--muted)] block mt-0.5 break-words">{barcodeSummary}</span>
						) : null}
					</div>
				</div>
				<div className="border-2 border-dashed border-[var(--line-strong)] rounded-xl p-3 flex flex-col items-center justify-center text-center bg-[var(--paper)]">
					<span className="text-[10px] font-bold text-[var(--muted)] tracking-wider">Место для наклейки со стерильной упаковки</span>
					<span className="text-[10px] text-[var(--muted)] mt-1">Оригинальный стикер производителя</span>
				</div>
			</div>

			{/* Гарантийные обязательства */}
			<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] leading-relaxed text-[var(--muted)] space-y-2">
				<div className="flex items-center gap-2 text-[var(--ink)] font-bold text-xs">
					<ShieldCheck size={16} className="text-[var(--primary-text)] shrink-0" />
					<span>Гарантийные обязательства клиники и производителя:</span>
				</div>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
					<div className="p-2 rounded-lg bg-[var(--paper)] border border-[var(--line-subtle)]">
						<strong className="text-[var(--ink)] block mb-0.5">Гарантия производителя по договору:</strong>
						<span>{hasBrand ? `Гарантия на титановую структуру и целостность имплантата ${data.brand}.` : "Гарантия на титановую структуру и целостность имплантата от завода-изготовителя."}</span>
					</div>
					<div className="p-2 rounded-lg bg-[var(--paper)] border border-[var(--line-subtle)]">
						<strong className="text-[var(--ink)] block mb-0.5">Клиническая гарантия остеоинтеграции (10 лет):</strong>
						<span>Предоставляется клиникой при условии регулярных профилактических визитов и профгигиены 1 раз в 6 месяцев.</span>
					</div>
				</div>
				<div className="p-2 rounded-lg bg-[var(--paper)] border border-[var(--line-subtle)] text-[11px] flex items-center justify-between flex-wrap gap-2" data-testid="passport-osteointegration-notice">
					<div className="flex items-center gap-1.5 min-w-0">
						<strong className="text-[var(--ink)]">Контроль остеоинтеграции:</strong>
						<span className="font-bold text-[var(--primary-text)]" data-testid="passport-osteo-date">{data.osteointegrationExpectedDate || "через 3–4 месяца"}</span>
					</div>
					<span className="text-[10px] text-[var(--muted)]">Контрольная визиография / прицельный снимок</span>
				</div>
			</div>

			{/* Подписи и QR-код верификации */}
			<div className="pt-2.5 border-t border-dashed border-[var(--line)] flex items-center justify-between gap-4 text-xs text-[var(--muted)] flex-wrap">
				<div className="flex items-center gap-4 flex-wrap min-w-0">
					<div className="min-w-0"><span>Хирург: </span><strong className="text-[var(--ink)] truncate">{displayDoctor ? displayDoctor.replace(/^Д-р\s+/iu, "") : "—"}</strong></div>
					{hasBoneDensity && (
						<div className="min-w-0"><span>Плотность кости: </span><strong className="text-[var(--ink)]">{densityText}</strong></div>
					)}
					<div><span>Подпись хирурга-имплантолога</span></div>
					<div><span>Подпись пациента</span><span className="font-bold text-[var(--ink)] ml-2">М.П.</span></div>
				</div>
				{qrVerificationUrl ? (
					<div className="flex items-center gap-2 p-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] max-w-full min-w-0 shrink-0" title="QR-код верификации" data-testid="passport-qr-verification">
						{qrSvg ? (
							<div
								className="shrink-0 w-[38px] h-[38px] flex items-center justify-center [&>svg]:w-full [&>svg]:h-full"
								dangerouslySetInnerHTML={{ __html: sanitizeSignatureSvg(qrSvg) }}
							/>
						) : (
							<QrCode size={26} className="text-[var(--primary-text)] shrink-0" />
						)}
						<div className="text-[10px] leading-tight font-mono min-w-0">
							<span className="font-bold text-[var(--ink)] block font-sans">QR проверен</span>
							<a
								href={qrVerificationUrl}
								target="_blank"
								rel="noopener noreferrer"
								className="text-[var(--primary-text)] block break-all font-sans hover:underline"
								data-testid="passport-qr-link"
							>
								{safePassportId || (qrVerification.isPublicPassport ? "Цифровой паспорт" : "")}
							</a>
						</div>
					</div>
				) : null}
			</div>

			{data.isWarehouseOverdraft && (
				<div className="p-2.5 rounded-lg bg-[var(--warning-soft)] text-xs text-[var(--ink)] flex items-center gap-2">
					<TriangleAlert size={15} className="shrink-0 text-[var(--warning)]" />
					<span>Списание прошло в минус — отложили до прихода накладной.</span>
				</div>
			)}
		</div>
	);
};

export default ImplantPassportCard;
