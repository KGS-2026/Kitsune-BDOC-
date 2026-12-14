import {attachBatch2} from './batch2.js';
import images from './images.js';
import {attachOverlays} from './overlays.js';
const C=window.Cesium, $=id=>document.getElementById(id);
const viewer=new C.Viewer('map',{
  baseLayer:false,baseLayerPicker:false,animation:false,timeline:false,
  geocoder:false,homeButton:false,sceneModePicker:false,fullscreenButton:false,
  navigationHelpButton:false,infoBox:false,selectionIndicator:false,requestRenderMode:true
});
const base=viewer.imageryLayers.addImageryProvider(await C.TileMapServiceImageryProvider.fromUrl(C.buildModuleUrl('Assets/Textures/NaturalEarthII/'),{
  maximumLevel:2,
  tilingScheme:new C.GeographicTilingScheme(),fileExtension:'jpg'
}));
base.brightness=.43;
base.saturation=.32;
const layers=attachOverlays(viewer,C);
const xyz=C.Cartesian3.fromDegrees, color=C.Color.fromCssColorString;
const file=$('file'), place=$('place'), mode=$('mode');
images.forEach(([url,w,h],i)=>file.add(new Option('Plate '+String(i+1).padStart(2,'0')+'   /   '+w+' × '+h,url)));
file.selectedIndex=20;
let surface, extent, samples=[], extra, timer;
const slider=$('progress');
function pause(){
  clearInterval(timer);
  timer=null;
  $('play').textContent='Play route';
}
slider.oninput=()=>{
  extra?.seek(slider.value/1000);
  $('dist').textContent=Math.round(slider.value/10)+'% · LAX → JFK';
};
$('play').onclick=()=>{
  if(timer) return pause();
  if(+slider.value===1000) slider.value=0;
  const start=performance.now()-slider.value*20;
  $('play').textContent='Pause route';
  timer=setInterval(()=>{
    slider.value=Math.min(1000,(performance.now()-start)/20);
    slider.oninput();
    if(+slider.value===1000) pause();
  },33);
};
function center(){
  if(surface) viewer.camera.flyTo({destination:extent,duration:.7});
  else if(mode.selectedIndex>=4) viewer.camera.setView({destination:xyz(-97,39,8600000)});
  else if([1,2].includes(mode.selectedIndex)){
    viewer.camera.lookAt(xyz(-110,40),new C.HeadingPitchRange(.38,-.68,1350000));
    viewer.camera.lookAtTransform(C.Matrix4.IDENTITY);
  } else viewer.camera.setView({destination:xyz(-92,38,14000000)});
}
function artwork(recenter=true){
  const [url,w,h]=images[file.selectedIndex], alpha=Number($('alpha').value)/100;
  $('thumb').src=url;
  $('value').textContent=Math.round(alpha*100)+'%';
  layers.screen(place.selectedIndex===1?url:null,alpha);
  if(surface) layers.remove(surface);
  surface=null;
  if(place.selectedIndex===2){
    const dx=Math.min(5,5*w/h),dy=dx*h/w*Math.cos(40*Math.PI/180);
    const bounds=[-110-dx,40-dy,-110+dx,40+dy];
    extent=C.Rectangle.fromDegrees(...bounds);
    surface=layers.image(url,bounds,alpha);
  }
  samples.forEach(e=>e.show=!surface);
  extra?.show(!surface);
  $('transport').hidden=mode.selectedIndex!==4 || !!surface;
  if(surface) pause();
  if(recenter) center();
}
function draw(){
  pause();
  extra?.destroy();
  extra=null;
  if(mode.selectedIndex>=4){
    extra=attachBatch2(viewer,C,mode.selectedIndex===4?'cargo':'relay');
    slider.oninput();
  }
  samples.forEach(layers.remove);
  samples=[];
  const add=opts=>samples.push(layers.add(opts));
  function line(positions,tint,width){
    add({polyline:{positions,width,arcType:C.ArcType.NONE,
      material:new C.PolylineGlowMaterialProperty({glowPower:.22,color:color(tint)})}});
  }
  if(mode.selectedIndex===0){
    const hub=xyz(-87.63,41.88);
    samples.push(layers.station('CHICAGO',-87.63,41.88));
    for(const [name,x,y] of [['SEATTLE',-122.33,47.6],['MIAMI',-80.2,25.76],['MEXICO CITY',-99.13,19.43],['BOSTON',-71.06,42.36],['LIMA',-77.04,-12.05]]){
      samples.push(layers.station(name,x,y,'#ffbe70'));
      const route=new C.EllipsoidGeodesic(C.Cartographic.fromCartesian(hub),C.Cartographic.fromDegrees(x,y));
      line(Array.from({length:81},(_,i)=>{
        const t=i/80,p=route.interpolateUsingFraction(t);
        return C.Cartesian3.fromRadians(p.longitude,p.latitude,route.surfaceDistance*.16*Math.sin(Math.PI*t));
      }),'#54ffe0',6);
    }
  }
  // Procedural values solely for demonstrating the visual styles.
  const field=(x,y)=>Math.exp(-.14*(x*x+y*y))*(.62+.22*Math.sin(3*x+y)+.15*Math.cos(4*y-x));
  if(mode.selectedIndex===1){
    for(let i=-40;i<=40;i++) for(const swap of [true,false]){
      line(Array.from({length:81},(_,j)=>{
        const [x,y]=swap?[i/10,j/10-4]:[j/10-4,i/10];
        return xyz(-110+x,40+.76*y,1000+field(x,y)*180000);
      }),swap?'#38efd8':'#a4ff77',2);
    }
  }
  if(mode.selectedIndex===2){
    for(let i=-12;i<=12;i++) for(let j=-11;j<=11;j++){
      const x=.31*(i+.5*(j&1)),y=.269*j,v=field(x,y);
      const ring=Array.from({length:6},(_,k)=>{
        const a=(k+.5)*Math.PI/3;
        return xyz(-110+x+.17*Math.cos(a),40+.76*(y+.17*Math.sin(a)));
      });
      add({polygon:{hierarchy:ring,height:0,extrudedHeight:150000*v,
        material:C.Color.fromHsl(.96+.19*v,.93,.36+.28*v)}});
    }
  }
  artwork();
}
mode.onchange=()=>{place.selectedIndex=0;draw()};
file.onchange=()=>artwork(false);
place.onchange=()=>artwork();
$('alpha').oninput=()=>artwork(false);
$('reset').onclick=center;
viewer.scene.postRender.addEventListener(()=>{
  $('height').textContent='CAMERA  '+Math.round(viewer.camera.positionCartographic.height/1000).toLocaleString()+' KM';
});
draw();
$('status').textContent='SAMPLE DATA  /  '+images.length+' PLATES';
