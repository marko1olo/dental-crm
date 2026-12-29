/**
 * apps/web/src/router/TopLevelSurfaceRouters.tsx
 *
 * Два изолированных внешних контура приложения:
 * 1) PublicSurfaceRouter — публичные гостевые порталы (/portal/*, /booking/*, /consent-sign/*)
 * 2) AuxDisplayPopoutRouter — вторые мониторы и аппаратные окна (CBCT, Цефалометрия, Презентация, Табло холла)
 */

import React, { Suspense } from "react";
import { publicPortalRouteFromHash, type PublicPortalRoute } from "../lib/publicPortalRoute.js";
import { lazyWithRetry } from "../lib/lazyWithRetry.js";
import { navigateClinicHash } from "./hashRouteBus.js";
import type { parseCbctStudioRoute, parseCephStudioRoute } from "../utils/runtimeRouter.js";

type CbctStudioRoute = ReturnType<typeof parseCbctStudioRoute>;
type CephStudioRoute = ReturnType<typeof parseCephStudioRoute>;

const PublicPortalSurfaceContainer = lazyWithRetry(() =>
	import("./PublicPortalSurfaceContainer.js").then((m) => ({
		default: m.PublicPortalSurfaceContainer,
	})),
);
const WaitingLoungeSignage = lazyWithRetry(() =>
	import("../components/lounge/WaitingLoungeSignage.js").then((m) => ({
		default: m.WaitingLoungeSignage,
	})),
);
const CbctStandaloneStudioView = lazyWithRetry(() =>
	import("../components/radiology/CbctStandaloneStudioView.js").then((m) => ({
		default: m.CbctStandaloneStudioView,
	})),
);
const CephalometricAnalysisModal = lazyWithRetry(() =>
	import("../components/radiology/CephalometricAnalysisModal.js").then((m) => ({
		default: m.CephalometricAnalysisModal,
	})),
);
const PatientPresentationStandaloneView = lazyWithRetry(() =>
	import("../components/photography/PatientPresentationStandaloneView.js").then((m) => ({
		default: m.PatientPresentationStandaloneView,
	})),
);

const SurfaceFallback: React.FC<{ readonly label: string; readonly darkroom?: boolean | undefined }> = ({
	label,
	darkroom = false,
}) => (
	<div
		className={`min-h-screen flex items-center justify-center text-sm font-medium ${
			darkroom
				? "bg-[#090d11] text-[#f1f5f9]"
				: "bg-[var(--paper,#ffffff)] text-[var(--ink,#0f1e1b)]"
		}`}
		{...(darkroom ? { "data-radiology-darkroom": "true", "data-theme": "dark" } : {})}
	>
		{label}
	</div>
);

export const PublicSurfaceRouter: React.FC<{ readonly route: PublicPortalRoute }> = ({ route }) => (
	<Suspense fallback={<SurfaceFallback label="Загрузка страницы…" />}>
		<PublicPortalSurfaceContainer route={route} />
	</Suspense>
);

export type AuxDisplayMode =
	| { readonly kind: "cbct"; readonly route: CbctStudioRoute }
	| { readonly kind: "ceph"; readonly route: CephStudioRoute }
	| { readonly kind: "presentation" }
	| { readonly kind: "lounge" };

function resolveCbctMode(mode: string | undefined): "diagnostic" | "panoramic" | "volume3d" | "implant" | "tmj" | "endo" | undefined {
	if (mode === "diagnostic" || mode === "panoramic" || mode === "volume3d" || mode === "implant" || mode === "tmj" || mode === "endo") {
		return mode;
	}
	return undefined;
}

export type TopLevelShellState =
	| { readonly kind: "workspace"; readonly shellKey: "workspace" }
	| { readonly kind: "public"; readonly shellKey: string; readonly route: PublicPortalRoute }
	| { readonly kind: "aux"; readonly shellKey: string; readonly aux: AuxDisplayMode };

function buildPublicPortalShellKey(route: PublicPortalRoute): string {
	switch (route.kind) {
		case "lab-order":
		case "budget":
		case "photo-bridge":
		case "consent-sign":
			return `public:${route.kind}:${route.token}`;
		case "booking":
		case "embed-booking":
		case "kiosk":
		case "cabinet":
		case "tgapp":
			return `public:${route.kind}:${route.organizationId ?? "default"}`;
		case "warranty":
			return `public:warranty:${route.certificateNumber ?? "default"}`;
	}
}

export function resolveTopLevelShellState(
	location: { readonly pathname?: string | undefined; readonly search?: string | undefined; readonly hash?: string | undefined },
	resolveAuxMode: () => AuxDisplayMode | null,
): TopLevelShellState {
	const pathname = location.pathname ?? "";
	const search = location.search ?? "";
	const hash = location.hash ?? "";
	const candidateHash =
		hash.startsWith("#/portal") ||
		hash.startsWith("#/tgapp") ||
		hash === "#/p" ||
		hash.startsWith("#/p/") ||
		hash === "#/embed" ||
		hash.startsWith("#/embed/")
			? hash
			: pathname === "/p" ||
				  pathname.startsWith("/p/") ||
				  pathname === "/embed" ||
				  pathname.startsWith("/embed/") ||
				  pathname.startsWith("/portal") ||
				  pathname.startsWith("/booking/") ||
				  pathname.startsWith("/consent-sign/")
				? `#${pathname}${search}`
				: hash;
	const publicRoute = publicPortalRouteFromHash(candidateHash);
	if (publicRoute) {
		return {
			kind: "public",
			shellKey: buildPublicPortalShellKey(publicRoute),
			route: publicRoute,
		};
	}
	const aux = resolveAuxMode();
	if (aux) {
		return {
			kind: "aux",
			shellKey: `aux:${aux.kind}`,
			aux,
		};
	}
	return { kind: "workspace", shellKey: "workspace" };
}

export const AuxDisplayPopoutRouter: React.FC<{ readonly aux: AuxDisplayMode }> = ({ aux }) => (
	<Suspense
		fallback={
			<SurfaceFallback
				label="Загрузка рабочего экрана…"
				darkroom={aux.kind === "cbct" || aux.kind === "ceph"}
			/>
		}
	>
		{aux.kind === "cbct" ? (
			<CbctStandaloneStudioView
				initialStudioMode={resolveCbctMode(aux.route.mode)}
				studyId={aux.route.studyId}
				patientId={aux.route.patientId}
				patientName={aux.route.patientName}
				autoLoadDemo={aux.route.isDemo}
			/>
		) : aux.kind === "ceph" ? (
			<CephalometricAnalysisModal
				isOpen={true}
				onClose={() => {
					if (typeof window !== "undefined") window.close();
				}}
				patientId={typeof aux.route.patientId === "string" ? aux.route.patientId : undefined}
				patientName={typeof aux.route.patientName === "string" ? aux.route.patientName : undefined}
				initialImageUrl={typeof aux.route.imageUrl === "string" ? aux.route.imageUrl : undefined}
				initialTab="landmarks"
			/>
		) : aux.kind === "presentation" ? (
			<PatientPresentationStandaloneView />
		) : (
			<WaitingLoungeSignage
				onExit={() => {
					navigateClinicHash({ view: "shift", preserveParams: true });
				}}
			/>
		)}
	</Suspense>
);
