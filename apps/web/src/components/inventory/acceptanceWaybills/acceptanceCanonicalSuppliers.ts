import { isDemoShowcaseMode } from "../../../utils/demoModeEngine.js";
import type { AcceptanceSupplier } from "../acceptanceWaybillsTypes.js";
import { DEMO_CANONICAL_DENTAL_SUPPLIERS } from "../../../utils/demoModeModules/demoCanonicalDentalSuppliers.js";

export function getCanonicalDentalSuppliers(
	includeDemo: boolean = isDemoShowcaseMode(),
): readonly AcceptanceSupplier[] {
	return includeDemo ? DEMO_CANONICAL_DENTAL_SUPPLIERS : [];
}

const EMPTY_SUPPLIER_PROXY_TARGET: readonly AcceptanceSupplier[] = [];

export const CANONICAL_DENTAL_SUPPLIERS: readonly AcceptanceSupplier[] = new Proxy(
	EMPTY_SUPPLIER_PROXY_TARGET,
	{
		get(_target, prop, receiver) {
			const list = getCanonicalDentalSuppliers();
			const value = Reflect.get(list, prop, list);
			return typeof value === "function" ? value.bind(list) : value ?? Reflect.get(EMPTY_SUPPLIER_PROXY_TARGET, prop, receiver);
		},
		has(_target, prop) {
			return Reflect.has(getCanonicalDentalSuppliers(), prop);
		},
		ownKeys() {
			return Reflect.ownKeys(getCanonicalDentalSuppliers());
		},
		getOwnPropertyDescriptor(_target, prop) {
			return Reflect.getOwnPropertyDescriptor(getCanonicalDentalSuppliers(), prop);
		},
	},
);
