/**
 * apps/api/src/services/documents/statutoryLegalFormsService.ts
 *
 * Wave W09 & W17:
 * 1. Standalone Personal Data Processing Consent (152-FZ / 420-FZ, effective 30.05.2025)
 *    — strictly separate A4 form, NEVER embedded inside the medical services contract.
 * 2. Official Patient Refusal to Transfer Data to EGISZ (PP RF No. 852) when declining SNILS
 *    — NEVER blocks saving or printing (Mandate 8e) and records `egisz_opt_out` in `patient_consents`.
 * 3. Tenant-isolated `country_fiscal_codes` CRUD (17-digit UZ IKPU + RF KND 1151156 Code 1/2).
 */

import {
	cisCountryCodeSchema,
	escapeHtml,
	getCisCountryFiscalProfile,
	resolveValidIanaTimeZone,
	validateUzIkpu,
	type CisCountryCode,
	type NdflDeductionCode,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatInClinicTz } from "@dental/shared/time/clinicTime";
import { and, desc, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";

export interface StatutoryClinicHeader {
	readonly name: string;
	readonly inn: string;
	readonly ogrn: string;
	readonly address: string;
	readonly licenseNumber: string;
}

export interface StatutoryPatientSnapshot {
	readonly id: string;
	readonly fullName: string;
	readonly birthDate: string;
	readonly phone: string;
	readonly passport: string;
	readonly snils: string;
	readonly address: string;
}

export interface StandalonePdnConsentOptions {
	readonly allowMessengerNotifications?: boolean | undefined;
	readonly allowClinicalPhotoBiometrics?: boolean | undefined;
	readonly issueDateRu?: string | undefined;
	readonly timeZone?: string | null | undefined;
	readonly now?: Date | undefined;
}

export interface StandalonePdnConsentDocument {
	readonly kind: "personal_data_processing_420fz";
	readonly isEmbeddedInContract: false;
	readonly title: string;
	readonly subtitle: string;
	readonly issueDateRu: string;
	readonly allowMessengerNotifications: boolean;
	readonly allowClinicalPhotoBiometrics: boolean;
	readonly clinic: StatutoryClinicHeader;
	readonly patient: StatutoryPatientSnapshot;
	readonly html: string;
}

export interface EgiszRefusalOptions {
	readonly reason?: "declined_snils" | "privacy_preference" | "other" | undefined;
	readonly customNote?: string | undefined;
	readonly issueDateRu?: string | undefined;
	readonly timeZone?: string | null | undefined;
	readonly now?: Date | undefined;
}

export interface EgiszRefusalDocument {
	readonly kind: "egisz_opt_out";
	readonly title: string;
	readonly subtitle: string;
	readonly issueDateRu: string;
	readonly reason: "declined_snils" | "privacy_preference" | "other";
	readonly careContinuityGuaranteed: true;
	readonly clinic: StatutoryClinicHeader;
	readonly patient: StatutoryPatientSnapshot;
	readonly html: string;
}

const SWISS_A4_PRINT_CSS = `
@page { size: A4 portrait; margin: 15mm 12mm 15mm 14mm; }
html, body {
  background: #ffffff !important;
  color: #000000 !important;
  color-scheme: light !important;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 10.5pt;
  line-height: 1.48;
  margin: 0;
  padding: 0;
}
.swiss-a4-page {
  max-width: 184mm;
  margin: 0 auto;
  padding: 14mm 12mm;
  background: #ffffff;
  color: #000000;
}
.swiss-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  border-bottom: 1.5pt solid #000000;
  padding-bottom: 8pt;
  margin-bottom: 14pt;
}
.swiss-clinic-name { font-size: 12pt; font-weight: 700; }
.swiss-meta { font-size: 8.5pt; color: #333333; margin-top: 2pt; }
.swiss-badge {
  font-size: 8pt;
  font-weight: 600;
  border: 0.75pt solid #000000;
  padding: 2pt 6pt;
  border-radius: 3pt;
  white-space: nowrap;
}
h1 {
  font-size: 13pt;
  font-weight: 700;
  text-align: center;
  margin: 10pt 0 4pt;
  letter-spacing: 0.01em;
}
.swiss-subtitle {
  font-size: 9.5pt;
  text-align: center;
  color: #333333;
  margin-bottom: 14pt;
}
h2 {
  font-size: 10.5pt;
  font-weight: 700;
  margin: 12pt 0 4pt;
  break-after: avoid;
}
p { margin: 0 0 6pt; text-align: justify; }
.swiss-box {
  border: 0.75pt solid #000000;
  padding: 8pt 10pt;
  margin: 10pt 0;
  break-inside: avoid;
}
.swiss-checkbox-row {
  display: flex;
  align-items: flex-start;
  gap: 8pt;
  margin: 5pt 0;
  break-inside: avoid;
}
.swiss-checkbox-mark {
  display: inline-block;
  width: 11pt;
  height: 11pt;
  border: 1pt solid #000000;
  text-align: center;
  line-height: 10pt;
  font-weight: 700;
  font-size: 9pt;
  flex-shrink: 0;
}
.swiss-signatures {
  margin-top: 20pt;
  padding-top: 10pt;
  border-top: 0.75pt solid #000000;
  display: flex;
  justify-content: space-between;
  gap: 18pt;
  break-inside: avoid;
}
.swiss-sig-col { flex: 1; font-size: 9.5pt; }
.swiss-sig-line {
  margin-top: 22pt;
  border-bottom: 0.75pt solid #000000;
  height: 1pt;
}
.swiss-sig-hint { font-size: 8pt; color: #444444; margin-top: 2pt; }
@media print {
  .swiss-a4-page { padding: 0; max-width: none; }
}
`;

function formatDateRu(
	raw?: string | null,
	timeZone?: string | null,
	now: Date = new Date(),
): string {
	if (!raw || !raw.trim()) {
		const resolvedTz = resolveValidIanaTimeZone(timeZone, DEFAULT_CLINIC_TIMEZONE);
		return formatInClinicTz(now, resolvedTz, "DD.MM.YYYY");
	}
	const trimmed = raw.trim();
	const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
	if (isoMatch) {
		return `${isoMatch[3]}.${isoMatch[2]}.${isoMatch[1]}`;
	}
	return trimmed;
}

function readAdminString(
	profile: unknown,
	key: string,
): string {
	if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
		return "";
	}
	const val = Reflect.get(profile, key);
	return typeof val === "string" ? val.trim() : "";
}

