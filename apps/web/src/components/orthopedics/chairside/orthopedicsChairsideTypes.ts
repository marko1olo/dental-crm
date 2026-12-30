import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import type { LinkedChairsideLabOrderInfo } from "../OrthopedicsChairsideLabOrderBanner";
import type { OrthopedicServiceItem, Order804nServiceItem } from "../orthopedicProtocols";

export type { OrthopedicServiceItem };

export interface OrthopedicsChairsidePanelProps {
	readonly organizationId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly patientPhone?: string | undefined;
	readonly doctorId?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly activeToothFdi?: string | number | undefined;
	readonly selectedTeeth?: readonly (string | number)[] | undefined;
	readonly recentToothXrayUrl?: string | undefined;
	readonly initialLabOrder?: LinkedChairsideLabOrderInfo | null | undefined;
	readonly onConfirmFitting?: ((orderId?: string) => void) | undefined;
	readonly onToothSelect?: ((tooth: number) => void) | undefined;
	readonly onOpenLabOrder?: (() => void) | undefined;
	readonly onAddToInvoice?: ((services: readonly OrthopedicServiceItem[]) => void) | undefined;
	readonly isLocked?: boolean;
	readonly className?: string;
}

export function calculateDueDateStr(days: number, clinicTimezone?: string): string {
	const candidate = clinicTimezone?.trim();
	const tz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
	const [y = 1970, m = 1, day = 1] = getClinicTodayYmd(tz).split("-").map(Number);
	const d = new Date(Date.UTC(y, m - 1, day, 12, 0, 0));
	let added = 0;
	while (added < days) {
		d.setUTCDate(d.getUTCDate() + 1);
		if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) added++;
	}
	return d.toISOString().slice(0, 10);
}
