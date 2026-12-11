// Screen-space surface matching for orthographic views. All dimensions here are CSS pixels.
(() => {
  'use strict';

  const CELL = 24;
  const MARGIN = 64;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function eased(start, end, value) {
    const t = clamp((value - start) / (end - start), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function arrayFrom(value, Type) {
    if (typeof value !== 'string') return value;
    const raw = atob(value);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new Type(bytes.buffer);
  }

  function projected(point) {
    return [point.x ?? point[0], point.y ?? point[1], point.depth ?? point.z ?? point[2] ?? 0];
  }

  // The barycentric coordinates return a genuine 3D grip on the closest triangle.
  // For edge-on triangles, projection to their three edges still gives a valid contact.
  function testTriangle(geometry, i, x, y, hit) {
    const {indices, screen} = geometry;
    const a = indices[i] * 3, b = indices[i+1] * 3, c = indices[i+2] * 3;
    const ax = screen[a], ay = screen[a+1], bx = screen[b], by = screen[b+1];
    const cx = screen[c], cy = screen[c+1];
    const abx = bx-ax, aby = by-ay, acx = cx-ax, acy = cy-ay, px = x-ax, py = y-ay;
    const cross = abx*acy - aby*acx;

    let u = 0, v = 0, nearestSq = Infinity;
    if (Math.abs(cross) > 1e-7) {
      u = (px*acy - py*acx)/cross;
      v = (abx*py - aby*px)/cross;
      if (u >= 0 && v >= 0 && u+v <= 1) nearestSq = 0;
    }
    if (nearestSq !== 0) {
      if (hit.sq === 0) return;
      const t = clamp((px*abx + py*aby)/(abx*abx + aby*aby || 1), 0, 1);
      let dx = px-t*abx, dy = py-t*aby;
      nearestSq = dx*dx+dy*dy; u = t; v = 0;
      const bcx = cx-bx, bcy=cy-by;
      const s = clamp(((x-bx)*bcx+(y-by)*bcy)/(bcx*bcx+bcy*bcy || 1),0,1);
      dx = x-bx-s*bcx; dy = y-by-s*bcy;
      const nextSq = dx*dx+dy*dy;
      if (nextSq < nearestSq) { nearestSq=nextSq; u=1-s; v=s; }
      const r = clamp((px*acx+py*acy)/(acx*acx+acy*acy || 1),0,1);
      dx=px-r*acx; dy=py-r*acy;
      const lastSq=dx*dx+dy*dy;
      if (lastSq < nearestSq) { nearestSq=lastSq; u=0; v=r; }
    }
    if (nearestSq > hit.sq + 1e-6) return;
    const depth = screen[a+2] + u*(screen[b+2]-screen[a+2]) + v*(screen[c+2]-screen[a+2]);
    if (Math.abs(nearestSq-hit.sq) <= 1e-6 && depth <= hit.depth) return;
    hit.sq=nearestSq; hit.depth=depth; hit.i=i; hit.u=u; hit.v=v;
  }

  class OsteoFit {
    constructor(parts) {
      this.parts = new Map(parts.map(p => [p.id, p]));
      this.source = new Map();
      this.viewMeshes = new Map();
      this.shapes = new Map();
      this.signature = null;
      this.serial = 0;
    }

    setView(project, rect) {
      const o = projected(project(0,0,0));
      const basis = [project(1,0,0), project(0,1,0), project(0,0,1)]
        .map(p => projected(p).map((v,i) => v-o[i]));
      const left=rect.left ?? rect.x ?? 0, top=rect.top ?? rect.y ?? 0;
      const sig = [...o,...basis.flat(),left,top,rect.width,rect.height];
      if (this.signature && sig.every((v,i) => Math.abs(v-this.signature[i]) < 1e-6)) return;
      this.signature=sig;
      this.origin=o; this.basis=basis;
      this.depthScale=Math.hypot(basis[0][2],basis[1][2],basis[2][2]);
      this.depthMargin=.002*this.depthScale;
      this.viewMeshes.clear(); this.shapes.clear();
      this.gridX=Math.floor((left-MARGIN)/CELL);
      this.gridY=Math.floor((top-MARGIN)/CELL);
      this.cols=Math.ceil((left+rect.width+MARGIN)/CELL)-this.gridX+1;
      this.rows=Math.ceil((top+rect.height+MARGIN)/CELL)-this.gridY+1;
    }

    project(x,y,z) {
      const [a,b,c]=this.basis, o=this.origin;
      return [o[0]+x*a[0]+y*b[0]+z*c[0],o[1]+x*a[1]+y*b[1]+z*c[1],o[2]+x*a[2]+y*b[2]+z*c[2]];
    }

    shape(part) {
      if (this.shapes.has(part.id)) return this.shapes.get(part.id);
      const [lo,hi]=part.bounds;
      let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
      for (const x of [lo[0],hi[0]]) for (const y of [lo[1],hi[1]]) for (const z of [lo[2],hi[2]]) {
        const p=this.project(x,y,z);
        x0=Math.min(x0,p[0]); x1=Math.max(x1,p[0]); y0=Math.min(y0,p[1]); y1=Math.max(y1,p[1]);
      }
      const entry={x0,x1,y0,y1,anchor:this.project(...part.anchor), short:Math.min(x1-x0,y1-y0), long:Math.max(x1-x0,y1-y0)};
      this.shapes.set(part.id,entry);
      return entry;
    }

    mesh(part) {
      if (this.viewMeshes.has(part.id)) return this.viewMeshes.get(part.id);
      if (!this.source.has(part.id)) {
        this.source.set(part.id,{
          vertices:arrayFrom(part.positions,Float32Array),
          indices:arrayFrom(part.indices,Uint32Array)
        });
      }
      const {vertices,indices}=this.source.get(part.id);
      const screen=new Float64Array(vertices.length), cells=new Map();
      const [a,b,c]=this.basis, o=this.origin;
      for (let k=0;k<vertices.length;k+=3) {
        const x=vertices[k],y=vertices[k+1],z=vertices[k+2];
        screen[k]=o[0]+x*a[0]+y*b[0]+z*c[0];
        screen[k+1]=o[1]+x*a[1]+y*b[1]+z*c[1];
        screen[k+2]=o[2]+x*a[2]+y*b[2]+z*c[2];
      }
      for (let i=0;i<indices.length;i+=3) {
        const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3;
        const ix0=Math.max(0,Math.floor(Math.min(screen[a],screen[b],screen[c])/CELL)-this.gridX);
        const ix1=Math.min(this.cols-1,Math.floor(Math.max(screen[a],screen[b],screen[c])/CELL)-this.gridX);
        const iy0=Math.max(0,Math.floor(Math.min(screen[a+1],screen[b+1],screen[c+1])/CELL)-this.gridY);
        const iy1=Math.min(this.rows-1,Math.floor(Math.max(screen[a+1],screen[b+1],screen[c+1])/CELL)-this.gridY);
        for (let iy=iy0;iy<=iy1;iy++) for (let ix=ix0;ix<=ix1;ix++) {
          const key=iy*this.cols+ix;
          let bucket=cells.get(key);
          if (!bucket) {bucket=[]; cells.set(key,bucket);}
          bucket.push(i);
        }
      }
      const mesh={vertices,indices,screen,cells,marks:new Uint32Array(indices.length/3)};
      this.viewMeshes.set(part.id,mesh);
      return mesh;
    }

    nearest(part,x,y,radius) {
      const b=this.shape(part);
      if (x < b.x0-radius || x > b.x1+radius || y < b.y0-radius || y > b.y1+radius) return null;
      const mesh=this.mesh(part), serial=++this.serial;
      const firstX=Math.max(0,Math.floor((x-radius)/CELL)-this.gridX);
      const lastX=Math.min(this.cols-1,Math.floor((x+radius)/CELL)-this.gridX);
      const firstY=Math.max(0,Math.floor((y-radius)/CELL)-this.gridY);
      const lastY=Math.min(this.rows-1,Math.floor((y+radius)/CELL)-this.gridY);
      const hit={i:-1,sq:radius*radius,depth:-Infinity,u:0,v:0};
      for (let iy=firstY;iy<=lastY;iy++) for (let ix=firstX;ix<=lastX;ix++) {
        const faces=mesh.cells.get(iy*this.cols+ix);
        if (!faces) continue;
        for (const i of faces) {
          const f=i/3;
          if (mesh.marks[f]===serial) continue;
          mesh.marks[f]=serial; testTriangle(mesh,i,x,y,hit);
        }
      }
      if (hit.i < 0) return null;
      const {vertices,indices}=mesh, a=3*indices[hit.i], b1=3*indices[hit.i+1], c=3*indices[hit.i+2];
      hit.contact=[0,1,2].map(k=>vertices[a+k]+hit.u*(vertices[b1+k]-vertices[a+k])+hit.v*(vertices[c+k]-vertices[a+k]));
      return hit;
    }

    pick(x,y) {
      if (!this.signature) return null;
      let owner=null, depth=-Infinity;
      for (const part of this.parts.values()) {
        if (part.fixed) continue;
        const hit=this.nearest(part,x,y,.3);
        if (hit && hit.depth>depth) {owner=part.id;depth=hit.depth;}
      }
      return owner;
    }

    sample(id,x,y,{wasReady=false,grip=null,touch=false}={}) {
      const result={strength:0,ready:false,contact:null,distance:Infinity,blocked:false};
      const part=this.parts.get(id);
      if (!part || !this.signature || part.fixed) return result;
      const shape=this.shape(part), socket=shape.anchor;
      const aDist=Math.hypot(x-socket[0],y-socket[1]);
      let gripDist=0;
      if (grip) {
        const held=this.project(grip.x ?? grip[0],grip.y ?? grip[1],grip.z ?? grip[2]);
        gripDist=Math.hypot(x-held[0],y-held[1]);
      }
      const gripRegistered=!!grip && gripDist<(touch?4:3);
      const explicitJoint=aDist<2.25 && (!grip || gripRegistered);
      const fringe=clamp(15+shape.short*.12+(touch?5:0),16,38);
      const hit=this.nearest(part,x,y,fringe);
      if (!hit && !explicitJoint) return result;
      const dist=hit?Math.sqrt(hit.sq):fringe;
      let inner=clamp(2+shape.short*.042+(touch?2.5:0),2.8,8);
      // Preserve the visible spaces between ribs, metacarpals and fingers.
      if (/^ribs|^hand|^foot/.test(id)) inner=Math.min(inner,touch?3:1.7);
      const selectedDepth=hit?.depth ?? socket[2];
      let competingStrength=1;
      for (const other of this.parts.values()) {
        if (other===part||other.fixed) continue;
        const otherShape=this.shape(other), p=otherShape.anchor;
        const gap=Math.hypot(socket[0]-p[0],socket[1]-p[1]), toOther=Math.hypot(x-p[0],y-p[1]);
        if (gap>2.5 && toOther<Math.min(4.5,gap*.33) && toOther+1.1<aDist) {
          result.blocked=true; competingStrength=Math.min(competingStrength,.15);
          continue;
        }
        const rival=this.nearest(other,x,y,Math.min(9,dist + 1.1));
        if (!rival) continue;
        const rivalDist=Math.sqrt(rival.sq);
        const nearerSurface=rivalDist+.8<dist && rivalDist<2.6;
        const frontDepth=rival.depth-selectedDepth;
        const opposite=part.id.slice(0,-1)===other.id.slice(0,-1) && /[LR]$/.test(part.id);
        // A millimetre-accurate contact at the same articulation (e.g. a
        // patella in front of a femoral condyle) can be reached in this pose.
        // An opposing limb or a substantially more anterior bone still occludes.
        const sharedContact=!opposite && (explicitJoint || gripRegistered)
          && frontDepth <= .022*this.depthScale && gap>2.5;
        const occludes=dist<.8 && rivalDist<.3 && frontDepth>this.depthMargin && !sharedContact;
        if (nearerSurface || occludes) {
          competingStrength=Math.min(competingStrength,.2);
          result.blocked=true;
        }
      }
      const distance=explicitJoint ? Math.min(dist,aDist) : dist;
      const contact=hit?.contact || part.anchor;
      let gripGain=1;
      if (grip) {
        // Sliding the grip a little along a shaft is natural. Grabbing the
        // opposite tip cannot pull a whole bone through the workspace.
        const slack=clamp(shape.long*.33,12,82);
        gripGain=1-eased(slack,slack+clamp(shape.long*.26,14,65),gripDist);
      }
      const strength=(1-eased(inner*.55,fringe,distance))*gripGain*competingStrength;
      result.strength=strength;
      result.ready=!result.blocked && gripGain >= (wasReady?.72:.8)
        && distance <= inner*(wasReady?1.65:1);
      result.contact=contact;
      result.distance=distance;
      return result;
    }
  }
  globalThis.OsteoFit=OsteoFit;
})();
