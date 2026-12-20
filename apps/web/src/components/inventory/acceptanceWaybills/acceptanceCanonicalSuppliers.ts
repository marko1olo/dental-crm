import { isDemoShowcaseMode } from "../../../utils/demoModeEngine.js";
import type { AcceptanceSupplier } from "../acceptanceWaybillsTypes.js";

const DEMO_CANONICAL_DENTAL_SUPPLIERS: readonly AcceptanceSupplier[] = [
	{
		id: "sup_stomtorg",
		name: 'ООО "Стомторг"',
		inn: "7701234567",
		phone: "+7 (495) 789-45-12",
		email: "sales@stomtorg.ru",
		isPreferred: true,
	},
	{
		id: "sup_dental_market",
		name: 'ООО "Дентал Маркет"',
		inn: "7715892341",
		phone: "+7 (495) 640-11-22",
		email: "order@dentalmarket.ru",
		isPreferred: true,
	},
	{
		id: "sup_vladmiva",
		name: 'АО "ВладМиВа"',
		inn: "3123014589",
		phone: "+7 (4722) 20-05-55",
		email: "info@vladmiva.ru",
		isPreferred: true,
	},
	{
		id: "sup_kavo",
		name: 'ООО "КаВо Дентал Руссланд"',
		inn: "7704281920",
		phone: "+7 (495) 232-15-50",
		email: "russia@kavo.com",
		isPreferred: false,
	},
	{
		id: "sup_rokada",
		name: 'ООО "Рокада Мед"',
		inn: "1655049382",
		phone: "+7 (843) 570-68-88",
		email: "kzn@rokada-med.ru",
		isPreferred: false,
	},
];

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
