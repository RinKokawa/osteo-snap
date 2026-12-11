/* Bone assembly workbench. World space is in metres, anterior is +Z. */
(() => {
  'use strict';
  const T = window.THREE;
  const UP = new T.Vector3(0, 1, 0);
  const UNIT = new T.Quaternion();
  const clamp = T.MathUtils.clamp;
  const V = (x, y, z) => new T.Vector3(x, y, z);

  function unpack(data, ArrayType) {
    if (typeof data !== 'string') return new ArrayType(data);
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    return new ArrayType(bytes.buffer);
  }

  function lights(scene) {
    const sky = new T.HemisphereLight(0xfffae9, 0x9ba49a, 1.52);
    const key = new T.DirectionalLight(0xfff6e9, 2.25);
    key.position.set(-3, 4.5, 4);
    const fill = new T.DirectionalLight(0xe0efeb, 0.52);
    fill.position.set(3, 1.0, 1.5);
    const rim = new T.DirectionalLight(0xfffae9, 1.02);
    rim.position.set(0.8, 2.5, -3.5);
    scene.add(sky, key, fill, rim);
  }

  function addSurfaceShading(geometry) {
    const pos = geometry.attributes.position, normal = geometry.attributes.normal;
    const idx = geometry.index.array;
    const curvature = new Float32Array(pos.count), area = new Float32Array(pos.count);
    const p = pos.array, n = normal.array;
    // Darken concave creases slightly. This is independent of view and preserves fine bony relief.
    function sample(a, b) {
      const i = a * 3, j = b * 3, dx = p[j] - p[i], dy = p[j + 1] - p[i + 1], dz = p[j + 2] - p[i + 2];
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (len < 1e-8) return;
      curvature[a] += dx * n[i] + dy * n[i + 1] + dz * n[i + 2];
      curvature[b] -= dx * n[j] + dy * n[j + 1] + dz * n[j + 2];
      area[a] += len; area[b] += len;
    }
    for (let i = 0; i < idx.length; i += 3) {
      sample(idx[i], idx[i + 1]); sample(idx[i + 1], idx[i + 2]); sample(idx[i + 2], idx[i]);
    }
    const colors = new Float32Array(p.length);
    for (let i = 0; i < pos.count; i++) {
      const cavity = clamp(curvature[i] / (area[i] || 1) * 2.8, 0, 0.35);
      const c = 1 - cavity;
      colors[3 * i] = c; colors[3 * i + 1] = 1 - cavity * 1.05; colors[3 * i + 2] = 1 - cavity * 1.12;
    }
    geometry.setAttribute('color', new T.BufferAttribute(colors, 3));
  }

  class BoneWorkbench {
    constructor(options) {
      this.events = new AbortController();
      this.stopped = false;
      try {
        this.initialize(options);
      } catch (error) {
        this.dispose();
        throw error;
      }
    }

    initialize({ canvas, model, onChange = () => {}, onView = () => {} }) {
      this.canvas = canvas;
      this.onChange = onChange;
      this.onView = onView;
      this.state = { selected: null, placed: [], phase: 'idle', lastId: null };
      this.pieces = new Map();
      this.placed = new Set();
      this.scene = new T.Scene();
      this.camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.005, 30);
      this.renderer = new T.WebGLRenderer({canvas, antialias: true, alpha: true, powerPreference: 'high-performance'});
      this.renderer.setClearColor(0, 0);
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.outputColorSpace = T.SRGBColorSpace;
      lights(this.scene);
      this.ghostMat = new T.MeshStandardMaterial({color: 0x728178, roughness: 0.95, transparent: true, opacity: 0.34, depthWrite: false, side: T.FrontSide, vertexColors:true});
      this.boneMat = new T.MeshStandardMaterial({color: 0xd8c9ad, roughness: 0.78, metalness: 0, vertexColors: true});
      this.previewMat = this.boneMat.clone();
      this.previewMat.color.setHex(0xd5cbb0);
      this.previewMat.emissive.setHex(0x1f2b1b);
      this.sceneBounds = new T.Box3();
      this.ghosts = [];
      for (const part of model.parts) this.addPart(part);
      this.sceneBounds.getSize(this.size = V());
      this.sceneBounds.getCenter(this.center = V());
      this.pivot = this.center.clone();
      this.panBounds = this.sceneBounds.clone().expandByScalar(this.size.y * .09);
      this.scene.updateMatrixWorld(true);
      this.sceneHeight = this.size.y;
      this.camera.far = this.sceneHeight * 15;
      this.camera.near = this.sceneHeight * 0.005;
      this.ray = new T.Raycaster();
      this.pointer = new T.Vector2();
      this.plane = new T.Plane();
      this.normal = V();
      this.panVector = V();
      this.aimPosition = V();
      this.aimRotation = new T.Quaternion();
      this.looseRotation = new T.Quaternion();
      this.partsInMotion = new Set();
      this.sockets = this.makeSocketIndicator();
      this.contactShadow = this.makeShadow();
      this.scene.add(this.sockets, this.contactShadow);
      this.hint = false;
      this.gesture = null;
      this.touches = new Map();
      this.keyboardPoint = null;
      this.photoCache = new Map();
      this.eventCapture = new Map();
      this.yaw = 0; this.pitch = 0.015; this.zoom = 1;
      this.dirty = true; this.stopped = false; this.rect = null;
      this.lastTick = performance.now();
      this.setListeners();
      this.resize();
      this.observe = new ResizeObserver(() => this.resize());
      this.observe.observe(canvas);
      this.drawFrame = this.drawFrame.bind(this);
      this.request = requestAnimationFrame(this.drawFrame);
    }

    addPart(data) {
      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position', new T.BufferAttribute(unpack(data.positions, Float32Array), 3));
      geometry.setIndex(new T.BufferAttribute(unpack(data.indices, Uint32Array), 1));
      geometry.computeBoundingBox();
      this.sceneBounds.union(geometry.boundingBox);
      const anchor = new T.Vector3(...data.anchor);
      geometry.translate(-anchor.x, -anchor.y, -anchor.z);
      geometry.computeVertexNormals(); geometry.computeBoundingSphere();
      addSurfaceShading(geometry);
      const mesh = new T.Mesh(geometry, this.boneMat);
      mesh.position.copy(anchor); mesh.visible = !!data.fixed;
      this.scene.add(mesh);
      const part = {id:data.id, anchor, mesh, geometry, fixed:!!data.fixed, ghost:null};
      if (!part.fixed) {
        part.ghost = new T.Mesh(geometry, this.ghostMat);
        part.ghost.position.copy(anchor); part.ghost.userData.boneId = data.id;
        part.ghost.renderOrder = 1;
        this.scene.add(part.ghost); this.ghosts.push(part.ghost);
      }
      this.pieces.set(data.id, part);
    }

    makeSocketIndicator() {
      const group = new T.Group();
      const ringMesh = (inner, outer, color, opacity) => {
        const material = new T.MeshBasicMaterial({color, opacity, transparent:true, side:T.DoubleSide, depthTest:false, depthWrite:false});
        const mesh = new T.Mesh(new T.RingGeometry(inner, outer, 64), material);
        mesh.renderOrder = 8; group.add(mesh); return mesh;
      };
      this.ringHalo = ringMesh(.83, 1.10, 0xfbf8dc, .75);
      this.ringLine = ringMesh(.90, 1.00, 0x337563, .95);
      this.ringDot = ringMesh(0,.13,0x397868,.9);
      group.visible=false; return group;
    }

    makeShadow() {
      const c=document.createElement('canvas');c.width=128;c.height=128;
      const cx=c.getContext('2d'); const grad=cx.createRadialGradient(64,64,1,64,64,62);
      grad.addColorStop(0,'rgba(48,57,43,.23)');grad.addColorStop(.47,'rgba(59,69,51,.11)');grad.addColorStop(1,'rgba(67,72,53,0)');
      cx.fillStyle=grad;cx.fillRect(0,0,128,128);
      const texture=new T.CanvasTexture(c); texture.colorSpace=T.SRGBColorSpace;
      const plane=new T.Mesh(new T.PlaneGeometry(1,1), new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false}));
      // A soft elliptical plate under the ankle bones anchors the specimen to the stage.
      plane.position.copy(this.center);plane.position.y=this.sceneBounds.min.y-this.sceneHeight*.011;
      plane.renderOrder=-3;return plane;
    }

    resize() {
      const rect=this.canvas.getBoundingClientRect();
      if (rect.width<1 || rect.height<1) return;
      this.rect=rect;this.renderer.setSize(Math.round(rect.width),Math.round(rect.height),false);this.updateCamera();
    }
    baseHeight() {
      const aspect = this.rect.width / this.rect.height;
      return Math.max(this.size.y * 1.14, Math.hypot(this.size.x, this.size.z) * 1.14 / aspect);
    }
    updateCamera() {
      if (!this.rect) return;
      const aspect=this.rect.width/this.rect.height;
      const h=this.baseHeight()/this.zoom;
      this.camera.left=-h*aspect/2;this.camera.right=h*aspect/2;this.camera.top=h/2;this.camera.bottom=-h/2;
      const d=this.sceneHeight*3;
      const target=this.pivot;
      this.camera.position.copy(target).add(V(Math.sin(this.yaw)*Math.cos(this.pitch)*d,Math.sin(this.pitch)*d,Math.cos(this.yaw)*Math.cos(this.pitch)*d));
      this.camera.up.copy(UP);this.camera.lookAt(target);this.camera.updateProjectionMatrix();this.camera.updateMatrixWorld(true);
      this.contactShadow.quaternion.copy(this.camera.quaternion);
      this.contactShadow.scale.set(this.size.x*1.28,this.sceneHeight*.028,1);
      this.dirty=true;
      this.updateSocket();
    }
    resetView() {
      this.yaw=0;this.pitch=.015;this.zoom=1;this.pivot.copy(this.center);
      this.updateCamera();this.onView('正面');
    }
    setView(which) {
      if (which==='front') this.yaw=0;
      else if (which==='back') this.yaw=Math.PI;
      else if (which==='side'||which==='left') this.yaw=Math.PI/2;
      else if(which==='right')this.yaw=-Math.PI/2;
      else return;
      this.pitch=.015;this.updateCamera();this.onView(which==='front'?'正面':which==='back'?'背面':'侧面');
    }
    focusPart(id = this.state.selected) {
      const part = this.pieces.get(id);
      if (!part || !this.rect) return false;
      const bounds = part.geometry.boundingBox;
      // Keep the insertion joint and the rest of the piece in view when zoomed.
      const center = bounds.getCenter(V()).add(part.anchor);
      this.pivot.copy(part.anchor).lerp(center, .65);
      const right = V(1,0,0).applyQuaternion(this.camera.quaternion);
      const up = V(0,1,0).applyQuaternion(this.camera.quaternion);
      const aspect = this.rect.width / this.rect.height;
      let height = this.baseHeight() / 7;
      for (const x of [bounds.min.x, bounds.max.x]) {
        for (const y of [bounds.min.y, bounds.max.y]) {
          for (const z of [bounds.min.z, bounds.max.z]) {
            const delta = V(x,y,z).add(part.anchor).sub(this.pivot);
            height = Math.max(height, Math.abs(delta.dot(right)) * 2.55 / aspect,
              Math.abs(delta.dot(up)) * 2.55);
          }
        }
      }
      this.zoom = clamp(this.baseHeight() / height, .70, 7);
      this.keyboardPoint = null;
      this.hideHeld();
      if (this.state.selected) this.setState('selected');
      this.updateCamera();
      return true;
    }
    zoomBy(factor) {
      if (!Number.isFinite(factor) || factor <= 0) return;
      this.zoom=clamp(this.zoom*factor,.70,7);this.updateCamera();
    }
    panBy(dx,dy) {
      if (!this.rect || (!dx && !dy)) return;
      const unit = (this.camera.top - this.camera.bottom) / this.rect.height;
      this.panVector.set(-dx * unit, dy * unit, 0).applyQuaternion(this.camera.quaternion);
      this.pivot.add(this.panVector).clamp(this.panBounds.min, this.panBounds.max);
      this.updateCamera();
    }
    setHints(on) {this.hint=!!on;this.updateSocket();}
    setHint(on) {this.setHints(on);}
    setState(phase, id=this.state.selected, lastId=this.state.lastId) {
      if (phase===this.state.phase && id===this.state.selected && lastId===this.state.lastId) return;
      this.state={phase,selected:id,placed:[...this.placed],lastId};
      this.updateSocket();this.onChange({...this.state,placed:[...this.placed]});this.dirty=true;
    }
    targetScreen(id, b=this.canvas.getBoundingClientRect()) {
      const part=this.pieces.get(id); if (!part) return null;
      const p=part.anchor.clone().project(this.camera);
      return {x:b.left+(p.x+1)*b.width/2,y:b.top+(1-p.y)*b.height/2};
    }
    getTargetScreen(id) {return this.targetScreen(id);}
    updateSocket() {
      if (!this.sockets||!this.camera) return;
      const selected=this.pieces.get(this.state.selected);
      const aligned=this.state.phase==='aligned';
      const flash=this.flashEnd>performance.now();
      const part=selected||(flash?this.pieces.get(this.state.lastId):null);
      this.sockets.visible=!!(part && (this.hint||aligned||flash));
      if (this.sockets.visible) {
        this.sockets.position.copy(part.anchor);this.sockets.quaternion.copy(this.camera.quaternion);
        this.sockets.scale.setScalar((this.camera.top-this.camera.bottom)*(aligned?.016:.013));
        this.ringDot.visible=!aligned&&!flash;
      }
      this.dirty=true;
    }
    select(id) {
      const part=this.pieces.get(id);if (!part||part.fixed||this.placed.has(id)) return false;
      this.hideHeld();this.keyboardPoint=null;this.flashEnd=0;
      this.setState('selected',id,null);return true;
    }
    hideHeld() {
      const old=this.pieces.get(this.state.selected);
      if (old&&!this.placed.has(old.id)) {old.mesh.visible=false;old.mesh.material=this.boneMat;}
      this.isFloating=false;this.dirty=true;
    }
    cancel() {
      this.gesture=null;this.keyboardPoint=null;this.hideHeld();this.setState(this.placed.size===this.ghosts.length?'complete':'idle',null,null);
    }
    restorePlaced(ids = []) {
      this.gesture=null;this.touches.clear();this.keyboardPoint=null;this.flashEnd=0;
      this.isFloating=false;this.partsInMotion.clear();this.placed.clear();
      for (const id of ids) {
        const piece=this.pieces.get(id);
        if (piece && !piece.fixed) this.placed.add(id);
      }
      for (const piece of this.pieces.values()) {
        const installed=this.placed.has(piece.id);
        piece.mesh.position.copy(piece.anchor);
        piece.mesh.quaternion.identity();
        piece.mesh.visible=piece.fixed || installed;
        piece.mesh.material=this.boneMat;
        if (piece.ghost) piece.ghost.visible=!installed;
      }
      this.state={phase:this.placed.size===this.ghosts.length?'complete':'idle',
        selected:null, placed:[...this.placed], lastId:null};
      this.updateSocket();this.onChange(this.state);this.dirty=true;
    }
    reset() {this.restorePlaced([]);}
    restart() {this.reset();}

    nearStage(x,y) {const b=this.canvas.getBoundingClientRect();return x>=b.left&&x<=b.right&&y>=b.top&&y<=b.bottom;}
    makeRay(x,y) {
      const b=this.canvas.getBoundingClientRect();
      this.pointer.set((x-b.left)/b.width*2-1,1-(y-b.top)/b.height*2);
      this.ray.setFromCamera(this.pointer,this.camera);
    }
    hitGhost(x,y) {
      this.makeRay(x,y);
      const hit=this.ray.intersectObjects(this.ghosts.filter(o=>o.visible),false);
      return hit.length?hit[0].object.userData.boneId:null;
    }
    loosePose(part) {
      const side=part.id.endsWith('R')?-1:1;
      const screenTurn=new T.Quaternion().setFromAxisAngle(V(0,0,1).applyQuaternion(this.camera.quaternion),side*.49);
      const twist=new T.Quaternion().setFromAxisAngle(UP,side*.42);
      return screenTurn.multiply(twist);
    }
    moveHeld(x,y,allowTapHit=false) {
      const part=this.pieces.get(this.state.selected);if(!part) return;
      const inside=this.nearStage(x,y);
      if(!inside){part.mesh.visible=false;this.isFloating=false;this.setState('dragging');return;}
      const stage=this.canvas.getBoundingClientRect(), screen=this.targetScreen(part.id,stage);
      const screenDist=Math.hypot(x-screen.x,y-screen.y);
      const radius=clamp(stage.height*.039,14,31)*(part.id.startsWith('patella')?.78:1);
      // Two knee landmarks can be only a few pixels apart. Reject the core of a
      // distinguishable neighboring socket before applying the wider ease-in radius.
      let anotherSocket=false;
      if(screenDist>1.3){
        for(const other of this.pieces.values()){
          if(other.fixed||other===part)continue;
          const q=this.targetScreen(other.id,stage), gap=Math.hypot(q.x-screen.x,q.y-screen.y);
          if(gap<2.5)continue;
          const d=Math.hypot(x-q.x,y-q.y);
          if(d<Math.min(10,gap*.41) && d+1.2<screenDist){anotherSocket=true;break;}
        }
      }
      // Taps identify the rendered outline. While carrying a piece, its joint
      // remains under the pointer, so contour assistance stays near that joint.
      const contourEligible = allowTapHit || screenDist < radius * 2;
      const near=!anotherSocket && (screenDist<radius*(this.state.phase==='aligned'?1.18:1)
        || (contourEligible && this.hitGhost(x,y)===part.id));
      this.makeRay(x,y);this.camera.getWorldDirection(this.normal);
      this.plane.setFromNormalAndCoplanarPoint(this.normal,part.anchor);
      this.ray.ray.intersectPlane(this.plane,this.aimPosition);
      this.looseRotation.copy(this.loosePose(part));
      if(!this.isFloating){part.mesh.position.copy(this.aimPosition);part.mesh.quaternion.copy(this.looseRotation);}
      this.isFloating=true;part.mesh.visible=true;
      if(near){
        this.aimPosition.copy(part.anchor).addScaledVector(this.normal,-(this.camera.top-this.camera.bottom)*.009);
        this.aimRotation.identity();part.mesh.material=this.previewMat;
      }else{
        this.aimPosition.addScaledVector(this.normal,-(this.camera.top-this.camera.bottom)*.025);
        this.aimRotation.copy(this.looseRotation);part.mesh.material=this.boneMat;
      }
      this.setState(near?'aligned':'dragging');this.dirty=true;
    }
    commit() {
      const id=this.state.selected,p=this.pieces.get(id);if(!p)return;
      this.keyboardPoint=null;
      if(this.state.phase!=='aligned'){
        this.hideHeld(); this.setState('wrong',id,id);return;
      }
      this.isFloating=false;this.placed.add(id);p.ghost.visible=false;p.mesh.visible=true;p.mesh.material=this.boneMat;
      this.partsInMotion.add(p);this.flashEnd=performance.now()+440;
      this.setState(this.placed.size===this.ghosts.length?'complete':'placed',null,id);
    }
    capture(element,id) {
      try {element.setPointerCapture(id);this.eventCapture.set(id,element);} catch { /* window input remains available */ }
    }
    beginDrag(id,e) {
      if(e.button!==undefined && e.button!==0)return;
      if(!this.select(id))return;
      e.preventDefault();this.capture(e.currentTarget||e.target,e.pointerId);
      this.gesture={mode:'card',pid:e.pointerId,x:e.clientX,y:e.clientY,moved:false};
    }
    startCanvas(e) {
      if(e.pointerType==='touch')this.touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
      this.capture(this.canvas,e.pointerId);
      if(this.touches.size===2){
        const [a,b]=[...this.touches.values()];
        if(this.state.selected){this.hideHeld();this.setState('selected');}
        this.gesture={mode:'pinch',dist:Math.hypot(a.x-b.x,a.y-b.y)||1,cx:(a.x+b.x)/2,cy:(a.y+b.y)/2};e.preventDefault();return;
      }
      if(e.button!==0 && e.button!==1 && e.button!==2)return;
      e.preventDefault();
      const pan = e.shiftKey || e.button===1;
      const held=this.state.selected && e.button===0 && !pan;
      const screen=held?this.targetScreen(this.state.selected):null;
      const nearTarget=screen && Math.hypot(e.clientX-screen.x,e.clientY-screen.y)<35;
      const mode=pan?'pan':(held?(nearTarget||this.hitGhost(e.clientX,e.clientY)?'stage':'maybeOrbit'):'orbit');
      this.gesture={mode,pid:e.pointerId,x:e.clientX,y:e.clientY,lastX:e.clientX,lastY:e.clientY,moved:false};
      if(held){this.keyboardPoint=null;this.moveHeld(e.clientX,e.clientY,true);}
    }
    movePointer(e) {
      if(this.touches.has(e.pointerId)) this.touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
      const g=this.gesture;
      if(!g){
        if(e.pointerType==='mouse' && e.buttons===0 && this.state.selected && !this.keyboardPoint){
          if(this.nearStage(e.clientX,e.clientY))this.moveHeld(e.clientX,e.clientY,true);
          else if(this.isFloating){this.hideHeld();this.setState('selected');}
        }
        return;
      }
      if(g.mode==='pinch' && this.touches.size===2){
        const [a,b]=[...this.touches.values()], dist=Math.hypot(a.x-b.x,a.y-b.y)||1, cx=(a.x+b.x)/2, cy=(a.y+b.y)/2;
        this.panBy(cx-g.cx,cy-g.cy);
        this.zoomBy(dist/g.dist);g.dist=dist;g.cx=cx;g.cy=cy;return;
      }
      if (g.pid!==e.pointerId)return;
      if(Math.hypot(e.clientX-g.x,e.clientY-g.y)>4)g.moved=true;
      if(g.mode==='maybeOrbit'&&g.moved){g.mode='orbit';this.hideHeld();this.setState('selected');}
      if(g.mode==='pan'){
        this.panBy(e.clientX-g.lastX,e.clientY-g.lastY);
        g.lastX=e.clientX;g.lastY=e.clientY;
      }else if(g.mode==='orbit'){
        if(g.moved){this.yaw-=(e.clientX-g.lastX)*.008;this.pitch=clamp(this.pitch+(e.clientY-g.lastY)*.006,-1.10,1.10);this.updateCamera();this.onView('自由视角');}
        g.lastX=e.clientX;g.lastY=e.clientY;
      }else if(g.moved||g.mode==='stage')this.moveHeld(e.clientX,e.clientY,g.mode==='stage'&&!g.moved);
    }
    endPointer(e,canceled) {
      this.touches.delete(e.pointerId);this.eventCapture.delete(e.pointerId);
      const g=this.gesture;if(!g)return;
      if(g.mode==='pinch'){if(this.touches.size<2)this.gesture=null;return;}
      if(g.pid!==e.pointerId)return;
      this.gesture=null;
      if(g.mode==='orbit'||g.mode==='pan')return;
      if(canceled){this.hideHeld();this.setState('selected');return;}
      if(g.mode==='card'&&!g.moved){this.setState('selected');return;}
      this.moveHeld(e.clientX,e.clientY,g.mode==='stage'&&!g.moved);this.commit();
    }
    keyboard(e) {
      if(e.defaultPrevented||e.altKey||e.metaKey||e.ctrlKey||document.querySelector('dialog[open], [role="dialog"]:not([hidden])'))return;
      const target=e.target, card=target.closest?.('.bone-card');
      if(target.matches?.('input,select,textarea,[contenteditable="true"]'))return;
      if(e.key==='Escape'){if(this.state.selected){e.preventDefault();this.cancel();}return;}
      if(this.gesture||!this.state.selected)return;
      if(target.closest?.('button,a')&&(!card||card.dataset.id!==this.state.selected))return;
      const arrows={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      const d=arrows[e.key];
      if(d){e.preventDefault();if(!this.keyboardPoint){const p=this.targetScreen(this.state.selected);const b=this.canvas.getBoundingClientRect();const sign=p.x>b.left+b.width/2?1:-1;this.keyboardPoint={x:clamp(p.x+sign*56,b.left+4,b.right-4),y:clamp(p.y+26,b.top+4,b.bottom-4)};}
        const step=e.shiftKey?3:12;this.keyboardPoint.x+=d[0]*step;this.keyboardPoint.y+=d[1]*step;
        this.moveHeld(this.keyboardPoint.x,this.keyboardPoint.y);
      }else if(e.key==='Enter'&&this.keyboardPoint){e.preventDefault();this.commit();}
    }
    setListeners() {
      this.canvas.style.touchAction='none';
      const signal=this.events.signal;
      this.canvas.addEventListener('pointerdown',e=>this.startCanvas(e),{signal});
      this.canvas.addEventListener('contextmenu',e=>e.preventDefault(),{signal});
      this.canvas.addEventListener('wheel',e=>{
        e.preventDefault();
        this.zoomBy(Math.exp(-clamp(e.deltaY,-160,160)*.0015));
      },{passive:false,signal});
      window.addEventListener('pointermove',e=>this.movePointer(e),{passive:true,signal});
      window.addEventListener('pointerup',e=>this.endPointer(e,false),{signal});
      window.addEventListener('pointercancel',e=>this.endPointer(e,true),{signal});
      window.addEventListener('blur',()=>{
        this.touches.clear();this.eventCapture.clear();
        if(this.gesture){
          this.gesture=null;
          if(this.state.selected){this.hideHeld();this.setState('selected');}
        }
      },{signal});
      window.addEventListener('keydown',e=>this.keyboard(e),{signal});
    }
    dispose() {
      if(this.stopped)return;
      this.stopped=true;
      this.events.abort();
      this.observe?.disconnect();
      if(this.request)cancelAnimationFrame(this.request);
      for(const [id,element] of this.eventCapture || []) {
        if(element.hasPointerCapture(id))element.releasePointerCapture(id);
      }
      const materials = new Set([this.boneMat,this.previewMat,this.ghostMat,this.photoMat]);
      const geometries = new Set();
      this.scene?.traverse(object=>{
        if(object.geometry)geometries.add(object.geometry);
        if(object.material)materials.add(object.material);
      });
      for(const g of geometries)g.dispose();
      for(const m of materials){m?.map?.dispose();m?.dispose();}
      this.photoTarget?.dispose();
      this.scene?.clear();this.photoScene?.clear();this.pieces?.clear();
      this.photoCache?.clear();this.partsInMotion?.clear();this.eventCapture?.clear();
      if(this.photoReader){this.photoReader.width=0;this.photoReader.height=0;}
      if(this.renderer){this.renderer.dispose();this.renderer.forceContextLoss();}
    }
    drawFrame(now) {
      if(this.stopped)return;
      const dt=Math.min(.06,(now-this.lastTick)/1000);this.lastTick=now;
      const selected=this.pieces.get(this.state.selected);
      if(this.isFloating&&selected){
        const aligned=this.state.phase==='aligned';
        selected.mesh.position.lerp(this.aimPosition,1-Math.exp(-(aligned?17:37)*dt));
        selected.mesh.quaternion.slerp(this.aimRotation,1-Math.exp(-(aligned?13:16)*dt));
        this.dirty=true;
      }
      for(const part of this.partsInMotion){
        const blend=1-Math.exp(-23*dt);
        part.mesh.position.lerp(part.anchor,blend);part.mesh.quaternion.slerp(UNIT,blend);this.dirty=true;
        if(part.mesh.position.distanceTo(part.anchor)<this.sceneHeight*.0003&&part.mesh.quaternion.angleTo(UNIT)<.008){part.mesh.position.copy(part.anchor);part.mesh.quaternion.identity();this.partsInMotion.delete(part);}
      }
      if(this.flashEnd){
        const remaining=this.flashEnd-now;
        if(remaining<=0){this.flashEnd=0;this.updateSocket();}
        else if(!selected){this.sockets.scale.setScalar((this.camera.top-this.camera.bottom)*(.013+(1-remaining/440)*.022));this.ringLine.material.opacity=remaining/440;this.ringHalo.material.opacity=.6*remaining/440;this.dirty=true;}
      }else if(this.ringLine.material.opacity!==.95){this.ringLine.material.opacity=.95;this.ringHalo.material.opacity=.75;}
      if(this.dirty){this.renderer.render(this.scene,this.camera);this.dirty=false;}
      this.request=requestAnimationFrame(this.drawFrame);
    }
    thumbnail(id) {
      const part=this.pieces.get(id);if(!part)return '';
      if(this.photoCache.has(id))return this.photoCache.get(id);
      if(!this.photoTarget) {
        // Render tray photographs on the existing GPU context. Browsers limit
        // the number of simultaneous contexts, particularly on mobile devices.
        this.photoTarget=new T.WebGLRenderTarget(276,164,{depthBuffer:true});
        this.photoTarget.texture.colorSpace=T.SRGBColorSpace;
        this.photoTarget.samples=this.renderer.capabilities.isWebGL2 ? Math.min(4,this.renderer.capabilities.maxSamples) : 0;
        this.photoScene=new T.Scene();lights(this.photoScene);
        this.photoMat=this.boneMat.clone();this.photoMat.color.setHex(0xd6c7ac);
        this.photoReader=document.createElement('canvas');
        this.photoReader.width=276;this.photoReader.height=164;
        this.photoContext=this.photoReader.getContext('2d');
        this.photoPixels=new Uint8Array(276*164*4);
        this.photoImage=this.photoContext.createImageData(276,164);
      }
      const group=new T.Group();const bone=new T.Mesh(part.geometry,this.photoMat);
      const localCentre=part.geometry.boundingBox.getCenter(V());bone.position.copy(localCentre).multiplyScalar(-1);group.add(bone);
      const side=part.id.endsWith('R')?-1:1;
      const dims=part.geometry.boundingBox.getSize(V());
      const elongated=dims.y>Math.max(dims.x,dims.z)*1.8 && !/spine|rib|stern|sacr/i.test(id);
      if(elongated)group.rotation.set(.08,.40*side,-.95*side);
      else group.rotation.set(-.08,.24*side,-.08*side);
      this.photoScene.add(group);group.updateMatrixWorld(true);
      const bounds=new T.Box3().setFromObject(group,true),size=bounds.getSize(V()),center=bounds.getCenter(V());
      const aspect=276/164, h=Math.max(size.y,size.x/aspect)*1.13;
      const cam=new T.OrthographicCamera(-h*aspect*.5,h*aspect*.5,h*.5,-h*.5,.0001,5);
      cam.position.copy(center).add(V(0,0,1));cam.lookAt(center);cam.updateProjectionMatrix();
      const previous=this.renderer.getRenderTarget();
      try {
        this.renderer.setRenderTarget(this.photoTarget);
        this.renderer.render(this.photoScene,cam);
        this.renderer.readRenderTargetPixels(this.photoTarget,0,0,276,164,this.photoPixels);
        const stride=276*4;
        for(let row=0;row<164;row++) {
          const src=(163-row)*stride;
          this.photoImage.data.set(this.photoPixels.subarray(src,src+stride),row*stride);
        }
        this.photoContext.putImageData(this.photoImage,0,0);
        const url=this.photoReader.toDataURL('image/png');
        this.photoCache.set(id,url);return url;
      } finally {
        this.renderer.setRenderTarget(previous);
        this.photoScene.remove(group);
      }
    }
  }
  window.BoneWorkbench=BoneWorkbench;
})();
