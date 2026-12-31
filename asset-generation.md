# Asset generation

Scope: PWA, Android phone/tablet, iPhone/iPad and Windows desktop MSIX. This is an artwork readiness specification, not a guarantee of store approval. Package inputs, recommended appearance resources and store listing assets are distinct.

## Master artwork and ownership

Artwork belongs to the consuming application. Supply a square (1:1), transparent, visually centered and balanced sRGB PNG, at least **1024×1024**, or a scalable SVG. Do not add intentional internal padding. Preserve proportions and editable originals; avoid baked masks, rounded corners, shadows and platform backgrounds. Check optical legibility at 16px and contrast on light and dark surfaces. Simplify small variants when needed.

The generator assumes this contract. It does not inspect alpha bounds, trim padding, optically center, optimize small artwork or apply artwork-specific scaling to compensate for the source. It does not fetch a master or create placeholders. Keep the master in the application, outside the web directory when it should not ship with the app.

The Apps demo web directory is `demo/`. Its configuration expects the consuming app to provide `demo/master.png`; that master is intentionally not stored in this package. The demo artwork configuration writes generated resources under `demo/assets/images/icons/`.

Artwork generation is separate from application preparation and native packaging. Generation makes PNG files from the supplied master. Preparation and native tooling later select and copy available resources without resizing or transforming them. Screenshots must show the actual application.

## Artwork configuration

`CoCreate.icons.js` is the default artwork configuration filename. The CLI looks in the invoking application directory. Keep it beside the selected application's `CoCreate.config.js`, so both resolve against the same application root.

```javascript
export default {
    source: "./artwork/master.png",
    output: "./src/assets/images/icons",
    icons: [
        {
            src: "192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any"
        },
        {
            src: "512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any"
        },
        {
            src: "512x512-maskable.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
            background: "#ffffff"
        },
        {
            src: "432x432-foreground.png",
            sizes: "432x432",
            type: "image/png",
            safeArea: "264px"
        }
    ]
};
```

`source` and `output` resolve relative to the configuration file. Every `icons[].src` is a destination relative to `output`; resolved destinations must stay inside it. Supported resource properties are `src`, `sizes`, `type`, `purpose`, `background`, and `safeArea`. Each declaration requires a relative `src`, one positive `WIDTHxHEIGHT` size (up to 16384 per side), and `type: "image/png"`. The output format is PNG. `purpose` accepts `any`, `maskable`, or `monochrome`, including space-separated combinations; omitted purpose defaults to `any`. Purpose is declaration metadata: `monochrome` does not recolor the image. `background` is a Canvas-supported CSS color. `safeArea` is a positive diameter in pixels or a percentage of the destination's shortest side.

The loader accepts JavaScript modules with a default export, a named object export called `config`, or a CommonJS `module.exports` object. An explicit JSON configuration remains supported. JSON compatibility is useful for existing applications and does not change the default filename convention.

The complete 70-resource demo inventory is in [`demo/CoCreate.icons.js`](demo/CoCreate.icons.js). Its paths resolve to `demo/master.png` and `demo/assets/images/icons/` from the package root. The demo has a colocated [`CoCreate.config.js`](demo/CoCreate.config.js), with `webDir: "./"` relative to that app root.

## Generate artwork

A consuming app can expose the installed Apps CLI through its npm scripts:

```json
{
    "scripts": {
        "apps": "cocreate-apps"
    }
}
```

Run generation from the app directory:

```bash
npm run apps -- generate icons
```

The CLI discovers `CoCreate.icons.js` there. Select another JavaScript configuration explicitly with:

```bash
npm run apps -- generate icons ./CoCreate.icons.js
```

Explicit JSON configuration remains available:

```bash
npm run apps -- generate icons --config ./icons.json
```

The CLI also accepts `--config <path>`. In this repository, the demo example can be generated with `node bin/cocreate-apps.mjs generate icons ./demo/CoCreate.icons.js` from the package root. The standalone generator remains available as `node scripts/generate-assets.mjs ./demo/CoCreate.icons.js`; it accepts an optional configuration path.

The source master must already exist. Every resource renders directly from that master; the generator does not edit it or use a previously generated resource as input. It does not produce ICO files, app screenshots, promotional graphics, alternate masters or platform-specific redesigns.

## Generator prerequisites

Generation requires Node.js 22 or later, Chromium or Chrome, and the CoCreate Canvas browser bundle. Apps does not automatically install Chromium or Canvas. The generator checks `CHROMIUM_PATH`, then `CHROME_PATH`; without an override it searches for `chromium`, `chromium-browser`, `google-chrome`, and `google-chrome-stable`. Chromium Headless Shell is supported when its executable is supplied through `CHROMIUM_PATH` or `CHROME_PATH`.

`COCREATE_CANVAS_PATH` selects the Canvas browser bundle. In a CoCreateJS checkout, the default is the adjacent `../../canvas/dist/CoCreate-canvas.min.js`. An independently installed Apps package might not have that adjacent Canvas checkout, so set `COCREATE_CANVAS_PATH` to an installed Canvas bundle when needed.

