| iPhone App Store screenshot | Medium: 1179×2556 or 1206×2622; large: see below | `assets/images/screenshots/screenshot-iphone-1179x2556.png` (existing convention) | JPEG or PNG, no alpha | Required display coverage; prepare large and medium sets for conservative release readiness | Product page |neration

This is the authoritative artwork requirements and consumption reference for CoCreate Apps. Requirements below distinguish package inputs, store-listing inputs, platform guidance, and optional polish. Platform rules were checked on 2026-12-29; stores and operating systems can revise submission rules.

## Release checklist

Prepare the following artwork for a web, Android, iOS and Windows release. Counts are logical resources, not necessarily unique image compositions. Store acceptance requires submission validation; this checklist is not a certification guarantee.

| Asset | Dimensions (px) | Count | Release expectation |
| --- | --- | ---: | --- |
| Master | 1024×1024 minimum | 1 | Source |
| PWA standard | 192×192, 512×512 | 2 | Installability |
| PWA maskable | 512×512 | 1 | Recommended |
| Apple touch | 180×180 | 1 | Web compatibility |
| Favicon | 16, 32, 48 in ICO | 1 | Browser compatibility |
| Android adaptive foreground | 432×432 | 1 | Package |
| Android adaptive background | Opaque color | 0 files | Package |
| iOS AppIcon | 1024×1024 | 1 | Package |
| Windows | See 53-resource profile below | 53 | Proposed release profile; three base roles for current packaging |
| Google Play listing icon | 512×512 | 0–1 additional | Required; reuse compliant PWA icon |
| Google Play feature graphic | 1024×500 | 1 | Required |
| Store screenshots | See platform tables | Variable | Required |

## Master Artwork

- Square transparent PNG, minimum 1024×1024 pixels; larger sources are welcome. SVG is also a suitable resolution-independent source for a separate artwork preparation process.
- Keep the mark unmasked, without baked-in rounded corners or platform-specific backgrounds. Use sRGB for interoperable raster exports.
- 1024×1024 covers the current release icon sizes without enlarging the full source. Cropping may require extra source resolution. Legacy Windows tiles, splash screens and optional promotional graphics are separate compositions, not part of this minimum.
- Produce role-specific backgrounds, safe margins and contrast variants from the same identity. Screenshots must depict the actual application.

Apps consumes prepared artwork; it does not generate or transform images.

## PWA

The Web App Manifest is the canonical web artwork inventory. Chromium's installability audit expects 192×192 and 512×512 icons, although installation UI and criteria vary by browser. `purpose: "maskable"` supplies a separate icon whose important content fits the maskable safe area; it is not a replacement for the standard icon. For maskable artwork, extend the background to every edge and keep essential content inside a centered circle with radius 40% of the canvas width (204.8 px radius, 409.6 px diameter at 512×512). A manifest `screenshots` collection is optional presentation metadata and is not required for installation.

| Resource | Dimensions | Filename | Format | Requirement | Purpose |
| --- | --- | --- | --- | --- | --- |
| Standard manifest icon | 192×192 | `assets/images/icons/192x192.png` | PNG | Chromium installability baseline | General installed-app icon |
| Standard manifest icon | 512×512 | `assets/images/icons/512x512.png` | PNG | Chromium installability baseline and higher-resolution icon | General installed-app icon |
| Maskable manifest icon | 512×512 | `assets/images/icons/512x512-maskable.png` | PNG | Recommended for browsers that use maskable icons; required as a separate source only when that appearance is wanted | Full-bleed icon under platform masks; keep essential content within the maskable safe zone |
| Apple touch icon | 180×180 | `assets/images/icons/180x180.png` | PNG | Compatibility resource for iOS/iPadOS web-app Home Screen installation | HTML `<link rel="apple-touch-icon">`; separate from manifest icon selection |
| Favicon | Multi-resolution ICO (commonly 16, 32, 48 px) | `assets/images/icons/favicon.ico` | ICO | Browser-tab and legacy browser presentation, not PWA installability | HTML icon link |
| Phone screenshot | 1080×1920 | `assets/images/screenshots/screenshot-mobile-1.png` | PNG | Optional manifest/installation preview | `form_factor: "narrow"` |
| Desktop screenshot | 1920×1080 | `assets/images/screenshots/screenshot-desktop-1.png` | PNG | Optional manifest/installation preview | `form_factor: "wide"` |

