// Example coordinates and exaggerated heights for globe-scale viewing.
export function attachBatch2(viewer,C,type='cargo'){
  const entities=[];
  const add=options=>{
    const entity=viewer.entities.add(options);
    entities.push(entity);
    return entity;
  };
  const xyz=C.Cartesian3.fromDegrees;
  const ink=C.Color.fromCssColorString;
  function dot(name,position,tint){
    return add({name,position,point:{pixelSize:10,color:ink(tint),outlineWidth:2,outlineColor:C.Color.BLACK},
      label:{text:name,font:'bold 14px monospace',showBackground:true,pixelOffset:new C.Cartesian2(0,-22),fillColor:ink(tint)}});
  }
  function link(positions,tint){
    add({polyline:{positions,arcType:C.ArcType.NONE,width:7,
      material:new C.PolylineGlowMaterialProperty({color:ink(tint),glowPower:.24})}});
  }
  let marker,at;
  if(type==='cargo'){
    const path=new C.EllipsoidGeodesic(C.Cartographic.fromDegrees(-118.41,33.94),C.Cartographic.fromDegrees(-73.78,40.64));
    at=t=>{
      const p=path.interpolateUsingFraction(t);
      return C.Cartesian3.fromRadians(p.longitude,p.latitude,5000+470000*Math.sin(Math.PI*t));
    };
    link(Array.from({length:121},(_,i)=>at(i/120)),'#58e5fc');
    dot('LAX',at(0),'#ffffff');
    dot('JFK',at(1),'#ffffff');
    marker=dot('CARGO 01',at(.35),'#ffc866');
    marker.label.pixelOffset=new C.Cartesian2(0,24);
  }else if(type==='relay'){
    const top=xyz(-98,39,2350000);
    dot('WEATHER RELAY',top,'#ffffff');
    for(const [name,x,y,c] of [['POLLEN',-120,39,'#f7cd83'],['OZONE',-105,32,'#fa8798'],['HUMIDITY',-90,44,'#65f6dd'],['RAIN',-78,36,'#83bdff']]){
      const ground=xyz(x,y,5000);
      dot(name,ground,c);
      link([ground,top],c);
      add({position:ground,ellipse:{semiMajorAxis:215000,semiMinorAxis:215000,material:ink(c).withAlpha(.25)}});
    }
  }else throw new Error('Choose cargo or relay');
  viewer.scene.requestRender();
  return {
    seek(t){
      if(marker && Number.isFinite(t)) marker.position=at(Math.min(1,Math.max(0,t)));
      viewer.scene.requestRender();
    },
    show(value){entities.forEach(e=>e.show=value);viewer.scene.requestRender()},
    destroy(){entities.splice(0).forEach(e=>viewer.entities.remove(e));viewer.scene.requestRender()}
  };
}
