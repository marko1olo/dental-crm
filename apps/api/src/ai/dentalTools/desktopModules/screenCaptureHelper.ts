/**
 * @file screenCaptureHelper.ts
 * @description Вспомогательные скрипты PowerShell для оптического захвата экрана и ROI визиографа.
 */

import { parseStrictFiniteNumber } from "@dental/shared";

export function buildCaptureScript(
	savePathPs: string,
	roi?: { x: number; y: number; width: number; height: number },
	targetScreenIndex = 0,
): string {
	const escapedPath = savePathPs.replace(/'/g, "''");
	const parsedIdx = parseStrictFiniteNumber(targetScreenIndex);
	const safeIdx = parsedIdx !== null ? Math.max(0, Math.floor(parsedIdx)) : 0;
	const preamble = [
		"$ErrorActionPreference = 'Stop'",
		"Add-Type -AssemblyName System.Windows.Forms,System.Drawing",
		"Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class DenteCap { [DllImport(\"user32.dll\")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v); [DllImport(\"user32.dll\", CharSet=CharSet.Unicode)] public static extern IntPtr OpenDesktopW(string n, uint f, bool i, uint a); [DllImport(\"user32.dll\")] public static extern bool SetThreadDesktop(IntPtr h); }'",
		"try { [DenteCap]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null } catch { [Console]::Error.WriteLine($_.Exception.Message) }",
		"try { $d = [DenteCap]::OpenDesktopW('default', 0, $false, 0x01FF); if ($d -ne [IntPtr]::Zero) { [DenteCap]::SetThreadDesktop($d) | Out-Null } } catch { [Console]::Error.WriteLine($_.Exception.Message) }",
	];
	if (roi) {
		const rx = Math.max(0, Math.floor(roi.x));
		const ry = Math.max(0, Math.floor(roi.y));
		const rw = Math.max(10, Math.floor(roi.width));
		const rh = Math.max(10, Math.floor(roi.height));
		return [
			...preamble,
			`$rect = New-Object System.Drawing.Rectangle(${rx}, ${ry}, ${rw}, ${rh})`,
			"$bmp = New-Object System.Drawing.Bitmap $rect.Width, $rect.Height",
			"$g = [System.Drawing.Graphics]::FromImage($bmp)",
			`try { $g.CopyFromScreen($rect.Location, [System.Drawing.Point]::Empty, $rect.Size); $bmp.Save('${escapedPath}', [System.Drawing.Imaging.ImageFormat]::Png) } finally { $g.Dispose(); $bmp.Dispose() }`,
		].join("; ");
	}
	return [
		...preamble,
		"$screens = [System.Windows.Forms.Screen]::AllScreens",
		`$idx = [Math]::Min(${safeIdx}, [Math]::Max(0, $screens.Length - 1))`,
		"$b = $screens[$idx].Bounds",
		"$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height",
		"$g = [System.Drawing.Graphics]::FromImage($bmp)",
		`try { $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $bmp.Save('${escapedPath}', [System.Drawing.Imaging.ImageFormat]::Png) } finally { $g.Dispose(); $bmp.Dispose() }`,
	].join("; ");
}

export function encodePowerShellCommand(script: string): string {
	return Buffer.from(script, "utf16le").toString("base64");
}