The accepted App `manifest.webmanifest` declares the two standard icons, the maskable icon, and the phone/desktop screenshots above. The 180×180 touch icon and favicon are HTML-linked resources, not manifest entries. Browser screenshots are independent from the larger, store-specific screenshot sets below.

## Android

The current Android host sets `minSdk` 35, `targetSdk` 35, and `compileSdk` 35. Adaptive icons are therefore the package icon path; legacy pre-26 launcher and separate `roundIcon` resources are not needed for this target. Apps requires one transparent 432×432 PNG foreground and takes the opaque background color from the prepared web manifest. 432 px represents a 108 dp canvas at xxxhdpi. Android's foreground mark should stay in the centered 66×66 dp safe zone (264×264 px on this canvas); the outer 18 dp on each side is available for masking and motion. Do not bake a mask, shadow, or background into the foreground.

| Resource | Dimensions | Filename | Format | Requirement | Purpose |
| --- | --- | --- | --- | --- | --- |
| Adaptive foreground | 432×432 | `assets/images/icons/432x432-foreground.png` | Transparent PNG | Required by current Apps Android packaging | Foreground layer on a 108 dp adaptive icon canvas |
| Adaptive background | Color, not a raster | Web manifest `background_color` | Opaque `#RGB` or `#RRGGBB` | Required by current Apps Android packaging | Separate adaptive-icon background layer |
| Monochrome adaptive layer | 432×432 | No current canonical filename | Monochrome PNG or vector | Optional enhancement for themed icons on Android 13/API 33+; not consumed by current Apps packaging | User-themed launcher icon |
| Legacy density launcher icons | Density-specific raster set | None | PNG | Not required at minSdk 35 | Compatibility for Android versions below API 26 |
| Separate round icon | Density-specific raster/adaptive resource | None | PNG/XML | Not required by the current manifest or minSdk 35 host | Optional legacy launcher-specific appearance |
| Google Play listing icon | 512×512 | `assets/images/icons/512x512.png` | 32-bit PNG with alpha, max 1 MB | Required for Google Play listing publication; separate from package launcher input | Store listing icon |
| Google Play feature graphic | 1024×500 | `assets/images/store/1024x500-google-play-feature.png` | JPEG or 24-bit PNG without alpha | Required for Google Play listing publication | Promotional listing graphic |
| Google Play screenshots | At least two screenshots across different device types; each side 320–3840 px, subject to aspect limits | `assets/images/screenshots/*` | JPEG or 24-bit PNG without alpha | Required for ordinary Google Play listing publication; categories have additional rules | Show actual app experience |

Google Play recommends at least four 1080 px screenshots for eligibility in some recommendation surfaces; that is not the basic listing minimum. TV, Wear OS, Automotive, XR, parked categories, and tablet/device coverage can add or alter screenshot requirements. Confirm the target device types in Play Console. The PWA's 512 icon can be the Play icon only if it meets Play's alpha, size, and file-size requirements. The PWA 192 icon does not replace the 432 adaptive foreground.

The current generator stage only validates the required foreground and background color, copies the PNG unchanged to a temporary `drawable-xxxhdpi` resource, and creates adaptive-icon XML plus a color resource. It does not generate legacy density icons, round icons, monochrome artwork, Play listing artwork, or screenshots.

## iOS

The current Xcode project targets iOS 16 and both iPhone and iPad. Apps creates one universal `AppIcon.appiconset` with an exact 1024×1024 PNG and Xcode/system-generated smaller variants. Apple masks the square icon; do not pre-round its corners. Xcode can derive display variants from a single 1024 image, while current Apple guidance also supports layered Icon Composer artwork and dark/clear/tinted appearance variants. Those variants are optional for the current flat-PNG pipeline, but may improve appearance on newer systems. Apps does not split layers, infer them, or transform the image.

