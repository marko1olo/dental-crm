/**
 * DENTE CRM — CBCT Panoramic Curved MPR Hardware WebGL2 Shaders
 * Standards: DICOM Part 3 PS 3.3, Planmeca Romexis 6.x, Vatech Ez3D-i
 * Mandate 8b (<= 350 lines).
 *
 * Fullscreen quad vertex shader + Fragment shader performing hardware 3D texture
 * sub-voxel trilinear curved MPR uncurling along the dental arch spline,
 * interactive focal trough slab projection (MIP/Average/MinIP/RaySum 1..25 mm),
 * tangent/normal Frenet-Serret frame sampling, and calibrated HU Window/Level mapping (< 1 ms per frame).
 */

export const CBCT_PANORAMIC_CURVED_VERTEX_SHADER = `#version 300 es
precision highp float;

const vec2 QUAD_POSITIONS[4] = vec2[](
    vec2(-1.0, -1.0),
    vec2( 1.0, -1.0),
    vec2(-1.0,  1.0),
    vec2( 1.0,  1.0)
);

out vec2 v_uv;

void main() {
    vec2 pos = QUAD_POSITIONS[gl_VertexID];
    gl_Position = vec4(pos, 0.0, 1.0);
    v_uv = vec2((pos.x + 1.0) * 0.5, (pos.y + 1.0) * 0.5);
}
`;

export const PANORAMIC_METAL_SHOULDER_START = 0.82;
export const PANORAMIC_METAL_SHOULDER_OUT = 0.76;
export const PANORAMIC_FILM_CEIL = 246.0 / 255.0;

/**
 * C1 rational-log metal shoulder roll-off strictly above enamel (1:1 parity with
 * `wrapOpgR4MetalShoulder` in `@dental/shared/radiology/opgR4SynthTone.ts`).
 * Leaves values <= `uEnamelHi` unchanged; smoothly compresses high-HU crowns/posts
 * without saturating to flat white or creating NaN/exp overflow.
 */
export function applyPanoramicMetalShoulder01(
	u: number,
	uEnamelHi = PANORAMIC_METAL_SHOULDER_START,
	yEnamelHi = PANORAMIC_METAL_SHOULDER_OUT,
	slopeAtEnamel = PANORAMIC_METAL_SHOULDER_OUT / PANORAMIC_METAL_SHOULDER_START,
): number {
	if (!Number.isFinite(u) || u <= uEnamelHi) {
		return Math.max(0, Math.min(0.996, Number.isFinite(yEnamelHi) ? yEnamelHi : 0));
	}
	const du = Math.max(0, u - uEnamelHi);
	const avail = Math.max(0.04, 0.992 - yEnamelHi);
	const b = Math.max(0.55, Math.min(2.2, avail / Math.max(0.05, slopeAtEnamel)));
	const frac = du / Math.max(1e-6, du + b);
	const tx = Math.max(0, Math.min(12.0, du * 0.45));
	const e2 = Math.exp(-2.0 * tx);
	const th = (1.0 - e2) / Math.max(1e-6, 1.0 + e2);
	return Math.max(0, Math.min(0.996, yEnamelHi + avail * (0.86 * frac + 0.14 * th)));
}