On Linux, Chromium's normal sandbox is retained whenever available. If the generator runs as root, or unprivileged user namespaces are restricted and no usable root-owned setuid sandbox helper exists, the generator rejects execution unless `COCREATE_CHROMIUM_NO_SANDBOX=1` is set. Only authorize this fallback when required:

```bash
COCREATE_CHROMIUM_NO_SANDBOX=1 npm run apps -- generate icons
```

Disabling Chromium's sandbox reduces browser process isolation. The generator prints a warning when it uses the authorized fallback; it does not change host security settings or retry a failed browser launch unsandboxed.

## Composition behavior

For ordinary resources, the complete master is proportionally contained and centered on the entire destination surface. This also applies to rectangular destinations: the image keeps its aspect ratio and fits within both destination dimensions. With no `background`, transparent source pixels remain transparent. When declared, `background` fills the complete output surface beneath the master; transparent and partially transparent source pixels composite over it. Composition is independent for each resource.

A maskable purpose without an explicit `safeArea` uses a centered safe circle with a diameter of 80% of the destination's shortest side. An explicit safe area takes precedence. It cannot exceed the shortest side, or 80% of that side for maskable resources. The full square master is contained inside that circle, so its side is `diameter / sqrt(2)`:

```javascript
const size = diameter / Math.sqrt(2);
```

This is fitting, not clipping or cropping: no circle is drawn and no artwork is cut off by the generator. A `safeArea: "264px"` declaration on a 432×432 Android foreground fits the master square inside the centered 264px safe circle. The foreground remains transparent unless it declares a background. The master artwork contract and this generated foreground fitting are separate concerns; safe-area fitting does not repair padding or composition in the master.

An invalid CSS background is rejected before output for that resource. Resources are generated sequentially; if a later resource fails, earlier output files remain. Successful writes replace existing regular files. The configured output root may itself be a symbolic link; its resolved location defines the destination boundary. Before writing each resource, the generator checks existing and newly created destination directory components and rejects nested symlinks that resolve outside that boundary. These checks do not isolate generation from concurrent filesystem mutations between validation and use. Cleanup attempts to close Chromium and the local server and remove the temporary browser profile, including after failure.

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

When a linked manifest already exists, preparation can add the first three from the declared artwork inventory while preserving existing icon declarations. The manifest should identify each resource with its sizes, `image/png` type, and purpose. Link the 180px Apple touch icon and favicon separately in HTML. Maskable artwork needs an opaque full-bleed background; keep essential content inside a centered circle of radius 40% (204.8px at 512px). Touch icon: opaque background, no pre-rounded corners.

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

Adaptive foreground: 108dp canvas at xxxhdpi, centered 66dp (264px) safe region; leave outer motion area transparent. The generator fits the complete square master inside that safe circle; it does not clip it. Background is separate and comes from valid manifest `background_color`, then a valid maskable artwork background. Current minSdk/targetSdk/compileSdk 35; legacy pre-26 density and separate round icons are unnecessary. Play icon uses square composition without baked system rounding/shadow.

Screenshots: at least two for ordinary listing; prepare 2–8 phone screenshots, JPEG or 24-bit PNG without alpha, each side 320–3840px, max 8MB, longest side no more than twice shortest. Recommended 1080×1920 or reverse. For large-screen promotion, prepare four genuine tablet/Chromebook screenshots (1080–7680px, 16:9 or 9:16); confirm category-specific requirements. TV, Wear, Automotive, XR and foldables may require additional assets. Feature graphic needs its own composition and central focal point.

