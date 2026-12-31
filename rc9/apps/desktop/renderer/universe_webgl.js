import { layoutUniverseLabels } from './universe_labels.js';
// GPU rendering for the existing Universe model. The Canvas universe remains
// the input, hit-testing and fallback surface; this module does not create a
// second graph or infer relationships from visual proximity.

const VERTEX = `#version 300 es
precision highp float;
in vec3 a_position;
in vec4 a_color;
in float a_size;
uniform vec3 u_target;
uniform vec3 u_camera;
uniform vec2 u_viewport;
uniform float u_pixel_ratio;
out vec4 v_color;
void main() {
  vec3 p = a_position - u_target;
  float cy = cos(u_camera.x), sy = sin(u_camera.x);
  float cp = cos(u_camera.y), sp = sin(u_camera.y);
  float rx = cy * p.x + sy * p.z;
  float rz = -sy * p.x + cy * p.z;
  float ry = cp * p.y - sp * rz;
  float depth = u_camera.z - (sp * p.y + cp * rz);
  if (depth < 60.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    v_color = vec4(0.0);
    return;
  }
  float projection = min(u_viewport.x, u_viewport.y) * 1.35;
  vec2 ndc = vec2(2.0 * rx * projection / (depth * u_viewport.x),
                  -0.12 + 2.0 * ry * projection / (depth * u_viewport.y));
  float z = clamp((depth - 40.0) / 2040.0 * 2.0 - 1.0, -0.99, 0.99);
  gl_Position = vec4(ndc * depth, z * depth, depth);
  gl_PointSize = a_size * u_pixel_ratio * clamp(1000.0 / depth, 0.55, 1.6);
  v_color = a_color;
}`;

const FRAGMENT = `#version 300 es
precision mediump float;
in vec4 v_color;
uniform int u_mode;
out vec4 output_color;
void main() {
  float alpha = v_color.a;
  if (u_mode != 0) {
    float radius = length(gl_PointCoord * 2.0 - 1.0);
    if (radius > 1.0) discard;
    if (u_mode == 1) alpha *= pow(max(0.0, 1.0 - radius), 1.25);
    else if (u_mode == 2) alpha *= 1.0 - smoothstep(0.52, 1.0, radius);
    else alpha *= pow(max(0.0, 1.0 - radius), 3.2);
  }
  vec3 color = u_mode == 2 ? mix(v_color.rgb, vec3(1.0),
    (1.0 - smoothstep(0.0, 0.5, length(gl_PointCoord * 2.0 - 1.0))) * 0.68) : v_color.rgb;
  output_color = vec4(color, alpha);
}`;

const EDGE_COLORS = Object.freeze({
  supports:[.43,.98,.76], contradicts:[1,.46,.57],
  supersedes:[1,.72,.32], related:[.58,.68,.98],
  depends_on:[.42,.80,1]
});
const BASE_COLORS = Object.freeze({confirmed:[.741,.706,.937],draft:[.949,.651,.427]});
const POINT_STRIDE = 8;
const MAX_PIXEL_RATIO = 2;