export async function loadClinicAndPatientForStatutoryForm(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
): Promise<{
	clinic: StatutoryClinicHeader;
	patient: StatutoryPatientSnapshot;
	patientStatus: string;
	countryCode: CisCountryCode | null;
} | null> {
	const orgRows = await tx
		.select({
			name: schema.organizations.name,
			inn: schema.organizations.inn,
			ogrn: schema.organizations.ogrn,
			legalAddress: schema.organizations.legalAddress,
			medicalLicenseNumber: schema.organizations.medicalLicenseNumber,
			countryCode: schema.organizations.countryCode,
		})
		.from(schema.organizations)
		.where(eq(schema.organizations.id, organizationId))
		.limit(1);
	const patientRows = await tx
		.select({
			id: schema.patients.id,
			fullName: schema.patients.fullName,
			birthDate: schema.patients.birthDate,
			phone: schema.patients.phone,
			status: schema.patients.status,
			administrativeProfile: schema.patients.administrativeProfile,
		})
		.from(schema.patients)
		.where(
			and(
				eq(schema.patients.id, patientId),
				eq(schema.patients.organizationId, organizationId),
			),
		)
		.limit(1);

	const patientRow = patientRows[0];
	if (!patientRow) return null;

	const orgRow = orgRows[0];
	const rawCountryCode = orgRow?.countryCode?.trim().toUpperCase() || null;
	const parsedCountry = rawCountryCode
		? cisCountryCodeSchema.safeParse(rawCountryCode)
		: null;
	const countryCode: CisCountryCode | null = parsedCountry?.success
		? parsedCountry.data
		: null;

	const admin = patientRow.administrativeProfile;
	const passport =
		readAdminString(admin, "identityDocument") ||
		readAdminString(admin, "passport");
	const snils = readAdminString(admin, "snils");
	const address =
		readAdminString(admin, "address") ||
		readAdminString(admin, "registrationAddress");

	return {
		countryCode,
		patientStatus: patientRow.status,
		clinic: {
			name: orgRow?.name?.trim() || "Медицинская организация",
			inn: orgRow?.inn?.trim() || "______________",
			ogrn: orgRow?.ogrn?.trim() || "_________________",
			address: orgRow?.legalAddress?.trim() || "____________________________________",
			licenseNumber:
				orgRow?.medicalLicenseNumber?.trim() || "____________________________",
		},
		patient: {
			id: patientRow.id,
			fullName:
				patientRow.fullName?.trim() ||
				"____________________________________________",
			birthDate: patientRow.birthDate
				? formatDateRu(patientRow.birthDate)
				: "«___» _________ _____ г.",
			phone: patientRow.phone?.trim() || "________________________",
			passport:
				passport ||
				"серия ____ № ______ выдан ________________________________",
			snils: snils || "не предоставлен",
			address: address || "____________________________________________",
		},
	};
}