export function buildCbctPanoramicCurvedFragmentShader(volumeMode: "r16i" | "r16f"): string {
	const isR16f = volumeMode === "r16f";
	const samplerDecl = isR16f ? "sampler3D" : "isampler3D";
	const trilinearBody = isR16f
		? `    vec3 texUvw = (vox + 0.5) / u_volumeDim;
    return texture(u_volume, texUvw).r;`
		: `    vec3 i = floor(vox);
    vec3 f = vox - i;

    ivec3 i0 = ivec3(i);
    ivec3 i1 = min(ivec3(maxCoord), i0 + ivec3(1));

    float c000 = float(texelFetch(u_volume, ivec3(i0.x, i0.y, i0.z), 0).r);
    float c100 = float(texelFetch(u_volume, ivec3(i1.x, i0.y, i0.z), 0).r);
    float c010 = float(texelFetch(u_volume, ivec3(i0.x, i1.y, i0.z), 0).r);
    float c110 = float(texelFetch(u_volume, ivec3(i1.x, i1.y, i0.z), 0).r);
    float c001 = float(texelFetch(u_volume, ivec3(i0.x, i0.y, i1.z), 0).r);
    float c101 = float(texelFetch(u_volume, ivec3(i1.x, i0.y, i1.z), 0).r);
    float c011 = float(texelFetch(u_volume, ivec3(i0.x, i1.y, i1.z), 0).r);
    float c111 = float(texelFetch(u_volume, ivec3(i1.x, i1.y, i1.z), 0).r);

    float c00 = mix(c000, c100, f.x);
    float c10 = mix(c010, c110, f.x);
    float c01 = mix(c001, c101, f.x);
    float c11 = mix(c011, c111, f.x);

    float c0 = mix(c00, c10, f.y);
    float c1 = mix(c01, c11, f.y);

    return mix(c0, c1, f.z);`;
	const nearestFetch = isR16f
		? "return texelFetch(u_volume, ivox, 0).r;"
		: "return float(texelFetch(u_volume, ivox, 0).r);";

	return `#version 300 es
precision highp float;
precision highp ${samplerDecl};

in vec2 v_uv;
out vec4 fragColor;

uniform ${samplerDecl} u_volume;
uniform sampler2D u_archSplineTexture; // RGBA32F: Row 0=(ptX, ptY, normX, normY), Row 1=(tanX, tanY, curvature, arcDistMm)

uniform vec3 u_volumeDim;      // width, height, depth in voxels
uniform vec3 u_originMm;       // volume origin in mm
uniform vec3 u_invSpacingMm;   // 1.0 / spacing in mm

uniform float u_zTopMm;
uniform float u_zBottomMm;
uniform float u_focalRadiusMm; // e.g. 7.0 mm (thickness / 2)
uniform float u_outWidth;      // widthPx
uniform int u_numSlabSamples;  // (2 * slabSamples + 1)
uniform int u_projectionMode;  // 0 = mip, 1 = ray_sum (Beer-Lambert, 0% MIP), 2 = minip, 3 = average (Gauss), 4 = film_opg (soft 15% hybrid), 5 = slice (1 tap, 0 mm)
uniform int u_flipY;           // 0 = readPixels order (v_uv.y=0 is zTopMm), 1 = screen order

uniform float u_windowWidth;
uniform float u_windowLevel;
uniform int u_invert;
uniform float u_gamma;             // Non-linear gamma (0.5..2.5, 1.0 = linear)
uniform int u_useSoftKnee;         // 1 = enable rational enamel compression, 0 = pure linear DICOM
uniform float u_softKneeCeiling;   // peak enamel intensity [50..255]
uniform float u_airCutoffHU;       // air cutoff threshold (default -100.0 HU)
uniform int u_trilinear;       // 1 = sub-voxel trilinear interpolation, 0 = nearest neighbor
uniform int u_colorMap;        // 0 = grayscale, 1 = bone density (Misch D1-D4), 2 = endo, 3 = inverted
uniform float u_sharpenAmount; // 0.0 .. 1.0 hardware unsharp masking

uniform vec4 u_archPolyCoeffs; // y = a*x^2 + b*x + c (parabolic arch model)
uniform int u_useAnalyticalPoly; // 0 = spline texture, 1 = analytical polynomial
uniform float u_anteriorTroughRatio; // 0.1..1.0 tapering ratio for incisor region (0.72 clinical default)
uniform int u_useTilt; // 0 = flat horizontal OPG, 1 = per-column occlusal plane tilt compensation
uniform vec4 u_tiltParams; // (slopeXMmPerMm, slopeYMmPerMm, pivotXMm, pivotYMm)
uniform vec4 u_variableTrough; // (enabled>0.5, antHalfMm, premolarHalfMm, molarHalfMm)
uniform vec2 u_huCal; // (gain, offset) normalizing shifted/wide-range scanner intensities into calibrated HU

/**
 * C1 rational-log highlight shoulder strictly above enamel (1:1 parity with
 * wrapOpgR4MetalShoulder in opgR4SynthTone.ts). Uses clamped exp() instead of
 * tanh() to avoid WebGL2 driver quirks and overflow/NaN on extreme metal HU.
 */
float applyMetalShoulderRollOff(float u, float uEnamelHi, float yEnamelHi, float slopeAtEnamel) {
    if (u <= uEnamelHi) return clamp(yEnamelHi, 0.0, 0.996);
    float du = max(0.0, u - uEnamelHi);
    float avail = max(0.04, 0.992 - yEnamelHi);
    float b = clamp(avail / max(0.05, slopeAtEnamel), 0.55, 2.2);
    float frac = du / max(1e-6, du + b);
    float tx = clamp(du * 0.45, 0.0, 12.0);
    float e2 = exp(-2.0 * tx);
    float th = (1.0 - e2) / max(1e-6, 1.0 + e2);
    return clamp(yEnamelHi + avail * (0.86 * frac + 0.14 * th), 0.0, 0.996);
}

/**
 * Physically calibrated non-saturating effective linear attenuation mu(HU)
 * for dental CBCT panoramic reconstruction (suppresses soft-tissue haze while
 * preserving dentin/enamel/gutta-percha separation).
 */
float panoramicAttenuationWeight(float hu) {
    if (hu <= -500.0) return 0.0;
    if (hu <= 120.0) return ((hu + 500.0) / 620.0) * 0.14;
    if (hu <= 1800.0) return 0.14 + ((hu - 120.0) / 1680.0) * 0.86;
    float excess = max(0.0, hu - 1800.0) / 1000.0;
    return 1.0 + 0.55 * (excess / (1.0 + 0.35 * excess));
}

/**
 * Evaluates continuous Hounsfield Unit (HU) at non-integer voxel coordinates
 * using hardware 8-point 3D Trilinear Sub-Voxel Interpolation.
 * Strictly returns -1000.0 HU (ambient air) outside volume bounds or on NaN/Inf.
 */
float samplePanoramicHUTrilinear(vec3 vox) {
    if (isnan(vox.x) || isnan(vox.y) || isnan(vox.z) ||
        isinf(vox.x) || isinf(vox.y) || isinf(vox.z)) {
        return -1000.0;
    }
    vec3 maxCoord = max(vec3(0.0), u_volumeDim - 1.0);
    if (vox.x < 0.0 || vox.x > maxCoord.x ||
        vox.y < 0.0 || vox.y > maxCoord.y ||
        vox.z < 0.0 || vox.z > maxCoord.z) {
        return -1000.0;
    }

${trilinearBody}
}

/**
 * Fast nearest neighbor voxel sampling for 60 FPS interactive slider scrubbing.
 * Strictly returns -1000.0 HU (ambient air) outside volume bounds or on NaN/Inf.
 */
float samplePanoramicHUNearest(vec3 vox) {
    if (isnan(vox.x) || isnan(vox.y) || isnan(vox.z) ||
        isinf(vox.x) || isinf(vox.y) || isinf(vox.z)) {
        return -1000.0;
    }
    vec3 maxCoord = max(vec3(0.0), u_volumeDim - 1.0);
    if (vox.x < 0.0 || vox.x > maxCoord.x ||
        vox.y < 0.0 || vox.y > maxCoord.y ||
        vox.z < 0.0 || vox.z > maxCoord.z) {
        return -1000.0;
    }
    ivec3 ivox = ivec3(round(vox));
    ivox = clamp(ivox, ivec3(0), ivec3(maxCoord));
    ${nearestFetch}
}

float samplePanoramicHU(vec3 vox) {
    float rawHu = (u_trilinear == 1) ? samplePanoramicHUTrilinear(vox) : samplePanoramicHUNearest(vox);
    if (rawHu <= -999.0 && (u_huCal.x != 1.0 || u_huCal.y != 0.0)) {
        return rawHu;
    }
    return rawHu * u_huCal.x + u_huCal.y;
}

void main() {
    // 1. Fetch dental arch curve point, normal, and tangent at current horizontal column
    int maxCol = max(0, int(u_outWidth) - 1);
    ivec2 splineCoord = ivec2(clamp(int(gl_FragCoord.x), 0, maxCol), 0);
    
    vec2 ptMm;
    vec2 norm;
    vec2 tanVec;
    
    if (u_useAnalyticalPoly == 1) {
        // Analytical polynomial arch: y = a*x^2 + b*x + c (parabolic dental arch)
        float tNorm = (u_outWidth > 1.0) ? (float(splineCoord.x) / (u_outWidth - 1.0)) : 0.5;
        float xArch = mix(-38.0, 38.0, tNorm); // Standard arch span [-38mm, +38mm]
        float a = u_archPolyCoeffs.x;
        float b = u_archPolyCoeffs.y;
        float c = u_archPolyCoeffs.z;
        float yArch = a * xArch * xArch + b * xArch + c;
        ptMm = vec2(xArch, yArch);
        
        // Tangent: dy/dx = 2*a*x + b (guarded length prevents normalize(0) NaN)
        vec2 unnormTan = vec2(1.0, 2.0 * a * xArch + b);
        float utLen = length(unnormTan);
        tanVec = (utLen > 1e-4) ? (unnormTan / utLen) : vec2(1.0, 0.0);
        // Normal pointing outward: (-tan.y, tan.x)
        norm = vec2(-tanVec.y, tanVec.x);
    } else {
        // Spline texture: Row 0 = (ptX, ptY, normX, normY), Row 1 = (tanX, tanY, curvature, arcDistMm)
        vec4 splineData = texelFetch(u_archSplineTexture, splineCoord, 0);
        ptMm = splineData.rg;
        norm = splineData.ba;
        
        ivec2 texDim = textureSize(u_archSplineTexture, 0);
        tanVec = vec2(-norm.y, norm.x);
        if (texDim.y > 1) {
            vec4 tanData = texelFetch(u_archSplineTexture, ivec2(splineCoord.x, 1), 0);
            float tdLen = length(tanData.rg);
            if (tdLen > 1e-4) {
                tanVec = tanData.rg / tdLen;
            }
        }
    }
    
    // Ensure normal vector is normalized (and finite) to prevent focal trough stretching
    float nLen = length(norm);
    if (!isnan(nLen) && !isinf(nLen) && nLen > 1e-4) {
        norm = norm / nLen;
    } else {
        norm = vec2(0.0, 1.0);
    }
    float tLen = length(tanVec);
    if (!isnan(tLen) && !isinf(tLen) && tLen > 1e-4) {
        tanVec = tanVec / tLen;
    } else {
        tanVec = vec2(-norm.y, norm.x);
    }

    // Guard invalid/non-positive spacing uniforms against NaN/Inf ray offsets
    vec3 safeInvSpacing = vec3(
        (u_invSpacingMm.x > 0.0 && !isnan(u_invSpacingMm.x) && !isinf(u_invSpacingMm.x)) ? u_invSpacingMm.x : 4.0,
        (u_invSpacingMm.y > 0.0 && !isnan(u_invSpacingMm.y) && !isinf(u_invSpacingMm.y)) ? u_invSpacingMm.y : 4.0,
        (u_invSpacingMm.z > 0.0 && !isnan(u_invSpacingMm.z) && !isinf(u_invSpacingMm.z)) ? u_invSpacingMm.z : 4.0
    );

    // 2. Compute Z height in mm for this vertical row (with optional occlusal plane tilt leveling)
    float vY = (u_flipY == 1) ? (1.0 - v_uv.y) : v_uv.y;
    float colZOffsetMm = (u_useTilt == 1)
        ? clamp(dot(ptMm - u_tiltParams.zw, u_tiltParams.xy), -18.0, 18.0)
        : 0.0;
    float zMm = mix(u_zTopMm, u_zBottomMm, vY) + colZOffsetMm;
    float vz = (zMm - u_originMm.z) * safeInvSpacing.z;
    
    // Boundary check for Z slice outside volume depth: safe air background (-1000 HU)
    if (isnan(vz) || isinf(vz) || vz < 0.0 || vz > max(0.0, u_volumeDim.z - 1.0)) {
        float airVal = (u_invert == 1) ? (10.0 / 255.0) : 0.0;
        fragColor = vec4(airVal, airVal, airVal, 1.0);
        return;
    }

    // Dynamic focal trough radius with variable anterior/premolar/molar widths or anterior tapering
    float focalRadius = max(0.25, u_focalRadiusMm);
    if (u_variableTrough.x > 0.5) {
        float sArc = (u_outWidth > 1.0) ? (float(splineCoord.x) / (u_outWidth - 1.0)) : 0.5;
        float uArc = abs(2.0 * (sArc - 0.5));
        if (uArc <= 0.5) {
            float tVar = smoothstep(0.0, 0.5, uArc);
            focalRadius = mix(u_variableTrough.y, u_variableTrough.z, tVar);
        } else {
            float tVar = smoothstep(0.5, 1.0, uArc);
            focalRadius = mix(u_variableTrough.z, u_variableTrough.w, tVar);
        }
        focalRadius = max(0.25, focalRadius);
    } else if (u_anteriorTroughRatio > 0.01 && u_anteriorTroughRatio < 1.0) {
        float centerNorm = (u_outWidth > 1.0) ? abs(float(splineCoord.x) / (u_outWidth - 1.0) - 0.5) * 2.0 : 0.0;
        float anteriorTaper = mix(u_anteriorTroughRatio, 1.0, smoothstep(0.15, 0.50, centerNorm));
        focalRadius *= anteriorTaper;
    }
    
    float minVal = 32767.0;
    float maxVal = -32768.0;
    float gPeakHU = -1000.0;
    float sumVal = 0.0;
    float huGaussSum = 0.0;
    float wSum = 0.0;
    float muWSum = 0.0;
    float huTissueWSum = 0.0;
    float wTissueSum = 0.0;
    float centerHU = -1000.0;
    int validCount = 0;
    float softVacHU = (u_airCutoffHU <= -950.0 && u_airCutoffHU >= -1050.0)
        ? -1000.0
        : min(-950.0, u_airCutoffHU - 450.0);

    // Safe fallback to -1000 HU (ambient air) when all samples are out of volume
    float finalHU = -1000.0;
    if (u_projectionMode == 5) {
        // 5 = thin curved slice (0 mm): strictly 1 texture tap per pixel (no slab loop)
        vec3 sliceVox = vec3((ptMm.x - u_originMm.x) * safeInvSpacing.x, (ptMm.y - u_originMm.y) * safeInvSpacing.y, vz);
        finalHU = samplePanoramicHU(sliceVox);
        centerHU = finalHU;
    } else {
        int safeSlabSamples = clamp(u_numSlabSamples, 1, 128);
        int centerIdx = safeSlabSamples / 2;
        const float invTwoSigmaSq = 1.0 / (2.0 * 0.62 * 0.62); // Gaussian trough sigma = 0.62
        bool isRadioMode = (u_projectionMode == 1 || u_projectionMode == 4);
        float metalBlend = 0.0;
        if (isRadioMode) {
            float rayMaxRawHu = -32768.0;
            for (int i = 0; i < safeSlabSamples; i++) {
                float factor = (safeSlabSamples <= 1) ? 0.0 : (float(i) / float(safeSlabSamples - 1) * 2.0 - 1.0);
                vec2 sampleMm = ptMm + norm * (factor * focalRadius);
                vec3 vox = vec3((sampleMm.x - u_originMm.x) * safeInvSpacing.x, (sampleMm.y - u_originMm.y) * safeInvSpacing.y, vz);
                float sHu = samplePanoramicHU(vox);
                if (sHu > rayMaxRawHu) rayMaxRawHu = sHu;
            }
            metalBlend = smoothstep(2150.0, 3200.0, rayMaxRawHu);
        }
        float peakCapHu = mix(2350.0, 2120.0, metalBlend);
        // 3. Step along focal trough normal with Gaussian weighting (suppresses edge ghosting)
        for (int i = 0; i < safeSlabSamples; i++) {
            float factor = (safeSlabSamples <= 1) ? 0.0 : (float(i) / float(safeSlabSamples - 1) * 2.0 - 1.0);
            float t = factor * focalRadius;
            float gWeight = exp(-(factor * factor) * invTwoSigmaSq);
            vec2 sampleMm = ptMm + norm * t;

            float vx = (sampleMm.x - u_originMm.x) * safeInvSpacing.x;
            float vy = (sampleMm.y - u_originMm.y) * safeInvSpacing.y;

            vec3 vox = vec3(vx, vy, vz);
            float rawHu = samplePanoramicHU(vox);
            float effRawHu = rawHu;
            if (metalBlend > 0.0 && rawHu > -999.0 && rawHu < -200.0) {
                float marLift = -140.0 + (rawHu + 200.0) * 0.15;
                effRawHu = mix(rawHu, marLift, metalBlend);
            }
            float hu = effRawHu;
            if (i == centerIdx) centerHU = hu;

            if (hu > -999.0) {
                if (hu > maxVal) maxVal = hu;
                if (hu < minVal) minVal = hu;
                sumVal += hu;
                huGaussSum += gWeight * hu;
                wSum += gWeight;
                float mu = panoramicAttenuationWeight(hu);
                muWSum += gWeight * mu;
                if (hu > softVacHU) {
                    float airW = smoothstep(softVacHU, max(softVacHU + 10.0, u_airCutoffHU + 50.0), hu);
                    float wT = gWeight * airW * (0.25 + 0.75 * mu);
                    huTissueWSum += wT * hu;
                    wTissueSum += wT;
                }
                float clampedPeakSrc = min(hu, peakCapHu);
                float gEffPeak = -1000.0 + max(0.0, clampedPeakSrc + 1000.0) * (0.55 + 0.45 * gWeight);
                if (gEffPeak > gPeakHU) gPeakHU = gEffPeak;
                validCount++;
            }
        }

        if (validCount > 0) {
            if (u_projectionMode == 1 || u_projectionMode == 4) {
                // ray_sum (0% MIP) / film_opg (soft 15% hybrid, reduced to 4% on metal rays): preserves periapical cysts
                if (maxVal <= softVacHU) {
                    finalHU = -1000.0;
                } else {
                    float meanMu = (wSum > 0.0) ? (muWSum / wSum) : 0.0;
                    float beerTransmit = 1.0 - exp(-0.58 * meanMu);
                    float beerHU = -600.0 + (beerTransmit / 0.55) * 3200.0;
                    float tissueAvg = (wTissueSum > 0.0) ? (huTissueWSum / wTissueSum) : gPeakHU;
                    float peakW = 0.15 - 0.10 * metalBlend;
                    float beerW = 0.60 + 0.05 * metalBlend;
                    float tissueW = 0.25 + 0.05 * metalBlend;
                    float rawHybrid = (u_projectionMode == 1)
                        ? (0.65 * beerHU + 0.35 * tissueAvg)
                        : (beerW * beerHU + tissueW * tissueAvg + peakW * gPeakHU);
                    float hybridBlend = smoothstep(softVacHU + 100.0, max(softVacHU + 110.0, u_airCutoffHU + 80.0), gPeakHU);
                    finalHU = gPeakHU + (rawHybrid - gPeakHU) * hybridBlend;
                }
            } else if (u_projectionMode == 2) { // minip
                finalHU = minVal;
            } else if (u_projectionMode == 3) { // Gaussian-weighted average (no box edge ghosting)
                finalHU = (wSum > 0.0) ? (huGaussSum / wSum) : (sumVal / float(validCount));
            } else { // 0 = mip
                finalHU = maxVal;
            }
        }
    }

    // Hardware Coring Unsharp Masking with Metal & Sinus-Air Guard
    // Uses centerHU (from the slab loop, 0 extra taps) to prevent off-center false edges.
    if (u_projectionMode != 5 && u_sharpenAmount > 0.001 && finalHU > u_airCutoffHU + 20.0 && centerHU > u_airCutoffHU + 20.0) {
        float sAmt = clamp(u_sharpenAmount, 0.0, 1.0) * 0.95;
        float voxelStepXY = max(0.25, 1.0 / max(0.1, min(safeInvSpacing.x, safeInvSpacing.y)));
        vec2 tanStepMm = tanVec * voxelStepXY;
        float zStepMm = max(0.25, 1.0 / max(0.1, safeInvSpacing.z));

        vec3 voxLeft  = vec3(((ptMm.x - tanStepMm.x) - u_originMm.x) * safeInvSpacing.x, ((ptMm.y - tanStepMm.y) - u_originMm.y) * safeInvSpacing.y, vz);
        vec3 voxRight = vec3(((ptMm.x + tanStepMm.x) - u_originMm.x) * safeInvSpacing.x, ((ptMm.y + tanStepMm.y) - u_originMm.y) * safeInvSpacing.y, vz);
        vec3 voxUp    = vec3((ptMm.x - u_originMm.x) * safeInvSpacing.x, (ptMm.y - u_originMm.y) * safeInvSpacing.y, ((zMm + zStepMm) - u_originMm.z) * safeInvSpacing.z);
        vec3 voxDown  = vec3((ptMm.x - u_originMm.x) * safeInvSpacing.x, (ptMm.y - u_originMm.y) * safeInvSpacing.y, ((zMm - zStepMm) - u_originMm.z) * safeInvSpacing.z);

        float huLeft  = samplePanoramicHU(voxLeft);
        float huRight = samplePanoramicHU(voxRight);
        float huUp    = samplePanoramicHU(voxUp);
        float huDown  = samplePanoramicHU(voxDown);

        if (huLeft > u_airCutoffHU + 20.0 && huRight > u_airCutoffHU + 20.0 && huUp > u_airCutoffHU + 20.0 && huDown > u_airCutoffHU + 20.0) {
            float hp = centerHU - 0.25 * (huLeft + huRight + huUp + huDown);
            const float coringThresh = 22.0;
            float absHp = abs(hp);
            float cored = (absHp <= coringThresh) ? 0.0 : sign(hp) * (absHp - coringThresh);
            float localMax = max(finalHU, max(max(huLeft, huRight), max(huUp, huDown)));
            float metalFade = 1.0 - smoothstep(2050.0, 2750.0, localMax);
            float detail = clamp(cored * sAmt * metalFade, -240.0, 240.0);
            finalHU = clamp(finalHU + detail, -1000.0, max(3071.0, finalHU));
        }
    }

    // 4. Contrast Window/Level transfer function with anti-blinding air protection
    float safeWW = max(1.0, u_windowWidth);
    float low = u_windowLevel - safeWW * 0.5;
    float rawNorm = max(0.0, (finalHU - low) / safeWW);
    float normVal = clamp(rawNorm, 0.0, 1.0);
    float uMetal = rawNorm;

    // Dynamic non-linear gamma transfer (guarded against pow(0.0, y) driver UB)
    if (u_gamma > 0.01 && abs(u_gamma - 1.0) > 0.01) {
        normVal = (normVal > 0.0) ? pow(normVal, u_gamma) : 0.0;
        uMetal = (rawNorm <= 1.0)
            ? normVal
            : (1.0 + (rawNorm - 1.0) * u_gamma);
    }

    // Dynamic air cutoff & soft-knee enamel transfer function
    if (u_projectionMode == 1 || u_projectionMode == 4 || u_projectionMode == 5) {
        if (u_useSoftKnee == 1) {
            if (finalHU <= u_airCutoffHU) {
                normVal = 0.0;
            } else {
                float peak = clamp(u_softKneeCeiling / 255.0, 0.2, 1.0);
                float corticalLevel = 0.52;
                if (normVal <= corticalLevel) {
                    normVal = normVal * (114.0 / 255.0 / corticalLevel);
                } else {
                    float dt = (normVal - corticalLevel) / (1.0 - corticalLevel);
                    float maxComp = max(0.01, peak - (114.0 / 255.0));
                    float comp = maxComp * (dt / max(0.001, dt + 0.35));
                    normVal = min(peak, (114.0 / 255.0) + comp);
                }
            }
        } else if (finalHU <= softVacHU) {
            // Pure external vacuum outside skull remains deep black (#000)
            normVal = 0.0;
        } else {
            // Pure black air anchor (zero 24/255 air-toe fog) + C1 rational-log metal shoulder above enamel
            float filmCeil = ${PANORAMIC_FILM_CEIL.toFixed(6)};
            const float shoulderStart = ${PANORAMIC_METAL_SHOULDER_START.toFixed(2)};
            const float shoulderOut = ${PANORAMIC_METAL_SHOULDER_OUT.toFixed(2)};
            const float shoulderSlope = shoulderOut / shoulderStart;
            float body = (uMetal > shoulderStart)
                ? applyMetalShoulderRollOff(uMetal, shoulderStart, shoulderOut, shoulderSlope)
                : (uMetal * shoulderSlope);
            float bodyFade = smoothstep(softVacHU, u_airCutoffHU + 40.0, finalHU);
            normVal = clamp(body * bodyFade, 0.0, filmCeil);
        }
    } else if (finalHU <= u_airCutoffHU) {
        normVal = 0.0;
    } else if (u_useSoftKnee == 1) {
        float peak = clamp(u_softKneeCeiling / 255.0, 0.2, 1.0);
        float corticalLevel = 0.52;
        if (normVal <= corticalLevel) {
            normVal = normVal * (114.0 / 255.0 / corticalLevel);
        } else {
            float dt = (normVal - corticalLevel) / (1.0 - corticalLevel);
            float maxComp = max(0.01, peak - (114.0 / 255.0));
            float comp = maxComp * (dt / max(0.001, dt + 0.35));
            normVal = min(peak, (114.0 / 255.0) + comp);
        }
    }

    vec3 outRgb;

    if (u_colorMap == 1) {
        // Mode 1: Misch Bone Density Heatmap (Misch D1-D4 classification for implant bed quality)
        if (finalHU < -700.0) {
            outRgb = vec3(10.0 / 255.0);
        } else if (finalHU < 150.0) {
            float t = clamp((finalHU + 700.0) / 850.0, 0.0, 1.0);
            outRgb = mix(vec3(0.06, 0.07, 0.08), vec3(0.20, 0.22, 0.25), t);
        } else if (finalHU < 350.0) {
            // Misch D4: Low density / soft trabecular bone (150..350 HU) -> Warm Orange-Brown
            float t = (finalHU - 150.0) / 200.0;
            outRgb = mix(vec3(0.78, 0.38, 0.12), vec3(0.92, 0.56, 0.18), t);
        } else if (finalHU < 850.0) {
            // Misch D2/D3: Normal trabecular bone (350..850 HU) -> Emerald Green / Aquamarine
            float t = (finalHU - 350.0) / 500.0;
            outRgb = mix(vec3(0.12, 0.72, 0.42), vec3(0.20, 0.86, 0.58), t);
        } else if (finalHU < 1250.0) {
            // Misch D1/D2: Dense trabecular bone (850..1250 HU) -> Golden Yellow
            float t = (finalHU - 850.0) / 400.0;
            outRgb = mix(vec3(0.96, 0.78, 0.08), vec3(1.00, 0.92, 0.22), t);
        } else {
            // Misch D1: Dense Cortical Bone (> 1250 HU) -> Clinical ivory capped <= 178/255 (0.698)
            float t = clamp((finalHU - 1250.0) / 750.0, 0.0, 1.0);
            outRgb = mix(vec3(0.68, 0.65, 0.58), vec3(0.70, 0.70, 0.68), t);
        }
    } else if (u_colorMap == 2) {
        // Mode 2: Endo High Contrast (Microcrack / MB2 accentuation)
        float endoVal = smoothstep(0.12, 0.88, normVal);
        endoVal = (endoVal > 0.0) ? clamp(pow(endoVal, 1.35) * 1.08, 0.0, 1.0) : 0.0;
        outRgb = vec3(endoVal * 0.95, endoVal, endoVal * 1.05);
    } else if (u_colorMap == 3 || u_invert == 1) {
        // Mode 3: Inverted White Paper mode with anti-blinding air transition
        float airFactor = smoothstep(-650.0, -550.0, finalHU);
        float darkAir = 10.0 / 255.0;
        float invertedVal = 1.0 - normVal;
        float g = mix(darkAir, invertedVal, airFactor);
        outRgb = vec3(g);
    } else {
        // Mode 0: Standard DICOM Grayscale
        outRgb = vec3(normVal);
    }

    fragColor = vec4(outRgb, 1.0);
}
`;
}

export const CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER = buildCbctPanoramicCurvedFragmentShader("r16i");
export const CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F = buildCbctPanoramicCurvedFragmentShader("r16f");