function colorOf(entity) {
  if(entity.kind==='group'||entity.level) {
    const values=String(entity.color||'120,216,214').split(',').map(Number);
    return values.length===3&&values.every(Number.isFinite)?values.map(v=>v/255):[.43,.82,.82];
  }
  return entity.status==='confirmed'?BASE_COLORS.confirmed:BASE_COLORS.draft;
}
function push(out,position,color,alpha,size) {
  out.push(position[0],position[1],position[2],color[0],color[1],color[2],alpha,size);
}
function mix(a,b,t) {return a.map((v,i)=>v+(b[i]-v)*t);}
function bezier(a,c,b,t) {return mix(mix(a,c,t),mix(c,b,t),t);}
function curveControl(a,b) {
  const dx=b[0]-a[0],dz=b[2]-a[2],length=Math.hypot(dx,dz)||1;
  return [(a[0]+b[0])/2-dz/length*Math.min(28,length*.12),
    (a[1]+b[1])/2+Math.min(35,Math.hypot(dx,b[1]-a[1],dz)*.1),
    (a[2]+b[2])/2+dx/length*Math.min(28,length*.12)];
}
function orbitGuides(galaxies,out) {
  for(const galaxy of galaxies.slice(0,5)) {
    const rgb=String(galaxy.color||'120,216,214').split(',').map(v=>Number(v)/255);
    if(rgb.length!==3||!rgb.every(Number.isFinite))continue;
    const center=galaxy.position,radius=Math.min(235,155+Math.sqrt(galaxy.count)*12);
    for(let plane=0;plane<3;plane++)for(let segment=0;segment<64;segment++) {
      // Sparse arcs are layout guides, not graph relationships.
      if((segment+plane*7)%11===0)continue;
      const xyz=t=>{
        const c=Math.cos(t)*radius,s=Math.sin(t)*radius;
        if(plane===0)return [center[0]+c,center[1]+s*.52,center[2]];
        if(plane===1)return [center[0]+c*.88,center[1],center[2]+s*.88];
        return [center[0],center[1]+c*.6,center[2]+s*.9];
      };
      const a=xyz(segment/64*Math.PI*2),b=xyz((segment+1)/64*Math.PI*2);
      push(out,a,rgb,.14,1);push(out,b,rgb,.14,1);
    }
  }
}