/**
 * Generates a standalone Personal Data Processing Consent (152-FZ / 420-FZ, effective 30.05.2025).
 * Explicitly separate from the medical services contract, with independent messenger communication consent.
 */
export function renderStandalonePdnConsentA4(
	clinic: StatutoryClinicHeader,
	patient: StatutoryPatientSnapshot,
	options: StandalonePdnConsentOptions = {},
): StandalonePdnConsentDocument {
	const issueDateRu = formatDateRu(options.issueDateRu, options.timeZone, options.now);
	const allowMessengerNotifications = Boolean(
		options.allowMessengerNotifications,
	);
	const allowClinicalPhotoBiometrics =
		options.allowClinicalPhotoBiometrics === true;
	const title = "СОГЛАСИЕ НА ОБРАБОТКУ ПЕРСОНАЛЬНЫХ ДАННЫХ";
	const subtitle =
		"Отдельный документ субъекта персональных данных (оформляется отдельно от договора на оказание медицинских услуг)";

	const html = `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)} — ${escapeHtml(patient.fullName)}</title>
  <style>${SWISS_A4_PRINT_CSS}</style>
</head>
<body>
  <article class="swiss-a4-page" data-document-kind="personal_data_processing_420fz" data-standalone-pdn="true">
    <header class="swiss-header">
      <div>
        <div class="swiss-clinic-name">${escapeHtml(clinic.name)}</div>
        <div class="swiss-meta">Оператор персональных данных · ИНН ${escapeHtml(clinic.inn)} · ОГРН ${escapeHtml(clinic.ogrn)}</div>
        <div class="swiss-meta">Адрес: ${escapeHtml(clinic.address)} · Лицензия: ${escapeHtml(clinic.licenseNumber)}</div>
      </div>
      <div class="swiss-badge">Отдельный бланк · 152-ФЗ / 420-ФЗ</div>
    </header>

    <h1>${escapeHtml(title)}</h1>
    <div class="swiss-subtitle">${escapeHtml(subtitle)}</div>

    <div class="swiss-box">
      <p>Я, <strong>${escapeHtml(patient.fullName)}</strong>, дата рождения: <strong>${escapeHtml(patient.birthDate)}</strong>, документ, удостоверяющий личность: ${escapeHtml(patient.passport)}, адрес проживания: ${escapeHtml(patient.address)}, контактный телефон: ${escapeHtml(patient.phone)}, свободно, своей волей и в своём интересе даю настоящее <strong>отдельное</strong> согласие Оператору — <strong>${escapeHtml(clinic.name)}</strong> (ИНН ${escapeHtml(clinic.inn)}, адрес: ${escapeHtml(clinic.address)}) на обработку моих персональных данных.</p>
      <p>Настоящее согласие оформлено в виде самостоятельного документа отдельно от договора на оказание платных медицинских услуг в соответствии с требованиями Федерального закона от 27.07.2006 № 152-ФЗ (в редакции Федерального закона от 30.11.2024 № 420-ФЗ).</p>
    </div>

    <h2>1. Цели и перечень обрабатываемых персональных данных</h2>
    <p>1.1. Оказание стоматологической медицинской помощи, диагностика, составление и исполнение плана лечения, ведение медицинской документации и расчёты за оказанные медицинские услуги.</p>
    <p>1.2. Общие данные: фамилия, имя, отчество, дата рождения, пол, паспортные данные, адрес, контактный телефон, адрес электронной почты, сведения полиса ДМС (при наличии). Специальные категории (ст. 10 152-ФЗ): сведения о состоянии здоровья, жалобах, анамнезе, диагнозах, результатах рентгенодиагностики (RVG, ОПТГ, КЛКТ) и проведённом лечении.</p>

    <h2>2. Дополнительные опции обработки (отмечаются субъектом отдельно)</h2>
    <div class="swiss-checkbox-row">
      <span class="swiss-checkbox-mark">${allowMessengerNotifications ? "✓" : "&nbsp;"}</span>
      <span>Согласен(-на) на получение сервисных напоминаний о времени приёма, готовности конструкций и рекомендаций врача через SMS и мессенджеры (без передачи врачебной тайны третьим лицам).</span>
    </div>
    <div class="swiss-checkbox-row">
      <span class="swiss-checkbox-mark">${allowClinicalPhotoBiometrics ? "✓" : "&nbsp;"}</span>
      <span>Согласен(-на) на проведение клинического фотопротокола и 3D-сканирования полости рта исключительно для диагностики, планирования и контроля качества лечения.</span>
    </div>

    <h2>3. Срок действия и право на отзыв</h2>
    <p>3.1. Согласие действует с даты подписания до достижения целей обработки либо до его письменного отзыва субъектом. Отзыв согласия не ограничивает обязанность медицинской организации хранить медицинскую документацию в установленные законом сроки (25 лет — ч. 2 ст. 10 152-ФЗ, 323-ФЗ).</p>
    <p>3.2. Отказ от дополнительных сервисных уведомлений не влияет на объём и качество оказываемой медицинской помощи.</p>

    <footer class="swiss-signatures">
      <div class="swiss-sig-col">
        <strong>Субъект персональных данных (Пациент):</strong><br />
        ${escapeHtml(patient.fullName)}
        <div class="swiss-sig-line"></div>
        <div class="swiss-sig-hint">Подпись пациента · Дата: ${escapeHtml(issueDateRu)}</div>
      </div>
      <div class="swiss-sig-col">
        <strong>Принял представитель Оператора:</strong><br />
        ${escapeHtml(clinic.name)}
        <div class="swiss-sig-line"></div>
        <div class="swiss-sig-hint">Подпись / расшифровка · М.П.</div>
      </div>
    </footer>
  </article>
</body>
</html>`;

	return {
		kind: "personal_data_processing_420fz",
		isEmbeddedInContract: false,
		title,
		subtitle,
		issueDateRu,
		allowMessengerNotifications,
		allowClinicalPhotoBiometrics,
		clinic,
		patient,
		html,
	};
}

