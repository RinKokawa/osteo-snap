(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const bones = [
    { type: 'femur', name: '股骨', latin: 'Femur', cue: '找圆球形的股骨头，让它朝向骨盆侧面的髋臼。', placed: '股骨头嵌入髋臼，形成髋关节。' },
    { type: 'tibia', name: '胫骨', latin: 'Tibia', cue: '宽大的一端朝上，接在股骨下方。胫骨位于小腿内侧。', placed: '胫骨的上端与股骨相接，下端内侧的突起形成内踝。' },
    { type: 'fibula', name: '腓骨', latin: 'Fibula', cue: '这根细长的骨位于小腿外侧。找靠近膝盖、位于胫骨旁的位置。', placed: '腓骨沿胫骨外侧向下延伸，末端形成外踝。' },
    { type: 'patella', name: '髌骨', latin: 'Patella', cue: '摸摸自己的膝盖前面。髌骨就在这个位置，尖端朝下。', placed: '髌骨位于膝关节前方，后面的关节面与股骨相接。' }
  ];
  const pieces = bones.flatMap(bone => ['L','R'].map(side => ({
    ...bone, side, id: bone.type + side, label: (side === 'L' ? '左' : '右') + bone.name
  })));
  const catalog = new Map(pieces.map(piece => [piece.id, piece]));
  const cards = new Map();
  const tray = $('tray');
  const stage = $('stage');
  const total = pieces.length;
  let bench;
  let hintsEnabled = false;
  let sound;
  let previousCount = 0;
  let displayedState = null;

  function buildCards() {
    for (const piece of pieces) {
      const card = document.createElement('button');
      card.className = 'bone-card';
      card.type = 'button';
      card.dataset.id = piece.id;
      card.setAttribute('aria-pressed', 'false');
      card.setAttribute('aria-label', piece.label);
      card.innerHTML = '<span class="thumb" aria-hidden="true"><img alt="" draggable="false"></span>' +
        '<span class="bone-caption"><span class="bone-name"></span><span class="bone-latin" lang="la"></span></span>';
      card.querySelector('.bone-name').textContent = piece.label;
      card.querySelector('.bone-latin').textContent = piece.latin;
      card.addEventListener('pointerdown', event => {
        if (!bench || event.button !== 0 || !event.isPrimary) return;
        primeSound();
        bench.beginDrag(piece.id, event);
      });
      card.addEventListener('click', event => {
        if (!bench || event.detail !== 0) return;
        primeSound();
        bench.select(piece.id);
        const canvas = stage.querySelector('canvas');
        canvas.focus({preventScroll:true});
      });
      card.addEventListener('dragstart', event => event.preventDefault());
      cards.set(piece.id, card);
      tray.appendChild(card);
    }
  }

  // A short, quiet two-part click marks the instant a joint seats.
  function primeSound() {
    if (!sound) {
      try {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (Context) sound = new Context();
      } catch { return; }
    }
    if (sound && sound.state === 'suspended') sound.resume().catch(() => {});
  }
  function playSeat() {
    if (!sound || sound.state !== 'running') return;
    for (const [delay, start, end, volume] of [[0,740,260,.055],[.018,330,140,.035]]) {
      const osc = sound.createOscillator();
      const gain = sound.createGain();
      const t = sound.currentTime + delay;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(start,t);
      osc.frequency.exponentialRampToValueAtTime(end,t+.041);
      gain.gain.setValueAtTime(.00001,t);
      gain.gain.exponentialRampToValueAtTime(volume,t+.0025);
      gain.gain.exponentialRampToValueAtTime(.00001,t+.048);
      osc.connect(gain).connect(sound.destination);
      osc.start(t); osc.stop(t+.052);
    }
  }

  function setText(id, value) {
    const el = $(id);
    if (el && el.textContent !== value) el.textContent = value;
  }
  function update(state) {
    if (!state) return;
    displayedState = state;
    const placed = new Set(state.placed);
    const count = placed.size;
    if (count > previousCount) playSeat();
    previousCount = count;
    const selected = catalog.get(state.selected);
    const last = catalog.get(state.lastId);
    for (const [id, card] of cards) {
      const isPlaced = placed.has(id);
      const isSelected = state.selected === id && !isPlaced;
      card.disabled = isPlaced;
      card.classList.toggle('is-selected', isSelected);
      card.classList.toggle('is-placed', isPlaced);
      card.setAttribute('aria-pressed', String(isSelected));
      card.setAttribute('aria-label', catalog.get(id).label + (isPlaced ? '，已归位' : ''));
    }
    setText('progressText', count + ' / ' + total);
    const progress = $('progressBar');
    progress.style.width = (100 * count / total) + '%';
    const meter = progress.closest('[role="progressbar"]');
    if (meter) {
      meter.setAttribute('aria-valuemax', String(total));
      meter.setAttribute('aria-valuenow', String(count));
    }
    setText('trayCount', (total-count) + ' 块待装');
    const done = count === total;
    document.body.classList.toggle('is-complete', done);
    stage.parentElement.dataset.phase = state.phase;

    let headline = '选择一块骨骼';
    let detail = '从骨件盘拖到模型上，靠近关节后松手。';
    let name = '先从股骨开始';
    let info = '骨盆已固定。拿起一根股骨，观察球形的一端能嵌进哪里。';
    if (selected) {
      headline = '寻找' + selected.label + '的位置';
      detail = '将骨端移向对应关节，观察它何时转正。';
      name = selected.label;
      info = selected.cue;
    }
    if (state.phase === 'wrong') {
      headline = '位置还差一点';
      detail = '看看骨端的形状和左右侧，再试一次。';
    } else if (state.phase === 'aligned') {
      headline = '已对准，松手归位';
      detail = '也可以移开骨件，重新比较位置。';
    } else if (state.phase === 'selected' && selected) {
      detail = '移动到对应关节，点击放下；触屏可直接点关节。';
    } else if (state.phase === 'placed' && last) {
      headline = last.label + '已归位';
      detail = '继续拿取下一块骨骼。';
      name = last.label;
      info = last.placed;
    }
    if (done) {
      headline = '下肢拼装完成';
      detail = '拖动空白处，可以转动观察拼好的骨架。';
      name = '八块骨骼已归位';
      info = '转到侧面看看髌骨，再从背面辨认两条小腿外侧的腓骨。';
    }
    setText('status',headline);
    setText('hintText',detail);
    setText('selectionName',name);
    setText('selectionInfo',info);
  }

  function setupDialogs() {
    for (const [open, dialogId, close] of [['helpBtn','helpDialog','closeHelpBtn'],['restartBtn','restartDialog','cancelRestart']]) {
      const dialog = $(dialogId);
      $(open).addEventListener('click', () => dialog.showModal());
      $(close).addEventListener('click', () => dialog.close());
      dialog.addEventListener('click', ev => {
        if (ev.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        if (ev.clientX < rect.left || ev.clientX > rect.right || ev.clientY < rect.top || ev.clientY > rect.bottom) dialog.close();
      });
    }
    $('confirmRestart').addEventListener('click', () => {
      $('restartDialog').close();
      if (bench) { bench.reset(); bench.resetView(); }
    });
  }

  function setupActions() {
    $('hintBtn').addEventListener('click', () => {
      if (!bench) return;
      hintsEnabled = !hintsEnabled;
      $('hintBtn').setAttribute('aria-pressed',String(hintsEnabled));
      $('hintBtn').classList.toggle('is-active', hintsEnabled);
      bench.setHints(hintsEnabled);
      if(hintsEnabled && !bench.state.selected) {
        const remaining = pieces.find(b => !new Set(bench.state.placed).has(b.id));
        if(remaining) bench.select(remaining.id);
      }
    });
    $('resetViewBtn').addEventListener('click', () => bench?.resetView());
    setupDialogs();
  }

  function setCanvas() {
    const canvas = document.createElement('canvas');
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label','下肢骨骼拼装工作台');
    stage.replaceChildren(canvas);
    return canvas;
  }
  function launch() {
    buildCards();
    setupActions();
    const download = $('saveOffline');
    if (download && location.protocol === 'file:') download.href = location.href.split('#')[0];
    const onView = label => {
      setText('viewLabel', label === '正面' || label === '背面' ? label + '观' : label);
      setText('sideNote', label === '正面' ? '人体左侧在画面右边' : label === '背面' ? '人体左侧在画面左边' : '');
    };
    const options = {canvas:setCanvas(), model:window.BONE_MODEL, onChange:update, onView};
    try {
      bench = new window.BoneWorkbench(options);
    } catch (err) {
      console.info('Switching to the 2D anatomy view.',err);
      options.canvas = setCanvas();
      bench = new window.FlatBoneWorkbench(options);
      setText('inspectHelp','放下骨件后，拖动空白处可转动模型。使用鼠标时，滚动滚轮可缩放。');
    }
    window.workbench = bench;
    for (const [id, card] of cards) {
      card.querySelector('img').src = bench.thumbnail(id);
    }
    bench.setHints(false);
    update(bench.state || displayedState);
  }
  launch();
})();
