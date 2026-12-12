(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const stages = {
    lower: {tab:'下肢', name:'下肢骨骼', english:'Lower limb', start:'先从股骨开始', cue:'拿起一根股骨，观察球形的一端能嵌进骨盆的什么位置。'},
    upper: {tab:'上半身', name:'上半身骨骼', english:'Upper body', start:'观察肩带', cue:'选一块锁骨或肩胛骨，看看胸廓与上臂之间怎样连接。'},
    full: {tab:'全身', name:'全身骨骼', english:'Whole skeleton', start:'选择一个部位', cue:'从头颈、躯干、上肢或下肢中挑选部位，逐步拼起整副骨架。'}
  };
  const lowerNotes = {
    femur: ['找圆球形的股骨头，让它朝向骨盆侧面的髋臼。','股骨头嵌入髋臼，形成髋关节。'],
    tibia: ['宽大的一端朝上，接在股骨下方。胫骨位于小腿内侧。','胫骨的上端与股骨相接，下端内侧的突起形成内踝。'],
    fibula: ['这根细长的骨位于小腿外侧。找靠近膝盖、位于胫骨旁的位置。','腓骨沿胫骨外侧向下延伸，末端形成外踝。'],
    patella: ['髌骨位于膝盖前方，尖端朝下。','髌骨位于膝关节前方，后面的关节面与股骨相接。']
  };
  const models = {...(window.OSTEO_MODELS || {})};
  if (!models.lower && window.BONE_MODEL) models.lower = window.BONE_MODEL;
  const available = Object.keys(stages).filter(id => models[id]);
  const sessions = new Map();
  const cards = new Map();
  const stage = $('stage'), tray = $('tray'), filter = $('regionFilter');
  let active, bench, pieces, catalog, session, thumbnails, previousCount, focusedId, sound;

  function setText(id, value) {
    const element = $(id);
    if (element.textContent !== value) element.textContent = value;
  }

  function makePieces(model) {
    return model.parts.filter(part => !part.fixed).map(part => {
      const notes = lowerNotes[part.id.replace(/[LR]$/, '')] || [];
      return {
        id:part.id, label:part.name, english:part.english,
        cue:part.cue || notes[0] || '观察骨件的轮廓与方向，寻找骨架上形状相合的位置。',
        fact:part.fact || notes[1] || '转动模型，观察这块骨件与周围结构的连接。',
        region:part.region || '下肢'
      };
    });
  }

  function primeSound() {
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!sound && Context) sound = new Context();
      if (sound?.state === 'suspended') sound.resume().catch(() => {});
    } catch { /* Audio is optional. */ }
  }

  function playSeat() {
    if (!sound || sound.state !== 'running') return;
    for (const [delay,start,end,volume] of [[0,740,260,.055],[.018,330,140,.035]]) {
      const osc = sound.createOscillator(), gain = sound.createGain();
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

  // Keep the piece visible on its way from the tray to the 3D viewport.
  function carryFromTray(card, event) {
    const photo = card.querySelector('img');
    if (!photo.currentSrc) return;
    const box = photo.getBoundingClientRect();
    const startsOnPhoto = event.clientY >= box.top && event.clientY <= box.bottom;
    const startX = startsOnPhoto ? box.left : event.clientX - box.width / 2;
    const startY = startsOnPhoto ? box.top : event.clientY - box.height / 2;
    const carried = photo.cloneNode();
    carried.className = 'carried-thumb';
    carried.style.width = box.width + 'px';
    carried.style.height = box.height + 'px';
    carried.hidden = true;
    carried.setAttribute('aria-hidden', 'true');
    document.body.appendChild(carried);
    const events = new AbortController();
    const options = {signal: events.signal};
    const finish = up => {
      if (up.pointerId != null && up.pointerId !== event.pointerId) return;
      events.abort();
      carried.remove();
      card.classList.remove('carrying');
    };
    window.addEventListener('pointermove', move => {
      if (move.pointerId !== event.pointerId) return;
      const dx = move.clientX - event.clientX, dy = move.clientY - event.clientY;
      if (!card.classList.contains('carrying') && Math.hypot(dx,dy) < 4) return;
      card.classList.add('carrying');
      const view = stage.getBoundingClientRect();
      carried.hidden = move.clientX >= view.left && move.clientX <= view.right &&
                       move.clientY >= view.top && move.clientY <= view.bottom;
      if (!carried.hidden) carried.style.transform = 'translate(' + (startX+dx) + 'px,' + (startY+dy) + 'px)';
    }, {...options, passive:true});
    window.addEventListener('pointerup', finish, options);
    window.addEventListener('pointercancel', finish, options);
    window.addEventListener('blur', finish, options);
    window.addEventListener('keydown', key => { if (key.key === 'Escape') finish(key); }, options);
    window.addEventListener('hashchange', finish, options);
  }

  function buildCards() {
    const fragment = document.createDocumentFragment();
    for (const piece of pieces) {
      const card = document.createElement('button');
      card.className = 'bone-card';
      card.type = 'button';
      card.dataset.id = piece.id;
      card.dataset.region = piece.region;
      card.setAttribute('aria-pressed', 'false');
      card.setAttribute('aria-label', piece.label);
      card.innerHTML = '<span class="thumb" aria-hidden="true"><img alt="" draggable="false"></span>' +
        '<span class="bone-caption"><span class="bone-name"></span><span class="bone-latin" lang="en"></span></span>';
      card.querySelector('.bone-name').textContent = piece.label;
      card.querySelector('.bone-latin').textContent = piece.english;
      card.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !event.isPrimary) return;
        primeSound();
        carryFromTray(card, event);
        bench.beginDrag(piece.id, event);
      });
      card.addEventListener('click', event => {
        if (event.detail !== 0) return;
        primeSound();
        bench.select(piece.id);
        stage.querySelector('canvas').focus({preventScroll:true});
      });
      card.addEventListener('dragstart', event => event.preventDefault());
      cards.set(piece.id,card);
      fragment.appendChild(card);
    }
    tray.replaceChildren(fragment);
  }

  function updateScrollControls() {
    const canScroll = tray.scrollHeight > tray.clientHeight + 3;
    $('trayScrollTools').hidden = !canScroll;
    $('trayUp').disabled = tray.scrollTop < 3;
    $('trayDown').disabled = !canScroll || tray.scrollTop + tray.clientHeight >= tray.scrollHeight - 3;
  }

  function applyFilter(region) {
    session.region = region;
    filter.value = region;
    for (const [id,card] of cards) card.hidden = region !== 'all' && catalog.get(id).region !== region;
    tray.scrollTop = 0;
    updateScrollControls();
  }

  function setupFilter() {
    const regions = [...new Set(pieces.map(piece => piece.region))];
    const regionOrder = ['头颈','躯干','胸背','上肢','下肢'];
    regions.sort((a,b) => regionOrder.indexOf(a) - regionOrder.indexOf(b));
    filter.replaceChildren(new Option('全部部位','all'), ...regions.map(r => new Option(r,r)));
    $('regionLabel').hidden = regions.length < 2;
    $('trayTools').hidden = regions.length < 2 && pieces.length <= 8;
    applyFilter(regions.includes(session.region) ? session.region : 'all');
  }

  function fillThumbnail(id) {
    const card = cards.get(id);
    if (!card) return;
    if (!session.thumbs.has(id)) session.thumbs.set(id,bench.thumbnail(id));
    card.querySelector('img').src = session.thumbs.get(id);
  }

  function loadThumbnails(stageKey) {
    if (pieces.length <= 8 || !('IntersectionObserver' in window)) {
      pieces.forEach(piece => fillThumbnail(piece.id));
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (stageKey !== active || thumbnails !== observer) return;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        fillThumbnail(entry.target.dataset.id);
        observer.unobserve(entry.target);
      }
    },{root:tray, rootMargin:'90px 0px'});
    thumbnails = observer;
    for (const card of cards.values()) observer.observe(card);
  }

  function update(state) {
    const placed = new Set(state.placed), count = placed.size, total = pieces.length;
    const selected = catalog.get(state.selected), last = catalog.get(state.lastId);
    if (count > previousCount) playSeat();
    previousCount = count;
    session.placed = [...placed];
    for (const [id,card] of cards) {
      const isPlaced = placed.has(id), isSelected = selected?.id === id && !isPlaced;
      card.disabled = isPlaced;
      card.classList.toggle('is-selected',isSelected);
      card.classList.toggle('is-placed',isPlaced);
      card.setAttribute('aria-pressed',String(isSelected));
      card.setAttribute('aria-label',catalog.get(id).label + (isPlaced ? '，已归位' : ''));
    }
    if (focusedId && selected && focusedId !== selected.id) {
      focusedId = null;
      bench?.resetView();
    }
    $('focusPartBtn').disabled = !selected;
    $('hintBtn').disabled = count === total;
    setText('progressText',count + ' / ' + total);
    const progress = $('progressBar');
    progress.style.width = (count / total * 100) + '%';
    const meter = progress.closest('[role="progressbar"]');
    meter.setAttribute('aria-valuemax',String(total));
    meter.setAttribute('aria-valuenow',String(count));
    setText('trayCount',(total-count) + ' 块待装');
    document.body.classList.toggle('is-complete',count === total);
    stage.parentElement.dataset.phase = state.phase;

    const meta = stages[active];
    let headline = '选择一块骨骼', detail = '按住骨件，沿着骨架上对应的轮廓放进去。';
    let name = meta.start, info = meta.cue;
    if (selected) {
      headline = '寻找' + selected.label + '的位置';
      detail = '把手里这段骨头贴近它的位置，观察整块骨件转正。';
      name = selected.label; info = selected.cue;
    }
    if (state.phase === 'wrong') {
      headline = '位置还差一点'; detail = '看看抓住的部位和左右侧；轮廓被挡住时，可以转到另一面。';
    } else if (state.phase === 'aligned') {
      headline = '已对准，松手归位'; detail = '也可以移开骨件，重新比较位置。';
    } else if (state.phase === 'selected' && selected) {
      detail = '点击对应的骨骼轮廓放下，或点“查看关节”放大观察。';
    } else if (state.phase === 'placed' && last) {
      headline = last.label + '已归位'; detail = '继续拿取下一块骨骼。';
      name = last.label; info = last.fact;
    }
    if (count === total) {
      headline = meta.tab + '拼装完成'; detail = '拖动空白处，转动观察拼好的骨架。';
      name = total + ' 块骨件已归位'; info = '可以切换练习，或重新拼装当前部位。';
    }
    setText('status',headline); setText('hintText',detail);
    setText('selectionName',name); setText('selectionInfo',info);
  }

  function setViewLabel(label) {
    setText('viewLabel',label === '正面' || label === '背面' ? label+'观' : label);
    setText('sideNote',label === '正面' ? '人体左侧在画面右边' : label === '背面' ? '人体左侧在画面左边' : '');
  }

  function makeCanvas() {
    const canvas = document.createElement('canvas');
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label',stages[active].name + '拼装工作台');
    stage.replaceChildren(canvas);
    return canvas;
  }

  function switchStage(id) {
    if (!available.includes(id) || id === active) return;
    thumbnails?.disconnect(); thumbnails = null;
    bench?.dispose(); bench = null;
    active = id; focusedId = null;
    if (!sessions.has(id)) sessions.set(id,{placed:[], region:'all', hints:false, thumbs:new Map()});
    session = sessions.get(id);
    const saved = [...session.placed], model = models[id], meta = stages[id];
    previousCount = saved.length;
    pieces = makePieces(model);
    catalog = new Map(pieces.map(piece => [piece.id,piece]));
    cards.clear();
    buildCards();
    setupFilter();
    document.body.dataset.stage = id;
    document.title = '骨骼拼装 · ' + meta.name;
    setText('moduleTitle',meta.name); setText('moduleSubtitle',meta.english);
    setText('restartMessage',meta.tab + '练习中已归位的骨件会放回托盘。');
    for (const tab of $('stageNav').children) tab.setAttribute('aria-pressed',String(tab.dataset.stage === id));
    $('hintBtn').setAttribute('aria-pressed',String(session.hints));
    $('hintBtn').classList.toggle('is-active',session.hints);
    setViewLabel('正面');
    const options = {
      canvas:makeCanvas(), model,
      onChange: state => { if (active === id) update(state); },
      onView: label => { if (active === id) setViewLabel(label); }
    };
    try {
      bench = new window.BoneWorkbench(options);
      setText('inspectHelp','选中骨件后点“查看关节”可放大相应位置。拖动空白处旋转，滚轮或双指捏合缩放。');
    } catch (error) {
      console.info('Using the Canvas anatomy view.',error);
      options.canvas = makeCanvas();
      bench = new window.FlatBoneWorkbench(options);
      setText('inspectHelp','选中骨件后点“查看关节”可放大相应位置。放下骨件后拖动空白处旋转，滚动鼠标滚轮缩放。');
    }
    window.workbench = bench;
    if (saved.length) bench.restorePlaced(saved);
    bench.setHints(session.hints);
    update(bench.state);
    loadThumbnails(id);
  }

  function stageFromHash() {
    const id = location.hash.slice(1);
    return available.includes(id) ? id : available[0];
  }
  function setupNavigation() {
    for (const id of available) {
      const tab = document.createElement('button');
      tab.type = 'button'; tab.className = 'stage-tab'; tab.dataset.stage = id;
      tab.textContent = stages[id].tab;
      tab.addEventListener('click',() => {
        if (active === id) return;
        switchStage(id);
        location.hash = id;
      });
      $('stageNav').appendChild(tab);
    }
    window.addEventListener('hashchange',() => switchStage(stageFromHash()));
  }

  function setupDialogs() {
    for (const [open, which, close] of [['helpBtn','helpDialog','closeHelpBtn'],['restartBtn','restartDialog','cancelRestart']]) {
      const dialog = $(which);
      $(open).addEventListener('click',() => dialog.showModal());
      $(close).addEventListener('click',() => dialog.close());
      dialog.addEventListener('click',event => {
        if (event.target !== dialog) return;
        const r = dialog.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
      });
    }
    $('confirmRestart').addEventListener('click',() => {
      $('restartDialog').close();
      focusedId = null;
      bench.reset(); bench.resetView();
      update(bench.state);
    });
  }

  function setupActions() {
    filter.addEventListener('change',() => applyFilter(filter.value));
    tray.addEventListener('scroll',updateScrollControls,{passive:true});
    for (const [id,dir] of [['trayUp',-1],['trayDown',1]]) {
      $(id).addEventListener('click',() => tray.scrollBy({top:dir * tray.clientHeight, behavior:'auto'}));
    }
    new ResizeObserver(updateScrollControls).observe(tray);
    $('hintBtn').addEventListener('click',() => {
      session.hints = !session.hints;
      $('hintBtn').setAttribute('aria-pressed',String(session.hints));
      $('hintBtn').classList.toggle('is-active',session.hints);
      bench.setHints(session.hints);
      if (session.hints && !bench.state.selected) {
        const placed = new Set(bench.state.placed);
        const next = pieces.find(p => !placed.has(p.id) && !cards.get(p.id).hidden);
        if (next) bench.select(next.id);
      }
    });
    $('focusPartBtn').addEventListener('click',() => {
      const id = bench.state.selected;
      if (!id) return;
      focusedId = id;
      bench.focusPart(id);
      stage.querySelector('canvas').focus({preventScroll:true});
    });
    $('resetViewBtn').addEventListener('click',() => { focusedId = null; bench.resetView(); });
    setupDialogs();
  }

  setupNavigation(); setupActions();
  const download = $('saveOffline');
  if (download && location.protocol === 'file:') download.href = location.href.split('#')[0];
  switchStage(stageFromHash());
})();