| Resource | Dimensions | Filename | Format | Requirement | Purpose |
| --- | --- | --- | --- | --- | --- |
| Universal AppIcon source | 1024×1024 | `assets/images/icons/1024x1024.png` | PNG | Required by current Apps App Store-capable asset catalog | App icon; Xcode/system scales it for supported iPhone and iPad contexts |
| Alternate appearance/layered icon | 1024×1024 canvas | No current canonical filename | Icon Composer/layered asset catalog or bitmap variants | Optional newer-system enhancement | Dark, clear, and tinted icon appearances |
| iPhone App Store screenshot | Accepted iPhone display size; current App resource is 1179×2556 | `assets/images/screenshots/screenshot-iphone-1179x2556.png` | JPEG or PNG, no alpha/transparency | At least one accepted iPhone screenshot is required for submission; Apple may use a higher required display resolution for the selected device set | App Store product page |
| iPad App Store screenshot | Accepted 13-inch iPad display size; current App resource is 2064×2752 | `assets/images/screenshots/screenshot-ipad-2064x2752.png` | JPEG or PNG, no alpha/transparency | Required when the application supports iPadOS, as this project does | App Store product page |

App Store Connect accepts 1–10 screenshots per device size, with landscape equivalents obtained by swapping dimensions. The current reference lists medium Dynamic Island and 13-inch iPad (when supported) as required, while its detailed table also requires large Face ID coverage when large Dynamic Island artwork is absent. Prepare both iPhone categories to avoid relying on that ambiguity:

| Display | Accepted portrait dimensions | Release choice |
| --- | --- | --- |
| iPhone Dynamic Island medium | 1179×2556, 1206×2622 | 1179×2556 |
| iPhone Dynamic Island large | 1260×2736, 1290×2796, 1320×2868 | 1320×2868 |
| iPhone Face ID large | 1284×2778, 1242×2688 | Alternative to large Dynamic Island |
| iPad 13-inch | 2064×2752, 2048×2732 | 2064×2752 |

Smaller categories can use scaled screenshots when the UI is consistent. Apple also announces conditional iPhone Duo screenshots from April 2027 for iOS 27.1 SDK or later (1398×2034 outer and 2007×2853 inner). Confirm the actual submission console when that condition applies. Flat PNG remains supported alongside Apple's layered format; this project currently consumes only the flat 1024 PNG. System masking supplies rounded corners, so do not add a rounded-corner matte. An opaque background is a prudent flat-icon composition choice, but Apps does not inspect alpha and this document does not state it as a universal Apple restriction.

## Windows

The current host is a WinUI 3 desktop MSIX targeting Windows 11 (`Windows.Desktop`, minimum/tested version 10.0.26100). Its package manifest references `Square44x44Logo`, `Square150x150Logo`, and `StoreLogo`. The Apps package consumer requires exact 44×44, 150×150, and 50×50 PNG files; those three base images are sufficient for the present package script to stage a package. This establishes package preparation behavior, not complete Store certification. Windows can scale a base resource when a qualifier is missing, with reduced sharpness. Microsoft's current icon construction guidance separately calls out scale variants and app-list target-size/light/dark variants for full native icon appearance. Omitting the unplated variants can cause a system backplate; that is a visual fallback, not evidence that install or submission is rejected.

### Current package resources

