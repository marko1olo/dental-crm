/**
 * @file appLauncherPaths.ts
 * @description Стандартные пути установки медицинского и диагностического софта клиники (Windows, macOS, Linux).
 */

export const STANDARD_APP_PATHS: Record<string, string[]> = {
	vatech_ezdent: [
		"C:\\Program Files (x86)\\VATECH\\EzDent-i\\EzDent-i.exe",
		"C:\\Program Files\\VATECH\\EzDent-i\\EzDent-i.exe",
		"C:\\VATECH\\EzDent-i\\EzDent-i.exe",
		"/Applications/EzDent-i.app",
		"/usr/bin/ezdent-i",
		"/opt/vatech/ezdent-i/ezdent-i",
	],
	planmeca_romexis: [
		"C:\\Program Files\\Planmeca\\Romexis\\Romexis.exe",
		"C:\\Planmeca\\Romexis\\Romexis.exe",
		"/Applications/Planmeca Romexis.app",
		"/Applications/Romexis.app",
		"/usr/bin/romexis",
		"/opt/planmeca/romexis/romexis",
	],
	ezsensor: [
		"C:\\Program Files (x86)\\Vatech\\EasyDent4\\EasyDent.exe",
		"C:\\EasyDent4\\EasyDent.exe",
		"/Applications/EasyDent.app",
		"/usr/bin/easydent",
		"/opt/vatech/easydent/easydent",
	],
	ondemand3d: [
		"C:\\Program Files\\Cybermed\\OnDemand3D\\OnDemand3D.exe",
		"C:\\Program Files (x86)\\Cybermed\\OnDemand3D\\OnDemand3D.exe",
		"/Applications/OnDemand3D.app",
		"/usr/bin/ondemand3d",
		"/opt/cybermed/ondemand3d/ondemand3d",
	],
	sidexis: [
		"C:\\Program Files (x86)\\Sirona Dental Systems\\SIDEXIS 4\\Sidexis4.exe",
		"C:\\SIDEXIS4\\Sidexis4.exe",
		"/Applications/Sidexis 4.app",
		"/usr/bin/sidexis4",
		"/opt/sirona/sidexis4/sidexis4",
	],
	threeshape_dental_system: [
		"C:\\Program Files\\3Shape\\Dental System\\DentalSystem.exe",
		"C:\\3Shape\\DentalSystem.exe",
		"/Applications/3Shape Dental System.app",
		"/usr/bin/dental-system",
		"/opt/3shape/dental-system/dental-system",
	],
	exocad: [
		"C:\\Program Files\\exocad\\DentalCAD\\DentalCAD.exe",
		"C:\\exocad\\DentalCAD.exe",
		"/Applications/DentalCAD.app",
		"/usr/bin/dentalcad",
		"/opt/exocad/dentalcad/dentalcad",
	],
	itero: [
		"C:\\Program Files\\Align Technology\\iTero\\iTero.exe",
		"/Applications/iTero.app",
		"/usr/bin/itero",
		"/opt/itero/itero",
	],
};
