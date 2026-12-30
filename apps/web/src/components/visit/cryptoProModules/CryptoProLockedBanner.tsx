import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { ShieldCheck } from "lucide-react";

export interface CryptoProLockedBannerProps {
	lockedAt: string | null;
	clinicTimezone?: string | null | undefined;
}

export function CryptoProLockedBanner({
	lockedAt,
	clinicTimezone,
}: CryptoProLockedBannerProps) {
	const resolvedClinicTz = useEffectiveClinicTimezone(clinicTimezone);
	const parsed = lockedAt ? new Date(lockedAt) : null;
	const signedAtText =
		parsed && !Number.isNaN(parsed.getTime())
			? formatInClinicTz(parsed, resolvedClinicTz, "DD.MM.YYYY HH:mm")
			: null;

	return (
		<div className="flex items-center gap-2 px-3 py-2 bg-[var(--ok-bg)] border border-[var(--ok-fg)]/20 rounded-xl">
			<ShieldCheck className="w-4 h-4 text-[var(--ok-fg)]" />
			<div>
				<div className="text-xs font-medium text-[var(--ok-fg)]">
					Подписано и защищено от правок
				</div>
				<div className="text-xs text-[var(--ok-fg)]/80">
					{signedAtText ?? "время подписания уточняется"}
				</div>
			</div>
		</div>
	);
}
