"use strict";

/**
 * DENTE CRM — Zero-Brick A/B Slot Updater Barrel (W28).
 */

const manifestVerifier = require("./manifestVerifier.cjs");
const abSlotManager = require("./abSlotManager.cjs");
const upgradeWatchdog = require("./upgradeWatchdog.cjs");

module.exports = {
	...manifestVerifier,
	...abSlotManager,
	...upgradeWatchdog,
};
