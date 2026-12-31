/**
 * StudioWarrantyPassportTab.tsx — Вкладка «Гарантийный паспорт и срок службы» в студии планов лечения (SSOT).
 * Мандаты 8b, 8e, 8x: Чистый клинический язык без канцелярита, автономия врача, 0 disabled кнопок.
 * Мандат 8am: Строгие токены дизайна (var(--primary), var(--primary-soft)), 0 хардкодных цветов.
 * Мандат 8bm: Интеграция с официальным гарантийным реестром БД (POST /api/warranty/certificates).
 * Канонические сроки: Эконом — 1 год / 5 лет, Оптимум — 3 года / 10 лет, Премиум — 10 лет / 25 лет.
 */

import React, { useState, useMemo } from "react";
import {
	ShieldCheck,
	Award,
	Calendar,
	CheckCircle2,
	FileText,
	Printer,
	Sparkles,
	Check,
	QrCode,
	RefreshCw,
	ExternalLink,
	AlertCircle,
} from "lucide-react";
import { escapeHtml } from "@dental/shared";
import { addCalendarMonthsInClinicTz } from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { generateCertificateId, generateSha256 } from "../../warranty/warrantyIdUtils";
import { clientLogger } from "../../../services/logging/clientLogger";
import { registerWarrantyCertificateApi } from "../../../services/treatmentPlansApi";
import { printHtmlViaIframe } from "../../documents/printHtmlViaIframe";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui/DenteButton";
import type { TreatmentPlanTier } from "../types";

export interface StudioWarrantyPassportTabProps {
	readonly activeTier: TreatmentPlanTier;
	readonly patientName?: string | undefined;
	readonly doctorFullName?: string | undefined;
	readonly patientId?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly onOpenWarrantyPassportStudio?: (() => void) | undefined;
}

export interface StudioWarrantyPassportPrintInput {
	readonly effectiveClinicName: string;
	readonly sanitizedTitle: string;
	readonly warrantyYears: string | number;
	readonly serviceLifeYears: number;
	readonly patientName: string;
	readonly doctorFullName: string;
	readonly certificateNumber: string;
	readonly integritySha256: string;
	readonly materialStandards: ReadonlyArray<{
		readonly name: string;
		readonly cert: string;
		readonly warranty: string;
	}>;
}

