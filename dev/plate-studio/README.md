# Atlas • CesiumJS layer studio

Extract the entire archive. Run `py -m http.server 8000` on Windows or
`python3 -m http.server 8000` on macOS/Linux in the folder containing index.html.
Open http://localhost:8000 in a WebGL2 browser. Internet access is required
for CesiumJS 1.127 and the bundled low-resolution Natural Earth imagery.
No ion token is used.

Select a plate, choose Screen overlay or Globe rectangle and adjust opacity.
Click the panel title to collapse it. Globe placement hides the samples.
Changing visualization returns to preview mode. Recenter after changing plates
if the shape changes. The demo uses illustrative bounds around 110°W, 40°N.
The mesh and columns are synthetic. Network links are illustrative.

## Existing app

Copy overlays.js and images/ into your static app. From a module with access
to your initialized Viewer and Cesium namespace, use the following.

```js
import { attachOverlays } from './overlays.js';
const layers = attachOverlays(viewer, Cesium);
const url = './images/5c3ae99967d0d732d5ddba7225f14bbc.webp';
layers.screen(url, 0.5);
layers.screen(null); // hide screen artwork
const bounds = [-112, 39, -108, 41];
const sheet = layers.image(url, bounds, 0.7);
viewer.camera.flyTo({destination: Cesium.Rectangle.fromDegrees(...bounds)});
layers.station('Sample', -110, 40);
// Later use layers.remove(sheet) or layers.destroy() before viewer.destroy().
```

URLs resolve against the page. For a bundler, serve images from your public
directory or use its asset URL mechanism. See images.js for paths and pixel sizes.
Opacity is 0–1. Rectangle bounds are west, south, east, north in degrees.
For accurate geographic alignment use a north-up geographic raster with known
bounds. Perspective views and dashboard screenshots will stretch to fit.
The controls printed inside a screenshot remain static. See draw() in demo.js
for editable Cesium geometry examples.

## Batch 2 • plates 21–36

The new plates start at 21. The five uploads with GIF filenames were single-frame PNGs and are stored with their actual extension. Select Screen overlay to display any plate. Select Cargo playback and press Play route for a 20-second demonstration. Drag the slider to scrub. Weather relay shows synthetic atmospheric station links. Both use exaggerated altitudes and no live feeds.

```js
import {attachBatch2} from './batch2.js';
const flight = attachBatch2(viewer, Cesium, 'cargo');
flight.seek(0.6); // fraction of route
flight.destroy();
const weather = attachBatch2(viewer, Cesium, 'relay');
// weather.destroy() when finished
```

The module leaves camera control to your app. See center() in demo.js for framing.
