/**
 * ═══════════════════════════════════════════════════════════════════════════
 * КОНСТАНТЫ ИДС И ОТКАЗА ОТ МЕДВМЕШАТЕЛЬСТВА (ПРИКАЗ МЗ РФ № 1051н)
 * Statutory Consent and Refusal Constants (Order 1051n Minzdrav RF)
 * ═══════════════════════════════════════════════════════════════════════════
 */

export interface ClinicLicenseContext {
	readonly medicalLicenseNumber?: string | null | undefined;
	readonly medicalLicenseDate?: string | null | undefined;
	readonly medicalLicenseIssuer?: string | null | undefined;
}

/**
 * Пустой безопасный фоллбэк: чужая или вымышленная лицензия никогда не подставляется.
 */
export const FALLBACK_CLINIC_LICENSE_NUMBER = "";
export const FALLBACK_CLINIC_LICENSE_DATE = "";
export const FALLBACK_CLINIC_LICENSE_ISSUER = "";

/**
 * Динамическое чтение реквизитов медицинской лицензии из профиля клиники без подставных реквизитов.
 */
export function resolveClinicLicense(clinic?: ClinicLicenseContext | null | undefined): {
	readonly medicalLicenseNumber: string;
	readonly medicalLicenseDate: string;
	readonly medicalLicenseIssuer: string;
} {
	return {
		medicalLicenseNumber: clinic?.medicalLicenseNumber?.trim() || FALLBACK_CLINIC_LICENSE_NUMBER,
		medicalLicenseDate: clinic?.medicalLicenseDate?.trim() || FALLBACK_CLINIC_LICENSE_DATE,
		medicalLicenseIssuer: clinic?.medicalLicenseIssuer?.trim() || FALLBACK_CLINIC_LICENSE_ISSUER,
	};
}

/**
 * Форматирует строку лицензии для бланков ИДС/отказа.
 * При отсутствии данных возвращает строку пропуска для ручного заполнения.
 */
export function formatClinicLicenseLine(
	clinic?: ClinicLicenseContext | null | undefined,
	explicitLicense?: string | null | undefined,
): string {
	const explicit = explicitLicense?.trim();
	if (explicit) return explicit;
	const resolved = resolveClinicLicense(clinic);
	if (!resolved.medicalLicenseNumber) return "________________";
	const datePart = resolved.medicalLicenseDate ? ` от ${resolved.medicalLicenseDate} г.` : "";
	const issuerPart = resolved.medicalLicenseIssuer ? ` выдана ${resolved.medicalLicenseIssuer}` : "";
	return `№ ${resolved.medicalLicenseNumber}${datePart}${issuerPart}`;
}

const defaultResolved = resolveClinicLicense();
export const DEFAULT_CLINIC_LICENSE_NUMBER = defaultResolved.medicalLicenseNumber;
export const DEFAULT_CLINIC_LICENSE_DATE = defaultResolved.medicalLicenseDate;
export const DEFAULT_CLINIC_LICENSE_ISSUER = defaultResolved.medicalLicenseIssuer;

export { escapeHtml } from "../../utils/strings.js";

/**
 * Перечень стандартных стоматологических медицинских вмешательств
 * в соответствии с номенклатурой Минздрава РФ и Приказом № 1051н.
 */
export const STATUTORY_DENTAL_INTERVENTIONS_1051N = [
	"Местная инфильтрационная, проводниковая или аппликационная анестезия",
	"Препарирование твердых тканей зубов, медикаментозная обработка кариозных полостей и корневых каналов",
	"Эндодонтическое и терапевтическое лечение, постановка светоотверждаемых пломб и реставраций",
	"Хирургические манипуляции (при необходимости: удаление зубов, наложение швов, кюретаж лунки)",
	"Рентгенологические исследования (прицельная радиовизиография, ОПТГ, КЛКТ)",
] as const;

/**
 * Риски при отказе от стоматологического вмешательства по умолчанию (Приложение № 2 к приказу 1051н)
 */
export const DEFAULT_REFUSAL_RISKS = [
	"Прогрессирование патологического процесса и разрушение твердых тканей зуба",
	"Переход воспаления в периапикальные ткани и кость челюсти",
	"Развитие одонтогенных гнойно-септических осложнений (периостит, флегмона, остеомиелит)",
	"Необратимая потеря зуба и деструкция костной ткани",
] as const;

/**
 * Альтернативы при отказе от стоматологического вмешательства по умолчанию
 */
export const DEFAULT_REFUSAL_ALTERNATIVES = [
	"Консервативное лечение по утвержденным клиническим протоколам",
	"Консультация другого специалиста / заведующего отделением (второе мнение)",
] as const;

/**
 * Тревожные признаки при отказе от вмешательства (неотложная помощь)
 */
export const DEFAULT_REFUSAL_WARNING_SIGNS = [
	"Нарастание отека лица, щеки или шеи",
	"Повышение температуры тела выше 37.5 °C",
	"Затрудненное открывание рта или глотание",
	"Острая пульсирующая боль",
] as const;
