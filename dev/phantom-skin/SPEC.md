# BDOC PHANTOM · Chrome specification

## Integration

Extract the ZIP and open index.html directly. The offline review uses a simplified, cropped Natural Earth illustration derived from the QGIS world map. Coordinates and data are illustrative. The 12 sample chips demonstrate state changes. Only Weather and Zone 07 control map overlays. Playback changes sample time and wind. Chat sends nothing.

Load these after the legacy styles. Leave the demo layout and sample handlers out of production.

```html
<link rel="stylesheet" href="tokens.css">
<link rel="stylesheet" href="phantom.css">
<script src="pulse.js" defer></script>
```

D1 defines the palette and measurements. D2 and D3 share phantom.css. D4 exposes pulseBrackets(el) after script load. Pass a positioned container or wrap a static target in .bd-host. Call the returned function to remove corners. Reduced motion keeps them still.

Keep existing positioning and event ownership. Add .is-entering when revealing a panel and remove on animationend. Use a wrapper for transform-positioned hosts so entrance motion cannot displace them. Use .bd-panel for either drawer or chat and add .bd-drawer on the left. Check legacy inline styles, more specific selectors, and stacking contexts during integration. Nothing targets Cesium.

## D5 · Component decisions

| Hook | Rationale and contract |
| --- | --- |
| .tb | The 44px glass header preserves map space. A tabular .clock keeps UTC digits aligned. |
| #bdocBuildPill | A quiet framed label reserves bright ink for changing values. Add .optional to hide at compact widths. |
| #bdocThreatPill | Pair readable words with a dot. Set data-state to green, amber or red and update the visible status together. |
| .menu-bar | An underline marks hover without adding another block of color above the globe. |
| #basemapSelector | Use buttons with aria-pressed or .active. The top edge distinguishes map choice from vertical layer selection. |
| .bm-btn | A rail and faint tint identify the current preset. Keep its icon outside .name for narrow screens. |
| .ly | A fixed 26px row aligns .swatch, .name and .tier across long lists. Set --bd-swatch to a palette variable. Use .on, .active, aria-checked or aria-pressed. |
| .lg-title | The trailing rule separates groups without boxing every section. |
| #battle-ctx | Dense button rows minimize pointer travel. Separate .danger by a rule and use explicit action text. |
| #wxPlaybar | The square thumb stays visible over a hairline. Keep a native range input for keyboard control. |
| .alert-banner | The 2px rail and 8px-pitch hatch isolate the warning from its text. Use data-state="red" for critical alerts. |
| .float-box | The dotted .grip identifies the drag surface. Put details in .tool-body and toggle .is-expanded below 901px or .is-collapsed above. |
| .cmdk | A native dialog opened with showModal() provides focus containment. Pair each .result with a kbd hint. Only this modal casts a shadow. |
| .bd-panel | Opaque chat and layer surfaces preserve contrast over changing imagery. Supply accessible names for icon-only controls. |
| .bd-area and .bd-leader | A dashed outline and hatch preserve terrain detail. The elbow ends about 45px left and 24px below label center. Position the label accordingly. |
| .bd-ticker | One stationary timing scale is the sole ambient flourish. Hide .secondary at compact widths to preserve the main feed. |
| .bd-empty | State what is absent and keep empty content still. |
| .bd-skeleton | The dashed placeholder pulses opacity only. Give its parent aria-busy and keep real text outside the animated element. |
| .bd-error | A single red hairline anchors one honest line. Keep the full error available to assistive technology. |

## Contrast and performance

WCAG sRGB relative luminance, (lighter + 0.05) / (darker + 0.05), rounded to two decimals.

| Text | Panel | Canvas |
| --- | ---: | ---: |
| Primary | 14.96 | 16.55 |
| Secondary | 4.78 | 5.29 |
| Cyan | 9.67 | 10.70 |
| Red | 6.28 | 6.95 |
| Amber | 9.11 | 10.07 |
| Green | 6.88 | 7.61 |

Secondary fails on the white hover wash. Use primary on hover and retain opaque tier and pill backings. Over white imagery the glass approximates #424850. Primary and cyan still reach 7.90 and 5.11. Keep other text on opaque panels.

The two CSS files total 16,370 bytes uncompressed. Motion uses transform and opacity. The utility has no geometry reads. Demo dragging measures once on pointer down and writes transforms during movement.

## Approval pass

Static selector, token, budget and JavaScript syntax checks ran locally. A simulated DOM exercised state changes. Browser rendering and legacy integration remain unverified.

- At desktop width inspect the tracker, both panels and bottom strip. Drag the grip, switch presets and toggle Weather.
- Click the threat pill twice to review amber and red. Right-click the globe or choose Context.
- Choose Search or press Ctrl+K. Filter commands and press Enter. Escape dismisses the dialog.
- Play and scrub the sample timeline. Check keyboard focus and the 15:00 Z endpoint.
- At 900px and below check icon controls, collapsed tracker and one-line ticker. Use Analyst to reopen chat.
- Enable reduced motion. Confirm static corner marks, skeleton and panel entry.
