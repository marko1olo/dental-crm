/**
 * ScannerView.tsx
 *
 * Dedicated Sterilization, Autoclaves & SanPiN Workspace with Integrated Document Scanner.
 * Defaults to SanPiN & Autoclave Registers when accessed via CRM sidebar navigation.
 * Seamless 1-click toggle between sterilization registers and registry document scanning.
 */

import React, { useState, useEffect } from "react";
import { SanpinStudioModal as AutoclaveSterilizationLogModal } from "./components/sanpin";
import { SanpinRegisters, SanpinRegisters as SanpinRegistersView } from "./components/sanpin/SanpinRegisters";
import { DocumentCameraScannerModal } from "./components/scanner/DocumentCameraScannerModal";
import { ScannerHeaderBar } from "./components/scanner/ScannerHeaderBar";
import { ScannerDocumentWorkspace } from "./components/scanner/ScannerDocumentWorkspace";
import { getClinicHashRouteSnapshot, subscribeClinicHashRoute } from "./router/hashRouteBus";
import "./components/scanner/scannerCockpit.css";

function resolveScannerSubTab(
	search: string,
	hash: string,
	params: URLSearchParams,
): "scanner" | "sanpin" | null {
	const tabParam = params.get("tab")?.trim().toLowerCase();
	const subTabParam = params.get("subTab")?.trim().toLowerCase();
	if (
		tabParam === "scanner" ||
		tabParam === "docs" ||
		subTabParam === "scanner" ||
		subTabParam === "docs" ||
		hash.includes("#docs")
	) {
		return "scanner";
	}
	if (
		search.includes("sanpin") ||
		search.includes("steril") ||
		hash.includes("sanpin") ||
		hash.includes("steril") ||
		tabParam === "sanpin" ||
		subTabParam === "sanpin"
	) {
		return "sanpin";
	}
	return null;
}

export function ScannerView() {
	const [activeSubTab, setActiveSubTab] = useState<"scanner" | "sanpin">(() => {
		if (typeof window === "undefined") return "sanpin";
		const snapshot = getClinicHashRouteSnapshot();
		return resolveScannerSubTab(snapshot.search, snapshot.hash, snapshot.params) ?? "sanpin";
	});

	useEffect(() => {
		return subscribeClinicHashRoute((snapshot) => {
			const next = resolveScannerSubTab(snapshot.search, snapshot.hash, snapshot.params);
			if (next) {
				setActiveSubTab(next);
			}
		});
	}, []);

	return (
		<div className="scanner-cockpit-root" data-testid="scanner-view-root">
			<ScannerHeaderBar
				activeSubTab={activeSubTab}
				onSelectSubTab={setActiveSubTab}
			/>

			{/* Sub-view Rendering */}
			{activeSubTab === "sanpin" ? (
				<div style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "clip", maxWidth: "100%" }}>
					<SanpinRegisters />
				</div>
			) : (
				<ScannerDocumentWorkspace />
			)}
		</div>
	);
}

// Backwards-compatible re-exports
export {
	SanpinRegisters,
	SanpinRegistersView,
	AutoclaveSterilizationLogModal,
	AutoclaveSterilizationLogModal as AutoclaveLog257Modal,
	DocumentCameraScannerModal,
};
export default ScannerView;
