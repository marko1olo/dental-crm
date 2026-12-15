import React from "react";
import { HardwareSettingsTabContent } from "./hardware/HardwareSettingsTabContent.js";

if (typeof window !== "undefined") {
	void import("./HardwareSettingsTab.css");
}

import type { HardwareDomainTab } from "./hardware/HardwareSettingsTabContent.js";

export type { HardwareDomainTab };

export function HardwareSettingsTab({
	hideCockpitBar = false,
	initialDomain,
}: {
	readonly hideCockpitBar?: boolean | undefined;
	readonly initialDomain?: HardwareDomainTab | undefined;
} = {}) {
	return (
		<HardwareSettingsTabContent
			hideCockpitBar={hideCockpitBar}
			initialDomain={initialDomain}
		/>
	);
}