| Resource | Dimensions | Filename | Format | Requirement | Purpose |
| --- | --- | --- | --- | --- | --- |
| App-list logo | 44×44 base | `assets/images/icons/44x44.png` | PNG | Required by current package manifest and Apps package staging | Compact taskbar/app-list identity |
| Square tile/logo | 150×150 base | `assets/images/icons/150x150.png` | PNG | Required by current package manifest and Apps package staging; the 100% Medium tile is also called out by Microsoft as a current Store-publishing minimum | Start/package tile identity |
| Package StoreLogo | 50×50 base | `assets/images/icons/50x50.png` | PNG | Required by current Package.appxmanifest and Apps staging | MSIX package logo |
| StoreLogo scales | 63×63, 75×75, 100×100, 200×200 | `assets/images/icons/{size}x{size}.png` | PNG | Optional in Apps staging, but Microsoft's current icon-construction page labels package StoreLogo scale-100/125/150/200/400 assets required for Store publication; validate Partner Center/WACK for this exact WinUI 3 target | Higher-scale package logo variants |
| App-list scale variants | 44×44 base; scale-100/200/400 = 44/88/176 px; intermediate 55/66/110/132 px are nearest-match candidates | `Square44x44Logo.scale-{100,200,400}.png` (consumer currently does not stage these) | PNG | Microsoft visual guidance recommends at least 100%, 200%, and 400%; system can select/scale other sizes | Pixel-matched logo at display scale |
| Square150 scale variants | 150×150 base; scale-100/200/400 = 150/300/600 px; intermediate 188/225/375/450 px are nearest-match candidates | `Square150x150Logo.scale-{100,200,400}.png` (consumer currently does not stage these) | PNG | Microsoft visual guidance recommends at least 100%, 200%, and 400%; the 100% medium tile is identified as Store-publishing minimum | Pixel-matched tile at display scale |
| App-list target-size variants | 16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256 px; historical inventory also has 44 px | `AppList.targetsize-{size}.png` in current guidance; see historical names below | PNG | Microsoft icon guidance marks target-size variants required for app-list contexts. The guide says missing unplated theme variants fall back to a system plate. Not currently consumed by Apps; actual package certification enforcement is unverified | Exact-size taskbar, search, Start and app-list icons |
| Dark and light unplated variants | Same 14 current target sizes per appearance | `AppList.targetsize-{size}_altform-unplated.png` and `..._altform-lightunplated.png` | PNG | Microsoft icon guidance labels both appearance sets required for unplated appearance; omission may show a backplate. Not a proven package/install blocker | Contrast-aware app-list artwork |

Current Apps also stages four optional StoreLogo scales (125%, 150%, 200%, 400%) as 63, 75, 100, and 200 px. The 50 px source is scale-100. Store listing uploads are separate from package StoreLogo resources: Microsoft's ordinary MSIX listing guidance says uploaded Store logos are optional/recommended, while package icon construction marks package StoreLogo scale files required to publish. Keep those roles separate; do not infer one rule from the other. Microsoft's documentation and the actual Partner Center/WACK result are the authorities for submission.

### Proposed modern release profile — 53 resources

Generate the following named PNG resources. Braced values expand to individual filenames; sizes are square unless stated otherwise. Use transparent artwork and test contrast against light and dark backgrounds. This is a proposed quality/release profile, not a proven certification minimum.

| Filename pattern | Qualifiers / dimensions (px) | Count |
| --- | --- | ---: |
| `Square44x44Logo.targetsize-{size}.png` | 16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256 | 14 |
| `Square44x44Logo.targetsize-{size}_altform-unplated.png` | Same 14 sizes | 14 |
| `Square44x44Logo.targetsize-{size}_altform-lightunplated.png` | Same 14 sizes | 14 |
| `StoreLogo.scale-{100,125,150,200,400}.png` | 50, 63, 75, 100, 200 respectively | 5 |
| `Square44x44Logo.scale-{100,200,400}.png` | 44, 88, 176 respectively | 3 |
| `Square150x150Logo.scale-{100,200,400}.png` | 150, 300, 600 respectively | 3 |
| **Total** | | **53** |

Microsoft uses AppList as the example resource basename; the proposed names above use the existing package's Square44x44Logo role. Qualifier resolution and staging must be validated before adopting this naming contract. Current Apps does not stage the full profile. The three scale-100 roles correspond to the current base package images, not three additional artwork compositions. Keep native-only files out of the web manifest; a platform-specific directory is a possible future convention, not a current requirement.

### Recovered historical 80-entry Windows inventory (reference)

`YellowOracle/src-old/assets/icons/icons.json` contains 80 Windows declarations, 6 Android declarations, and 26 iOS declarations. Its 80 Windows rows are a historical inventory, not a tested list of current mandatory files. The file stores `src` and `sizes`, but no requirement classification or generator. It is not a second current configuration source. The table below preserves all 80 declarations by family; every family is PNG and was intended for its named Windows UI role.

