import { formatKopecksHumanRu } from "@dental/shared";
import { unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { clientLogger } from "../../../../services/logging/clientLogger";
import type {
	StaffOffboardingReassignResultDto,
	StaffOffboardingSummaryDto,
} from "../../../../services/settingsApi";
import { staffOffboardingSummarySchema } from "../../../../services/settingsApi";

const INTEGER_DIGITS_RE = /^-?\d+$/;

export function parseStrictKopecksBigInt(
	raw: string | number | bigint | null | undefined,
): bigint | null {
	if (typeof raw === "bigint") return raw;
	if (typeof raw === "number") {
		if (!Number.isFinite(raw) || !Number.isInteger(raw) || !Number.isSafeInteger(raw)) {
			return null;
		}
		return BigInt(raw);
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!trimmed || !INTEGER_DIGITS_RE.test(trimmed)) return null;
		return BigInt(trimmed);
	}
	return null;
}

export function isPositiveKopecks(raw: string | null | undefined): boolean {
	const parsed = parseStrictKopecksBigInt(raw);
	return parsed !== null && parsed > 0n;
}

export function formatOffboardingAmountRub(raw: string | null | undefined): string {
	const parsed = parseStrictKopecksBigInt(raw);
	return formatKopecksHumanRu(parsed ?? 0n);
}

export function buildEmptyOffboardingSummary(
	futureAppointmentsCount = 0,
): StaffOffboardingSummaryDto {
	const safeCount =
		Number.isFinite(futureAppointmentsCount) && futureAppointmentsCount > 0
			? Math.trunc(futureAppointmentsCount)
			: 0;
	return {
		futureAppointmentsCount: safeCount,
		futureDoctorAppointmentsCount: safeCount,
		futureAssistantAppointmentsCount: 0,
		activeTreatmentPlansCount: 0,
		activeInstallmentContractsCount: 0,
		activeInstallmentRemainingKopecks: "0",
		activeOrthoCoursesCount: 0,
		orthoUnearnedAdvanceKopecks: "0",
		openLabOrdersCount: 0,
		openLabOrdersCostKopecks: "0",
		unpaidPayrollStatementsCount: 0,
		unpaidPayrollPayoutKopecks: "0",
		payrollDebtCarryOverKopecks: "0",
		pendingPayrollClawbacksCount: 0,
		pendingPayrollClawbacksKopecks: "0",
		telegramUnlinkedCount: 0,
		sessionsRevokedCount: 0,
	};
}

