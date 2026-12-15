/**
 * DENTE Dental CRM — Capacitor Mobile & Tablet Configuration (.APK)
 */

export interface CapacitorServerConfig {
	androidScheme?: string;
	cleartext?: boolean;
	hostname?: string;
	url?: string;
}

export interface CapacitorAndroidConfig {
	allowMixedContent?: boolean;
	captureInput?: boolean;
	webContentsDebuggingEnabled?: boolean;
	backgroundColor?: string;
}

export interface CapacitorAppConfig {
	appId: string;
	appName: string;
	webDir: string;
	bundledWebRuntime: boolean;
	includePlugins?: string[];
	server?: CapacitorServerConfig;
	android?: CapacitorAndroidConfig;
	plugins?: Record<string, unknown>;
}

const config: CapacitorAppConfig = {
	appId: "ru.dente.crm",
	appName: "DENTE Dental CRM",
	webDir: "apps/web/dist",
	bundledWebRuntime: false,
	includePlugins: [
		"@capacitor/app",
		"@capacitor/camera",
		"@capacitor/filesystem",
		"@capacitor/haptics",
		"@capacitor/keyboard",
		"@capacitor/network",
		"@capacitor/preferences",
		"@capacitor/splash-screen",
		"@capacitor/status-bar",
	],
	server: {
		androidScheme: "https",
	},
	android: {
		allowMixedContent: false,
		captureInput: true,
		webContentsDebuggingEnabled: process.env.CAPACITOR_DEBUG_WEBVIEW === "1",
		backgroundColor: "#0b1110",
	},
	plugins: {
		SplashScreen: {
			launchShowDuration: 1500,
			backgroundColor: "#0b1110",
			showSpinner: false,
		},
		StatusBar: {
			style: "DARK",
			backgroundColor: "#0b1110",
		},
		Keyboard: {
			resize: "body",
			style: "DARK",
		},
		PushNotifications: {
			presentationOptions: ["badge", "sound", "alert"],
		},
		LocalNotifications: {
			smallIcon: "ic_stat_dente",
			iconColor: "#0284c7",
			sound: "custom_ringtone.wav",
		},
		BluetoothLe: {
			displayStrings: {
				scanning: "Поиск Bluetooth-принтеров чеков...",
				cancel: "Отмена",
				availableDevices: "Доступные термопринтеры",
				noDeviceFound: "Термопринтеры не найдены",
			},
		},
	},
};

export default config;
