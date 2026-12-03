/**
 * PublicPortalSurfaceContainer.tsx
 * Isolated lazy entry for public patient/lab portals loading lightweight CSS (< 25 KB)
 * instead of the 1.4 MB workspace stylesheet bundle.
 */

import "../styles/portalLightweight.css";
import React, { Suspense, useCallback, useState } from "react";
import type { PublicPortalRoute } from "../lib/publicPortalRoute.js";
import { lazyWithRetry } from "../lib/lazyWithRetry.js";

const GuestLabPortal = lazyWithRetry(() =>
	import("../GuestLabPortal.js").then((m) => ({ default: m.GuestLabPortal })),
);
const PublicBookingPage = lazyWithRetry(() =>
	import("../pages/PublicBookingPage.js").then((m) => ({ default: m.PublicBookingPage })),
);
const PublicBudgetSignPage = lazyWithRetry(() =>
	import("../pages/public/PublicBudgetSignPage.js").then((m) => ({ default: m.PublicBudgetSignPage })),
);
const PublicConsentSignPage = lazyWithRetry(() =>
	import("../pages/public/PublicConsentSignPage.js").then((m) => ({ default: m.PublicConsentSignPage })),
);
const PublicWarrantyVerificationPage = lazyWithRetry(() =>
	import("../pages/PublicWarrantyVerificationPage.js").then((m) => ({
		default: m.PublicWarrantyVerificationPage,
	})),
);
const MobileSelfCheckinModal = lazyWithRetry(() =>
	import("../components/portal/selfCheckin/MobileSelfCheckinModal.js").then((m) => ({
		default: m.MobileSelfCheckinModal,
	})),
);
const MobilePhotoUploadPage = lazyWithRetry(() =>
	import("../components/photography/mobileBridge/MobilePhotoUploadPage.js").then((m) => ({
		default: m.MobilePhotoUploadPage,
	})),
);
const TelegramMiniAppView = lazyWithRetry(() =>
	import("../components/portal/telegramMiniApp/TelegramMiniAppView.js").then((m) => ({
		default: m.TelegramMiniAppView,
	})),
);

function KioskHost({ organizationId }: { readonly organizationId: string | null | undefined }) {
	const [kioskSessionKey, setKioskSessionKey] = useState(0);
	const handleClose = useCallback(() => {
		setKioskSessionKey((prev) => prev + 1);
		if (typeof window !== "undefined") {
			window.location.hash = organizationId
				? `#/portal/kiosk/${encodeURIComponent(organizationId)}`
				: "#/portal/kiosk";
		}
	}, [organizationId]);

	return (
		<div
			className="w-screen h-screen overflow-auto flex items-center justify-center p-2 sm:p-4"
			style={{ backgroundColor: "var(--paper-soft, var(--paper))" }}
		>
			<MobileSelfCheckinModal
				key={`kiosk-session-${kioskSessionKey}`}
				isOpen={true}
				organizationId={organizationId}
				onClose={handleClose}
			/>
		</div>
	);
}

const PortalFallback: React.FC<{ readonly label: string }> = ({ label }) => (
	<div className="min-h-screen bg-[var(--paper)] text-[var(--ink-muted)] flex items-center justify-center text-sm font-medium">
		{label}
	</div>
);

export const PublicPortalSurfaceContainer: React.FC<{ readonly route: PublicPortalRoute }> = ({ route }) => (
	<Suspense fallback={<PortalFallback label="Загрузка страницы…" />}>
		{route.kind === "booking" ? (
			<PublicBookingPage organizationId={route.organizationId} defaultMode="booking" />
		) : route.kind === "cabinet" ? (
			<PublicBookingPage organizationId={route.organizationId} defaultMode="cabinet" />
		) : route.kind === "kiosk" ? (
			<KioskHost organizationId={route.organizationId} />
		) : route.kind === "tgapp" ? (
			<TelegramMiniAppView
				organizationId={route.organizationId ?? null}
				patientId={route.patientId ?? null}
			/>
		) : route.kind === "budget" ? (
			<PublicBudgetSignPage token={route.token} />
		) : route.kind === "consent-sign" ? (
			<PublicConsentSignPage
				token={route.token}
				patientId={route.patientId ?? undefined}
				consentKind={route.consentKind ?? undefined}
			/>
		) : route.kind === "warranty" ? (
			<PublicWarrantyVerificationPage certificateNumber={route.certificateNumber} />
		) : route.kind === "lab-order" ? (
			<GuestLabPortal token={route.token} />
		) : (
			<MobilePhotoUploadPage tokenFromUrl={route.token} />
		)}
	</Suspense>
);

export default PublicPortalSurfaceContainer;