| Resource family | Dimensions and filenames | Count | Classification and purpose |
| --- | --- | ---: | --- |
| `SmallTile.scale-{100,125,150,200,400}.png` | 71, 89, 107, 142, 284 square | 5 | Conditional/legacy: Windows 10 small Start tile; Windows 11 does not use tile assets |
| `Square150x150Logo.scale-{100,125,150,200,400}.png` | 150, 188, 225, 300, 600 square | 5 | Current package role; base/100% required by current host and Store guidance, high-scale variants recommended for sharper scaling |
| `Wide310x150Logo.scale-{100,125,150,200,400}.png` | 310×150, 388×188, 465×225, 620×300, 1240×600 | 5 | Conditional/legacy: Windows 10 wide tile; not used by current Windows 11 host |
| `LargeTile.scale-{100,125,150,200,400}.png` | 310, 388, 465, 620, 1240 square | 5 | Conditional/legacy: Windows 10 large tile; not used by current Windows 11 host |
| `Square44x44Logo.scale-{100,125,150,200,400}.png` | 44, 55, 66, 88, 176 square | 5 | Current package role; base required, 100/200/400 scale variants recommended for sharpness |
| `StoreLogo.scale-{100,125,150,200,400}.png` | 50, 63, 75, 100, 200 square | 5 | Current package role; Microsoft icon guide marks the full scale family required for Store publication; Apps stages all five when present |
| `SplashScreen.scale-{100,125,150,200,400}.png` | 620×300, 775×375, 930×450, 1240×600, 2480×1200 | 5 | Conditional package splash-screen role; current WinUI host has no splash artwork declaration and does not consume it |
| App-list target sizes, default | `Square44x44Logo.targetsize-{16,20,24,30,32,36,40,44,48,60,64,72,80,96,256}.png` | 15 | Historical exact-size app-list resources. Current Microsoft guidance lists 14 sizes and uses `AppList` names; the historical 44px entry/name is not in the current list |
| App-list target sizes, dark unplated | Same 15 target sizes, `Square44x44Logo.altform-unplated_targetsize-{size}.png` | 15 | Historical dark/unplated appearance. Current guidance names `AppList.targetsize-{size}_altform-unplated.png`; this can avoid a system backplate |
| App-list target sizes, light unplated | Same 15 target sizes, `Square44x44Logo.altform-lightunplated_targetsize-{size}.png` | 15 | Historical light/unplated appearance. Current guidance names `AppList.targetsize-{size}_altform-lightunplated.png`; this can avoid a system backplate |

The historical count is exactly 80: seven five-file scale families (35) plus three 15-file target-size/appearance families (45). A 63-entry subset was discussed, but no source file or recorded selection rule defines it. Do not reconstruct one by subtracting arbitrary families. The current icon guide lists 14 target sizes per each of three app-list appearances (42), whereas the historical inventory has 15 each (including 44 px) and older `Square44x44Logo` naming. Treat the 80 as preserved evidence and use current Microsoft guidance for new assets. No current Apps consumer requests all 80.

### Other Windows resources and Store listing

| Resource | Dimensions | Filename | Format | Requirement | Purpose |
| --- | --- | --- | --- | --- | --- |
| Current app package image | 44×44, 150×150, 50×50 | See current package table | PNG | Package preparation requires these three base roles; Microsoft guidance has additional appearance/scale expectations for best native presentation and Store publication | Desktop MSIX visuals |
| Windows Store listing screenshot | At least one for any supported device family; desktop 1366×768 or larger, max 50 MB | `assets/images/screenshots/screenshot-desktop-1.png` is the planned input | PNG | Required for an MSIX Store listing; up to 10 desktop screenshots and 8 for other families | Store product page |
| Store app tile listing image | 300×300 | No canonical file | PNG | Strongly recommended, not mandatory for ordinary app listing; package image is fallback | Store listing tile |
| Store logos / promotional images | e.g. 1:1 box art 1080×1080 or 2160×2160; games may use 2:3 poster art 720×1080 or 1440×2160 | No canonical file | PNG | Optional for ordinary app listing; conditional/required for some Xbox and game listing roles | Listing/editorial presentation |

Windows 11 does not use legacy tile assets, but current Microsoft icon guidance states 100% Medium tile art is a Store publication minimum. The current package provides Square150x150Logo at 100%. Windows Store listing screenshots are separately uploaded and are not package resources. Confirm certification with the Windows App Certification Kit and the actual Partner Center submission; source documentation is not a substitute for that check.

## Artwork declaration and discovery

