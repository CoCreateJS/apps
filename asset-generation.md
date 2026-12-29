# Asset generation

Scope: PWA, Android phone/tablet, iPhone/iPad and Windows desktop MSIX. This is an artwork readiness specification, not a guarantee of store approval. Package inputs, recommended appearance resources and store listing assets are distinct.

## Master and ownership

Supply one square transparent sRGB PNG, minimum **1024×1024**, or scalable SVG. Larger masters are welcome, not required. Preserve proportions and editable originals; avoid baked masks, rounded corners, shadows and platform backgrounds. Check optical legibility at 16px and contrast on light/dark surfaces; simplify small variants when needed. Legacy oversized artwork and promotional compositions may require additional source material.

Artwork preparation is external to Apps. Apps selects, validates and copies prepared files unchanged, generating only native resource metadata. Screenshots must show the actual application.

## Release inventory

Paths below are relative to the application web root. Icon filenames are under `assets/images/icons/` unless otherwise specified.

| Target | Package/web artwork | Listing artwork |
| --- | --- | --- |
| PWA | 192, 512 standard; 512 maskable; 180 touch; favicon | Optional mobile/desktop previews |
| Android | 432 adaptive foreground; opaque background color | 512 Play icon, 1024×500 feature graphic, screenshots |
| iOS | 1024 universal AppIcon | iPhone and iPad screenshots |
| Windows | Three current base roles; proposed 53-resource release profile | Desktop screenshots; recommended 300×300 tile |

## PWA

| Filename | Dimensions | Classification |
| --- | --- | --- |
| `192x192.png` | 192×192 | Chromium baseline, purpose any |
| `512x512.png` | 512×512 | Chromium baseline, purpose any |
| `512x512-maskable.png` | 512×512 | Recommended, purpose maskable |
| `180x180.png` | 180×180 | Apple touch compatibility |
| `favicon.ico` | 16/32/48 | Optional browser tab; SVG alternative |

Declare the first three in manifest.icons with sizes, type image/png and purpose. Link touch icon and favicon separately in HTML. Maskable artwork needs an opaque full-bleed background; keep essential content inside a centered circle of radius 40% (204.8px at 512px). Touch icon: opaque background, no pre-rounded corners.

Optional manifest previews: `assets/images/screenshots/screenshot-mobile-1.png` (1080×1920, narrow) and `screenshot-desktop-1.png` (1920×1080, wide). Icons alone do not establish installability.