// Pure scene preparation is also the evidence boundary: every fiber comes
// from Universe.visibleLinks(), which only contains persisted Snapshot links.
export function buildWebGLScene(universe, now=performance.now()) {
  const visible=universe.visibleEntities(),pointById=new Map(visible.map(n=>[n.id,n]));
  const neighbors=universe.neighborhood(),links=universe.visibleLinks();
  const maxLinks=universe.quality==='low'?80:180;
  const relevant=links.filter(link=>pointById.has(link.from_id)&&pointById.has(link.to_id)&&
    (links.length<=maxLinks||universe.versionChainIds||universe.selected===link.from_id||universe.selected===link.to_id));
  // Bound GPU work without changing the stored graph. Neighbors of the selected
  // record come first, and the label reports how many stored links are drawn.
  const adjacent=link=>universe.selected===link.from_id||universe.selected===link.to_id;
  const shown=relevant.sort((a,b)=>Number(adjacent(b))-Number(adjacent(a))).slice(0,maxLinks);
  const halos=[],cores=[],fibers=[],nebula=[],pulses=[],guides=[];
  if(universe.quality!=='low') {
    orbitGuides(universe.galaxies||[],guides);
    for(const galaxy of (universe.galaxies||[]).slice(0,24)) {
      const rgb=String(galaxy.color||'120,216,214').split(',').map(v=>Number(v)/255);
      if(rgb.length===3&&rgb.every(Number.isFinite))push(nebula,galaxy.position,rgb,.17,150);
    }
    for(const [index,domain] of (universe.domains||[]).slice(0,160).entries()) {
      if(domain.count<=1)continue;
      const rgb=colorOf(domain);
      push(nebula,domain.position,rgb,.085,88);
      // Decorative volume particles are never selectable graph records or links.
      const count=Math.min(11,3+Math.ceil(Math.sqrt(domain.count)));
      for(let i=0;i<count;i++) {
        const phase=(index*31+i*2.399963229728653),radius=12+Math.sqrt(i+1)*7;
        push(nebula,[domain.position[0]+Math.cos(phase)*radius,
          domain.position[1]+Math.sin(phase*.7)*radius*.45,
          domain.position[2]+Math.sin(phase)*radius],rgb,.045,34+(i%3)*8);
      }
    }
  }
  const dense=visible.length>28;
  for(const entity of visible) {
    const isGroup=entity.kind==='group',selected=universe.selected===entity.id,
      inNeighborhood=!neighbors.size||neighbors.has(entity.id)||isGroup&&entity.ids.some(id=>neighbors.has(id)),
      id=isGroup?entity.ids?.find(x=>universe.births.has(x)):entity.id,
      growth=id?universe.growth(id,now):1,rgb=colorOf(entity),opacity=(inNeighborhood?1:.19)*Math.max(.15,growth);
    push(halos,entity.position,rgb,opacity*(selected?.48:isGroup?.26:dense?.16:.3),
      (selected?92:isGroup?80:76)*(dense&&!selected?.46:1)*growth);
    push(cores,entity.position,rgb,opacity*(selected?1:.87),
      (selected?24:isGroup?28:entity.recordKind==='decision'?21:18)*(dense&&!selected?.5:1)*growth);
    if(selected||isGroup)push(halos,entity.position,[.87,1,.98],opacity*.12,(selected?110:94)*(dense&&!selected?.65:1)*growth);
  }
  shown.forEach((link,index)=>{
    const from=pointById.get(link.from_id),to=pointById.get(link.to_id),
      rgb=EDGE_COLORS[link.relation];
    if(!rgb)return;
    const progress=universe.linkProgress(link,now);
    if(progress<=0)return;
    const selected=universe.selected===link.from_id||universe.selected===link.to_id,
      alpha=(selected?1:neighbors.size?.19:.68)*Math.max(.15,progress),
      a=from.position,b=to.position,c=curveControl(a,b),segments=10,
      count=Math.max(1,Math.ceil(segments*progress));
    for(let step=0;step<count;step++) {
      const t0=step/segments,t1=Math.min(progress,(step+1)/segments);
      if(t1<=t0)break;
      // Relation type is visually encoded without changing graph topology.
      if(link.relation==='contradicts'&&step%3===1)continue;
      if(link.relation==='related'&&step%2===1)continue;
      if(link.relation==='depends_on'&&step%4===3)continue;
      const p=bezier(a,c,b,t0),q=bezier(a,c,b,t1);
      push(fibers,p,rgb,alpha,1);push(fibers,q,rgb,alpha,1);
    }
    if(link.relation!=='related'&&progress>.13) {
      const end=bezier(a,c,b,progress),back=bezier(a,c,b,Math.max(0,progress-.075)),
        tangent=end.map((v,i)=>v-back[i]),magnitude=Math.hypot(...tangent)||1,
        direction=tangent.map(v=>v/magnitude),side=[-direction[2],0,direction[0]],
        left=end.map((v,i)=>v-direction[i]*13+side[i]*5),
        right=end.map((v,i)=>v-direction[i]*13-side[i]*5);
      push(fibers,end,rgb,alpha,1);push(fibers,left,rgb,alpha,1);
      push(fibers,end,rgb,alpha,1);push(fibers,right,rgb,alpha,1);
    }
    if(universe.motion&&universe.quality!=='low'&&progress>=.98) {
      const phase=((now/2100+index*.23)%1+.92)%1;
      push(pulses,bezier(a,c,b,phase),rgb,selected?.35:.19,11);
    }
  });
  return {halos:new Float32Array(halos),cores:new Float32Array(cores),
    fibers:new Float32Array(fibers),guides:new Float32Array(guides),nebula:new Float32Array(nebula),
    pulses:new Float32Array(pulses),visible,shownLinks:shown,
    omittedLinks:links.length-shown.length};
}