export function extractOffboardingSummary(
	rawText: string,
): StaffOffboardingSummaryDto | null {
	if (!rawText.trim()) return null;
	try {
		const parsed: unknown = JSON.parse(rawText);
		const unwrapped = unwrapApiEnvelope(parsed);
		const candidate =
			typeof unwrapped === "object" && unwrapped !== null
				? unwrapped
				: typeof parsed === "object" && parsed !== null
					? parsed
					: null;
		if (!candidate) return null;

		const nested = Reflect.get(candidate, "offboardingSummary");
		if (typeof nested === "object" && nested !== null) {
			const validated = staffOffboardingSummarySchema.safeParse(nested);
			if (validated.success) return validated.data;
			const nestedCount = Reflect.get(nested, "futureAppointmentsCount");
			if (typeof nestedCount === "number" && Number.isFinite(nestedCount) && nestedCount >= 0) {
				const fallback = buildEmptyOffboardingSummary(nestedCount);
				const tgCount = Reflect.get(nested, "telegramUnlinkedCount");
				const sessCount = Reflect.get(nested, "sessionsRevokedCount");
				return {
					...fallback,
					telegramUnlinkedCount:
						typeof tgCount === "number" && Number.isFinite(tgCount) && tgCount >= 0
							? Math.trunc(tgCount)
							: 0,
					sessionsRevokedCount:
						typeof sessCount === "number" && Number.isFinite(sessCount) && sessCount >= 0
							? Math.trunc(sessCount)
							: 0,
				};
			}
		}

		const topCount = Reflect.get(candidate, "futureAppointmentsCount");
		if (typeof topCount === "number" && Number.isFinite(topCount) && topCount >= 0) {
			return buildEmptyOffboardingSummary(topCount);
		}
		return null;
	} catch (err: unknown) {
		clientLogger.debug("[staffOffboardingHelpers] Could not parse offboarding summary", {
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

export function hasOffboardingTails(summary: StaffOffboardingSummaryDto): boolean {
	return (
		summary.futureAppointmentsCount > 0 ||
		summary.activeTreatmentPlansCount > 0 ||
		summary.activeInstallmentContractsCount > 0 ||
		isPositiveKopecks(summary.activeInstallmentRemainingKopecks) ||
		summary.activeOrthoCoursesCount > 0 ||
		isPositiveKopecks(summary.orthoUnearnedAdvanceKopecks) ||
		summary.openLabOrdersCount > 0 ||
		isPositiveKopecks(summary.openLabOrdersCostKopecks) ||
		summary.unpaidPayrollStatementsCount > 0 ||
		isPositiveKopecks(summary.unpaidPayrollPayoutKopecks) ||
		isPositiveKopecks(summary.payrollDebtCarryOverKopecks) ||
		summary.pendingPayrollClawbacksCount > 0 ||
		isPositiveKopecks(summary.pendingPayrollClawbacksKopecks)
	);
}

export function hasReassignableClinicalItems(
	summary: StaffOffboardingSummaryDto,
): boolean {
	return (
		summary.futureDoctorAppointmentsCount > 0 ||
		summary.activeTreatmentPlansCount > 0 ||
		summary.activeOrthoCoursesCount > 0 ||
		summary.openLabOrdersCount > 0
	);
}

export interface OffboardingTailRow {
	readonly key: string;
	readonly label: string;
	readonly count?: number | undefined;
	readonly amountRub?: string | undefined;
}

export function buildOffboardingTailRows(
	summary: StaffOffboardingSummaryDto,
): OffboardingTailRow[] {
	const rows: OffboardingTailRow[] = [];
	if (summary.futureAppointmentsCount > 0) {
		rows.push({
			key: "appointments",
			label:
				summary.futureAssistantAppointmentsCount > 0 &&
				summary.futureDoctorAppointmentsCount > 0
					? `Будущих записей в расписании (врач: ${summary.futureDoctorAppointmentsCount}, ассистент: ${summary.futureAssistantAppointmentsCount})`
					: "Будущих записей в расписании",
			count: summary.futureAppointmentsCount,
		});
	}
	if (summary.activeTreatmentPlansCount > 0) {
		rows.push({
			key: "plans",
			label: "Активных планов лечения",
			count: summary.activeTreatmentPlansCount,
		});
	}
	if (
		summary.activeInstallmentContractsCount > 0 ||
		isPositiveKopecks(summary.activeInstallmentRemainingKopecks)
	) {
		rows.push({
			key: "installments",
			label: "Активных договоров рассрочки",
			count: summary.activeInstallmentContractsCount,
			...(isPositiveKopecks(summary.activeInstallmentRemainingKopecks)
				? {
						amountRub: `остаток ${formatOffboardingAmountRub(summary.activeInstallmentRemainingKopecks)}`,
					}
				: {}),
		});
	}
	if (summary.activeOrthoCoursesCount > 0) {
		rows.push({
			key: "ortho",
			label: "Активных ортодонтических курсов",
			count: summary.activeOrthoCoursesCount,
		});
	}
	if (isPositiveKopecks(summary.orthoUnearnedAdvanceKopecks)) {
		rows.push({
			key: "orthoAdvance",
			label: "Неотработанный аванс ортодонта",
			amountRub: formatOffboardingAmountRub(summary.orthoUnearnedAdvanceKopecks),
		});
	}
	if (summary.openLabOrdersCount > 0 || isPositiveKopecks(summary.openLabOrdersCostKopecks)) {
		rows.push({
			key: "labOrders",
			label: "Открытых нарядов в лаборатории",
			count: summary.openLabOrdersCount,
			...(isPositiveKopecks(summary.openLabOrdersCostKopecks)
				? { amountRub: formatOffboardingAmountRub(summary.openLabOrdersCostKopecks) }
				: {}),
		});
	}
	if (
		summary.unpaidPayrollStatementsCount > 0 ||
		isPositiveKopecks(summary.unpaidPayrollPayoutKopecks)
	) {
		rows.push({
			key: "payrollUnpaid",
			label: "Незакрытых ведомостей расчёта",
			count: summary.unpaidPayrollStatementsCount,
			...(isPositiveKopecks(summary.unpaidPayrollPayoutKopecks)
				? {
						amountRub: `к выплате ${formatOffboardingAmountRub(summary.unpaidPayrollPayoutKopecks)}`,
					}
				: {}),
		});
	}
	if (isPositiveKopecks(summary.payrollDebtCarryOverKopecks)) {
		rows.push({
			key: "payrollDebt",
			label: "Переносимый долг по расчёту",
			amountRub: formatOffboardingAmountRub(summary.payrollDebtCarryOverKopecks),
		});
	}
	if (
		summary.pendingPayrollClawbacksCount > 0 ||
		isPositiveKopecks(summary.pendingPayrollClawbacksKopecks)
	) {
		rows.push({
			key: "payrollClawbacks",
			label: "Удержаний по возвратам в ожидании",
			count: summary.pendingPayrollClawbacksCount,
			...(isPositiveKopecks(summary.pendingPayrollClawbacksKopecks)
				? { amountRub: formatOffboardingAmountRub(summary.pendingPayrollClawbacksKopecks) }
				: {}),
		});
	}
	return rows;
}

export function buildOffboardingToastMessage(
	summary: StaffOffboardingSummaryDto | null,
	fullName?: string,
): { message: string; tone: "success" | "warning" } {
	const subject = fullName ? `Сотрудник «${fullName}» отключён` : "Сотрудник отключён";
	if (!summary) {
		return { message: subject, tone: "success" };
	}
	const details: string[] = [];
	if (summary.sessionsRevokedCount > 0) {
		details.push(`завершено сессий: ${summary.sessionsRevokedCount}`);
	}
	if (summary.telegramUnlinkedCount > 0) {
		details.push(`отвязано чатов Telegram: ${summary.telegramUnlinkedCount}`);
	}
	const tailParts: string[] = [];
	if (summary.futureAppointmentsCount > 0) {
		tailParts.push(`записей: ${summary.futureAppointmentsCount}`);
	}
	if (summary.activeTreatmentPlansCount > 0) {
		tailParts.push(`планов: ${summary.activeTreatmentPlansCount}`);
	}
	if (summary.activeInstallmentContractsCount > 0) {
		tailParts.push(`рассрочек: ${summary.activeInstallmentContractsCount}`);
	}
	if (summary.activeOrthoCoursesCount > 0) {
		tailParts.push(`орто-курсов: ${summary.activeOrthoCoursesCount}`);
	}
	if (summary.openLabOrdersCount > 0) {
		tailParts.push(`нарядов ЗТЛ: ${summary.openLabOrdersCount}`);
	}
	if (summary.unpaidPayrollStatementsCount > 0) {
		tailParts.push(`ведомостей: ${summary.unpaidPayrollStatementsCount}`);
	}
	const parts: string[] = [subject];
	if (details.length > 0) {
		const joinedDetails = details.join(", ");
		parts.push(joinedDetails.charAt(0).toUpperCase() + joinedDetails.slice(1));
	}
	if (tailParts.length > 0) {
		parts.push(`Остались незакрытые дела (${tailParts.join(", ")})`);
		return { message: `${parts.join(". ")}.`, tone: "warning" };
	}
	return { message: `${parts.join(". ")}.`, tone: "success" };
}

export function buildReassignOutcomeMessage(
	result: StaffOffboardingReassignResultDto,
): { message: string; tone: "success" | "warning" } {
	const moved: string[] = [];
	if (result.reassignedAppointmentsCount > 0) {
		moved.push(`записей: ${result.reassignedAppointmentsCount}`);
	}
	if (result.reassignedTreatmentPlansCount > 0) {
		moved.push(`планов: ${result.reassignedTreatmentPlansCount}`);
	}
	if (result.reassignedOrthoCoursesCount > 0) {
		moved.push(`орто-курсов: ${result.reassignedOrthoCoursesCount}`);
	}
	if (result.reassignedLabOrdersCount > 0) {
		moved.push(`нарядов ЗТЛ: ${result.reassignedLabOrdersCount}`);
	}
	const base =
		moved.length > 0
			? `Передано врачу «${result.targetDoctorName}»: ${moved.join(", ")}.`
			: `У сотрудника не осталось дел для передачи врачу «${result.targetDoctorName}».`;
	if (result.conflictingAppointmentsCount > 0) {
		return {
			message: `${base} Из-за пересечений по времени оставлено в расписании: ${result.conflictingAppointmentsCount}.`,
			tone: "warning",
		};
	}
	return { message: base, tone: "success" };
}
