import type { Appointment, AppointmentLabStatusInfo } from "@dental/shared";
import { AlertTriangle, FileText, Globe, Repeat } from "lucide-react";
import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { DenteBadge, type DenteBadgeTone } from "../../ui";
import { DentalToothIcon } from "../DentalToothIcon";
import {
	formatDoctorShortName,
	formatTeethCompactLabel,
	formatTeethNumericChipLabel,
} from "../appointmentCard/nameFormatters";
import type { ScheduleStaffMember } from "./appointmentCardTypes";

/**
 * Single SSOT control geometry for every interactive button inside a schedule card
 * (`Подтверждён ▾`, `Прибыл` / `В приём` / `К оплате`, `⋮`, hover quick actions).
 * Identical height (28px), radius (8px / rounded-lg), sans font (12px), and hairline border.
 */
export const SCHEDULE_CARD_CONTROL_CLASS =
	"h-7 min-h-[28px] max-h-[28px] md:[&.dente-ui-btn]:h-7 md:[&.dente-ui-btn]:min-h-[28px] md:[&.dente-ui-btn]:max-h-[28px] md:[&.dente-ui-btn]:px-2.5 md:[&.dente-ui-btn]:gap-1 md:[&.dente-ui-btn]:leading-none px-2.5 rounded-lg text-xs leading-none font-medium border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] hover:border-[var(--primary)]/50 text-[var(--ink)] shrink-0 gap-1 transition-colors";

export const SCHEDULE_CARD_ICON_CONTROL_CLASS =
	"h-7 w-7 min-h-[28px] min-w-[28px] max-h-[28px] max-w-[28px] md:[&.dente-ui-btn]:h-7 md:[&.dente-ui-btn]:w-7 md:[&.dente-ui-btn]:min-h-[28px] md:[&.dente-ui-btn]:min-w-[28px] md:[&.dente-ui-btn]:max-h-[28px] md:[&.dente-ui-btn]:max-w-[28px] md:[&.dente-ui-btn]:p-0 p-0 rounded-lg text-xs leading-none font-medium border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] hover:border-[var(--primary)]/50 text-[var(--muted)] hover:text-[var(--ink)] shrink-0 transition-colors";

export const SCHEDULE_CARD_GHOST_ICON_CONTROL_CLASS =
	"h-7 w-7 min-h-[28px] min-w-[28px] max-h-[28px] max-w-[28px] md:[&.dente-ui-btn]:h-7 md:[&.dente-ui-btn]:w-7 md:[&.dente-ui-btn]:min-h-[28px] md:[&.dente-ui-btn]:min-w-[28px] md:[&.dente-ui-btn]:max-h-[28px] md:[&.dente-ui-btn]:max-w-[28px] md:[&.dente-ui-btn]:p-0 p-0 rounded-lg text-xs leading-none font-medium text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)] shrink-0 transition-colors";

export interface AppointmentCardChipProps {
	readonly tone?: DenteBadgeTone | undefined;
	readonly icon?: React.ReactNode | undefined;
	readonly dot?: boolean | undefined;
	readonly title?: string | undefined;
	readonly ariaLabel?: string | undefined;
	readonly testId?: string | undefined;
	readonly tabularNums?: boolean | undefined;
	readonly className?: string | undefined;
	readonly wrapperClassName?: string | undefined;
	readonly children: React.ReactNode;
}

/**
 * Canonical passive metadata chip inside schedule cards.
 * Built directly on top of `DenteBadge` so height, radius, font, and tokens stay uniform.
 * Uses sans-serif `tabular-nums` instead of `font-mono` (no slashed zeroes).
 */
export const AppointmentCardChip: React.FC<AppointmentCardChipProps> = ({
	tone = "neutral",
	icon,
	dot,
	title,
	ariaLabel,
	testId,
	tabularNums = false,
	className = "",
	wrapperClassName = "shrink-0 min-w-0 max-w-full",
	children,
}) => {
	return (
		<span
			title={title}
			aria-label={ariaLabel}
			data-testid={testId}
			className={`inline-flex items-center ${wrapperClassName}`}
		>
			<DenteBadge
				tone={tone}
				dot={dot}
				icon={icon}
				className={[
					"h-5 px-1.5 text-[11px] leading-none gap-1 rounded-md font-sans no-underline",
					tabularNums ? "tabular-nums" : "",
					className,
				]
					.filter(Boolean)
					.join(" ")}
			>
				{children}
			</DenteBadge>
		</span>
	);
};

export interface AppointmentToothChipProps {
	readonly teethList: readonly (string | number)[];
	readonly fullTeethTitle: string;
	readonly appointmentId: string;
}

/**
 * Compact FDI tooth chip rendered on schedule grid cards (e.g. `36`, `16, 17`, `11–21`).
 */