/**
 * Generates an Official Patient Written Refusal to Transfer Medical Data to EGISZ (PP RF No. 852)
 * when the patient declines to provide SNILS or objects to federal registry transmission.
 * Never blocks saving or printing (Mandate 8e).
 */
export function renderEgiszRefusalA4(
	clinic: StatutoryClinicHeader,
	patient: StatutoryPatientSnapshot,
	options: EgiszRefusalOptions = {},
): EgiszRefusalDocument {
	const issueDateRu = formatDateRu(options.issueDateRu, options.timeZone, options.now);
	const reason = options.reason ?? "declined_snils";
	const title = "ОФИЦИАЛЬНЫЙ ОТКАЗ ПАЦИЕНТА ОТ ПЕРЕДАЧИ ДАННЫХ В ЕГИСЗ";
	const subtitle =
		"Письменное заявление об отказе от предоставления СНИЛС и передачи сведений в Единую государственную информационную систему в сфере здравоохранения";

	const reasonDescription =
		reason === "declined_snils"
			? "Пациент отказывается предоставлять страховой номер индивидуального лицевого счёта (СНИЛС) и возражает против передачи медицинских документов в федеральный реестр РЭМД/ЕГИСЗ."
			: reason === "privacy_preference"
				? "Пациент просит сохранить медицинские сведения исключительно в локальной медицинской карте клиники без передачи в ЕГИСЗ."
				: options.customNote?.trim() ||
					"Пациент просит не передавать сведения о приёмах и медицинских документах в ЕГИСЗ.";

	const html = `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)} — ${escapeHtml(patient.fullName)}</title>
  <style>${SWISS_A4_PRINT_CSS}</style>
</head>
<body>
  <article class="swiss-a4-page" data-document-kind="egisz_opt_out" data-egisz-refusal="true">
    <header class="swiss-header">
      <div>
        <div class="swiss-clinic-name">${escapeHtml(clinic.name)}</div>
        <div class="swiss-meta">ИНН ${escapeHtml(clinic.inn)} · ОГРН ${escapeHtml(clinic.ogrn)} · Лицензия: ${escapeHtml(clinic.licenseNumber)}</div>
        <div class="swiss-meta">Адрес: ${escapeHtml(clinic.address)}</div>
      </div>
      <div class="swiss-badge">Отказ от ЕГИСЗ · ПП РФ № 852</div>
    </header>

    <h1>${escapeHtml(title)}</h1>
    <div class="swiss-subtitle">${escapeHtml(subtitle)}</div>

    <div class="swiss-box">
      <p>Руководителю медицинской организации <strong>${escapeHtml(clinic.name)}</strong></p>
      <p>От пациента: <strong>${escapeHtml(patient.fullName)}</strong>, дата рождения: <strong>${escapeHtml(patient.birthDate)}</strong>, документ: ${escapeHtml(patient.passport)}, телефон: ${escapeHtml(patient.phone)}.</p>
    </div>

    <h2>Заявление об отказе</h2>
    <p>1. Настоящим я, <strong>${escapeHtml(patient.fullName)}</strong>, в соответствии со ст. 13 Федерального закона от 21.11.2011 № 323-ФЗ «Об основах охраны здоровья граждан в РФ», Федеральным законом № 152-ФЗ и Постановлением Правительства РФ от 01.06.2021 № 852 заявляю о своём добровольном письменном отказе от передачи сведений о моих обращениях, диагнозах, результатах обследований и электронных медицинских документах в ЕГИСЗ (РЭМД / ФРЭМД) и личный кабинет на портале «Госуслуги».</p>
    <p>2. Основание оформления заявления: ${escapeHtml(reasonDescription)}</p>
    <p>3. Я уведомлён(-а) о том, что при отсутствии СНИЛС и при наличии настоящего письменного отказа медицинская организация технически и юридически не направляет электронные медицинские документы (СЭМД) в РЭМД/ЕГИСЗ, а вся первичная медицинская документация ведётся и хранится в клинике в полном объёме с соблюдением врачебной тайны.</p>
    <p>4. Оформление данного отказа <strong>не является основанием для отказа в оказании медицинской помощи</strong>: клиника оказывает стоматологические услуги в полном объёме, а копии медицинских документов и выписки выдаются пациенту на руки по первому требованию.</p>

    <footer class="swiss-signatures">
      <div class="swiss-sig-col">
        <strong>Пациент (законный представитель):</strong><br />
        ${escapeHtml(patient.fullName)}
        <div class="swiss-sig-line"></div>
        <div class="swiss-sig-hint">Личная подпись · Дата: ${escapeHtml(issueDateRu)}</div>
      </div>
      <div class="swiss-sig-col">
        <strong>Заявление принято и приобщено к медкарте:</strong><br />
        ${escapeHtml(clinic.name)}
        <div class="swiss-sig-line"></div>
        <div class="swiss-sig-hint">Должность, ФИО, подпись сотрудника · М.П.</div>
      </div>
    </footer>
  </article>
</body>
</html>`;

	return {
		kind: "egisz_opt_out",
		title,
		subtitle,
		issueDateRu,
		reason,
		careContinuityGuaranteed: true,
		clinic,
		patient,
		html,
	};
}

async function mergePatientConsentSignatureMetaInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
	consentKey: string,
	meta: Record<string, unknown>,
	now: Date,
): Promise<void> {
	const [patientRow] = await tx
		.select({ administrativeProfile: schema.patients.administrativeProfile })
		.from(schema.patients)
		.where(
			and(
				eq(schema.patients.organizationId, organizationId),
				eq(schema.patients.id, patientId),
			),
		)
		.for("no key update")
		.limit(1);
	if (!patientRow) return;
	const existingProfile = isPlainRecord(patientRow.administrativeProfile)
		? patientRow.administrativeProfile
		: {};
	const existingSignatures = isPlainRecord(existingProfile.consentSignatures)
		? existingProfile.consentSignatures
		: {};
	await tx
		.update(schema.patients)
		.set({
			administrativeProfile: {
				...existingProfile,
				consentSignatures: {
					...existingSignatures,
					[consentKey]: meta,
				},
			},
			updatedAt: now,
		})
		.where(
			and(
				eq(schema.patients.organizationId, organizationId),
				eq(schema.patients.id, patientId),
			),
		);
}

export async function recordStandalonePdnConsentInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
	options: StandalonePdnConsentOptions = {},
): Promise<{
	id: string;
	kind: string;
	grantedAt: string;
	documentId: string | null;
	allowMessengerNotifications: boolean;
	allowClinicalPhotoBiometrics: boolean;
}> {
	const now = options.now ?? new Date();
	const allowMessengerNotifications = Boolean(options.allowMessengerNotifications);
	const allowClinicalPhotoBiometrics = options.allowClinicalPhotoBiometrics === true;
	const issueDateRu = formatDateRu(options.issueDateRu, options.timeZone, now);

	const [docRow] = await tx
		.insert(schema.generatedDocuments)
		.values({
			organizationId,
			patientId,
			kind: "personal_data_processing_consent",
			// Создаём как draft до реального подписания и архивирования HTML-снимка,
			// чтобы GET /documents/:id/html и /pdf не падали с 409 без issuedSnapshotSha256.
			status: "draft",
			title: "Согласие на обработку персональных данных (152-ФЗ / 420-ФЗ)",
			issuedAt: null,
			payloadJson: JSON.stringify({
				formKind: "personal_data_processing_420fz",
				allowMessengerNotifications,
				allowClinicalPhotoBiometrics,
				issueDateRu,
			}),
		})
		.returning({ id: schema.generatedDocuments.id });
	const documentId = docRow?.id ?? null;

	const inserted = await tx
		.insert(schema.patientConsents)
		.values({
			organizationId,
			patientId,
			kind: "personal_data_processing_420fz",
			grantedAt: now,
			revokedAt: null,
			documentId,
		})
		.returning({
			id: schema.patientConsents.id,
			kind: schema.patientConsents.kind,
			grantedAt: schema.patientConsents.grantedAt,
		});

	await mergePatientConsentSignatureMetaInTx(
		tx,
		organizationId,
		patientId,
		"personal_data_processing_420fz",
		{
			documentId,
			allowMessengerNotifications,
			allowClinicalPhotoBiometrics,
			issueDateRu,
			grantedAtIso: now.toISOString(),
		},
		now,
	);

	const row = inserted[0];
	return {
		id: row?.id ?? "",
		kind: row?.kind ?? "personal_data_processing_420fz",
		grantedAt: (row?.grantedAt ?? now).toISOString(),
		documentId,
		allowMessengerNotifications,
		allowClinicalPhotoBiometrics,
	};
}