The App's `manifest.webmanifest` declares `/assets/images/icons/192x192.png` and `/assets/images/icons/512x512.png` with `purpose: "any"`, `/assets/images/icons/512x512-maskable.png` with `purpose: "maskable"`, and optional 1080×1920 phone and 1920×1080 desktop screenshots. `src/index.html` separately links the 180×180 Apple touch icon; pages also link the favicon. Native-only resources do not need manifest entries.

Apps selects declarations by exact declared size, purpose, and type where a platform consumer needs an exact resource. Resolution is local to the prepared web root, rejects unsafe paths and symlinks, checks PNG signature and IHDR dimensions, and copies the chosen bytes unchanged. It does not scan directories, fetch remote artwork, resize, crop, pad, or decode pixels. Header validation does not verify the complete PNG stream, alpha, opacity, color profile, image content, or store acceptance.

| Consumer | Current selection precedence and mapping |
| --- | --- |
| Android | Exact native-only `/assets/images/icons/432x432-foreground.png`; adaptive background from the web manifest's opaque `background_color`. No fallback is generated. |
| Windows | Exact-size `purpose:any` PNG declaration in manifest → compatible legacy prepared `app.json.icon` → canonical `assets/images/icons/{size}x{size}.png`; required package bases are 44, 150, and 50. Optional StoreLogo scales are copied if available. |
| iOS | Exact 1024×1024 `purpose:any` PNG declaration → compatible legacy `app.json.icon` → canonical `assets/images/icons/1024x1024.png`. One universal AppIcon is copied unchanged. |
| Preparation compatibility | `selectWebArtwork()` supplies existing `app.json.icon` and `app.json.maskableIcon` compatibility fields from the largest valid web-manifest icon; native consumers use exact-size selection instead of treating those fields as a full inventory. |

## Architectural responsibility

The application creator owns and supplies the master artwork and any platform-specific compositions, store graphics, and screenshots. Asset generation, composition, resizing, padding, cropping, and export are a separate development responsibility; no permanent cross-platform image generator is part of Apps. Apps discovers and validates only the selected assets needed for a requested platform, creates resource metadata, and copies original files without changing their bytes. General application preparation does not require every declared or platform-specific artwork file to exist. A platform package or store-submission step fails only when a resource it actually requires is unavailable or incompatible.

## References

Requirements recorded 2026-12-29; Apple screenshot reference rechecked during this revision. Use the platform consoles and validators at submission because listings can change independently of package build behavior.

- [Chrome installability manifest requirements](https://developer.chrome.com/docs/lighthouse/pwa/installable-manifest/) and [Chrome PWA installation guidance](https://developer.chrome.com/docs/modern-web-guidance/guides/pwa/install-web-app/).
- [Android adaptive icon design](https://developer.android.com/develop/ui/compose/system/icon_design_adaptive) (108 dp canvas, 66 dp safe zone, API 33 monochrome theming).
- [Google Play preview asset specifications](https://support.google.com/googleplay/android-developer/answer/9866151).
- [Microsoft Windows app icon construction](https://learn.microsoft.com/en-us/windows/apps/design/iconography/app-icon-construction), [MSIX Store screenshots and images](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/screenshots-and-images), and [MSIX Store listing workflow](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/add-and-edit-store-listing-info).
- [Apple App Store screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications), [asset catalog app icon configuration](https://developer.apple.com/documentation/xcode/configuring-your-app-icon), and [Apple app icon design guidance](https://developer.apple.com/design/human-interface-guidelines/app-icons/).
- Historical resource inventory: `YellowOracle/src-old/assets/icons/icons.json` (80 Windows declarations, 6 Android, 26 iOS; dimensions and paths only; no requirement flags).
- Historical implementation: Apps commits `WIN01.5.1` (`b8a38e091b8ba1552160bf00a2896ed8cf1133d3`), `WIN08.2.4` (`374d29dce8b4f3ba82aa2088a0895a84ec2b3fa7`), `ART01.4.4` (`a91cefbbee691ec863da5ee809134b1534f8a4a8`), `IOS01.2.3` (`3c212fa1b0ecdc1ef4db85535970446f5ff132d4`), and `ART01.4.5` (`aa8afc3e946b5693e4aa3ac9c40168d585a41376`). These document the movement from generation to exact-size source consumption; historical code is not a current requirement authority.
