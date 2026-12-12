/* Canvas renderer for devices without WebGL. Sprites are shaded from the same 3D meshes. */
(() => {
  'use strict';
  const makeCanvas = (w, h) => Object.assign(document.createElement('canvas'), {width:w, height:h});
  function readBuffer(encoded, Type) {
    if (typeof encoded !== 'string') return encoded;
    const binary = atob(encoded), bytes = new Uint8Array(binary.length);
    for (let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
    return new Type(bytes.buffer);
  }

  function decodePart(part) {
    const vertices = readBuffer(part.positions, Float32Array);
    const triangles = readBuffer(part.indices, Uint32Array);
    const normals = new Float32Array(vertices.length);
    for (let i = 0; i < triangles.length; i += 3) {
      const a=triangles[i]*3, b=triangles[i+1]*3, c=triangles[i+2]*3;
      const ux=vertices[b]-vertices[a], uy=vertices[b+1]-vertices[a+1], uz=vertices[b+2]-vertices[a+2];
      const vx=vertices[c]-vertices[a], vy=vertices[c+1]-vertices[a+1], vz=vertices[c+2]-vertices[a+2];
      const x=uy*vz-uz*vy, y=uz*vx-ux*vz, z=ux*vy-uy*vx;
      for (const j of [a,b,c]) { normals[j]+=x; normals[j+1]+=y; normals[j+2]+=z; }
    }
    for (let i=0; i<normals.length; i+=3) {
      const length = Math.hypot(normals[i],normals[i+1],normals[i+2]) || 1;
      normals[i]/=length; normals[i+1]/=length; normals[i+2]/=length;
    }
    return {...part,vertices,triangles,normals};
  }

  // Resolve the front-most triangle per pixel; interpolate normals for smooth bone surfaces.
  function shadeBone(part, cosine, sine, density, creature) {
    const v=part.vertices, ix=part.triangles, normals=part.normals;
    const nv=v.length/3, U=new Float32Array(nv), V=new Float32Array(nv), D=new Float32Array(nv), light=new Float32Array(nv);
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity,depth=0;
    for (let i=0;i<nv;i++) {
      const k=i*3, x=v[k], y=v[k+1], z=v[k+2];
      const u=cosine*x-sine*z, d=sine*x+cosine*z;
      U[i]=u; V[i]=y; D[i]=d; depth+=d;
      x0=Math.min(x0,u); x1=Math.max(x1,u); y0=Math.min(y0,y); y1=Math.max(y1,y);
      const nx=cosine*normals[k]-sine*normals[k+2], ny=normals[k+1];
      const nz=sine*normals[k]+cosine*normals[k+2];
      light[i]=Math.max(0,Math.min(1,0.22 + 0.65*(-0.47*nx+0.72*ny+0.52*nz) + 0.16*Math.max(0,nz)));
    }
    x0-=1/density; y1+=1/density;
    const w=Math.max(2,Math.ceil((x1-x0)*density)+2), h=Math.max(2,Math.ceil((y1-y0)*density)+2);
    const canvas=makeCanvas(w,h), context=canvas.getContext('2d');
    const pixels=context.createImageData(w,h), data=pixels.data, zBuffer=new Float32Array(w*h).fill(-Infinity);
    const ghost = creature && !part.fixed ? makeCanvas(w,h) : null;
    const ghostPixels = ghost && context.createImageData(w,h);
    for(let i=0;i<nv;i++){U[i]=(U[i]-x0)*density;V[i]=(y1-V[i])*density;}
    for(let i=0;i<ix.length;i+=3){
      const a=ix[i],b=ix[i+1],c=ix[i+2];
      const ax=U[a], ay=V[a], bx=U[b], by=V[b], cx=U[c], cy=V[c];
      const den=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
      if(Math.abs(den)<0.00001)continue;
      const loX=Math.max(0,Math.floor(Math.min(ax,bx,cx))),hiX=Math.min(w-1,Math.ceil(Math.max(ax,bx,cx)));
      const loY=Math.max(0,Math.floor(Math.min(ay,by,cy))),hiY=Math.min(h-1,Math.ceil(Math.max(ay,by,cy)));
      for(let y=loY; y<=hiY; y++)for(let x=loX; x<=hiX; x++){
        const tx=x+0.5-cx,ty=y+0.5-cy;
        const p=((by-cy)*tx+(cx-bx)*ty)/den, q=((cy-ay)*tx+(ax-cx)*ty)/den, r=1-p-q;
        if(p<0 || q<0 || r<0)continue;
        const z=p*D[a]+q*D[b]+r*D[c], n=y*w+x;
        if(z<zBuffer[n]) continue;
        zBuffer[n]=z;
        const g=light[a]*p+light[b]*q+light[c]*r, k=n*4;
        if (creature) {
          data[k]=109+146*g; data[k+1]=92+154*g; data[k+2]=68+146*g;
        } else {
          data[k]=164+83*g; data[k+1]=149+88*g; data[k+2]=121+94*g;
        }
        data[k+3]=255;
        if (ghostPixels) {
          const shade = .43 + g*.57;
          ghostPixels.data[k] = (creature.ghost >> 16) * shade;
          ghostPixels.data[k+1] = ((creature.ghost >> 8) & 255) * shade;
          ghostPixels.data[k+2] = (creature.ghost & 255) * shade;
          ghostPixels.data[k+3] = 255;
        }
      }
    }
    context.putImageData(pixels,0,0);
    if (ghost) ghost.getContext('2d').putImageData(ghostPixels,0,0);
    return {canvas,ghost,x:x0,y:y1,w:w/density,h:h/density,depth:depth/nv,zBuffer,density};
  }

  function depthAt(sprite,u,v) {
    const x=Math.floor((u-sprite.x)*sprite.density);
    const y=Math.floor((sprite.y-v)*sprite.density);
    const {width,height}=sprite.canvas;
    if (x<0 || y<0 || x>=width || y>=height) return -Infinity;
    return sprite.zBuffer[y*width+x];
  }

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const middle = ([low, high]) => low.map((val, i) => (val + high[i]) / 2);

  class FlatBoneWorkbench {
    constructor({canvas, model, onChange, onView}) {
      this.canvas = canvas;
      this.context = canvas.getContext('2d');
      this.model = model;
      this.creature = model.creature ? new window.CreatureAppearance(model) : null;
      // Give the small and large creatures equal cache budgets and detail.
      this.density = this.creature ? 1450 / (model.bounds[1][1] - model.bounds[0][1]) : 790;
      this.onChange = onChange || (() => {});
      this.onView = onView || (() => {});
      this.parts = new Map(model.parts.map(p => [p.id, decodePart(p)]));
      this.fit = new window.OsteoFit(model.parts);
      this.grip = this.motion = null;
      this.weight = 0;
      this.tick = 0;
      this.total = model.parts.filter(p => !p.fixed).length;
      this.center = middle(model.bounds);
      this.lookAt = [...this.center];
      this.placed = new Set();
      this.cache = new Map();
      this.thumbs = new Map();
      this.selected = this.lastId = this.drag = this.held = null;
      this.phase = 'idle';
      this.yaw = 0;
      this.zoom = 1;
      this.hints = false;
      this.touches = new Map();
      this.pinch = null;
      this.frame = null;
      this.disposed = false;
      this.listeners = new AbortController();
      const listen = (object, name, callback, options = {}) =>
        object.addEventListener(name, callback, {...options, signal:this.listeners.signal});

      canvas.style.touchAction = 'none';
      listen(canvas, 'pointerdown', e => this.downOnStage(e));
      listen(canvas, 'contextmenu', e => e.preventDefault());
      listen(canvas, 'pointermove', e => {
        if (!this.drag && !this.pinch && this.selected && e.pointerType === 'mouse' && !e.buttons) {
          this.updateHeld(e.clientX, e.clientY);
        }
      });
      listen(canvas, 'pointerleave', () => {
        if (!this.drag && this.selected && this.held) this.clearHeld();
      });
      listen(window, 'pointermove', e => this.move(e), {passive:false});
      listen(window, 'pointerup', e => this.end(e));
      listen(window, 'pointercancel', e => this.cancelPointer(e));
      listen(window, 'blur', () => this.cancelGesture());
      listen(canvas, 'wheel', e => {
        e.preventDefault();
        this.zoomBy(Math.exp(-clamp(e.deltaY, -160, 160) * .0015), e.clientX, e.clientY);
      }, {passive:false});
      listen(canvas, 'keydown', e => this.key(e));
      this.observer = new ResizeObserver(() => this.invalidate());
      this.observer.observe(canvas);
      this.invalidate();
    }

    get state() {
      return {selected:this.selected, placed:[...this.placed], phase:this.phase, lastId:this.lastId};
    }
    emit(phase, id = this.lastId) {
      if (this.phase === phase && this.lastId === id) return;
      this.phase = phase;
      this.lastId = id;
      this.onChange(this.state);
    }
    descriptor() {
      const box = this.canvas.getBoundingClientRect();
      const [low, high] = this.model.bounds;
      const width = Math.hypot(high[0]-low[0], high[2]-low[2]);
      const baseScale = Math.min(box.height*.85/(high[1]-low[1]), box.width*.85/width);
      const scale = baseScale * this.zoom;
      const cosine = Math.cos(this.yaw), sine = Math.sin(this.yaw);
      const viewX = cosine*this.lookAt[0] - sine*this.lookAt[2];
      return {box, scale, baseScale, cosine, sine, x:box.width*.5-viewX*scale, y:box.height*.5+this.lookAt[1]*scale};
    }
    project(x,y,z,g=this.descriptor()) {
      return {x:g.box.left+g.x+(g.cosine*x-g.sine*z)*g.scale, y:g.box.top+g.y-y*g.scale,
        z:g.sine*x+g.cosine*z};
    }
    fitView(g=this.descriptor()) {
      this.fit.setView((x,y,z) => this.project(x,y,z,g),g.box);
    }
    targetScreen(id) {
      const part = this.parts.get(id);
      if (!part) return null;
      const g = this.descriptor(), p = part.anchor;
      return {x:g.box.left+g.x+(g.cosine*p[0]-g.sine*p[2])*g.scale,
              y:g.box.top+g.y-p[1]*g.scale};
    }
    getTargetScreen(id) { return this.targetScreen(id); }

    // All parts for a particular yaw share one cached view. The original triangles
    // supply both shaded pixels and per-pixel depth for picking overlapping bones.
    sheet(yaw = this.yaw) {
      const key = ((Math.round(yaw*180/Math.PI)%360)+360)%360;
      if (!this.cache.has(key)) {
        if (this.cache.size >= 3) this.cache.delete(this.cache.keys().next().value);
        const list = new Map(), c = Math.cos(yaw), s = Math.sin(yaw);
        this.parts.forEach((p, id) => list.set(id, shadeBone(p,c,s,this.density,this.creature)));
        this.cache.set(key,list);
      }
      return this.cache.get(key);
    }
    looseAngle(id) {
      const tilt = /^(femur|tibia|fibula|humerus|radius|ulna)/i.test(id) ? .91 : .22;
      return id.endsWith('L') ? -tilt : tilt;
    }
    thumbLayout(id) {
      const sprite = this.sheet(0).get(id);
      const angle = this.looseAngle(id);
      const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
      const {width:w,height:h} = sprite.canvas;
      return {sprite, angle, scale:Math.min(202/(w*c+h*s),114/(h*c+w*s))};
    }
    thumbnail(id) {
      if (this.thumbs.has(id)) return this.thumbs.get(id);
      if (!this.parts.has(id)) return '';
      const {sprite,angle,scale} = this.thumbLayout(id);
      const canvas=makeCanvas(240,132), ctx=canvas.getContext('2d');
      ctx.translate(120,66);
      ctx.rotate(angle);
      ctx.scale(scale,scale);
      ctx.drawImage(sprite.canvas,-sprite.canvas.width/2,-sprite.canvas.height/2);
      const data = canvas.toDataURL('image/png');
      this.thumbs.set(id,data);
      return data;
    }
    // Invert object-fit: contain and the thumbnail camera, then read the front
    // surface. A grip on the distal end remains at that end through the drag.
    trayGrip(id,e) {
      const img=e.currentTarget?.querySelector?.('.thumb img');
      if (!img) return null;
      const rect=img.getBoundingClientRect(), fit=Math.min(rect.width/240,rect.height/132);
      if (!fit || e.clientX<rect.left || e.clientX>rect.right || e.clientY<rect.top || e.clientY>rect.bottom) return null;
      const {sprite,angle,scale}=this.thumbLayout(id);
      const dx=(e.clientX-rect.left-rect.width/2)/(fit*scale);
      const dy=(e.clientY-rect.top-rect.height/2)/(fit*scale);
      const cos=Math.cos(angle), sin=Math.sin(angle);
      const {width:w,height:h}=sprite.canvas;
      const x=dx*cos+dy*sin+w/2, y=dy*cos-dx*sin+h/2;
      // A few CSS pixels of edge tolerance lets thin shafts be held on touchscreens.
      const margin=Math.min(18,(e.pointerType==='touch'?4:2)/(fit*scale));
      let smallest=margin*margin, grip=null;
      for (let row=Math.max(0,Math.floor(y-margin));row<=Math.min(h-1,Math.ceil(y+margin));row++) {
        for (let col=Math.max(0,Math.floor(x-margin));col<=Math.min(w-1,Math.ceil(x+margin));col++) {
          const depth=sprite.zBuffer[row*w+col], d=(row+.5-y)**2+(col+.5-x)**2;
          if (d>smallest || !Number.isFinite(depth)) continue;
          smallest=d;
          grip=[sprite.x+(col+.5)/sprite.density,sprite.y-(row+.5)/sprite.density,depth];
        }
      }
      return grip;
    }

    select(id) {
      const part = this.parts.get(id);
      if (!part || part.fixed || this.placed.has(id)) return false;
      this.held = this.drag = this.grip = null;
      this.weight = 0;
      this.selected = id;
      this.emit('selected',id);
      this.invalidate();
      return true;
    }
    beginDrag(id,e) {
      if (e.button !== 0 || this.drag || this.pinch || !this.parts.has(id)) return;
      const grip = this.trayGrip(id,e);
      if (!this.select(id)) return;
      this.grip = grip;
      this.capture(e,'tray');
    }
    capture(e,source) {
      this.drag = {source, pointer:e.pointerId, x:e.clientX, y:e.clientY,
        lastX:e.clientX, lastY:e.clientY, angle:this.yaw, moved:false, touch:e.pointerType==='touch'};
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
      e.preventDefault();
    }
    downOnStage(e) {
      if (e.pointerType === 'touch') {
        this.touches.set(e.pointerId, {x:e.clientX,y:e.clientY});
        if (this.touches.size === 2) {
          this.drag = null;
          this.clearHeld();
          this.pinch = this.pinchGeometry();
          this.canvas.setPointerCapture(e.pointerId);
          e.preventDefault();
          return;
        }
      }
      if (this.drag || this.pinch || ![0,1,2].includes(e.button)) return;
      this.canvas.focus({preventScroll:true});
      const pan = e.button === 1 || (e.button === 0 && e.shiftKey);
      const source = pan ? 'pan' : (this.selected && e.button === 0 ? 'stage' : 'orbit');
      this.capture(e,source);
      if (source === 'stage') {
        this.grip=null;
        this.updateHeld(e.clientX,e.clientY);
        if (!this.held?.near && !this.frontPart(e.clientX,e.clientY)) this.drag.source = 'maybeOrbit';
      }
    }
    pinchGeometry() {
      const [a,b] = this.touches.values();
      return {x:(a.x+b.x)/2, y:(a.y+b.y)/2, distance:Math.max(1,Math.hypot(a.x-b.x, a.y-b.y))};
    }
    move(e) {
      if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if (this.pinch && this.touches.size >= 2) {
        const prev = this.pinch, next = this.pinchGeometry();
        this.zoomBy(next.distance/prev.distance, prev.x, prev.y);
        this.panBy(next.x-prev.x, next.y-prev.y);
        this.pinch = next;
        e.preventDefault();
        return;
      }
      const d = this.drag;
      if (!d || d.pointer !== e.pointerId) return;
      if (Math.hypot(e.clientX-d.x,e.clientY-d.y) > 5) d.moved = true;
      if (d.moved && d.source === 'maybeOrbit') {
        d.source = 'orbit';
        this.clearHeld();
      }
      if (d.source === 'pan') {
        this.panBy(e.clientX-d.lastX,e.clientY-d.lastY);
      } else if (d.source === 'orbit') {
        const yaw = d.angle - Math.round((e.clientX-d.x)/17)*Math.PI/12;
        if (d.moved && yaw !== this.yaw) {
          this.yaw = yaw;
          this.onView('自由视角');
          this.invalidate();
        }
      } else if (d.moved || d.source === 'stage') {
        this.updateHeld(e.clientX,e.clientY);
      }
      d.lastX = e.clientX;
      d.lastY = e.clientY;
      if (e.cancelable) e.preventDefault();
    }

    frontPart(x,y, g = this.descriptor()) {
      const u = (x-g.box.left-g.x)/g.scale, v = (g.y-y+g.box.top)/g.scale;
      let nearest = -Infinity, id = null;
      for (const [candidate, s] of this.sheet()) {
        const depth = depthAt(s,u,v);
        if (depth>nearest) { nearest = depth; id = candidate; }
      }
      return id;
    }
    updateHeld(x,y) {
      if (!this.selected) return;
      const g=this.descriptor(), b=g.box;
      if (x<b.left || x>b.right || y<b.top || y>b.bottom) {
        this.held=null; this.weight=0;
        this.emit('dragging',this.selected);this.invalidate();
        return;
      }
      this.fitView(g);
      const match=this.fit.sample(this.selected,x,y,{
        wasReady:!!this.held?.near, grip:this.grip, touch:!!this.drag?.touch
      });
      this.held={x,y,near:match.ready,strength:match.strength};
      this.emit(match.ready?'aligned':'dragging',this.selected);
      this.invalidate();
    }
    clearHeld() {
      this.held = this.grip = null;
      this.weight = 0;
      if (this.selected) this.emit('selected',this.selected);
      this.invalidate();
    }
    end(e) {
      this.touches.delete(e.pointerId);
      if (this.pinch) { if(this.touches.size<2) this.pinch=null; return; }
      const d = this.drag;
      if (!d || d.pointer !== e.pointerId) return;
      if (d.source === 'orbit' || d.source === 'pan' || (d.source==='tray' && !d.moved)) {
        this.drag=this.grip=null;
        return;
      }
      const id = this.selected;
      if (!id) { this.drag=null; return; }
      this.updateHeld(e.clientX,e.clientY);
      this.drag=null;
      if (this.held?.near) this.place(id);
      else {
        this.releaseMotion(id,false);
        this.held=this.grip=null; this.weight=0;
        this.emit('wrong',id); this.invalidate();
      }
    }
    place(id) {
      if (!this.parts.has(id) || this.parts.get(id).fixed || this.placed.has(id)) return;
      this.releaseMotion(id,true);
      this.placed.add(id);
      this.selected = this.held = this.drag = this.grip = null;
      this.weight=0;
      this.emit(this.placed.size === this.total ? 'complete':'placed',id);
      this.invalidate();
    }
    cancelPointer(e) {
      this.touches.delete(e.pointerId);
      if (this.pinch || this.drag?.pointer===e.pointerId) this.cancelGesture();
    }
    cancelGesture() {
      this.touches.clear();
      this.drag = this.pinch = null;
      this.clearHeld();
    }
    key(e) {
      if (e.key === 'Escape') {
        this.selected = this.held = this.drag = this.grip = null;
        this.weight=0;
        this.emit(this.placed.size===this.total ? 'complete':'idle',null);
        this.invalidate();
        return;
      }
      if (!this.selected) return;
      const step = e.shiftKey ? 2 : 11;
      const differences = {ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]};
      if (differences[e.key]) {
        const box = this.canvas.getBoundingClientRect();
        const target = this.targetScreen(this.selected);
        const prev = this.held || {x:clamp(target.x+50,box.left+3,box.right-3),y:clamp(target.y+25,box.top+3,box.bottom-3)};
        const [dx,dy] = differences[e.key];
        this.updateHeld(prev.x+dx,prev.y+dy);
        e.preventDefault();
      } else if (e.key==='Enter' || e.key===' ') {
        if (this.held?.near) this.place(this.selected);
        else this.emit('wrong',this.selected);
        e.preventDefault();
      }
    }

    restorePlaced(ids) {
      this.placed = new Set([...ids].filter(id=>this.parts.has(id) && !this.parts.get(id).fixed));
      this.selected = this.lastId = this.held = this.drag = this.pinch = this.grip = this.motion = null;
      this.weight=0;
      this.touches.clear();
      this.phase = this.total && this.placed.size===this.total ? 'complete':'idle';
      this.onChange(this.state);
      this.invalidate();
    }
    reset() { this.restorePlaced([]); }
    setHints(enabled) { this.hints=!!enabled; this.invalidate(); }
    resetView() {
      this.yaw = 0; this.zoom = 1; this.lookAt = [...this.center];
      this.clearHeld(); this.onView('正面');
    }
    setView(name) {
      this.yaw = name==='back' ? Math.PI : name==='side' || name==='left' ? Math.PI/2 : name==='right' ? -Math.PI/2 : 0;
      this.clearHeld();
      this.onView(name==='back' ? '背面' : this.yaw===0 ? '正面' : '侧面');
    }
    panBy(dx,dy) {
      const g = this.descriptor();
      if (!g.scale) return;
      this.lookAt[0] -= dx*g.cosine/g.scale;
      this.lookAt[1] += dy/g.scale;
      this.lookAt[2] += dx*g.sine/g.scale;
      this.invalidate();
    }
    zoomBy(factor, x, y) {
      const before = this.descriptor(), old = this.zoom;
      this.zoom = clamp(old*factor,.7,7);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        const ratio = this.zoom/old;
        this.panBy((1-ratio)*(x-before.box.left-before.box.width/2),
                   (1-ratio)*(y-before.box.top-before.box.height/2));
      }
      this.invalidate();
    }
    focusPart(id) {
      const part = this.parts.get(id);
      if (!part) return false;
      const g = this.descriptor(), [low,high] = part.bounds;
      if (!g.baseScale) return false;
      const width = Math.abs(g.cosine)*(high[0]-low[0])+Math.abs(g.sine)*(high[2]-low[2]);
      const h = Math.max(high[1]-low[1],.04);
      this.zoom = clamp(Math.min(g.box.width*.58/Math.max(width,.04),g.box.height*.57/h)/g.baseScale,1,7);
      const center = middle(part.bounds);
      this.lookAt = center.map((v,i)=>v*.65+part.anchor[i]*.35);
      this.clearHeld();
      return true;
    }
    invalidate() {
      if (this.disposed || this.frame !== null) return;
      this.frame = requestAnimationFrame(()=>{
        this.frame = null;
        if (!this.disposed) this.draw();
      });
    }
    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      this.listeners.abort();
      this.observer.disconnect();
      if (this.frame !== null) cancelAnimationFrame(this.frame);
      this.frame = this.drag = this.pinch = this.held = this.grip = this.motion = this.fit = null;
      this.touches.clear(); this.cache.clear(); this.thumbs.clear(); this.parts.clear();
    }
    spriteCenter(sprite,g) {
      return {x:g.x+(sprite.x+sprite.w/2)*g.scale,y:g.y-(sprite.y-sprite.h/2)*g.scale};
    }
    freePose(id,g,s,weight) {
      const part=this.parts.get(id), center=this.spriteCenter(s,g);
      const grasp=this.grip || middle(part.bounds);
      const p=this.project(...grasp,g);
      const angle=this.looseAngle(id)*(1-weight);
      const ax=p.x-g.box.left-center.x, ay=p.y-g.box.top-center.y;
      const cos=Math.cos(angle), sin=Math.sin(angle);
      // Guide the exact material point in the hand, then solve for the image
      // center at the current rotation. Blending centers swings long bones wide.
      const contactX=this.held.x-g.box.left+(p.x-this.held.x)*weight;
      const contactY=this.held.y-g.box.top+(p.y-3-this.held.y)*weight;
      return {x:contactX-ax*cos+ay*sin,y:contactY-ax*sin-ay*cos,angle};
    }
    paintSprite(s,g,pose,shadow,alpha=1) {
      const c=this.context;
      c.save();
      c.globalAlpha=alpha;
      c.translate(pose.x,pose.y); c.rotate(pose.angle);
      if (shadow) {
        c.shadowColor='rgba(42,54,43,.28)'; c.shadowBlur=5; c.shadowOffsetY=2;
      }
      c.drawImage(s.canvas,-s.w*g.scale/2,-s.h*g.scale/2,s.w*g.scale,s.h*g.scale);
      c.restore();
    }
    releaseMotion(id,seat) {
      if (!this.held) return;
      const g=this.descriptor(), sprite=this.sheet().get(id);
      this.motion={id,seat,from:this.freePose(id,g,sprite,this.weight),time:performance.now()};
    }
    highlight(sprite) {
      if (!sprite.highlight) {
        const {width,height}=sprite.canvas, mask=makeCanvas(width,height);
        const c=mask.getContext('2d');
        c.drawImage(sprite.canvas,0,0);
        c.globalCompositeOperation='source-in';c.fillStyle=this.creature?.accent ?? '#4b9276';c.fillRect(0,0,width,height);
        sprite.highlight=mask;
      }
      return sprite.highlight;
    }
    drawEyes(now,g,sprites) {
      const ready = this.phase === 'complete' && !this.motion;
      const size = this.creature.eyeSize(now,ready) * g.scale;
      if (!ready) return;
      if (size !== this.creature.diameter * g.scale) this.invalidate();
      if (size <= 0 || g.cosine <= 0) return;
      for (const [x,y,z] of this.creature.eyes) {
        const u = g.cosine*x - g.sine*z;
        const depth = g.sine*x + g.cosine*z;
        const hidden = sprites.some(([,sprite]) => depthAt(sprite,u,y) > depth);
        if (!hidden) {
          this.context.drawImage(this.creature.spark, g.x + u*g.scale - size/2,
            g.y - y*g.scale - size/2, size, size);
        }
      }
    }
    draw() {
      const g = this.descriptor(), {box,scale} = g, c = this.context, dpr = Math.min(2,devicePixelRatio||1);
      if (!box.width || !box.height) return;
      const w = Math.round(box.width*dpr), h = Math.round(box.height*dpr);
      if (this.canvas.width!==w || this.canvas.height!==h) { this.canvas.width=w; this.canvas.height=h; }
      c.setTransform(dpr,0,0,dpr,0,0);
      c.clearRect(0,0,box.width,box.height);
      const now=performance.now(), dt=this.tick?Math.min(.07,(now-this.tick)/1000):1/60;
      this.tick=now;
      const sprites = this.sheet(), sorted = [...sprites].sort((a,b)=>a[1].depth-b[1].depth);
      // The target itself lights up, following horns, shafts and articular surfaces.
      for (const [id,s] of sorted) {
        if (this.motion?.seat && this.motion.id===id) continue;
        const part=this.parts.get(id), x=g.x+s.x*scale,y=g.y-s.y*scale;
        const installed = part.fixed || this.placed.has(id);
        c.globalAlpha = installed ? 1 : this.creature ? .52 : .38;
        c.drawImage(installed ? s.canvas : s.ghost || s.canvas,x,y,s.w*scale,s.h*scale);
        if (id===this.selected && (this.hints || this.weight>.02)) {
          c.globalAlpha=Math.max(this.hints ? .32 : 0,this.weight*.42) * (this.creature ? 1.65 : 1);
          c.drawImage(this.highlight(s),x,y,s.w*scale,s.h*scale);
        }
      }
      c.globalAlpha = 1;
      if (this.creature?.spark) this.drawEyes(now,g,sorted);
      if (this.motion) {
        const m=this.motion,s=sprites.get(m.id), dest=this.spriteCenter(s,g), a=m.from;
        const t=clamp((now-m.time)/(m.seat?165:105),0,1);
        const k=1-(1-t)**3;
        const pose=m.seat?{x:a.x+(dest.x-a.x)*k,y:a.y+(dest.y-a.y)*k,angle:a.angle*(1-k)}:
          {x:a.x,y:a.y-4*k,angle:a.angle};
        this.paintSprite(s,g,pose,m.seat&&t<.6,m.seat?1:1-k);
        if (t===1) this.motion=null;
        this.invalidate();
      }
      if (!this.selected || !this.held) return;
      const target=this.held.strength;
      this.weight+=(target-this.weight)*(1-Math.exp(-18*dt));
      if (Math.abs(target-this.weight)<.001) this.weight=target;
      const sprite=sprites.get(this.selected);
      this.paintSprite(sprite,g,this.freePose(this.selected,g,sprite,this.weight),true);
      if (this.weight!==target) this.invalidate();
    }
  }
  window.FlatBoneWorkbench = FlatBoneWorkbench;
})();