export const AppointmentToothChip: React.FC<AppointmentToothChipProps> = ({
	teethList,
	fullTeethTitle,
	appointmentId,
}) => {
	const numericLabel = formatTeethNumericChipLabel(teethList);
	if (!numericLabel) return null;
	return (
		<AppointmentCardChip
			tone="neutral"
			icon={<DentalToothIcon size={11} className="w-3 h-3 shrink-0 opacity-75" />}
			tabularNums
			title={fullTeethTitle}
			ariaLabel={formatTeethCompactLabel(teethList) || fullTeethTitle}
			testId={`appointment-teeth-badge-${appointmentId}`}
			wrapperClassName="shrink-0 whitespace-nowrap"
		>
			{numericLabel}
		</AppointmentCardChip>
	);
};

export interface AppointmentPlanChipProps {
	readonly appointmentId: string;
}

export const AppointmentPlanChip: React.FC<AppointmentPlanChipProps> = ({
	appointmentId,
}) => (
	<AppointmentCardChip
		tone="accent"
		icon={<FileText className="w-3 h-3 shrink-0" />}
		title="Приём привязан к плану лечения"
		testId={`appointment-treatment-plan-badge-${appointmentId}`}
	>
		План
	</AppointmentCardChip>
);

export interface AppointmentLabChipProps {
	readonly labStatus: AppointmentLabStatusInfo;
	readonly appointmentId: string;
}

/**
 * Passive zero-click dental lab readiness badge rendered ONLY when an active lab order
 * is linked to the appointment (`0px` for regular visits without lab orders).
 */
export const AppointmentLabChip: React.FC<AppointmentLabChipProps> = ({
	labStatus,
	appointmentId,
}) => {
	const isReady = labStatus.state === "ready_in_clinic";
	const isOverdue = labStatus.state === "overdue";
	const tone: DenteBadgeTone = isReady ? "success" : isOverdue ? "danger" : "warning";
	const label = isReady ? "ЗТЛ ✓" : "ЗТЛ";
	const tooltip = labStatus.readinessText || labStatus.labelRu;

	return (
		<span data-lab-state={labStatus.state} className="inline-flex items-center shrink-0">
			<AppointmentCardChip
				tone={tone}
				title={tooltip}
				ariaLabel={tooltip}
				testId={`appointment-lab-badge-${appointmentId}`}
				wrapperClassName="shrink-0 whitespace-nowrap"
				className="font-semibold tracking-tight whitespace-nowrap"
			>
				{label}
			</AppointmentCardChip>
		</span>
	);
};

export interface AppointmentCitoChipProps {
	readonly testId?: string | undefined;
}

export const AppointmentCitoChip: React.FC<AppointmentCitoChipProps> = ({
	testId = "appointment-cito-overbooking-badge",
}) => (
	<AppointmentCardChip
		tone="danger"
		dot
		title="Срочный приём (острая боль)"
		testId={testId}
	>
		Срочно
	</AppointmentCardChip>
);

export interface AppointmentAllergyChipProps {
	readonly allergyAlert: string;
	readonly appointmentId: string;
}

