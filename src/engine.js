/* Bone assembly workbench. World space is in metres, anterior is +Z. */
(() => {
  'use strict';

  // Both renderers use the same palette and one short, camera-independent flash.
  class CreatureAppearance {
    constructor(model) {
      const troll = model.creature === 'troll';
      this.ghost = troll ? 0x99c4ec : 0x89d8d2;
      this.accent = troll ? '#ffc054' : '#b9ff65';
      this.eyes = model.eyes || [];
      if (this.eyes.length !== 2) return;
      const [left, right] = this.eyes;
      this.diameter = Math.hypot(...left.map((v, i) => v - right[i])) * .87;
      this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      this.spark = document.createElement('canvas');
      this.spark.width = this.spark.height = 128;
      const context = this.spark.getContext('2d');
      const halo = context.createRadialGradient(64,64,0,64,64,64);
      halo.addColorStop(0,'#ffffef');
      halo.addColorStop(.1,'#ffffda');
      halo.addColorStop(.19,this.accent);
      halo.addColorStop(.38,this.accent + '94');
      halo.addColorStop(1,this.accent + '00');
      context.fillStyle = halo;
      context.fillRect(0,0,128,128);
      context.fillStyle = '#ffffea';
      context.beginPath();
      context.moveTo(64,40);
      for (const [x,y] of [[68,60],[98,64],[68,68],[64,88],[60,68],[30,64],[60,60]]) {
        context.lineTo(x,y);
      }
      context.fill();
    }

    eyeSize(now, complete) {
      if (!complete) {
        this.started = null;
        return 0;
      }
      this.started ??= now;
      const t = this.reducedMotion ? 1 : Math.min(1, (now - this.started) / 720);
      const flare = t < .25 ? 1.45 * (1 - (1 - t * 4) ** 3) : 1 + .45 * ((1 - t) / .75) ** 2;
      return this.diameter * flare;
    }
  }
  window.CreatureAppearance = CreatureAppearance;

  const T = window.THREE;
  const UP = new T.Vector3(0, 1, 0);
  const HOME_POSE = new T.Quaternion();
  const clamp = T.MathUtils.clamp;
  const V = (x, y, z) => new T.Vector3(x, y, z);

  function unpack(data, ArrayType) {
    if (typeof data !== 'string') return new ArrayType(data);
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    return new ArrayType(bytes.buffer);
  }

  function lights(scene, creature) {
    const sky = new T.HemisphereLight(0xfffae9, creature ? 0x695959 : 0x9ba49a, creature ? 1.05 : 1.52);
    const key = new T.DirectionalLight(0xfff6e9, 2.25);
    key.position.set(-3, 4.5, 4);
    const fill = new T.DirectionalLight(0xe0efeb, 0.52);
    fill.position.set(3, 1.0, 1.5);
    const rim = new T.DirectionalLight(creature ? 0xa3e3ff : 0xfffae9, creature ? 1.65 : 1.02);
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
      const creature = this.creature = model.creature ? new CreatureAppearance(model) : null;
      lights(this.scene, creature);
      this.ghostMat = new T.MeshStandardMaterial({
        color: creature?.ghost ?? 0x728178, roughness: 0.95, transparent: true,
        opacity: creature ? .5 : .34, depthWrite: !!creature, side: T.FrontSide, vertexColors:true
      });
      this.boneMat = new T.MeshStandardMaterial({color: creature ? 0xe7d4b3 : 0xd8c9ad, roughness: 0.78, metalness: 0, vertexColors: true});

      this.sceneBounds = new T.Box3();
      this.ghosts = [];
      for (const part of model.parts) this.addPart(part);
      if (creature?.spark) {
        const texture = new T.CanvasTexture(creature.spark);
        texture.colorSpace = T.SRGBColorSpace;
        // Let the actual skull occlude the sparks when turning away.
        const material = new T.SpriteMaterial({map:texture, depthTest:true, depthWrite:false});
        this.eyes = creature.eyes.map(position => {
          const eye = new T.Sprite(material);
          eye.position.fromArray(position);
          eye.visible = false;
          this.scene.add(eye);
          return eye;
        });
      }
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
      this.aimRotation = new T.Quaternion();
      this.looseRotation = new T.Quaternion();
      this.partsInMotion = new Map();
      this.fit = new window.OsteoFit(model.parts);
      this.fitProject = (x, y, z) => {
        const p = this.screenVector.set(x,y,z).project(this.camera), b = this.fitRect;
        return {x:b.left+(p.x+1)*b.width*.5, y:b.top+(1-p.y)*b.height*.5, z:-p.z};
      };
      this.screenVector = V();
      this.gripWorld = V();
      this.currentGrip = V();
      this.pointerWorld = V();
      this.rotatedGrip = V();
      this.seatHover = V();
      this.frameTarget = V();
      this.gripLocked = false;
      this.pull = 0;
      this.snapFit = {strength:0,ready:false};
      this.guideMat = this.ghostMat.clone();
      this.guideColor = new T.Color(creature?.accent ?? 0x418776);
      this.guidePart = null;
      this.photoFrames = new Map();
      this.contactShadow = this.makeShadow();
      this.scene.add(this.contactShadow);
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
      // The renderer translates positions into local space. Keep the original
      // world-space typed array intact for contour matching and level re-entry.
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
      this.updateGuide();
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
    setHints(on) {this.hint=!!on;this.updateGuide();}
    setHint(on) {this.setHints(on);}
    setState(phase, id=this.state.selected, lastId=this.state.lastId) {
      if (phase===this.state.phase && id===this.state.selected && lastId===this.state.lastId) return;
      this.state={phase,selected:id,placed:[...this.placed],lastId};
      this.updateGuide();this.onChange({...this.state,placed:[...this.placed]});this.dirty=true;
    }
    targetScreen(id, b=this.canvas.getBoundingClientRect()) {
      const part=this.pieces.get(id); if (!part) return null;
      const p=part.anchor.clone().project(this.camera);
      return {x:b.left+(p.x+1)*b.width/2,y:b.top+(1-p.y)*b.height/2};
    }
    getTargetScreen(id) {return this.targetScreen(id);}
    updateGuide() {
      if (!this.guideMat) return;
      const selected=this.pieces.get(this.state.selected);
      if(this.guidePart?.ghost && this.guidePart!==selected) this.guidePart.ghost.material=this.ghostMat;
      this.guidePart=selected;
      if (selected?.ghost) {
        const glow=Math.max(this.hint ? .65 : 0, this.isFloating ? this.pull : 0);
        this.guideMat.color.copy(this.ghostMat.color).lerp(this.guideColor,glow);
        this.guideMat.opacity=this.ghostMat.opacity+glow*(this.creature ? .42 : .24);
        if (this.creature) this.guideMat.emissive.copy(this.guideColor).multiplyScalar(glow * .38);
        selected.ghost.material=glow>.001?this.guideMat:this.ghostMat;
      }
      this.dirty=true;
    }
    select(id) {
      const part=this.pieces.get(id);if (!part||part.fixed||this.placed.has(id)) return false;
      this.hideHeld();this.keyboardPoint=null;
      this.stopReturn(part);
      this.gripLocked=false;
      // Text or empty thumbnail space has no physical pickup point. Carry it
      // from the middle until the surface under the pointer tells us where it fits.
      part.geometry.boundingBox.getCenter(this.currentGrip);
      this.pull=0;this.snapFit={strength:0,ready:false};
      this.setState('selected',id,null);return true;
    }
    hideHeld() {
      const old=this.pieces.get(this.state.selected);
      if (old&&!this.placed.has(old.id)) {old.mesh.visible=false;old.mesh.material=this.boneMat;}
      this.isFloating=false;this.pull=0;this.snapFit={strength:0,ready:false};this.updateGuide();this.dirty=true;
    }
    cancel() {
      this.gesture=null;this.keyboardPoint=null;this.hideHeld();this.setState(this.placed.size===this.ghosts.length?'complete':'idle',null,null);
    }
    restorePlaced(ids = []) {
      this.gesture=null;this.touches.clear();this.keyboardPoint=null;this.pull=0;this.snapFit={strength:0,ready:false};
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
      this.updateGuide();this.onChange(this.state);this.dirty=true;
    }
    reset() {this.restorePlaced([]);}
    restart() {this.reset();}

    nearStage(x,y) {const b=this.canvas.getBoundingClientRect();return x>=b.left&&x<=b.right&&y>=b.top&&y<=b.bottom;}
    makeRay(x,y) {
      const b=this.canvas.getBoundingClientRect();
      this.pointer.set((x-b.left)/b.width*2-1,1-(y-b.top)/b.height*2);
      this.ray.setFromCamera(this.pointer,this.camera);
    }
    syncFitView() {
      this.fitRect=this.canvas.getBoundingClientRect();
      this.fit.setView(this.fitProject,this.fitRect);
    }
    surfacePoint(id,x,y) {
      const part=this.pieces.get(id);
      if (!part?.ghost) return null;
      this.makeRay(x,y);
      const hit=this.ray.intersectObject(part.ghost,false)[0];
      return hit ? hit.point.sub(part.anchor) : null;
    }
    gripFromCard(part,e) {
      const img=e.currentTarget?.querySelector?.('.thumb img');
      if(!img) return null;
      const b=img.getBoundingClientRect();
      // CSS object-fit:contain letterboxes the photograph on compact cards.
      const scale=Math.min(b.width/276,b.height/164);
      if(scale<=0)return null;
      const u=(e.clientX-b.left-(b.width-276*scale)/2)/(276*scale);
      const v=(e.clientY-b.top-(b.height-164*scale)/2)/(164*scale);
      return this.thumbnailPoint(part.id,u,v);
    }
    thumbnailPoint(id,u,v) {
      if(u<0||u>1||v<0||v>1)return null;
      const part=this.pieces.get(id);
      if(!part)return null;
      const {bone,cam}=this.photoFrame(part);
      this.ray.setFromCamera(this.pointer.set(u*2-1,1-v*2),cam);
      const hit=this.ray.intersectObject(bone,false)[0];
      return hit ? bone.worldToLocal(hit.point) : null;
    }
    setLoosePose(part) {
      // Bring the very same view of the bone out of the photograph. This avoids
      // flipping the shaft when its thumbnail crosses the edge of the workbench.
      const photo=this.photoFrame(part);
      this.looseRotation.copy(this.camera.quaternion).multiply(photo.group.quaternion);
    }
    stopReturn(part) {
      if(this.partsInMotion.get(part)?.returning){
        this.partsInMotion.delete(part);
        part.mesh.visible=false;
        part.mesh.material=this.boneMat;
      }
    }
    moveHeld(x,y) {
      const part=this.pieces.get(this.state.selected);
      if(!part)return;
      if(!this.nearStage(x,y)){
        this.hideHeld();this.setState('dragging');return;
      }
      this.syncFitView();
      this.gripWorld.copy(part.anchor).add(this.currentGrip);
      const sample=this.fit.sample(part.id,x,y,{
        wasReady:this.isFloating && this.snapFit.ready,
        grip:this.gripLocked?this.gripWorld.toArray():null,
        touch:this.lastPointerType==='touch'
      });
      this.snapFit=sample;
      this.makeRay(x,y);
      this.camera.getWorldDirection(this.normal);
      this.plane.setFromNormalAndCoplanarPoint(this.normal,this.gripWorld);
      this.ray.ray.intersectPlane(this.plane,this.pointerWorld);
      this.stopReturn(part);
      this.setLoosePose(part);
      if(!this.isFloating){
        this.pull=0;
        part.mesh.quaternion.copy(this.looseRotation);
      }
      this.isFloating=true;
      part.mesh.visible=true;
      this.setState(sample.ready?'aligned':'dragging');
      this.poseHeld(part,0);
      this.dirty=true;
    }
    poseHeld(part,dt) {
      const response=1-Math.exp(-20*dt);
      this.pull+=(this.snapFit.strength-this.pull)*response;
      if(Math.abs(this.pull-this.snapFit.strength)<.001)this.pull=this.snapFit.strength;
      this.aimRotation.copy(this.looseRotation).slerp(HOME_POSE,this.pull);
      part.mesh.quaternion.copy(this.aimRotation);
      // Transform the grabbed vertex using the current rotation before solving
      // the origin. Away from a match that surface point stays under the finger.
      this.rotatedGrip.copy(this.currentGrip).applyQuaternion(part.mesh.quaternion);
      const frameHeight=this.camera.top-this.camera.bottom;
      this.frameTarget.copy(this.pointerWorld).addScaledVector(this.normal,-frameHeight*.016);
      const unitsPerPx=frameHeight/Math.max(1,this.fitRect.height);
      const sizePx=2*part.geometry.boundingSphere.radius/unitsPerPx;
      const liftPx=clamp(sizePx*.025,2,4);
      this.seatHover.set(.35*liftPx*unitsPerPx,liftPx*unitsPerPx,frameHeight*.007)
        .applyQuaternion(this.camera.quaternion).add(part.anchor).add(this.currentGrip);
      // Interpolate the contact, not the mesh origin: rotating a long shaft
      // around its center while also attracting its origin would overshoot.
      part.mesh.position.copy(this.frameTarget).lerp(this.seatHover,this.pull).sub(this.rotatedGrip);
      this.updateGuide();
    }
    commit() {
      const id=this.state.selected,p=this.pieces.get(id);
      if(!p)return;
      this.keyboardPoint=null;
      if(!this.isFloating||!this.snapFit.ready){
        const visible=this.isFloating && p.mesh.visible;
        this.hideHeld();
        if(visible){
          // A slight retreat toward the tray makes a rejected drop legible
          // without flying across the specimen or delaying the next attempt.
          const units=(this.camera.top-this.camera.bottom)/Math.max(1,this.fitRect.height);
          const worldDirection=V(this.trayPickup?.x>this.fitRect.left+this.fitRect.width/2?10:-10,4,0)
            .multiplyScalar(units).applyQuaternion(this.camera.quaternion);
          if(!p.returnMat){
            p.returnMat=this.boneMat.clone();
            p.returnMat.transparent=true;p.returnMat.depthWrite=false;
          }
          p.returnMat.opacity=1;p.mesh.material=p.returnMat;p.mesh.visible=true;
          this.partsInMotion.set(p,{returning:true,start:performance.now(),
            at:p.mesh.position.clone(),to:p.mesh.position.clone().add(worldDirection)});
        }
        this.setState('wrong',id,id);return;
      }
      // Snapshot the pose actually visible at release. A quick drop still seats
      // smoothly, while a held preview finishes with just the small insertion.
      this.partsInMotion.set(p,{start:performance.now(),at:p.mesh.position.clone(),rot:p.mesh.quaternion.clone()});
      this.isFloating=false;this.placed.add(id);p.ghost.visible=false;p.mesh.visible=true;p.mesh.material=this.boneMat;
      this.setState(this.placed.size===this.ghosts.length?'complete':'placed',null,id);
    }
    capture(element,id) {
      try {element.setPointerCapture(id);this.eventCapture.set(id,element);} catch { /* window input remains available */ }
    }
    beginDrag(id,e) {
      if(e.button!==undefined && e.button!==0)return;
      const part=this.pieces.get(id);
      if(!part || part.fixed || this.placed.has(id))return;
      // Publishing selection can resize a card; sample its current image first.
      const contact=this.gripFromCard(part,e);
      this.trayPickup={x:e.clientX,y:e.clientY};
      if(!this.select(id))return;
      this.lastPointerType=e.pointerType;
      if(contact){this.currentGrip.copy(contact);this.gripLocked=true;}
      e.preventDefault();this.capture(e.currentTarget||e.target,e.pointerId);
      this.gesture={mode:'card',pid:e.pointerId,x:e.clientX,y:e.clientY,moved:false};
    }
    startCanvas(e) {
      this.lastPointerType=e.pointerType;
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
      if(held)this.syncFitView();
      const touched=held?this.fit.pick(e.clientX,e.clientY):null;
      const sample=held?this.fit.sample(this.state.selected,e.clientX,e.clientY,{touch:e.pointerType==='touch'}):null;
      const mode=pan?'pan':(held?(touched||sample?.ready?'stage':'maybeOrbit'):'orbit');
      if(held){
        this.gripLocked=false;
        // Tap-to-carry does not impose the original tray grip on a new touch.
        if(sample?.contact && sample.strength>0){
          this.currentGrip.fromArray(sample.contact).sub(this.pieces.get(this.state.selected).anchor);
        }
      }
      this.gesture={mode,pid:e.pointerId,x:e.clientX,y:e.clientY,lastX:e.clientX,lastY:e.clientY,moved:false};
      if(held){this.keyboardPoint=null;this.moveHeld(e.clientX,e.clientY);}
    }
    movePointer(e) {
      this.lastPointerType=e.pointerType;
      if(this.touches.has(e.pointerId)) this.touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
      const g=this.gesture;
      if(!g){
        if(e.pointerType==='mouse' && e.buttons===0 && this.state.selected && !this.keyboardPoint){
          if(this.nearStage(e.clientX,e.clientY))this.moveHeld(e.clientX,e.clientY);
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
      }else if(g.moved||g.mode==='stage')this.moveHeld(e.clientX,e.clientY);
    }
    endPointer(e,canceled) {
      this.touches.delete(e.pointerId);this.eventCapture.delete(e.pointerId);
      const g=this.gesture;if(!g)return;
      if(g.mode==='pinch'){if(this.touches.size<2)this.gesture=null;return;}
      if(g.pid!==e.pointerId)return;
      this.gesture=null;
      if(g.mode==='orbit'||g.mode==='pan')return;
      if(canceled){this.hideHeld();this.setState('selected');return;}
      if(g.mode==='card'&&!g.moved){this.gripLocked=false;this.setState('selected');return;}
      this.moveHeld(e.clientX,e.clientY);this.commit();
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
      const materials = new Set([this.boneMat,this.ghostMat,this.guideMat,this.photoMat]);
      for(const part of this.pieces?.values()||[])if(part.returnMat)materials.add(part.returnMat);
      const geometries = new Set();
      this.scene?.traverse(object=>{
        if(object.geometry)geometries.add(object.geometry);
        if(object.material)materials.add(object.material);
      });
      for(const g of geometries)g.dispose();
      for(const m of materials){m?.map?.dispose();m?.dispose();}
      this.photoTarget?.dispose();
      this.scene?.clear();this.photoScene?.clear();this.pieces?.clear();
      this.photoCache?.clear();this.photoFrames?.clear();this.partsInMotion?.clear();this.eventCapture?.clear();
      if(this.photoReader){this.photoReader.width=0;this.photoReader.height=0;}
      if(this.renderer){this.renderer.dispose();this.renderer.forceContextLoss();}
    }
    drawFrame(now) {
      if(this.stopped)return;
      const dt=Math.min(.06,(now-this.lastTick)/1000);this.lastTick=now;
      const selected=this.pieces.get(this.state.selected);
      if(this.isFloating && selected && this.pull!==this.snapFit.strength){
        this.poseHeld(selected,dt);
      }
      for(const [part,insert] of this.partsInMotion){
        if(insert.returning){
          const t=clamp((now-insert.start)/115,0,1);
          part.mesh.position.lerpVectors(insert.at,insert.to,t);
          part.returnMat.opacity=(1-t)*(1-t);
          if(t===1)this.stopReturn(part);
          this.dirty=true;
          continue;
        }
        const t=clamp((now-insert.start)/125,0,1);
        const ease=1-Math.pow(1-t,3);
        part.mesh.position.copy(insert.at).lerp(part.anchor,ease);
        part.mesh.quaternion.copy(insert.rot).slerp(HOME_POSE,ease);
        if(t===1)this.partsInMotion.delete(part);
        this.dirty=true;
      }
      if (this.eyes) {
        const ready = this.state.phase === 'complete' && !this.partsInMotion.size;
        const size = this.creature.eyeSize(now, ready);
        if (this.dirty || size !== this.eyes[0].scale.x) {
          for (const eye of this.eyes) {
            eye.visible = size > 0 && Math.cos(this.yaw) > 0;
            eye.scale.setScalar(size);
          }
          this.dirty = true;
        }
      }
      if(this.dirty){this.renderer.render(this.scene,this.camera);this.dirty=false;}
      this.request=requestAnimationFrame(this.drawFrame);
    }
    photoFrame(part) {
      const cached=this.photoFrames.get(part.id);
      if(cached)return cached;
      const id=part.id;
      const group=new T.Group();const bone=new T.Mesh(part.geometry,this.boneMat);
      const localCentre=part.geometry.boundingBox.getCenter(V());bone.position.copy(localCentre).multiplyScalar(-1);group.add(bone);
      const side=part.id.endsWith('R')?-1:1;
      const dims=part.geometry.boundingBox.getSize(V());
      const elongated=dims.y>Math.max(dims.x,dims.z)*1.8 && !/spine|rib|stern|sacr/i.test(id);
      if(elongated)group.rotation.set(.08,.40*side,-.95*side);
      else group.rotation.set(-.08,.24*side,-.08*side);
      group.updateMatrixWorld(true);
      const bounds=new T.Box3().setFromObject(group,true),size=bounds.getSize(V()),center=bounds.getCenter(V());
      const aspect=276/164, h=Math.max(size.y,size.x/aspect)*1.13;
      const distance = Math.max(1, size.z);
      const cam=new T.OrthographicCamera(-h*aspect*.5,h*aspect*.5,h*.5,-h*.5,.0001,distance*2+1);
      cam.position.copy(center).add(V(0,0,distance));cam.lookAt(center);cam.updateProjectionMatrix();cam.updateMatrixWorld(true);
      const frame={group,bone,cam};
      this.photoFrames.set(id,frame);
      return frame;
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
        this.photoScene=new T.Scene();lights(this.photoScene,this.creature);
        this.photoMat=this.boneMat.clone();
        if (!this.creature) this.photoMat.color.setHex(0xd6c7ac);
        this.photoReader=document.createElement('canvas');
        this.photoReader.width=276;this.photoReader.height=164;
        this.photoContext=this.photoReader.getContext('2d');
        this.photoPixels=new Uint8Array(276*164*4);
        this.photoImage=this.photoContext.createImageData(276,164);
      }
      const {group,bone,cam}=this.photoFrame(part);
      bone.material=this.photoMat;
      this.photoScene.add(group);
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