export async function recordEgiszRefusalInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
	options: EgiszRefusalOptions = {},
): Promise<{
	id: string;
	kind: string;
	grantedAt: string;
	documentId: string | null;
	reason: "declined_snils" | "privacy_preference" | "other";
	customNote: string | null;
}> {
	const now = options.now ?? new Date();
	const reason = options.reason ?? "declined_snils";
	const customNote = options.customNote?.trim() || null;
	const issueDateRu = formatDateRu(options.issueDateRu, options.timeZone, now);

	const [docRow] = await tx
		.insert(schema.generatedDocuments)
		.values({
			organizationId,
			patientId,
			kind: "medical_intervention_refusal",
			// Создаём как draft до реального подписания и архивирования HTML-снимка,
			// чтобы GET /documents/:id/html и /pdf не падали с 409 без issuedSnapshotSha256.
			status: "draft",
			title: "Официальный отказ пациента от передачи данных в ЕГИСЗ",
			issuedAt: null,
			payloadJson: JSON.stringify({
				formKind: "egisz_opt_out",
				reason,
				customNote,
				issueDateRu,
			}),
		})
		.returning({ id: schema.generatedDocuments.id });
	const documentId = docRow?.id ?? null;

	const inserted = await tx
		.insert(schema.patientConsents)
		.values({
			organizationId,
			patientId,
			kind: "egisz_opt_out",
			grantedAt: now,
			revokedAt: null,
			documentId,
		})
		.returning({
			id: schema.patientConsents.id,
			kind: schema.patientConsents.kind,
			grantedAt: schema.patientConsents.grantedAt,
		});

	await mergePatientConsentSignatureMetaInTx(
		tx,
		organizationId,
		patientId,
		"egisz_opt_out",
		{
			documentId,
			reason,
			customNote,
			issueDateRu,
			grantedAtIso: now.toISOString(),
		},
		now,
	);

	const row = inserted[0];
	return {
		id: row?.id ?? "",
		kind: row?.kind ?? "egisz_opt_out",
		grantedAt: (row?.grantedAt ?? now).toISOString(),
		documentId,
		reason,
		customNote,
	};
}