function formatCompactAllergyLabel(rawAlert: string): string {
	const cleaned = rawAlert
		.trim()
		.replace(/^внимание\s*:\s*/iu, "")
		.replace(/^аллерги[яеи](?:\s+на)?\s*[:\s]*/iu, "")
		.split(/\s+[—–-]\s+|\s*;\s*/u)[0]
		?.trim() ?? "";
	if (!cleaned) return rawAlert.trim();
	if (/^аллергоанамнез\s+не\s+уточн/iu.test(cleaned)) {
		return "Аллергия не уточнена";
	}
	return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export const AppointmentAllergyChip: React.FC<AppointmentAllergyChipProps> = ({
	allergyAlert,
	appointmentId,
}) => {
	const compactLabel = formatCompactAllergyLabel(allergyAlert);
	const isUnknownAllergy = compactLabel === "Аллергия не уточнена";
	if (isUnknownAllergy) {
		return null;
	}
	const fullTitle = compactLabel.startsWith("Аллергия")
		? compactLabel
		: `Аллергия: ${allergyAlert
				.trim()
				.replace(/^внимание\s*:\s*/iu, "")
				.replace(/^аллерги[яеи](?:\s+на)?\s*[:\s]*/iu, "")
				.trim()}`;
	return (
		<AppointmentCardChip
			tone="warning"
			icon={<AlertTriangle className="w-3 h-3 shrink-0" />}
			title={fullTitle}
			ariaLabel={fullTitle}
			testId={`appointment-allergy-badge-${appointmentId}`}
			wrapperClassName="shrink-0 whitespace-nowrap"
			className="shrink-0 whitespace-nowrap"
		>
			<span className={compactLabel.length > 28 ? "truncate block max-w-[200px]" : "whitespace-nowrap"}>{compactLabel}</span>
		</AppointmentCardChip>
	);
};

export interface AppointmentDebtChipProps {
	readonly balanceRub: number;
	readonly appointmentId: string;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const AppointmentDebtChip: React.FC<AppointmentDebtChipProps> = ({
	balanceRub,
	appointmentId,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const absFormatted = formatMajorDisplayMoney(Math.abs(balanceRub), {
		currencyCode: currencyCode ?? clinicLocale.currencyCode,
		locale: locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale),
		trimWholeFraction: true,
	});
	return (
		<AppointmentCardChip
			tone="neutral"
			tabularNums
			title={`Долг пациента: ${absFormatted}`}
			testId={`appointment-debt-badge-${appointmentId}`}
			wrapperClassName="shrink-0 whitespace-nowrap"
			className="dente-money text-[var(--ink)] border-[var(--line-strong,var(--line))] no-underline shrink-0 whitespace-nowrap"
		>
			{`−${absFormatted}`}
		</AppointmentCardChip>
	);
};

export interface AppointmentAdvanceChipProps {
	readonly balanceRub: number;
	readonly appointmentId: string;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const AppointmentAdvanceChip: React.FC<AppointmentAdvanceChipProps> = ({
	balanceRub,
	appointmentId,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const absFormatted = formatMajorDisplayMoney(Math.abs(balanceRub), {
		currencyCode: currencyCode ?? clinicLocale.currencyCode,
		locale: locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale),
		trimWholeFraction: true,
	});
	return (
		<AppointmentCardChip
			tone="success"
			tabularNums
			title={`Аванс пациента: ${absFormatted}`}
			testId={`appointment-advance-badge-${appointmentId}`}
			wrapperClassName="shrink-0 whitespace-nowrap"
			className="dente-money no-underline shrink-0 whitespace-nowrap"
		>
			{`+${absFormatted}`}
		</AppointmentCardChip>
	);
};

export interface AppointmentSourceBadgeMeta {
	readonly kind: "channel" | "rebooking" | "author";
	readonly label: string;
	readonly title: string;
	readonly tone: DenteBadgeTone;
}

const ACQUISITION_CHANNEL_LABELS: Readonly<Record<string, string>> = {
	yandex_maps: "Яндекс Карты",
	yandex: "Яндекс Карты",
	"2gis": "2ГИС",
	twogis: "2ГИС",
	prodoctorov: "ПроДокторов",
	napopravku: "НаПоправку",
	sberhealth: "СберЗдоровье",
	docdoc: "СберЗдоровье",
	website: "Онлайн",
	site: "Онлайн",
	online: "Онлайн",
	online_widget: "Онлайн",
	widget: "Онлайн",
	telegram: "Telegram",
	whatsapp: "WhatsApp",
	phone: "Телефон",
	call: "Телефон",
};

/**
 * Resolves a quiet booking source / author chip STRICTLY from real Appointment DTO fields
 * (`attributionReason`, `attributedUserId`). Returns `null` when absent (0px noise, 0 fake labels).
 */
export function resolveAppointmentSourceBadge(
	appointment: Pick<Appointment, "attributionReason" | "attributedUserId" | "attributedRole" | "doctorUserId">,
	staffLookupMap?: Map<string, ScheduleStaffMember> | null,
	isSoloDoctor = false,
): AppointmentSourceBadgeMeta | null {
	const rawReason = appointment.attributionReason?.trim() ?? "";

	if (rawReason.startsWith("acquisitionChannel=")) {
		const channelKey = rawReason.slice("acquisitionChannel=".length).trim().toLowerCase();
		if (channelKey) {
			const mapped = ACQUISITION_CHANNEL_LABELS[channelKey] ?? "Онлайн";
			return {
				kind: "channel",
				label: mapped,
				title: `Источник записи: ${mapped}`,
				tone: "neutral",
			};
		}
	}

	if (isSoloDoctor || rawReason === "solo_doctor_auto") {
		return null;
	}

	if (rawReason === "chairside_rebooking_under_15m") {
		const creator = appointment.attributedUserId
			? staffLookupMap?.get(appointment.attributedUserId)
			: undefined;
		return {
			kind: "rebooking",
			label: "Повторная",
			title: creator?.fullName
				? `Повторная запись от врача: ${creator.fullName}`
				: "Повторная запись у кресла",
			tone: "neutral",
		};
	}

	if (appointment.attributedUserId && appointment.attributedUserId !== appointment.doctorUserId) {
		const creator = staffLookupMap?.get(appointment.attributedUserId);
		if (creator?.fullName) {
			const trimmedName = creator.fullName.trim();
			const surname = trimmedName.split(/\s+/)[0] || formatDoctorShortName(trimmedName);
			if (surname) {
				return {
					kind: "author",
					label: `Зап.: ${surname}`,
					title: `Автор записи: ${trimmedName}`,
					tone: "neutral",
				};
			}
		}
	}

	return null;
}

export interface AppointmentSourceChipProps {
	readonly source: AppointmentSourceBadgeMeta;
	readonly appointmentId: string;
}

export const AppointmentSourceChip: React.FC<AppointmentSourceChipProps> = ({
	source,
	appointmentId,
}) => {
	const icon =
		source.kind === "channel" ? (
			<Globe className="w-3 h-3 shrink-0" />
		) : source.kind === "rebooking" ? (
			<Repeat className="w-3 h-3 shrink-0" />
		) : undefined;

	return (
		<AppointmentCardChip
			tone={source.tone}
			icon={icon}
			title={source.title}
			testId={`appointment-source-badge-${appointmentId}`}
		>
			{source.label}
		</AppointmentCardChip>
	);
};
