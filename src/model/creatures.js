// Repose the existing body meshes around shared joints. The two original heads
// use a separate local frame whose origin sits at the top of the neck.
(() => {
  'use strict';
  const models = window.OSTEO_MODELS;
  const heads = window.OSTEO_SKULLS;
  const bones = new Map(models.full.parts.map(p => [p.id, p]));

  function decode(data, Type) {
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    return new Type(bytes.buffer);
  }

  function boundsOf(positions) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i++) {
      const axis = i % 3;
      lo[axis] = Math.min(lo[axis], positions[i]);
      hi[axis] = Math.max(hi[axis], positions[i]);
    }
    return [lo, hi];
  }

  // A row carries height, lateral centre, thickness and forward displacement.
  // Adjacent pieces use the same curve so the sockets meet when the pose bends.
  function section(y, rows) {
    let i = 1;
    while (i < rows.length - 1 && y > rows[i][0]) i++;
    const a = rows[i - 1], b = rows[i];
    const t = Math.min(1, Math.max(0, (y - a[0]) / (b[0] - a[0])));
    return a.map((v, k) => v + (b[k] - v) * t);
  }

  function pose(creature) {
    const heavy = creature === 'troll';
    // Source Y, posed Y, torso width multiplier, depth multiplier, offset Z (mm).
    const body = heavy ? [
      [800,875,1.75,1.7,-20], [980,1150,1.83,1.9,-50], [1120,1340,2,2,-75],
      [1375,1775,2.58,2.14,-50], [1430,1835,2.5,2.1,-30], [1550,1960,2.25,2.05,236]
    ] : [
      [800,463,.76,.77,-15], [980,559,.7,.73,-23], [1120,650,.79,.8,-40],
      [1375,826,.95,.89,-30], [1430,856,.93,.9,-8], [1550,967,.88,.9,116]
    ];
    // Source Y, posed Y, source centre X, posed centre X, girth, offset Z.
    const arms = heavy ? [
      [700,308,267,688,3.12,80], [810,510,259,689,3.06,208],
      [868,663,254,688,2.85,188], [1100,1203,222,658,2.51,-38],
      [1375,1775,160,413,2.55,-50], [1410,1850,160,413,2.55,-50]
    ] : [
      [700,290,267,292,1.11,66], [865,436,254,277,.92,55],
      [1100,604,222,236,.79,-35], [1375,826,160,152,.94,-30],
      [1410,851,160,152,.94,-30]
    ];
    const legs = heavy ? [
      [-15,-24,78,353,2.12,5], [60,100,78,353,1.88,5], [430,537,77,342,1.93,121],
      [625,730,97,282,2.05,55], [870,982,86,154,1.77,-32], [900,1030,86,154,1.77,-36]
    ] : [
      [-15,-11,78,150,1.06,6], [60,46,78,150,.91,6], [430,258,77,147,.79,79],
      [625,359,97,132,.77,46], [870,500,86,64,.76,-18], [900,516,86,64,.76,-20]
    ];
    function torso(x,y,z) {
      const [,height,width,depth,offset] = section(y,body);
      return [x*width,height,z*depth+offset];
    }
    function limb(rows, x,y,z) {
      const [,height,axis,reach,girth,offset] = section(y,rows);
      const side = Math.sign(x);
      let lateral = reach + (Math.abs(x)-axis)*girth;
      let forward = offset + z*girth;
      if (rows === legs && y < 60) {
        // Splay the toes and thicken the heel, keeping the ankle attached.
        const turn = .23 * Math.min(1, (60-y)/35);
        lateral += z*girth*turn;
      }
      if (rows === arms && heavy && y < 810) {
        // Bend in the finger's local frame to keep its thickness around the fist.
        const length = 810-y;
        const bend = length * .034;
        const radius = 93 - (z - (65 + .44*length))*2.65;
        lateral -= (lateral - reach) * Math.min(.25, length * .005);
        return [side*lateral, 510 - radius*Math.sin(bend), 500 - radius*Math.cos(bend)];
      }
      return [side*lateral,height,forward];
    }
    const neck = torso(0,1534,-21);
    const headSize = heavy ? 625 : 385;
    const head = (x,y,z) => [x*headSize,neck[1]+(y-.249)*headSize,neck[2]+(z+.127)*headSize];
    const eye = heavy ? [.24,.523,.353] : [.192,.51,.307];
    const eyes = [-1,1].map(side => head(eye[0]*side,eye[1],eye[2]).map(n => n/1000));

    function mesh(id) {
      if (heads[creature][id]) {
        const [coords, faces] = heads[creature][id];
        return {vertices:decode(coords,Int16Array), faces:decode(faces,Uint16Array), transform:head, unit:1/20000};
      }
      const source = bones.get(id);
      let transform = torso;
      if (/^(humerus|ulna|radius|hand)/.test(id)) transform = limb.bind(null,arms);
      if (/^(femur|tibia|fibula|patella|foot)/.test(id)) transform = limb.bind(null,legs);
      return {vertices:decode(source.positions,Float32Array), faces:decode(source.indices,Uint32Array), transform, unit:1000};
    }

    const parts = [];
    function piece(id, name, region, components, cue, fact, fixed = false) {
      const chunks = components.map(mesh);
      const positions = new Float32Array(chunks.reduce((sum,m) => sum+m.vertices.length,0));
      const indices = new Uint32Array(chunks.reduce((sum,m) => sum+m.faces.length,0));
      let vertex = 0, face = 0;
      for (const {vertices,faces,transform,unit} of chunks) {
        const start = vertex / 3;
        for (let i = 0; i < vertices.length; i += 3) {
          const point = transform(vertices[i]*unit, vertices[i+1]*unit, vertices[i+2]*unit);
          for (const coord of point) positions[vertex++] = coord / 1000;
        }
        for (const index of faces) indices[face++] = start + index;
      }
      const bounds = boundsOf(positions);
      const anchor = bounds[0].map((v,i) => (v+bounds[1][i])/2);
      if (id.startsWith('shoulder')) {
        // Aim at the exposed ridge, clear of the ribs beneath the shoulder.
        anchor[0] += Math.sign(anchor[0]) * (bounds[1][0]-bounds[0][0]) * .25;
        anchor[1] += (bounds[1][1]-bounds[0][1]) * .25;
      }
      parts.push({id, name, region, english:'', fixed, cue, fact, bounds, anchor, positions, indices});
    }
    piece('frame','脊骨','躯干',['pelvis','lumbar','thoracic','cervical'], '', '', true);
    piece('skull',heavy?'岩冠头骨':'尖耳头骨','头部',['skull'],
      heavy?'厚重的眉弓朝前，后脑勺搭在弯曲的脊骨上。':'沿着脊骨往上找，尖尖的耳骨向两边展开。',
      heavy?'眉骨上那些圆坑，是它撞开矿道留下的。':'石壁后传来一声金币落地的响动。两只尖耳轻轻颤了一下。');
    piece('jaw',heavy?'巨颚':'尖牙下颌','头部',['jaw'],
      heavy?'找到两处牙槽，让宽下巴托住头骨。':'让下排尖牙对准上排牙齿的缝隙。',
      heavy?'下巴两侧各留了一个空洞，刚好能塞进一根弯牙。':'它的牙缝里还卡着半枚铜币。');
    if (!heavy) {
      piece('chest','笼形胸骨','躯干',['sternum','ribsL','ribsR','scapulaL','scapulaR','clavicleL','clavicleR'],
        '把这只小笼子套到脊骨上，收窄的一头朝上。','胸腔里掉出一把小钥匙，齿痕和它的尖牙一模一样。');
    }
    function pair(id, name, region, components, cue, fact) {
      for (const [side,label] of [['L','左'],['R','右']]) {
        piece(id+side,label+name,region,components.map(p=>p+side),cue,fact);
      }
    }
    if (heavy) {
      pair('tusk','弯牙','头部',['tusk'],'粗的一头插进巨颚的凹槽，牙尖向上翘。','弯牙上有一圈浅痕。以前有矿工拿它当挂灯的钩子。');
      pair('ribs','胸肋','躯干',['ribs'],'肋骨弯向胸前，另一端沿着脊骨排开。','敲一下，回声能沿着矿道传出好远。');
      piece('breastplate','胸甲骨','躯干',['sternum'],'窄骨片竖在两排胸肋之间。','胸口终于合拢，矿道里的风声也静了下来。');
      pair('shoulder','肩甲','躯干',['scapula','clavicle'],'宽骨板贴着后背，弯钩越过肩头。','骨板上有一道深槽，像是常年扛着什么重物。');
    }
    pair('arm','上臂','手臂',['humerus'],'圆头接肩膀，宽的一端朝向肘部。',
      heavy?'这条手臂能把整根矿柱扛上肩。':'它能把手伸进连老鼠都钻不过去的窄缝。');
    pair('forearm','前臂','手臂',['radius','ulna'],'两根并排的骨头，一端扣住手肘，另一端接手腕。',
      heavy?'前臂上黑乎乎的一层，全是矿石粉末。':'骨头之间夹着一张揉皱的藏宝图。');
    pair('hand',heavy?'石拳':'长指爪','手臂',['hand'],'沿着手臂找到腕部，拇指朝外。',
      heavy?'指节磨得溜圆，它常用拳头敲石壁听回声。':'细长的手指还保持着拧钥匙的姿势。');
    pair('thigh','腿骨','双腿',['femur','patella'],'从骨盆两边斜着往外找，圆头朝内。',
      heavy?'巨魔每次站起来，地上的小石子都会跟着跳。':'它习惯蹲在宝箱后面，一蹲就是一整天。');
    pair('shin','小腿','双腿',['tibia','fibula'],'宽的一端托住膝盖，细的一端朝下。',
      heavy?'小腿上有两道旧印子，正好和矿车的高度齐平。':'短短的小腿很适合在矮洞里飞奔。');
    pair('foot',heavy?'重足':'脚爪','双腿',['foot'],'让脚跟朝后，脚趾向两边微微张开。',
      heavy?'难怪矿井口的石阶都被踩出了坑。':'这双脚能悄悄走过铺满碎石的洞穴。');
    const bounds = [Math.min,Math.max].map((fn,i) => [0,1,2].map(axis =>
      fn(...parts.map(part => part.bounds[i][axis]))));
    return {creature, eyes, parts, bounds, unit:'m', axes:models.full.axes};
  }

  // Build meshes only when a player first visits a creature's workbench.
  for (const id of ['goblin','troll']) {
    let cached;
    Object.defineProperty(models,id,{enumerable:true, get:() => cached ??= pose(id)});
  }
})();