Sources: [Chrome manifest](https://developer.chrome.com/docs/lighthouse/pwa/installable-manifest/), [maskable icons](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/How_to/Define_app_icons), [installation](https://web.dev/learn/pwa/installation).

## Android

| Asset | Dimensions / format | Classification |
| --- | --- | --- |
| `432x432-foreground.png` | 432×432 transparent PNG | Current package required |
| Manifest background_color | Opaque #RGB or #RRGGBB | Current package required |
| Monochrome layer | 432×432 proposed PNG/vector | Optional themed icon; not wired |
| `512x512.png` | 512×512 RGBA PNG, max 1 MB | Play listing required; reuse only if compliant |
| `assets/images/store/1024x500-google-play-feature.png` | 1024×500 RGB PNG/JPEG, no alpha | Play listing required |

Adaptive foreground: 108dp canvas at xxxhdpi, centered 66dp (264px) safe region; leave outer motion area transparent. Background is separate. Current minSdk/targetSdk/compileSdk 35; legacy pre-26 density and separate round icons are unnecessary. Play icon uses square composition without baked system rounding/shadow.

Screenshots: at least two for ordinary listing; prepare 2–8 phone screenshots, JPEG or 24-bit PNG without alpha, each side 320–3840px, max 8MB, longest side no more than twice shortest. Recommended 1080×1920 or reverse. For large-screen promotion, prepare four genuine tablet/Chromebook screenshots (1080–7680px, 16:9 or 9:16); confirm category-specific requirements. TV, Wear, Automotive, XR and foldables may require additional assets. Feature graphic needs its own composition and central focal point.

Sources: [adaptive icons](https://developer.android.com/develop/ui/compose/system/icon_design_adaptive), [Play preview assets](https://support.google.com/googleplay/android-developer/answer/9866151), [Play icon design](https://developer.android.com/distribute/google-play/resources/icon-design-specifications).

## iOS / iPadOS

Current iOS 16+ host supports iPhone and iPad. Supply `1024x1024.png` for the universal AppIcon catalog. Opaque RGB PNG is the conservative flat-icon convention, not a universal restriction on layered Apple formats. System applies rounding and derives smaller sizes. Dark/tinted/clear variants and Icon Composer are optional, not consumed by Apps.

Store screenshots: 1–10 per required display category, JPEG/PNG without alpha; landscape reversals accepted.

| Display | Portrait dimensions | Proposed capture |
| --- | --- | --- |
| iPhone medium Dynamic Island | 1179×2556, 1206×2622 | 1179×2556 |
| iPhone large Dynamic Island | 1260×2736, 1290×2796, 1320×2868 | 1320×2868 |
| iPhone large Face ID fallback | 1284×2778, 1242×2688 | Alternative large category |
| iPad 13-inch | 2064×2752, 2048×2732 | 2064×2752 |

Prepare large and medium iPhone coverage conservatively; medium alone is not established as sufficient. Smaller categories may use scaled screenshots when UI is consistent. Confirm required categories and accepted dimensions in App Store Connect; the recorded tables have not been independently revalidated in this merge. Existing screenshot conventions: `assets/images/screenshots/screenshot-iphone-1179x2556.png` and `screenshot-ipad-2064x2752.png`.

Sources: [Xcode AppIcon](https://developer.apple.com/documentation/xcode/configuring-your-app-icon), [Apple icon design](https://developer.apple.com/design/human-interface-guidelines/app-icons), [screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications).

## Windows desktop MSIX

Current WinUI 3 host targets Windows 11 (10.0.26100). Required canonical inputs: `44x44.png` → Square44x44Logo, `150x150.png` → Square150x150Logo, `50x50.png` → StoreLogo. Optional StoreLogo scales: `63x63.png`, `75x75.png`, `100x100.png`, `200x200.png`. These are current staging requirements, not certification guarantees.

### Proposed modern release profile — 53 resources

Expand each brace into individual native PNG filenames. All dimensions are square. Use transparent artwork, test small-size legibility and light/dark contrast.

| Native filename pattern | Dimensions (px), in qualifier order | Count |
| --- | --- | ---: |
| `Square44x44Logo.targetsize-{size}.png` | 16,20,24,30,32,36,40,48,60,64,72,80,96,256 | 14 |
| `Square44x44Logo.targetsize-{size}_altform-unplated.png` | Same 14 | 14 |
| `Square44x44Logo.targetsize-{size}_altform-lightunplated.png` | Same 14 | 14 |
| `StoreLogo.scale-{100,125,150,200,400}.png` | 50,63,75,100,200 | 5 |
| `Square44x44Logo.scale-{100,200,400}.png` | 44,88,176 | 3 |
| `Square150x150Logo.scale-{100,200,400}.png` | 150,300,600 | 3 |
| **Total** | | **53** |

Microsoft appearance guidance calls for the 42 target-size entries; missing unplated variants can cause system backplates. Its publishing guidance identifies all five StoreLogo scales and the 100% medium tile; 100/200/400 square-logo scales are recommended. Actual certification enforcement remains unverified.

Use the actual manifest basename rather than illustrative AppList/MedTile names; validate PRI qualifier resolution before adopting the proposed mapping. Do not count unqualified base aliases twice. Current Apps does not stage the full profile. A separate native directory is a proposal, not an approved path.

### Optional and conditional resources

Scale order: 100,125,150,200,400. Do not duplicate entries in the modern profile.

| Role / basename | Dimensions |
| --- | --- |
| Square44x44Logo | 44,55,66,88,176 |
| Square150x150Logo | 150,188,225,300,600 |
| Square71x71Logo (SmallTile) | 71,89,107,142,284 |
| Square310x310Logo (LargeTile) | 310,388,465,620,1240 |
| Wide310x150Logo | 310×150,388×188,465×225,620×300,1240×600 |
| StoreLogo | 50,63,75,100,200 |
| SplashScreen | 620×300,775×375,930×450,1240×600,2480×1200 |
| BadgeLogo | 24,30,36,48,96 |

Pattern: `{basename}.scale-{scale}.png`. Additional candidate light-theme variants use `_altform-colorful_theme-light` before .png; splash may also use `_altform-colorful_theme-dark`. These additional qualifiers and legacy role names come from the supplementary artwork draft and require manifest/schema validation before use. Additional 250/300% scales: 44 role 110/132; 150 role 375/450; 71 role 178/213; 310 role 775/930; StoreLogo 125/150; wide 775×375/930×450. Windows 11 does not use legacy Start tiles; current host does not declare splash or badge. Native window ICO is separate from MSIX PNGs.

### Store listing

At least one genuine desktop PNG screenshot, ≥1366×768, max 50MB; up to ten desktop screenshots, four recommended. A 300×300 listing tile is strongly recommended; package image may be fallback. Package StoreLogo is not the listing tile. Optional box art 1080×1080 or 2160×2160; game/Xbox poster art 720×1080 or 1440×2160 is outside ordinary desktop baseline. Confirm Partner Center and WACK.

Sources: [icon construction](https://learn.microsoft.com/en-us/windows/apps/design/iconography/app-icon-construction), [listing artwork](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/screenshots-and-images), [listing workflow](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/add-and-edit-store-listing-info).

## Asset handling

Keep native-only assets out of the web manifest. Reuse physical files only when size, role and composition are compatible.

| Consumer | Current discovery |
| --- | --- |
| Android | Canonical 432 foreground and opaque manifest background_color |
| Windows/iOS | Exact compatible manifest PNG → compatible legacy app.json.icon → canonical size filename |
| Web preparation | selectWebArtwork supplies largest valid standard/maskable compatibility fields |

Apps resolves local safe paths within the prepared web root, rejects symlinks, checks PNG signature/IHDR dimensions and copies bytes unchanged. No directory scan, remote fetch, pixel decoding or image transformation. Only assets needed by the selected target are required. See [scripts guide](scripts/README.md) for implementation details.

## Release validation

- Decode images; verify dimensions, alpha/background, color, safe zones, file size and small-size legibility.
- Verify manifest references and native resource mapping; install on supported browsers/devices.
- Run Android package/Play Console checks, Xcode archive/upload validation and Windows WACK/Partner Center checks.

These are artwork preparation and release checks, not new Apps runtime responsibilities. No actual certification results are recorded yet.

## Historical reference — 80 Windows declarations

Recovered from `YellowOracle/src-old/assets/icons/icons.json` (also six Android and 26 iOS declarations). Preserve historical names and dimensions; this is not a current generation requirement.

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

Total: 35 scale + 45 target-size = 80. The original 63-entry subset is unrecovered; adding ten Windows 10 AppList scale resources to 53 would duplicate three default scale roles. Do not target an arbitrary count.

- Historical implementation: Apps commits `WIN01.5.1` (`b8a38e091b8ba1552160bf00a2896ed8cf1133d3`), `WIN08.2.4` (`374d29dce8b4f3ba82aa2088a0895a84ec2b3fa7`), `ART01.4.4` (`a91cefbbee691ec863da5ee809134b1534f8a4a8`), `IOS01.2.3` (`3c212fa1b0ecdc1ef4db85535970446f5ff132d4`), and `ART01.4.5` (`aa8afc3e946b5693e4aa3ac9c40168d585a41376`). These document the movement from generation to exact-size source consumption; historical code is not a current requirement authority.

## Maintenance

Requirements recorded 2026-12-29; supplementary details merged without independent platform-source revalidation. Update requirements and source dates when policies change. Distinguish official guidance, proposed CoCreate profiles and observed certification.
