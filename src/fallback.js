/* Canvas renderer for devices without WebGL. Sprites are shaded from the same 3D meshes. */
(() => {
  'use strict';
  const TAU = 2 * Math.PI;
  const makeCanvas = (w, h) => Object.assign(document.createElement('canvas'), {width:w, height:h});
  function readBuffer(encoded, Type) {
    const bytes = Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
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
  function shadeBone(part, cosine, sine) {
    const density=790, v=part.vertices, ix=part.triangles, normals=part.normals;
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
        data[k]=164+83*g; data[k+1]=149+88*g; data[k+2]=121+94*g; data[k+3]=255;
      }
    }
    context.putImageData(pixels,0,0);
    return {canvas,x:x0,y:y1,w:w/density,h:h/density,depth:depth/nv};
  }

  class FlatBoneWorkbench {
    constructor({canvas,model,onChange,onView}) {
      this.canvas=canvas; this.context=canvas.getContext('2d'); this.model=model;
      this.onChange=onChange || (() => {}); this.onView=onView || (()=>{});
      this.parts=new Map(model.parts.map(p=>[p.id,decodePart(p)])); this.placed=new Set();
      this.cache=new Map(); this.thumbs=new Map(); this.selected=null; this.lastId=null; this.phase='idle';
      this.yaw=0; this.zoom=1; this.hints=false; this.drag=null; this.held=null; this.angle=0;
      this.drawQueued=false; this.floor=model.bounds[0][1]; this.ceiling=model.bounds[1][1];
      canvas.style.touchAction='none';
      canvas.addEventListener('pointerdown',e=>this.downOnStage(e));
      canvas.addEventListener('pointermove',e=>{
        if(!this.drag && this.selected && e.pointerType!=='touch') this.updateHeld(e.clientX,e.clientY);
      });
      canvas.addEventListener('pointerleave',()=>{
        if(!this.drag && this.selected && this.held){
          this.held=null; this.emit('selected',this.selected); this.invalidate();
        }
      });
      window.addEventListener('pointermove',e=>this.move(e),{passive:false});
      window.addEventListener('pointerup',e=>this.end(e));
      window.addEventListener('pointercancel',e=>this.cancelPointer(e));
      window.addEventListener('blur',()=>{if(this.drag)this.cancelPointer({pointerId:this.drag.pointer});});
      canvas.addEventListener('wheel',e=>{ e.preventDefault(); this.zoomBy(e.deltaY<0?1.09:1/1.09); },{passive:false});
      canvas.addEventListener('keydown',e=>this.key(e));
      this.observer=new ResizeObserver(()=>this.invalidate()); this.observer.observe(canvas);
      this.invalidate();
    }
    get state(){return {selected:this.selected, placed:Array.from(this.placed),phase:this.phase,lastId:this.lastId};}
    emit(phase,id=this.lastId){
      if (this.phase===phase && this.lastId===id)return;
      this.phase=phase; this.lastId=id; this.onChange(this.state);
    }
    descriptor(){
      const box=this.canvas.getBoundingClientRect(), height=this.ceiling-this.floor;
      const scale=Math.min(box.height*.81/height,box.width/(height*.64))*this.zoom;
      return {box,scale,x:box.width/2,y:box.height*.5+(this.ceiling+this.floor)*scale*.5};
    }
    projection(p,layout){
      return {x:layout.x+(Math.cos(this.yaw)*p[0]-Math.sin(this.yaw)*p[2])*layout.scale,y:layout.y-p[1]*layout.scale};
    }
    targetScreen(id){
      const g=this.descriptor(),p=this.projection(this.parts.get(id).anchor,g);
      return {x:p.x+g.box.left,y:p.y+g.box.top};
    }
    sheet(yaw=this.yaw){
      const key=Math.round(yaw*180/Math.PI);
      if(!this.cache.has(key)){
        if(this.cache.size>=5)this.cache.delete(this.cache.keys().next().value);
        const list=new Map(),c=Math.cos(yaw),s=Math.sin(yaw);
        this.parts.forEach((part,id)=>list.set(id,shadeBone(part,c,s)));
        this.cache.set(key,list);
      }
      return this.cache.get(key);
    }
    thumbnail(id){
      if(this.thumbs.has(id))return this.thumbs.get(id);
      const sprite=this.sheet(0).get(id).canvas, can=makeCanvas(240,132), c=can.getContext('2d');
      const angle=id.startsWith('patella')?0.1:0.96;
      const cs=Math.abs(Math.cos(angle)),sn=Math.abs(Math.sin(angle));
      const s=Math.min(200/(sprite.width*cs+sprite.height*sn),112/(sprite.height*cs+sprite.width*sn));
      c.translate(120,66);c.rotate(angle);c.scale(s,s);c.drawImage(sprite,-sprite.width/2,-sprite.height/2);
      const data=can.toDataURL('image/png'); this.thumbs.set(id,data);return data;
    }
    select(id){
      if(!this.parts.has(id)||this.parts.get(id).fixed||this.placed.has(id))return;
      this.held=null; this.drag=null; this.selected=id; this.emit('selected',id); this.invalidate();
    }
    beginDrag(id,e){
      if(e.button!==0||this.drag||!this.parts.has(id)||this.placed.has(id))return;
      this.select(id);this.capture(e,'tray');
    }
    capture(e,source){
      this.drag={source,pointer:e.pointerId,x:e.clientX,y:e.clientY,angle:this.yaw,moved:false};
      try{e.currentTarget.setPointerCapture(e.pointerId);}catch{}
      e.preventDefault();
    }
    downOnStage(e){
      if(e.button!==0||this.drag)return;
      this.canvas.focus({preventScroll:true});
      this.capture(e,this.selected?'stage':'orbit');
      if(this.selected)this.updateHeld(e.clientX,e.clientY);
    }
    move(e){
      const d=this.drag;
      if(!d||d.pointer!==e.pointerId)return;
      if(Math.hypot(e.clientX-d.x,e.clientY-d.y)>5)d.moved=true;
      if(d.source==='orbit'){
        if(d.moved){
          const offset=Math.round((e.clientX-d.x)/17)*Math.PI/12;
          if(d.angle+offset!==this.yaw){this.yaw=d.angle+offset;this.onView('自由视角');this.invalidate();}
        }
      }else if(d.moved || d.source==='stage')this.updateHeld(e.clientX,e.clientY);
      if(e.cancelable)e.preventDefault();
    }
    within(id,x,y){
      const target=this.targetScreen(id),distance=Math.hypot(x-target.x,y-target.y);
      const g=this.descriptor(), tolerance=Math.max(13,Math.min(33,0.048*g.scale));
      if(distance>tolerance)return false;
      for(const part of this.parts.values()){
        if(part.fixed||part.id===id)continue;
        const other=this.targetScreen(part.id);
        if(Math.hypot(other.x-x,other.y-y)+1.5<distance)return false;
      }
      return true;
    }
    updateHeld(x,y){
      const near=this.within(this.selected,x,y);
      if(!this.held)this.angle=-0.65;
      this.held={x,y,near};
      this.emit(near?'aligned':'dragging',this.selected);this.invalidate();
    }
    end(e){
      const d=this.drag;if(!d||d.pointer!==e.pointerId)return;
      if(d.source==='orbit'){this.drag=null;return;}
      if(d.source==='tray'&&!d.moved && !this.held){this.drag=null;return;}
      const id=this.selected;
      this.updateHeld(e.clientX,e.clientY);
      this.drag=null;
      if(this.held.near)this.place(id);
      else {this.held=null;this.emit('wrong',id);this.invalidate();}
    }
    place(id){
      this.placed.add(id);this.selected=null;this.held=null;this.drag=null;
      const remaining=Array.from(this.parts.values()).some(p=>!p.fixed&&!this.placed.has(p.id));
      this.emit(remaining?'placed':'complete',id);this.invalidate();
    }
    cancelPointer(e){
      if(!this.drag || this.drag.pointer!==e.pointerId)return;
      this.held=null;this.drag=null;this.emit(this.selected?'selected':'idle',this.selected);this.invalidate();
    }
    key(e){
      if(e.key==='Escape'){this.selected=null;this.drag=null;this.held=null;this.emit('idle',null);this.invalidate();return;}
      if(!this.selected)return;
      const step=e.shiftKey?2:11, differences={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]};
      if(differences[e.key]){
        const box=this.canvas.getBoundingClientRect(), prev=this.held || {x:box.left+box.width*.5,y:box.top+box.height*.5};
        const [dx,dy]=differences[e.key];this.updateHeld(prev.x+dx,prev.y+dy);e.preventDefault();
      }else if(e.key==='Enter'||e.key===' '){
        if(this.held?.near)this.place(this.selected);
        else this.emit('wrong',this.selected);
        e.preventDefault();
      }
    }
    reset(){this.placed.clear();this.selected=null;this.held=null;this.drag=null;this.emit('idle',null);this.invalidate();}
    setHints(enabled){this.hints=!!enabled;this.invalidate();}
    resetView(){this.yaw=0;this.zoom=1;this.onView('正面');this.invalidate();}
    setView(name){
      this.yaw=name==='back'?Math.PI:name==='side'?Math.PI/2:0;
      this.onView(name==='back'?'背面':name==='side'?'侧面':'正面');this.invalidate();
    }
    zoomBy(factor){this.zoom=Math.max(.65,Math.min(2.25,this.zoom*factor));this.invalidate();}
    invalidate(){if(!this.drawQueued){this.drawQueued=true;requestAnimationFrame(()=>{this.drawQueued=false;this.draw();});}}
    draw(){
      const g=this.descriptor(),{box,scale}=g, c=this.context, dpr=Math.min(2,devicePixelRatio||1);
      if(!box.width||!box.height)return;
      const w=Math.round(box.width*dpr),h=Math.round(box.height*dpr);
      if(this.canvas.width!==w||this.canvas.height!==h){this.canvas.width=w;this.canvas.height=h;}
      c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,box.width,box.height);
      const sprites=this.sheet(), positions=Array.from(sprites).sort((a,b)=>a[1].depth-b[1].depth);
      for(const [id,s] of positions){
        const part=this.parts.get(id);
        c.globalAlpha=part.fixed||this.placed.has(id)?1:.38;
        c.drawImage(s.canvas,g.x+s.x*scale,g.y-s.y*scale,s.w*scale,s.h*scale);
      }
      c.globalAlpha=1;
      if(!this.selected)return;
      const t=this.targetScreen(this.selected), u=t.x-box.left,v=t.y-box.top;
      if(this.hints || this.held?.near){
        c.save();c.strokeStyle='#47806e';c.lineWidth=1.5;c.setLineDash(this.held?.near?[]:[3,4]);
        c.beginPath();c.arc(u,v,this.held?.near?13:18,0,TAU);c.stroke();c.restore();
      }
      if(!this.held)return;
      const s=sprites.get(this.selected), tx=this.held.near?u:this.held.x-box.left,ty=this.held.near?v:this.held.y-box.top;
      const targetAngle=this.held.near?0:-.65;
      this.angle+=(targetAngle-this.angle)*.23;
      c.save();c.translate(tx,ty);c.rotate(this.angle);c.shadowColor='rgba(43,57,46,.24)';c.shadowBlur=5;c.shadowOffsetY=3;
      c.drawImage(s.canvas,g.x+s.x*scale-u,g.y-s.y*scale-v,s.w*scale,s.h*scale);c.restore();
      if(Math.abs(targetAngle-this.angle)>.003)this.invalidate();
    }
  }
  window.FlatBoneWorkbench=FlatBoneWorkbench;
})();