Sources: [adaptive icons](https://developer.android.com/develop/ui/compose/system/icon_design_adaptive), [Play preview assets](https://support.google.com/googleplay/android-developer/answer/9866151), [Play icon design](https://developer.android.com/distribute/google-play/resources/icon-design-specifications).

## iOS / iPadOS

Current iOS 16+ host supports iPhone and iPad. Supply `1024x1024.png` for the universal AppIcon catalog. Native selection checks compatible manifest artwork, then `apps.icon`, then the shared artwork inventory and canonical path. Opaque RGB PNG is the conservative flat-icon convention, not a universal restriction on layered Apple formats. System applies rounding and derives smaller sizes. Dark/tinted/clear variants and Icon Composer are optional, not consumed by Apps.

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

Current WinUI 3 host targets Windows 11 (10.0.26100). Required canonical inputs: `44x44.png` → Square44x44Logo, `150x150.png` → Square150x150Logo, `50x50.png` → StoreLogo. Optional StoreLogo scales: `63x63.png`, `75x75.png`, `100x100.png`, `200x200.png`. Windows consumes these seven exact-size resources; it does not package all 53 Windows-specific declarations in the demo inventory. These are current staging requirements, not certification guarantees.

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

Microsoft appearance guidance calls for the 42 target-size entries; missing unplated variants can cause system backplates. Its publishing guidance identifies all five StoreLogo scales and the 100% medium tile; 100/200/400 square-logo scales are recommended. The demo generates the 53 entries listed here, but current native preparation consumes only the 100% Square44x44Logo and Square150x150Logo resources plus the five StoreLogo scales (three required and four optional). Actual certification enforcement remains unverified.

Use the actual manifest basename rather than illustrative AppList/MedTile names; validate PRI qualifier resolution before adopting the proposed mapping. Do not count unqualified base aliases twice. Current Apps does not stage the full 53-resource profile at native destinations. A separate native directory is a proposal, not an approved path.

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

## Application preparation and web manifest

Preparation consumes the artwork inventory; it does not run the generator. Run it after the app's resources have been generated or otherwise supplied:

```bash
npm run apps -- prepare
```

The selected `CoCreate.icons.js` is found beside the selected application `CoCreate.config.js`. The prepared `app.json.artwork.icons` array records the declarations plus each prepared resource path. This is internal preparation metadata; apps do not need another artwork configuration property.

For the repository demo, run `node bin/cocreate-apps.mjs prepare --config ./demo/CoCreate.config.js` from the package root. The demo config makes `demo/` its app root, so its colocated artwork config is discovered automatically.

**Artwork inside `webDir`:** ordinary web preparation already copies the resource. Its prepared inventory points directly at that file, so no duplicate `_cocreate/artwork/` copy is made.

**Artwork outside `webDir`:** preparation copies each present declared resource under `_cocreate/artwork/` and records a relative path. The prepared tree is self-contained for native preparation and remote iOS transfer. Once the prepared tree exists, native artwork preparation does not need the original master or generated-artwork directory.

Preparation does not require Chromium or Canvas and does not generate, resize, or transform artwork. It records declarations even when their resource files are missing, but missing files are not copied or added to the prepared web manifest. Resource validation and selection happen when a platform consumes the prepared inventory.

If the app already links a web manifest in its HTML entry, preparation augments a copy in the prepared web tree. It does not modify the app's original manifest and does not create a manifest or add HTML links. Existing explicit manifest icons are preserved; an equivalent local resource URL is not added again. Appropriate canonical standard and maskable resources, and eligible explicitly monochrome resources, can be appended. Windows/store artwork and native-only resources are excluded. Screenshots, shortcuts and unrelated manifest metadata remain unchanged.

Automatic standard-icon classification is filename based: `192x192.png` and `512x512.png` are standard candidates, and `512x512-maskable.png` is the canonical maskable candidate. Compatible custom-named declarations explicitly marked maskable-only or monochrome-only can also be included when they are not Windows/store or safe-area resources. An arbitrary custom-named `purpose: "any"` resource is not automatically classified as a standard web icon. Manifest icons are separate from HTML favicon and Apple touch icon declarations; add those HTML links yourself when needed.

Preparation derives `app.json.icon` and `app.json.maskableIcon` from the largest valid local square standard and maskable manifest icons. This metadata does not add browser links. A manifest need not contain any icon declarations for preparation to succeed.

## Native artwork consumption

Native tools consume the prepared tree only. They validate local PNG signatures and declared dimensions, then copy selected PNG bytes unchanged. They do not run the generator or resize artwork.

### Android

The adaptive foreground selection prefers a prepared `432x432-foreground.png` declaration with a `safeArea`; it falls back to the canonical `assets/images/icons/432x432-foreground.png`. The expected declaration uses a 264px safe circle. The complete square master is fitted inside it and the outer foreground area remains transparent unless a background was composed during generation.

Android background color precedence is the prepared web manifest's valid opaque `background_color`, then a valid background from a maskable artwork declaration. If neither exists, preparation fails. The selected foreground PNG is copied to `drawable-xxxhdpi/ic_launcher_foreground.png`; Apps writes the adaptive icon XML and native color resource alongside it. Native preparation does not compose another background into the foreground PNG.

### iOS

iOS selects a compatible 1024×1024 PNG from web manifest icons first, then `apps.icon`, then the prepared artwork inventory's canonical `1024x1024.png`, and finally the canonical web path. It copies the selected bytes to `AppIcon.appiconset/AppIcon.png` and writes the universal AppIcon catalog metadata.

Remote iOS preparation transfers the prepared web tree and an allowlisted packaged utility/template set. It verifies app identity and prepared-asset digests on the build host. The original artwork directory and master do not need to be transferred.

### Windows

Windows selects each exact-size compatible manifest PNG first, then `apps.icon`, then the matching Windows-specific inventory declaration, and finally the canonical size path. Required inputs are 44×44 Square44x44Logo, 150×150 Square150x150Logo, and 50×50 StoreLogo. Optional StoreLogo scales are 63×63, 75×75, 100×100, and 200×200. Native destinations are `Square44x44Logo.png`, `Square150x150Logo.png`, and `StoreLogo.png`, plus the optional `StoreLogo.scale-125/150/200/400.png` names.

The current demo configuration declares 53 Windows-specific artwork resources, but native preparation consumes at most seven resources: the three required base roles and four optional StoreLogo scales. It does not package all 53 generated variants at their native destinations. Missing optional scales are ignored; missing required resources produce a diagnostic.
