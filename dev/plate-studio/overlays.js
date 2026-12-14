// Pass the same Cesium namespace as your Viewer.
export function attachOverlays(viewer, C = window.Cesium) {
  const owned = new Set();
  const render = () => viewer.scene.requestRender();
  function add(options) {
    const entity = viewer.entities.add(options);
    owned.add(entity);
    render();
    return entity;
  }
  function remove(entity) {
    if (owned.delete(entity)) viewer.entities.remove(entity);
    render();
  }
  function image(url, bounds, opacity = 0.75) {
    const [w,s,e,n] = bounds;
    if (bounds.length !== 4 || !bounds.every(Number.isFinite) ||
        Math.abs(w)>180 || Math.abs(e)>180 || s < -90 || n > 90 || s>=n || w===e)
      throw new RangeError('Expected west, south, east, north in degrees');
    return add({rectangle:{
      coordinates:C.Rectangle.fromDegrees(w,s,e,n),
      material:new C.ImageMaterialProperty({
        image:url, transparent:true, color:C.Color.WHITE.withAlpha(opacity)
      })
    }});
  }
  // Screen-space artwork follows the viewer, independent of camera motion.
  const panel = document.createElement('img');
  panel.alt = 'Reference artwork';
  panel.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;z-index:2;display:none';
  const host = viewer.container;
  const oldPosition = host.style.position;
  const changed = getComputedStyle(host).position === 'static';
  if (changed) host.style.position = 'relative';
  host.append(panel);
  function screen(url, opacity = 0.75) {
    if (url) panel.src = url;
    panel.style.opacity = opacity;
    panel.style.display = url ? 'block' : 'none';
  }
  function station(name, lon, lat, color='#63ffe1') {
    const tint=C.Color.fromCssColorString(color);
    return add({name,position:C.Cartesian3.fromDegrees(lon,lat),
      point:{pixelSize:9,color:tint,outlineColor:C.Color.BLACK,outlineWidth:2,
        heightReference:C.HeightReference.CLAMP_TO_GROUND},
      label:{text:name,font:'bold 13px monospace',fillColor:tint,
        pixelOffset:new C.Cartesian2(0,-21),showBackground:true,
        heightReference:C.HeightReference.CLAMP_TO_GROUND}});
  }
  function destroy() {
    owned.forEach(remove);
    panel.remove();
    if(changed) host.style.position=oldPosition;
  }
  return {image,screen,station,add,remove,destroy};
}