function makeShader(gl,type,source) {
  const shader=gl.createShader(type);
  gl.shaderSource(shader,source);gl.compileShader(shader);
  if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) {
    const message=gl.getShaderInfoLog(shader)||'shader compilation failed';
    gl.deleteShader(shader);throw new Error(message);
  }
  return shader;
}
function makeResources(gl) {
  const vertex=makeShader(gl,gl.VERTEX_SHADER,VERTEX),fragment=makeShader(gl,gl.FRAGMENT_SHADER,FRAGMENT),program=gl.createProgram();
  gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);
  gl.deleteShader(vertex);gl.deleteShader(fragment);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) {
    const message=gl.getProgramInfoLog(program)||'program linking failed';
    gl.deleteProgram(program);throw new Error(message);
  }
  const buffer=gl.createBuffer(),attributes={
    position:gl.getAttribLocation(program,'a_position'),
    color:gl.getAttribLocation(program,'a_color'),
    size:gl.getAttribLocation(program,'a_size')
  },uniforms={
    target:gl.getUniformLocation(program,'u_target'),camera:gl.getUniformLocation(program,'u_camera'),
    viewport:gl.getUniformLocation(program,'u_viewport'),ratio:gl.getUniformLocation(program,'u_pixel_ratio'),
    mode:gl.getUniformLocation(program,'u_mode')
  };
  return {program,buffer,attributes,uniforms};
}
function setSurface(canvas) {
  Object.assign(canvas.style,{position:'absolute',inset:'0',width:'100%',height:'100%',pointerEvents:'none'});
}
function labelText(ctx,text,x,y,color='#c6e6e3',size=11) {
  if(!Number.isFinite(x)||!Number.isFinite(y))return;
  ctx.font=`600 ${size}px system-ui`;
  ctx.textAlign='center';
  ctx.shadowColor=color;ctx.shadowBlur=4;ctx.fillStyle=color;
  ctx.fillText(String(text),x,y);
  ctx.shadowBlur=0;
}

/**
 * Attach WebGL2 to the existing Universe without changing its data contract.
 * Unsupported/lost GPU contexts fail back to the original Canvas renderer.
 * `mode` is the requested mode; `active` reflects the actual renderer.
 */