export function buildStudioWarrantyPassportHtml(input: StudioWarrantyPassportPrintInput): string {
	const standardsRows = input.materialStandards
		.map(
			(m) =>
				`<tr><td><strong>${escapeHtml(m.name)}</strong><br/><small style="color:#64748b">${escapeHtml(m.cert)}</small></td><td style="color:#0f766e;font-weight:600">${escapeHtml(m.warranty)}</td></tr>`,
		)
		.join("");

	const trimmedClinicName = input.effectiveClinicName.trim();
	const trimmedPatient = input.patientName.trim();
	const trimmedDoctor = input.doctorFullName.trim();
	const warrantyUnit = input.warrantyYears === 1 ? "год" : input.warrantyYears === 3 ? "года" : "лет";

	return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8"/>
<title>Гарантийный паспорт — Тариф «${escapeHtml(input.sanitizedTitle)}»</title>
<style>
  @page { size: A4 portrait; margin: 15mm; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a; line-height: 1.5; margin: 0; padding: 0; font-size: 13px; }
  .header { border-bottom: 2px solid #0f766e; padding-bottom: 12px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: flex-end; }
  .clinic-name { font-size: 16px; font-weight: 800; color: #0f766e; letter-spacing: 0.5px; }
  .doc-title { font-size: 20px; font-weight: 800; color: #0f172a; margin-top: 4px; }
  .cert-badge { font-size: 11px; font-weight: 700; color: #0f766e; background: #f0fdfa; border: 1px solid #ccfbf1; padding: 3px 8px; border-radius: 6px; display: inline-block; margin-top: 4px; }
  .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px; font-size: 13px; }
  .meta-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 14px; }
  .highlight-row { display: flex; gap: 16px; margin-bottom: 18px; }
  .highlight-card { flex: 1; border: 1.5px solid #0f766e; border-radius: 8px; padding: 12px; background: #f0fdfa; text-align: center; }
  .highlight-val { font-size: 22px; font-weight: 800; color: #0f766e; }
  .highlight-lbl { font-size: 11px; color: #64748b; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 18px; font-size: 12px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
  th { background: #f1f5f9; font-weight: 700; color: #334155; }
  .rules-box { border: 1px dashed #0f766e; border-radius: 8px; padding: 12px; font-size: 11px; color: #334155; margin-bottom: 20px; background: #fafafa; }
  .rules-box ul { margin: 6px 0 0 16px; padding: 0; }
  .footer-sign { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 28px; font-size: 12px; }
  .sign-col { width: 200px; }
  .sign-line { border-bottom: 1px solid #0f172a; margin-top: 36px; }
  .sign-hint { font-size: 10px; color: #64748b; text-align: center; margin-top: 4px; }
  .qr-box { text-align: center; font-size: 10px; color: #64748b; }
  .qr-svg { width: 64px; height: 64px; margin: 0 auto 4px; }
  .hash-line { margin-top: 16px; padding-top: 8px; border-top: 1px solid #e2e8f0; font-size: 10px; font-family: monospace; color: #64748b; text-align: center; }
</style>
</head>
<body>
  <div class="header">
    <div>
      ${trimmedClinicName ? `<div class="clinic-name">${escapeHtml(trimmedClinicName)}</div>` : ""}
      <div class="doc-title">Гарантийный паспорт и сертификат качества</div>
      <div class="cert-badge">№ ${escapeHtml(input.certificateNumber)} · Реестр гарантий</div>
    </div>
    <div style="text-align: right; font-size: 11px; color: #64748b;">
      Дата выдачи: ${escapeHtml(new Date().toLocaleDateString("ru-RU"))}<br/>
      Тариф лечения: <strong>«${escapeHtml(input.sanitizedTitle)}»</strong>
    </div>
  </div>

  ${trimmedPatient || trimmedDoctor ? `<div class="meta-grid">
    ${trimmedPatient ? `<div class="meta-box">
      <span style="color: #64748b; font-size: 11px;">Пациент:</span><br/>
      <strong>${escapeHtml(trimmedPatient)}</strong>
    </div>` : ""}
    ${trimmedDoctor ? `<div class="meta-box">
      <span style="color: #64748b; font-size: 11px;">Лечащий врач-стоматолог:</span><br/>
      <strong>${escapeHtml(trimmedDoctor)}</strong>
    </div>` : ""}
  </div>` : ""}

  <div class="highlight-row">
    <div class="highlight-card">
      <div class="highlight-val">${escapeHtml(input.warrantyYears)} ${warrantyUnit}</div>
      <div class="highlight-lbl">Безусловная гарантия клиники</div>
    </div>
    <div class="highlight-card">
      <div class="highlight-val">до ${escapeHtml(input.serviceLifeYears)} лет</div>
      <div class="highlight-lbl">Прогнозируемый срок службы</div>
    </div>
  </div>

  <h4 style="margin: 0 0 8px; font-size: 13px; color: #0f172a;">Спецификация сертифицированных биосовместимых материалов</h4>
  <table>
    <thead>
      <tr>
        <th style="width: 70%;">Материал и стандарт сертификации</th>
        <th style="width: 30%;">Гарантийное обязательство</th>
      </tr>
    </thead>
    <tbody>
      ${standardsRows}
    </tbody>
  </table>

  <div class="rules-box">
    <strong>Правила сохранения и пролонгации гарантии:</strong>
    <ul>
      <li>Прохождение профилактического осмотра и профессиональной гигиены не реже 1 раза в 6 месяцев.</li>
      <li>Соблюдение рекомендаций врача по индивидуальной домашней гигиене полости рта.</li>
      <li>При возникновении любого дискомфорта — немедленное обращение в клинику без самостоятельных вмешательств.</li>
    </ul>
  </div>

  <div class="footer-sign">
    <div class="sign-col">
      Врач: ____________________<br/>
      <div class="sign-line"></div>
      <div class="sign-hint">подпись / личная печать врача</div>
    </div>
    <div class="qr-box">
      <svg class="qr-svg" viewBox="0 0 24 24" fill="none" stroke="#0f766e" stroke-width="2">
        <rect x="3" y="3" width="7" height="7"></rect>
        <rect x="14" y="3" width="7" height="7"></rect>
        <rect x="3" y="14" width="7" height="7"></rect>
        <path d="M14 14h3v3h-3z"></path>
        <path d="M17 17h4v4h-4z"></path>
        <path d="M14 20h3"></path>
        <path d="M20 14v3"></path>
      </svg>
      <div>Электронная верификация QR</div>
    </div>
    <div class="sign-col">
      Пациент: ____________________<br/>
      <div class="sign-line"></div>
      <div class="sign-hint">с условиями гарантии ознакомлен(а)</div>
    </div>
  </div>

  <div class="hash-line">
    Контрольный криптографический хеш подлинности бланка (SHA-256): ${escapeHtml(input.integritySha256)}
  </div>
</body>
</html>`;
}

export function resolveEffectiveWarrantyClinicName(clinicName?: string | null): string {
	return clinicName?.trim() ?? "";
}

export function computeWarrantyCertificateDates(
	issuedAt: Date,
	warrantyMonths: number,
	clinicTimezone: string,
): { readonly expiresAtDate: Date; readonly nextRecallDate: Date } {
	return {
		expiresAtDate: addCalendarMonthsInClinicTz(issuedAt, warrantyMonths, clinicTimezone),
		nextRecallDate: addCalendarMonthsInClinicTz(issuedAt, 6, clinicTimezone),
	};
}

export const StudioWarrantyPassportTab: React.FC<StudioWarrantyPassportTabProps> = ({
	activeTier,
	patientName = "",
	doctorFullName = "",
	patientId,
	clinicName,
	onOpenWarrantyPassportStudio,
}) => {
	const effectiveClinicName = resolveEffectiveWarrantyClinicName(clinicName);
	const effectiveTz = useEffectiveClinicTimezone();
	const sanitizedTitle = activeTier.title.replace(/^[^a-zA-Zа-яА-Я0-9]+/, "");

	// Определение сервисных сроков по тарифу
	const serviceLifeYears = activeTier.tierId === "premium" ? 25 : activeTier.tierId === "optimum" ? 10 : 5;
	const numericWarrantyYears =
		typeof activeTier.warrantyYears === "number"
			? activeTier.warrantyYears
			: typeof activeTier.warrantyYears === "string"
				? parseInt(activeTier.warrantyYears, 10) || (activeTier.tierId === "premium" ? 10 : activeTier.tierId === "optimum" ? 3 : 1)
				: activeTier.tierId === "premium"
					? 10
					: activeTier.tierId === "optimum"
						? 3
						: 1;
	const warrantyMonths = numericWarrantyYears * 12;
	const serviceLifeMonths = serviceLifeYears * 12;

	// Локальное состояние зарегистрированного сертификата в БД
	const [registeredCert, setRegisteredCert] = useState<{
		certificateNumber: string;
		integritySha256: string;
		status: string;
	} | null>(null);
	const [isRegistering, setIsRegistering] = useState<boolean>(false);
	const [patientWarning, setPatientWarning] = useState<string | null>(null);

	// Динамическое формирование стандартов на основе реальных услуг, входящих в тариф
	const materialStandards = useMemo(() => {
		const allItems = activeTier.stages?.flatMap((s) => s.items ?? []) ?? [];
		const materialsList = activeTier.materialsList ?? [];

		const matchesKeywords = (keywords: readonly string[]) => {
			return (
				allItems.some((it) => {
					const text = `${it.name ?? ""} ${it.category ?? ""}`.toLowerCase();
					return keywords.some((kw) => text.includes(kw));
				}) ||
				materialsList.some((mat) => {
					const text = mat.toLowerCase();
					return keywords.some((kw) => text.includes(kw));
				})
			);
		};

		const hasImplant = matchesKeywords([
			"имплант",
			"имплантат",
			"абатмент",
			"синус-лифтинг",
			"остеопластик",
			"кость",
		]);
		const hasOrthopedics = matchesKeywords([
			"коронк",
			"винир",
			"протез",
			"вкладк",
			"накладк",
			"керамик",
			"циркони",
			"e.max",
			"металлокерамик",
			"мостовидн",
		]);
		const hasTherapy = matchesKeywords([
			"кариес",
			"пломб",
			"реставраци",
			"композит",
			"эндодонти",
			"пульпит",
			"периодонтит",
			"канал",
		]);
		const hasHygiene = matchesKeywords([
			"гигиен",
			"чистк",
			"air-flow",
			"air flow",
			"ультразвук",
			"фторирован",
			"отбеливан",
			"полировк",
			"gbt",
		]);

		const standards: Array<{ name: string; cert: string; warranty: string }> = [];

		if (hasImplant) {
			if (activeTier.tierId === "premium") {
				standards.push({
					name: "Премиальная имплантационная система с гидрофильной поверхностью",
					cert: "ISO 13485 / CE 0123 / ASTM F136",
					warranty: "Гарантия производителя по договору",
				});
			} else if (activeTier.tierId === "optimum") {
				standards.push({
					name: "Дентальные имплантаты с микропористой SLA-поверхностью",
					cert: "SLA поверхность / ISO 13485",
					warranty: "Гарантия производителя 15 лет",
				});
			} else {
				standards.push({
					name: "Стандартная имплантационная система базового класса",
					cert: "Остеокондуктивная титановая резьба Grade 4",
					warranty: "Гарантия производителя 5 лет",
				});
			}
		}

		if (hasOrthopedics) {
			if (activeTier.tierId === "premium") {
				standards.push(
					{
						name: "Высокотранслюцентный диоксид циркония с многослойным градиентом",
						cert: "Многослойный градиент прочности 1100 МПа",
						warranty: "10 лет клинической стойкости",
					},
					{
						name: "Прессованная керамика из дисиликата лития высокой прочности",
						cert: "Медицинский дисиликат лития 530 МПа",
						warranty: "10 лет клинической гарантии",
					},
				);
			} else if (activeTier.tierId === "optimum") {
				standards.push({
					name: "Керамические коронки и виниры из дисиликата лития CAD/CAM",
					cert: "Дисиликат лития / CAD-CAM фрезерование",
					warranty: "3 года гарантии клиники",
				});
			} else {
				standards.push({
					name: "Металлокерамические коронки на биосовместимом Co-Cr каркасе",
					cert: "Медицинский сплав Co-Cr без никеля",
					warranty: "1 год клинической гарантии",
				});
			}
		}

		if (hasTherapy) {
			if (activeTier.tierId === "premium") {
				standards.push({
					name: "Нанокомпозитный реставрационный материал премиум-класса с опалесценцией",
					cert: "Субмикронный наполнитель 84% / ISO 4049",
					warranty: "5 лет клинической гарантии",
				});
			} else if (activeTier.tierId === "optimum") {
				standards.push({
					name: "Наногибридный композит светового отверждения повышенной полируемости",
					cert: "Субмикронный сферический наполнитель 82%",
					warranty: "3 года гарантии клиники",
				});
			} else {
				standards.push({
					name: "Светоотверждаемый микрогибридный композит",
					cert: "ГОСТ Р 56924-2016 / CE",
					warranty: "1 год клинической гарантии",
				});
			}
		}

		if (hasHygiene) {
			if (activeTier.tierId === "premium") {
				standards.push({
					name: "Протокол бережной гигиены GBT с низкоабразивным эритритолом",
					cert: "Guided Biofilm Therapy / Швейцарский стандарт",
					warranty: "Контроль биопленки 6 месяцев",
				});
			} else {
				standards.push({
					name: "Профессиональная гигиена полости рта (воздушно-абразивная чистка и ультразвук)",
					cert: "Биосовместимый порошок глицина / ГОСТ",
					warranty: "Гарантия гигиенической нормы 6 месяцев",
				});
			}
		}

		if (standards.length === 0) {
			if (activeTier.tierId === "premium") {
				return [
					{
						name: "Премиальные сертифицированные биосовместимые материалы",
						cert: "ISO 13485 / CE 0123",
						warranty: "10 лет клинической гарантии",
					},
					{
						name: "Высокоточная CAD/CAM обработка и индивидуальная эстетика",
						cert: "Многослойный градиент прочности",
						warranty: "Повышенная износостойкость",
					},
				];
			}
			if (activeTier.tierId === "optimum") {
				return [
					{
						name: "Сертифицированные наногибридные и керамические материалы",
						cert: "ISO 13485 / ГОСТ Р",
						warranty: "3 года гарантии клиники",
					},
				];
			}
			return [
				{
					name: "Базовые сертифицированные стоматологические материалы",
					cert: "ГОСТ Р 56924-2016 / CE",
					warranty: "1 год клинической гарантии",
				},
			];
		}

		return standards;
	}, [activeTier]);

	// Регистрация официального гарантийного сертификата в базе данных (POST /api/warranty/certificates)
	const registerCertificateInDatabase = async (): Promise<{
		certificateNumber: string;
		integritySha256: string;
	}> => {
		if (registeredCert) {
			return registeredCert;
		}

		setIsRegistering(true);
		const certNumber = generateCertificateId("WAR");
		const rawItems = activeTier.stages?.flatMap((s) => s.items ?? []) ?? [];
		const certItems =
			rawItems.length > 0
				? rawItems.map((it) => ({
						id: it.id,
						name: it.name,
						category: it.category || "Общие",
						toothNumber: it.toothNumber,
						warrantyMonths,
						serviceLifeMonths,
					}))
				: [
						{
							id: "item-plan-tier",
							name: `Комплексная стоматологическая реабилитация: Тариф «${sanitizedTitle}»`,
							category: "Комплексный план",
							warrantyMonths,
							serviceLifeMonths,
						},
					];

		const isValidPatientId =
			typeof patientId === "string" &&
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(patientId);

		if (!isValidPatientId) {
			setPatientWarning("Для регистрации сертификата в официальном реестре клиники привяжите пациента к приёму.");
			const fallbackResult = {
				certificateNumber: certNumber,
				integritySha256: generateSha256(
					`${certNumber}:preview:${warrantyMonths}:${serviceLifeMonths}:${new Date().getTime()}`,
				),
				status: "preview",
			};
			setRegisteredCert(fallbackResult);
			setIsRegistering(false);
			return fallbackResult;
		}

		setPatientWarning(null);
		const effectivePatientId = patientId;

		const issuedAtDate = new Date();
		const { expiresAtDate, nextRecallDate } = computeWarrantyCertificateDates(
			issuedAtDate,
			warrantyMonths,
			effectiveTz,
		);

		const integritySha256 = generateSha256(
			`${certNumber}:${effectivePatientId}:${warrantyMonths}:${serviceLifeMonths}:${issuedAtDate.getTime()}`,
		);

		try {
			await registerWarrantyCertificateApi({
				patientId: effectivePatientId,
				certificateNumber: certNumber,
				status: "active",
				items: certItems,
				warrantyMonths,
				serviceLifeMonths,
				issuedAt: issuedAtDate.toISOString(),
				expiresAt: expiresAtDate.toISOString(),
				nextRecallDate: nextRecallDate.toISOString(),
				integritySha256,
				notes: [
					`Оформлен гарантийный паспорт по тарифу «${sanitizedTitle}».`,
					doctorFullName.trim() ? `Врач: ${doctorFullName.trim()}.` : "",
					effectiveClinicName ? `Клиника: ${effectiveClinicName}.` : "",
				]
					.filter(Boolean)
					.join(" "),
			});
			const result = {
				certificateNumber: certNumber,
				integritySha256,
				status: "active",
			};
			setRegisteredCert(result);
			return result;
		} catch (err) {
			clientLogger.warn("[StudioWarrantyPassportTab] Не удалось сохранить гарантийный сертификат на сервере", err, { module: "TreatmentPlans" });
			setPatientWarning("Не удалось зарегистрировать сертификат на сервере — сформирован локальный бланк.");
			showToast("Сертификат не сохранён на сервере; сформирован локальный бланк", "warning");
		} finally {
			setIsRegistering(false);
		}

		// Честный локальный статус без подделки "active" при сбое сервера
		const fallbackResult = {
			certificateNumber: certNumber,
			integritySha256,
			status: "local_offline",
		};
		setRegisteredCert(fallbackResult);
		return fallbackResult;
	};

	const handlePrintPassport = async () => {
		const cert = await registerCertificateInDatabase();
		const html = buildStudioWarrantyPassportHtml({
			effectiveClinicName,
			sanitizedTitle,
			warrantyYears: activeTier.warrantyYears ?? numericWarrantyYears,
			serviceLifeYears,
			patientName,
			doctorFullName,
			certificateNumber: cert.certificateNumber,
			integritySha256: cert.integritySha256,
			materialStandards,
		});

		printHtmlViaIframe(html, "dente-studio-warranty-print-iframe");
	};

	return (
		<div className="space-y-5 max-w-3xl mx-auto" data-testid="studio-warranty-passport-tab">
			{/* 1. Главная карточка гарантийного статуса */}
			<div className="p-5 rounded-2xl border border-[var(--primary)]/40 bg-[var(--paper-soft)] shadow-xs space-y-4">
				<div className="flex items-center justify-between flex-wrap gap-3">
					<div className="flex items-center gap-3">
						<div className="w-10 h-10 rounded-xl bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
							<ShieldCheck className="w-6 h-6" />
						</div>
						<div>
							<span className="text-[11px] font-bold text-[var(--primary-text)] tracking-wider block">
								{effectiveClinicName ? `Гарантийный сертификат · ${effectiveClinicName}` : "Гарантийный сертификат"}
							</span>
							<h3 className="text-base sm:text-lg font-black text-[var(--ink)] m-0 flex items-center gap-1.5">
								{activeTier.isRecommended && <ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
								<span>Тариф «{sanitizedTitle}»</span>
							</h3>
						</div>
					</div>

					<div className="flex items-center gap-2 flex-wrap">
						{registeredCert ? (
							<span
								className={`h-6 px-2.5 text-xs font-medium rounded-full border inline-flex items-center gap-1 shrink-0 ${
									registeredCert.status === "preview" || registeredCert.status === "local_offline"
										? "text-[var(--warning)] bg-[var(--warning-soft)] border-[var(--warning)]/30"
										: "text-[var(--success)] bg-[var(--success-soft)] border-[var(--success)]/30"
								}`}
								data-testid={registeredCert.status === "preview" || registeredCert.status === "local_offline" ? "warranty-cert-preview-badge" : "warranty-cert-registered-badge"}
							>
								{registeredCert.status === "preview" || registeredCert.status === "local_offline" ? <FileText className="w-3.5 h-3.5 shrink-0" /> : <Check className="w-3.5 h-3.5 shrink-0" />}
								<span>{registeredCert.status === "preview" || registeredCert.status === "local_offline" ? `Бланк: № ${registeredCert.certificateNumber}` : `Реестр: № ${registeredCert.certificateNumber}`}</span>
							</span>
						) : (
							<DenteButton
								variant="secondary"
								size="md"
								onClick={() => void registerCertificateInDatabase()}
								className="max-md:min-h-[44px] shrink-0"
								data-testid="register-warranty-cert-btn"
								leftIcon={<RefreshCw className={`w-4 h-4 shrink-0 ${isRegistering ? "animate-spin" : ""}`} />}
							>
								{isRegistering ? "Сохраняем" : "Сохранить в реестр"}
							</DenteButton>
						)}

						<DenteButton
							variant="secondary"
							size="md"
							onClick={handlePrintPassport}
							className="max-md:min-h-[44px] shrink-0"
							data-testid="print-warranty-passport-btn"
							leftIcon={<Printer className="w-4 h-4 shrink-0" />}
						>
							Печать гарантийного паспорта
						</DenteButton>

						{onOpenWarrantyPassportStudio && (
							<DenteButton
								variant="secondary"
								size="md"
								onClick={onOpenWarrantyPassportStudio}
								className="max-md:min-h-[44px] shrink-0"
								title="Открыть расширенную гарантийную студию"
								leftIcon={<ExternalLink className="w-4 h-4 shrink-0" />}
							>
								<span className="hidden sm:inline">Студия</span>
							</DenteButton>
						)}
					</div>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--line)]">
					<div className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex items-center gap-3">
						<Award className="w-5 h-5 text-[var(--primary-text)] shrink-0" />
						<div>
							<div className="text-[11px] text-[var(--muted)] font-medium">Безусловная гарантия клиники</div>
							<div className="text-base font-black text-[var(--ink)]">
								{`${numericWarrantyYears} ${numericWarrantyYears === 1 ? "год" : numericWarrantyYears === 3 ? "года" : "лет"}`}
							</div>
						</div>
					</div>

					<div className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex items-center gap-3">
						<Calendar className="w-5 h-5 text-[var(--primary-text)] shrink-0" />
						<div>
							<div className="text-[11px] text-[var(--muted)] font-medium">Прогнозируемый срок службы</div>
							<div className="text-base font-black text-[var(--ink)]">
								{`до ${serviceLifeYears} лет службы`}
							</div>
						</div>
					</div>
				</div>

				<div className="text-xs text-[var(--muted)] leading-relaxed">
					{patientName.trim() || doctorFullName.trim() ? (
						<>
							{patientName.trim() ? <>Пациент: <strong className="text-[var(--ink)]">{patientName.trim()}</strong></> : null}
							{patientName.trim() && doctorFullName.trim() ? " · " : null}
							{doctorFullName.trim() ? <>Лечащий врач: <strong className="text-[var(--ink)]">{doctorFullName.trim()}</strong></> : null}
							{". "}
						</>
					) : null}
					При возникновении любых вопросов по состоянию выполненных работ гарантийное обслуживание проводится бесплатно в приоритетном порядке.
				</div>

				{patientWarning && (
					<div
						className="p-3 rounded-xl bg-[var(--warning-soft)] border border-[var(--warning)]/30 text-[var(--warning)] text-xs font-medium flex items-center gap-2"
						role="status"
						data-testid="warranty-patient-warning"
					>
						<AlertCircle className="w-4 h-4 shrink-0" />
						<span>{patientWarning}</span>
					</div>
				)}
			</div>

			{/* 2. Сертификаты и спецификация материалов */}
			<div className="p-5 rounded-2xl border border-[var(--line)] bg-[var(--paper)] space-y-3">
				<h4 className="text-xs sm:text-sm font-bold text-[var(--ink)] m-0 flex items-center gap-2">
					<FileText className="w-4 h-4 text-[var(--primary-text)]" />
					<span>Сертифицированные биосовместимые материалы тарифа</span>
				</h4>

				<div className="space-y-2.5">
					{materialStandards.map((mat, idx) => (
						<div key={idx} className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-start justify-between gap-3 text-xs">
							<div className="space-y-0.5 min-w-0">
								<div className="font-bold text-[var(--ink)]">{mat.name}</div>
								<div className="text-[11px] text-[var(--muted)]">{mat.cert}</div>
							</div>
							<span className="text-[11px] font-bold text-[var(--primary-text)] bg-[var(--primary-soft)] px-2 py-0.5 rounded-md shrink-0">
								{mat.warranty}
							</span>
						</div>
					))}
				</div>
			</div>

			{/* 3. Условия сохранения и пролонгации гарантии */}
			<div className="p-5 rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-3">
				<h4 className="text-xs sm:text-sm font-bold text-[var(--ink)] m-0 flex items-center gap-2">
					<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)]" />
					<span>Простые правила сохранения гарантии</span>
				</h4>

				<ul className="space-y-2 text-xs text-[var(--muted)] m-0 pl-0 list-none">
					<li className="flex items-start gap-2">
						<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5" />
						<span>Контрольный осмотр и профессиональная гигиена полости рта 1 раз в 6 месяцев.</span>
					</li>
					<li className="flex items-start gap-2">
						<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5" />
						<span>Соблюдение индивидуальных рекомендаций лечащего врача по ежедневной домашней гигиене.</span>
					</li>
					<li className="flex items-start gap-2">
						<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5" />
						<span>Своевременное обращение в клинику при возникновении дискомфорта без самостоятельного вмешательства.</span>
					</li>
				</ul>
			</div>
		</div>
	);
};

export default StudioWarrantyPassportTab;