export interface UpsertCountryFiscalCodeInput {
	readonly serviceCatalogItemId: string;
	readonly countryCode: CisCountryCode;
	readonly fiscalCode: string;
	readonly packageCode?: string | null | undefined;
	readonly taxDeductionCode?: NdflDeductionCode | null | undefined;
	readonly metadataJson?: Record<string, unknown> | undefined;
}

export async function listCountryFiscalCodesInTx(
	tx: TenantDb,
	organizationId: string,
	countryCode?: CisCountryCode | undefined,
	limit = 200,
) {
	const safeLimit = Math.min(Math.max(1, limit), 500);
	const whereClause = countryCode
		? and(
				eq(schema.countryFiscalCodes.organizationId, organizationId),
				eq(schema.countryFiscalCodes.countryCode, countryCode),
			)
		: eq(schema.countryFiscalCodes.organizationId, organizationId);

	return tx
		.select()
		.from(schema.countryFiscalCodes)
		.where(whereClause)
		.orderBy(desc(schema.countryFiscalCodes.updatedAt))
		.limit(safeLimit);
}

export class FiscalCodeValidationError extends Error {
	public readonly statusCode = 422;
	constructor(message: string) {
		super(message);
		this.name = "FiscalCodeValidationError";
	}
}

export class FiscalCodeServiceNotFoundError extends Error {
	public readonly statusCode = 404;
	constructor(message: string) {
		super(message);
		this.name = "FiscalCodeServiceNotFoundError";
	}
}

export async function upsertCountryFiscalCodeInTx(
	tx: TenantDb,
	organizationId: string,
	input: UpsertCountryFiscalCodeInput,
) {
	if (input.taxDeductionCode != null && input.countryCode !== "RU") {
		throw new FiscalCodeValidationError(
			"Код налогового вычета РФ (КНД 1151156) допустим только для юрисдикции RU.",
		);
	}
	const [ownedService] = await tx
		.select({ id: schema.serviceCatalogItems.id })
		.from(schema.serviceCatalogItems)
		.where(
			and(
				eq(schema.serviceCatalogItems.organizationId, organizationId),
				eq(schema.serviceCatalogItems.id, input.serviceCatalogItemId),
			),
		)
		.limit(1);
	if (!ownedService) {
		throw new FiscalCodeServiceNotFoundError(
			"Услуга каталога не найдена в текущей клинике.",
		);
	}
	const profile = getCisCountryFiscalProfile(input.countryCode);
	const cleanFiscalCode = input.fiscalCode.trim();
	if (profile.requiresIkpu) {
		const ikpuCheck = validateUzIkpu(cleanFiscalCode);
		if (!ikpuCheck.valid) {
			throw new FiscalCodeValidationError(
				ikpuCheck.reason ||
					"Для Узбекистана требуется валидный 17-значный код ИКПУ (MXIK).",
			);
		}
	}

	const now = new Date();
	const rows = await tx
		.insert(schema.countryFiscalCodes)
		.values({
			organizationId,
			serviceCatalogItemId: input.serviceCatalogItemId,
			countryCode: input.countryCode,
			fiscalCode: cleanFiscalCode,
			packageCode: input.packageCode?.trim() || null,
			taxDeductionCode: input.taxDeductionCode ?? null,
			metadataJson: input.metadataJson ?? {},
			updatedAt: now,
		})
		.onConflictDoUpdate({
			target: [
				schema.countryFiscalCodes.organizationId,
				schema.countryFiscalCodes.serviceCatalogItemId,
				schema.countryFiscalCodes.countryCode,
			],
			set: {
				fiscalCode: cleanFiscalCode,
				packageCode: input.packageCode?.trim() || null,
				taxDeductionCode: input.taxDeductionCode ?? null,
				metadataJson: input.metadataJson ?? {},
				updatedAt: now,
			},
		})
		.returning();

	return rows[0] ?? null;
}