export function attachWebGLUniverse(universe,gpuCanvas=null) {
  const input=universe.canvas,parent=input.parentElement;
  if(!parent)throw new Error('UNIVERSE_PARENT_MISSING');
  const ownsGpu=!gpuCanvas,gpu=gpuCanvas||document.createElement('canvas'),labels=document.createElement('canvas');
  if(ownsGpu)gpu.id='universe-gpu';
  gpu.setAttribute('data-universe-renderer','webgl2');
  labels.setAttribute('aria-hidden','true');
  labels.setAttribute('data-universe-labels','true');
  setSurface(gpu);setSurface(labels);
  parent.insertBefore(gpu,input);parent.insertBefore(labels,input.nextSibling);
  const labelContext=labels.getContext('2d',{alpha:true});
  const originalDraw=universe.draw.bind(universe),oldOpacity=input.style.opacity,
    originalFocus=universe.focus,originalExpand=universe.expandGroup,
    originalReset=universe.reset,originalZoom=universe.zoom;
  let gl=null,resources=null,mode='auto',active=false,disposed=false,reason=null,
    frameCount=0,flight=null,lastAmbient=0,sceneCounts={nodes:0,storedLinks:0,drawnLinks:0,vertices:0};
  const stopFlight=()=>{flight=null;};
  function fly(action,args) {
    const start={target:[...universe.target],distance:universe.distance},result=action.apply(universe,args);
    if(!result||!active||!universe.motion||universe.quality==='low')return result;
    flight={start,end:{target:[...universe.target],distance:universe.distance},began:performance.now(),duration:620};
    universe.target=start.target;universe.distance=start.distance;universe.invalidate();return result;
  }
  universe.focus=function(...args){return fly(originalFocus,args);};
  universe.expandGroup=function(...args){return fly(originalExpand,args);};
  universe.reset=function(...args){stopFlight();return originalReset.apply(universe,args);};
  universe.zoom=function(...args){stopFlight();return originalZoom.apply(universe,args);};
  for(const event of ['pointerdown','wheel','keydown'])input.addEventListener(event,stopFlight,true);
  const drawBatch=(data,kind)=>{
    if(!data.length)return;
    const {program,buffer,attributes,uniforms}=resources;
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,data,gl.DYNAMIC_DRAW);
    const stride=POINT_STRIDE*4;
    for(const [index,size,offset] of [[attributes.position,3,0],[attributes.color,4,12],[attributes.size,1,28]]) {
      if(index<0)continue;
      gl.enableVertexAttribArray(index);gl.vertexAttribPointer(index,size,gl.FLOAT,false,stride,offset);
    }
    gl.uniform1i(uniforms.mode,kind);
    gl.drawArrays(kind===0?gl.LINES:gl.POINTS,0,data.length/POINT_STRIDE);
  };
  const drawLabels=scene=>{
    const W=universe.width,H=universe.height;
    const ratio=Math.min(MAX_PIXEL_RATIO,window.devicePixelRatio||1),w=Math.max(1,Math.floor(W*ratio)),h=Math.max(1,Math.floor(H*ratio));
    if(labels.width!==w||labels.height!==h){labels.width=w;labels.height=h;}
    labelContext.setTransform(ratio,0,0,ratio,0,0);labelContext.clearRect(0,0,W,H);
    const dense=scene.visible.length>28,captions=[];
    const {records,total,projects}=universe.visibleCounts(scene.visible);
    for(const galaxy of universe.galaxies||[]) {
      const count=projects.get(galaxy.name);
      if(!count)continue;
      const p=universe.project(galaxy.position);
      if(p.depth>60)captions.push({id:'project:'+galaxy.id,text:`${galaxy.name} · ${count}`,
        x:p.x,y:p.y-35,priority:100,fontSize:12,fontWeight:600,color:`rgb(${galaxy.color})`});
    }
    for(const entity of scene.visible) {
      if(dense&&entity.kind!=='group'&&entity.id!==universe.selected&&entity.id!==universe.hovered&&!universe.query)continue;
      const p=universe.project(entity.position);
      if(p.depth<=60)continue;
      const selected=entity.id===universe.selected,hovered=entity.id===universe.hovered;
      const title=entity.kind==='group'?`${entity.label||entity.labelZh||entity.id} · ${entity.count}`:entity.title||entity.id;
      captions.push({id:entity.id,text:title,x:p.x,y:p.y+(entity.kind==='group'?24:21),
        priority:selected?300:hovered?250:entity.kind==='group'?150:50,
        fontSize:selected||hovered?12:10,fontWeight:600,color:selected?'#ffffff':'#b5d4dd'});
    }
    universe.labelPlacements=layoutUniverseLabels(captions,{width:W,height:H,
      reserved:[{x:0,y:H-70,width:W,height:70}],measure:(text,style)=>{
        labelContext.font=`600 ${style.fontSize}px system-ui`;return labelContext.measureText(text).width;
      }});
    for(const caption of universe.labelPlacements)
      labelText(labelContext,caption.text,caption.drawX,caption.drawY,caption.color,caption.fontSize);
    const zh=String(document.documentElement.lang).startsWith('zh');
    labelContext.textAlign='left';labelContext.font='10px system-ui';labelContext.fillStyle='#8caebc';
    labelContext.fillText(zh?`${records} / ${total} 筆 · ${scene.shownLinks.length} / ${universe.links.length} 已存關係 · 示意布局`:
      `${records} / ${total} records · ${scene.shownLinks.length} / ${universe.links.length} stored links · illustrative layout`,15,H-48);
  };
  const gpuDraw=now=>{
    if(!active||!gl||!resources){originalDraw(now);return;}
    if(!universe.width||!universe.height||parent.hidden)return;
    if(flight){
      const progress=universe.motion?Math.min(1,Math.max(0,(now-flight.began)/flight.duration)):1,
        eased=progress*progress*(3-2*progress);
      universe.target=mix(flight.start.target,flight.end.target,eased);
      universe.distance=flight.start.distance+(flight.end.distance-flight.start.distance)*eased;
      if(progress>=1)flight=null;
    }
    try {
      const ratio=Math.min(universe.quality==='low'?1:MAX_PIXEL_RATIO,window.devicePixelRatio||1),
        width=Math.max(1,Math.floor(universe.width*ratio)),height=Math.max(1,Math.floor(universe.height*ratio));
      if(gpu.width!==width||gpu.height!==height){gpu.width=width;gpu.height=height;}
      gl.viewport(0,0,width,height);
      gl.clearColor(.008,.025,.052,1);gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE);
      gl.useProgram(resources.program);
      gl.uniform3fv(resources.uniforms.target,universe.target);
      gl.uniform3f(resources.uniforms.camera,universe.yaw,universe.pitch,universe.distance);
      gl.uniform2f(resources.uniforms.viewport,universe.width,universe.height);
      gl.uniform1f(resources.uniforms.ratio,ratio);
      const scene=buildWebGLScene(universe,now);
      drawBatch(scene.nebula,3);drawBatch(scene.guides,0);drawBatch(scene.fibers,0);
      drawBatch(scene.halos,1);drawBatch(scene.pulses,1);
      // Bright cores remain distinct in dense clusters instead of adding into
      // opaque white blobs. Decorative halos can still blend as light.
      gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);drawBatch(scene.cores,2);
      drawLabels(scene);
      frameCount++;
      sceneCounts={nodes:scene.visible.length,storedLinks:universe.links.length,
        drawnLinks:scene.shownLinks.length,
        vertices:(scene.nebula.length+scene.guides.length+scene.fibers.length+scene.halos.length+scene.pulses.length+scene.cores.length)/POINT_STRIDE};
      if(flight)universe.invalidate();
    } catch(error) {
      reason='WEBGL_RENDER_FAILED';setActive(false);
      originalDraw(now);
    }
  };
  function setActive(value) {
    active=!!value&&!!gl&&!!resources;
    if(!active)stopFlight();
    input.style.opacity=active?'0':oldOpacity;
    gpu.style.display=active?'block':'none';labels.style.display=active?'block':'none';
    gpu.dispatchEvent(new Event('cosmos-renderer-changed'));
    universe.invalidate();
  }
  function initialize() {
    if(!gl)return false;
    try{resources=makeResources(gl);reason=null;return true;}
    catch{resources=null;reason='WEBGL_PROGRAM_UNAVAILABLE';return false;}
  }
  try{gl=gpu.getContext('webgl2',{alpha:false,antialias:true,depth:false,preserveDrawingBuffer:false,powerPreference:'high-performance'});}
  catch{gl=null;}
  if(!gl)reason='WEBGL2_UNAVAILABLE';else initialize();
  const onLost=event=>{event.preventDefault();resources=null;reason='WEBGL_CONTEXT_LOST';setActive(false);};
  const onRestored=()=>{if(!disposed&&initialize()&&mode!=='canvas')setActive(true);};
  gpu.addEventListener('webglcontextlost',onLost,false);
  gpu.addEventListener('webglcontextrestored',onRestored,false);
  universe.draw=gpuDraw;
  function setMode(next) {
    if(!['auto','webgl','canvas'].includes(next))return false;
    mode=next;setActive(next!=='canvas'&&!!resources);
    return active||next==='canvas';
  }
  setMode('auto');
  // Bounded animation only while visible; low resource/reduced motion is static.
  const heartbeat=setInterval(()=>{
    if(active&&universe.nodes.length&&universe.motion&&universe.quality!=='low'&&
       !document.hidden&&!parent.hidden){const now=performance.now();if(now-lastAmbient>=(universe.nodes.length>500?100:50)){lastAmbient=now;universe.invalidate();}}
  },50);
  return {
    get active(){return active;},get mode(){return mode;},
    setMode,
    stats(){return {active,mode,reason,backend:active?'webgl2':'canvas2d',frames:frameCount,flight_active:!!flight,
      ...sceneCounts};},
    dispose(){if(disposed)return;disposed=true;clearInterval(heartbeat);
      gpu.removeEventListener('webglcontextlost',onLost);
      gpu.removeEventListener('webglcontextrestored',onRestored);
      for(const event of ['pointerdown','wheel','keydown'])input.removeEventListener(event,stopFlight,true);
      universe.focus=originalFocus;universe.expandGroup=originalExpand;
      universe.reset=originalReset;universe.zoom=originalZoom;
      universe.draw=originalDraw;setActive(false);
      if(ownsGpu)gpu.remove();labels.remove();
      if(resources&&gl){gl.deleteBuffer(resources.buffer);gl.deleteProgram(resources.program);}
      resources=null;
    }
  };
}
