/* 关于死亡的三件事 — 交互
   没有账号，没有追踪脚本。阅读位置、笔记、设置都只保存在读者自己的设备上。 */
(function () {
  'use strict';

  var root = document.documentElement;
  var K = { settings: 'd3.settings', pos: 'd3.pos', notes: 'd3.notes', viewed: 'd3.viewed', open: 'd3.open', notice: 'd3.notice', wishes: 'd3.wishes', after: 'd3.after' };
  var storageOK = true;
  function get(key, fallback) {
    try { var v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); }
    catch (e) { storageOK = false; return fallback; }
  }
  function set(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { storageOK = false; } }
  function remove(key) { try { localStorage.removeItem(key); } catch (e) { storageOK = false; } }
  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
  }
  function debounce(fn, ms) { var t; return function () { clearTimeout(t); var a = arguments, s = this; t = setTimeout(function () { fn.apply(s, a); }, ms); }; }

  /* ---------- 设置 ---------- */
  var settings = get(K.settings, {});
  function applySettings() {
    if (settings.theme) root.setAttribute('data-theme', settings.theme); else root.removeAttribute('data-theme');
    if (settings.motion === 'reduce') root.setAttribute('data-motion', 'reduce'); else root.removeAttribute('data-motion');
    if (settings.plain) root.setAttribute('data-plain', '1'); else root.removeAttribute('data-plain');
    if (settings.font) root.setAttribute('data-font', settings.font); else root.removeAttribute('data-font');
  }
  function syncSettingsForm() {
    $$('[data-set]').forEach(function (el) {
      var name = el.getAttribute('data-set');
      if (el.type === 'checkbox') { el.checked = !!settings[name]; return; }
      el.checked = (settings[name] || 'system') === el.value;
    });
  }
  document.addEventListener('change', function (e) {
    var el = e.target.closest ? e.target.closest('[data-set]') : null;
    if (!el) return;
    var name = el.getAttribute('data-set');
    if (el.type === 'checkbox') { if (el.checked) settings[name] = true; else delete settings[name]; }
    else if (el.value === 'system') delete settings[name];
    else settings[name] = el.value;
    set(K.settings, settings);
    applySettings();
  });
  applySettings();
  syncSettingsForm();

  /* ---------- 对话框 ---------- */
  var lastTrigger = null;
  function openDialog(id, trigger) {
    var d = document.getElementById(id);
    if (!d) return;
    lastTrigger = trigger || document.activeElement;
    if (!d.open) { if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', ''); }
    var f = d.querySelector('[data-autofocus]') || d.querySelector('button, a, input');
    if (f) f.focus();
  }
  function closeDialog(d) {
    if (!d) return;
    if (typeof d.close === 'function' && d.open) d.close(); else d.removeAttribute('open');
  }
  document.addEventListener('click', function (e) {
    var opener = e.target.closest('[data-open]');
    if (opener) { e.preventDefault(); openDialog(opener.getAttribute('data-open'), opener); return; }
    var closer = e.target.closest('[data-close]');
    if (closer) { e.preventDefault(); closeDialog(closer.closest('dialog')); }
  });
  $$('dialog').forEach(function (d) {
    d.addEventListener('click', function (e) { if (e.target === d) closeDialog(d); });
    d.addEventListener('close', function () { if (lastTrigger && document.contains(lastTrigger)) lastTrigger.focus(); });
  });

  /* ---------- 来源卡 ---------- */
  var TYPE_LABEL = { facts: '事实·研究', lived: '个人经历', belief: '文化信念', art: '艺术表达', status: '其他' };
  var SHAPE = {
    facts: '<rect x="2" y="2" width="12" height="12" rx="3"/>',
    lived: '<circle cx="8" cy="8" r="6"/>',
    belief: '<path d="M8 1.5 15 14H1z"/>',
    art: '<path d="M8 1 15 8 8 15 1 8z"/>',
    status: '<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="2.6"/>'
  };
  function tagHTML(key, label) {
    return '<span class="tag tag--' + key + '"><svg class="shape" viewBox="0 0 16 16" aria-hidden="true">' + SHAPE[key] + '</svg>' + esc(label || TYPE_LABEL[key]) + '</span>';
  }
  var LEVEL_TEXT = {
    'T1': '已打开原始页面，或已读摘要全文',
    'T2': '只核实了题录，摘要未读',
    'T3': '只有搜索摘要，待核实。不能进入页面'
  };
  function levelKey(l) { var m = /^(T\d)/.exec(l || ''); return m ? m[1] : ''; }
  var SOURCES = null, sourcesPromise = null;
  function loadSources() {
    if (SOURCES) return Promise.resolve(SOURCES);
    if (!sourcesPromise) {
      sourcesPromise = fetch('assets/sources.json').then(function (r) { return r.json(); }).then(function (list) {
        SOURCES = {};
        list.forEach(function (s) { SOURCES[s.id] = s; });
        return SOURCES;
      });
    }
    return sourcesPromise;
  }
  function recordViewed(id) {
    var v = get(K.viewed, []);
    if (v.indexOf(id) === -1) { v.push(id); if (v.length > 300) v.shift(); set(K.viewed, v); }
  }
  function showSource(id, trigger) {
    var d = document.getElementById('source');
    if (!d) return;
    loadSources().then(function (map) {
      var s = map[id];
      var body = $('.sheet-inner', d);
      if (!s) {
        body.innerHTML = '<div class="sheet-head"><h2 id="source-title">来源 ' + esc(id) + '</h2><button type="button" class="sheet-close" data-close data-autofocus aria-label="关闭">' + X + '</button></div><p>没有找到这条依据的记录。</p>';
      } else {
        recordViewed(id);
        var lk = levelKey(s.level);
        body.innerHTML =
          '<div class="sheet-head"><h2 id="source-title">来源 ' + esc(id) + '</h2><button type="button" class="sheet-close" data-close data-autofocus aria-label="关闭">' + X + '</button></div>' +
          '<ol class="src-steps">' +
          '<li><h3>这是什么，出自哪里</h3><p>' + tagHTML(s.typeKey, s.typeLabel) + '</p><p>' + esc(s.source) + '</p><p class="small">' + esc(s.stype) + ' · ' + esc(s.date) + '</p></li>' +
          '<li><h3>关于谁</h3><p>' + esc(s.apply) + '</p></li>' +
          '<li><h3>限制与反例</h3><p>' + esc(s.limit) + '</p></li>' +
          '<li><h3>原文</h3><p>' + (s.url ? '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + esc(s.url.replace(/^https?:\/\//, '').slice(0, 90)) + '<span class="small">（在新标签页打开，将离开本站）</span></a>' : '这条还没有可用的链接。') + '</p></li>' +
          '<li><h3>核对与审阅</h3><p>核对层级 ' + esc(lk) + '：' + esc(LEVEL_TEXT[lk] || s.level) + '。核对日期：<span class="nw">' + esc(s.checked || '2026-12-06') + '</span>。</p><p>审阅状态：' + esc(s.review) + '。</p></li>' +
          '</ol>' +
          '<details class="think" style="margin-top:1.2rem;border-top:.5px solid var(--separator);padding-top:.9rem"><summary>这条依据在页面上支持的表述' + CHEV + '</summary><div class="think-body"><p style="font-size:.98rem;line-height:1.65">' + esc(s.claim) + '</p></div></details>';
      }
      openDialog('source', trigger);
    }).catch(function () {
      $('.sheet-inner', d).innerHTML = '<div class="sheet-head"><h2 id="source-title">来源 ' + esc(id) + '</h2><button type="button" class="sheet-close" data-close data-autofocus aria-label="关闭">' + X + '</button></div><p>暂时读不到来源数据。请到<a href="sources.html">来源中心</a>查看。</p>';
      openDialog('source', trigger);
    });
  }
  var X = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  var CHEV = '<svg class="chev" viewBox="0 0 12 20" aria-hidden="true"><path d="M2 2l8 8-8 8"/></svg>';
  document.addEventListener('click', function (e) {
    var b = e.target.closest('.src[data-ev]');
    if (b) showSource(b.getAttribute('data-ev'), b);
  });

  /* ---------- 无声动画（本站自制，没有音频，不会自动播放） ---------- */
  $$('[data-film]').forEach(function (film) {
    var scenes = $$('.film-scene', film);
    if (!scenes.length) return;
    var caption = $('[data-film-caption]', film), playBtn = $('[data-film-play]', film);
    var restartBtn = $('[data-film-restart]', film), count = $('[data-film-count]', film), bar = $('[data-film-bar]', film);
    var i = 0, timer = null, playing = false, ended = false;
    function dur(n) { return (+scenes[n].getAttribute('data-dur')) || 7000; }
    function show(n) {
      i = n;
      scenes.forEach(function (s, k) { s.classList.toggle('is-on', k === n); });
      if (caption) caption.textContent = scenes[n].getAttribute('data-caption') || '';
      if (count) count.textContent = '第 ' + (n + 1) + ' 幕 / 共 ' + scenes.length + ' 幕';
      if (bar) bar.style.width = ((n + 1) / scenes.length * 100) + '%';
    }
    function setBtn(label, pressed) { if (playBtn) { playBtn.textContent = label; playBtn.setAttribute('aria-pressed', String(pressed)); } }
    function pause(label) { clearTimeout(timer); playing = false; setBtn(label || '播放', false); }
    function advance() {
      if (i >= scenes.length - 1) { ended = true; pause('重播'); return; }
      show(i + 1);
      timer = setTimeout(advance, dur(i));
    }
    function play() {
      if (playing) { pause('继续'); return; }
      if (ended) { ended = false; show(0); }
      playing = true; setBtn('暂停', true);
      timer = setTimeout(advance, dur(i));
    }
    show(0);
    film.setAttribute('data-ready', '1');
    if (playBtn) playBtn.addEventListener('click', play);
    if (restartBtn) restartBtn.addEventListener('click', function () {
      ended = false; show(0);
      if (playing) { clearTimeout(timer); timer = setTimeout(advance, dur(0)); } else { play(); }
    });
    document.addEventListener('visibilitychange', function () { if (document.hidden && playing) pause('继续'); });
  });

  /* ---------- 记住展开的卡片 ---------- */
  $$('.chg[data-remember]').forEach(function (d) {
    var id = d.getAttribute('data-remember');
    if (get(K.open, []).indexOf(id) > -1) d.open = true;
    d.addEventListener('toggle', function () {
      var open = get(K.open, []);
      var i = open.indexOf(id);
      if (d.open && i === -1) open.push(id);
      if (!d.open && i > -1) open.splice(i, 1);
      set(K.open, open);
    });
  });

  /* ---------- 写给自己 ---------- */
  function download(name, text) {
    try {
      var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    } catch (e) { window.prompt('请复制下面的文字：', text); }
  }
  $$('[data-note]').forEach(function (box) {
    var id = box.getAttribute('data-note');
    var openBtn = $('.note-open', box), area = $('.note-area', box), gate = $('.note-gate', area);
    var ta = $('textarea', area), saved = $('.note-saved', box), actions = $('.note-actions', area);
    if (storageOK === false) { if (saved) saved.textContent = '当前浏览器无法保存，你可以复制文字自行保存。'; }
    openBtn.addEventListener('click', function () {
      area.hidden = false; openBtn.hidden = true; openBtn.setAttribute('aria-expanded', 'true');
      if (!get(K.notice, false)) { gate.hidden = false; ta.hidden = true; actions.hidden = true; $('.note-continue', gate).focus(); }
      else { gate.hidden = true; ta.hidden = false; actions.hidden = false; ta.focus(); }
    });
    $('.note-continue', gate).addEventListener('click', function () {
      set(K.notice, true); gate.hidden = true; ta.hidden = false; actions.hidden = false; ta.focus();
    });
    ta.value = get(K.notes, {})[id] || '';
    ta.addEventListener('input', debounce(function () {
      var notes = get(K.notes, {}); notes[id] = ta.value; set(K.notes, notes);
      if (saved) saved.textContent = storageOK ? '已保存在这台设备上。' : '当前浏览器无法保存，你可以复制文字自行保存。';
    }, 250));
    $('[data-note-export]', actions).addEventListener('click', function () {
      download('关于死亡的三件事-笔记-' + id + '.txt', '关于死亡的三件事 · 写给自己的笔记\n（本文件由你导出，只包含这一条笔记）\n\n' + ta.value + '\n');
    });
    var del = $('[data-note-delete]', actions);
    del.addEventListener('click', function () {
      if (del.getAttribute('data-armed') !== '1') {
        del.setAttribute('data-armed', '1'); del.textContent = '再点一次，确认删除这条';
        setTimeout(function () { del.removeAttribute('data-armed'); del.textContent = '删除这条'; }, 4000);
        return;
      }
      var notes = get(K.notes, {}); delete notes[id]; set(K.notes, notes); ta.value = '';
      del.removeAttribute('data-armed'); del.textContent = '删除这条';
      if (saved) saved.textContent = '这条笔记已删除。';
    });
  });

  /* ---------- 阅读位置（只在本机） ---------- */
  var page = location.pathname.split('/').pop() || 'index.html';
  if (document.body.hasAttribute('data-track')) {
    // 只把带标题的章节当作“读到哪儿”；页面里的输入框、卡片内部元素虽然也有 id，但不是章节
    var anchors = $$('main section[id], main article[id], main header[id]').filter(function (h) {
      return h.getBoundingClientRect().height > 0;
    });
    function savePos() {
      var mid = window.innerHeight * 0.45, cur = null;
      anchors.forEach(function (h) { if (h.getBoundingClientRect().top <= mid) cur = h; });
      var titleEl = cur ? (cur.querySelector('h1, h2, h3') || cur) : $('main h1');
      var title = titleEl ? titleEl.textContent.trim().slice(0, 60) : document.title;
      set(K.pos, { page: page, name: (document.title.split(' — ')[0] || document.title).trim(), title: title, hash: cur && cur.id ? '#' + cur.id : '', when: Date.now() });
    }
    var ticking = false;
    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; setTimeout(function () { savePos(); ticking = false; }, 500); }
    }, { passive: true });
    window.addEventListener('pagehide', savePos);
  }
  function renderResume() {
    var pos = get(K.pos, null);
    $$('[data-resume]').forEach(function (el) {
      if (pos && pos.page) {
        // 首页记的是读到的那一屏；其他页面记的是“页面名 · 章节”
        var label = pos.page === 'index.html' ? '上次读到：' + pos.title
          : '接着上次看：' + (pos.name || pos.title) + (pos.title && pos.title !== (pos.name || pos.title) ? ' · ' + pos.title : '');
        var a = $('a', el); el.hidden = false; a.textContent = label; a.href = pos.page + (pos.hash || '');
      } else { el.hidden = true; }
    });
  }
  renderResume();

  /* ---------- 我看过的来源（结束页） ---------- */
  function renderViewed() {
    var list = $('[data-viewed]'), status = $('[data-viewed-status]');
    if (!list) return;
    var v = get(K.viewed, []);
    if (!v.length) {
      if (status) status.textContent = '你还没有打开过任何一条来源。阅读时，点句子后面的“来源”按钮，它们会出现在这里。';
      list.innerHTML = '';
      var exp0 = $('[data-viewed-export]');
      if (exp0) exp0.hidden = true;
      return;
    }
    loadSources().then(function (map) {
      list.innerHTML = v.filter(function (id) { return map[id]; }).map(function (id) {
        var s = map[id];
        return '<li><span class="ev-id">' + esc(id) + '</span> ' + esc(s.source) + (s.url ? ' <a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">原文</a>' : '') + '</li>';
      }).join('');
      if (status) status.textContent = '共 ' + v.length + ' 条。';
      var exp = $('[data-viewed-export]');
      if (exp) exp.hidden = false;
    }).catch(function () { if (status) status.textContent = '暂时读不到来源数据。'; });
  }
  renderViewed();
  var expBtn = $('[data-viewed-export]');
  if (expBtn) expBtn.addEventListener('click', function () {
    loadSources().then(function (map) {
      var v = get(K.viewed, []);
      var lines = v.filter(function (id) { return map[id]; }).map(function (id) {
        var s = map[id];
        return '[' + id + '] ' + s.claim + '\n来源：' + s.source + '（' + s.date + '）\n关于谁：' + s.apply + '\n限制：' + s.limit + '\n核对：' + s.level + '；审阅：' + s.review + '\n原文：' + (s.url || '无链接') + '\n';
      });
      download('关于死亡的三件事-我看过的来源.txt', '关于死亡的三件事 · 我看过的来源\n（导出于 ' + new Date().toISOString().slice(0, 10) + '。内容未经专业审阅。）\n\n' + lines.join('\n'));
    });
  });

  /* ---------- 清除本机数据 ---------- */
  $$('[data-clear]').forEach(function (btn) {
    var label = btn.textContent;
    btn.addEventListener('click', function () {
      if (btn.getAttribute('data-armed') !== '1') {
        btn.setAttribute('data-armed', '1'); btn.textContent = '再点一次，确认清除';
        setTimeout(function () { btn.removeAttribute('data-armed'); btn.textContent = label; }, 4000);
        return;
      }
      Object.keys(K).forEach(function (name) { remove(K[name]); });
      document.dispatchEvent(new CustomEvent('d3:cleared'));
      settings = {}; applySettings(); syncSettingsForm();
      $$('textarea', document).forEach(function (t) { t.value = ''; });
      $$('[data-note]').forEach(function (box) { var a = $('.note-area', box), b = $('.note-open', box); if (a) a.hidden = true; if (b) b.hidden = false; });
      btn.removeAttribute('data-armed'); btn.textContent = '已清除这台设备上的记录';
      setTimeout(function () { btn.textContent = label; }, 3000);
      renderResume(); renderViewed();
    });
  });

  /* ---------- 工具箱：谈话卡 ---------- */
  $$('[data-deck]').forEach(function (deck) {
    var cards = $$('.print-card', deck);
    if (!cards.length) return;
    var catEl = $('[data-card-cat]', deck), qEl = $('[data-card-q]', deck), count = $('[data-card-count]', deck);
    var drawBtn = $('[data-card-draw]', deck), shuffleBtn = $('[data-card-shuffle]', deck), printBtn = $('[data-card-print]', deck);
    var all = $('.deck-all', deck), order = [], pos = 0;
    function shuffled() {
      var a = cards.map(function (_, i) { return i; });
      for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
      return a;
    }
    function reset() { order = shuffled(); pos = 0; }
    function draw() {
      if (pos >= order.length) { count.textContent = '二十四张都抽过了。点“再抽一张”会重新洗牌。'; return; }
      var c = cards[order[pos]];
      catEl.textContent = c.getAttribute('data-cat');
      qEl.textContent = $('.pc-q', c).textContent;
      var card = $('.deck-card', deck);
      card.classList.remove('is-drawing'); void card.offsetWidth; card.classList.add('is-drawing');
      pos++;
      count.textContent = '第 ' + pos + ' 张 / 共 ' + cards.length + ' 张';
      drawBtn.textContent = pos >= cards.length ? '再抽一张（从头）' : '再抽一张';
    }
    reset();
    drawBtn.addEventListener('click', function () {
      if (pos >= order.length) {
        if (drawBtn.getAttribute('data-reset') === '1') { reset(); drawBtn.removeAttribute('data-reset'); drawBtn.textContent = '再抽一张'; draw(); return; }
        drawBtn.setAttribute('data-reset', '1'); drawBtn.textContent = '重新洗牌';
        count.textContent = '二十四张都抽过了。点“重新洗牌”从头开始。';
        return;
      }
      draw();
    });
    shuffleBtn.addEventListener('click', function () { reset(); drawBtn.removeAttribute('data-reset'); drawBtn.textContent = '再抽一张'; count.textContent = '重新洗过了，从第一张开始。'; });
    if (printBtn) printBtn.addEventListener('click', function () {
      var was = all ? all.open : false;
      if (all) all.open = true;
      setTimeout(function () { window.print(); if (all) all.open = was; }, 30);
    });
  });

  /* ---------- 工具箱：照护愿望 ---------- */
  $$('[data-wishes]').forEach(function (form) {
    var fields = $$('[data-wish]', form), saved = $('[data-wishes-saved]', form);
    var data = get(K.wishes, {});
    function save() {
      var d = {};
      fields.forEach(function (f) { if (f.value.trim()) d[f.getAttribute('data-wish')] = f.value; });
      if (Object.keys(d).length) set(K.wishes, d); else remove(K.wishes);
      if (saved) saved.textContent = storageOK ? '已保存在这台设备上。' : '当前浏览器无法保存，请导出。';
    }
    fields.forEach(function (f) {
      f.value = data[f.getAttribute('data-wish')] || '';
      f.addEventListener('input', debounce(save, 300));
    });
    function text() {
      var lines = ['关于死亡的三件事 · 照护愿望', '（写于 ' + new Date().toISOString().slice(0, 10) + '。这不是法律文件，也不构成医疗建议。）', ''];
      fields.forEach(function (f) {
        lines.push('【' + (f.getAttribute('data-print-label') || '') + '】');
        lines.push(f.value.trim() || '（没有填写）');
        lines.push('');
      });
      return lines.join('\n');
    }
    var exportBtn = $('[data-wishes-export]', form), printBtn = $('[data-wishes-print]', form), clearBtn = $('[data-wishes-clear]', form);
    if (exportBtn) exportBtn.addEventListener('click', function () { save(); download('关于死亡的三件事-照护愿望.txt', text()); });
    if (printBtn) printBtn.addEventListener('click', function () {
      var out = $('[data-wishes-printout]');
      if (out) {
        out.innerHTML = '<h1>照护愿望</h1><p>写于 ' + new Date().toISOString().slice(0, 10) + '。这不是法律文件，也不构成医疗建议；请带给家人或医护人员谈。</p>' +
          fields.map(function (f) {
            return '<section style="margin-top:1.1rem"><h2>' + esc(f.getAttribute('data-print-label') || '') + '</h2><p>' + esc(f.value.trim() || '（没有填写）') + '</p></section>';
          }).join('');
      }
      window.print();
    });
    if (clearBtn) clearBtn.addEventListener('click', function () {
      if (clearBtn.getAttribute('data-armed') !== '1') {
        clearBtn.setAttribute('data-armed', '1'); clearBtn.textContent = '再点一次，删除全部';
        setTimeout(function () { clearBtn.removeAttribute('data-armed'); clearBtn.textContent = '删除全部'; }, 4000);
        return;
      }
      remove(K.wishes); fields.forEach(function (f) { f.value = ''; });
      clearBtn.removeAttribute('data-armed'); clearBtn.textContent = '删除全部';
      if (saved) saved.textContent = '已删除本机保存的全部答案。';
    });
    document.addEventListener('d3:cleared', function () { fields.forEach(function (f) { f.value = ''; }); if (saved) saved.textContent = ''; });
  });

  /* ---------- 工具箱：身后清单 ---------- */
  $$('[data-checklist]').forEach(function (root) {
    var boxes = $$('input[data-check]', root), count = $('[data-check-count]', root), bar = $('[data-check-bar]', root), saved = $('[data-check-saved]', root);
    var stored = get(K.after, []);
    boxes.forEach(function (b) {
      b.checked = stored.indexOf(b.getAttribute('data-check')) > -1;
      b.addEventListener('change', update);
    });
    function update() {
      var on = boxes.filter(function (b) { return b.checked; }).map(function (b) { return b.getAttribute('data-check'); });
      if (on.length) set(K.after, on); else remove(K.after);
      if (count) count.textContent = '已勾选 ' + on.length + ' / ' + boxes.length;
      if (bar) bar.style.width = (boxes.length ? on.length / boxes.length * 100 : 0) + '%';
      if (saved) saved.textContent = on.length ? '已保存在这台设备上。' : '';
    }
    update();
    var clear = $('[data-check-clear]', root), print = $('[data-check-print]', root);
    if (clear) clear.addEventListener('click', function () {
      if (clear.getAttribute('data-armed') !== '1') {
        clear.setAttribute('data-armed', '1'); clear.textContent = '再点一次，清空勾选';
        setTimeout(function () { clear.removeAttribute('data-armed'); clear.textContent = '清空勾选'; }, 4000);
        return;
      }
      boxes.forEach(function (b) { b.checked = false; });
      remove(K.after); update();
      clear.removeAttribute('data-armed'); clear.textContent = '清空勾选';
    });
    if (print) print.addEventListener('click', function () { window.print(); });
    document.addEventListener('d3:cleared', function () { boxes.forEach(function (b) { b.checked = false; }); update(); });
  });

  /* ---------- 全站：清空本机数据后的联动 ---------- */
  document.addEventListener('d3:cleared', function () {
    $$('input[data-check]').forEach(function (b) { b.checked = false; });
  });

  /* ---------- 来源中心的筛选 ---------- */
  var filters = $('[data-filter]');
  if (filters) {
    var state = { theme: 'all', level: 'all' };
    var rows = $$('.ev');
    var statusEl = $('.filter-status');
    function run() {
      var n = 0;
      rows.forEach(function (r) {
        var ok = (state.theme === 'all' || r.getAttribute('data-theme') === state.theme) && (state.level === 'all' || r.getAttribute('data-level') === state.level);
        r.hidden = !ok; if (ok) n++;
      });
      if (statusEl) statusEl.textContent = '显示 ' + n + ' 条，共 ' + rows.length + ' 条';
      $$('.chip', filters).forEach(function (c) { c.setAttribute('aria-pressed', String(c.getAttribute('data-v') === state[c.getAttribute('data-k')])); });
    }
    filters.addEventListener('click', function (e) {
      var c = e.target.closest('.chip'); if (!c) return;
      state[c.getAttribute('data-k')] = c.getAttribute('data-v'); run();
    });
    run();
  }

  /* ---------- 三⑤：先自己归类，再看参考归类（不打分） ---------- */
  $$('.sort-card').forEach(function (card) {
    var opts = $$('.sort-opt', card), res = $('.sort-result', card), verdict = $('.sort-verdict', res);
    opts.forEach(function (o) {
      o.addEventListener('click', function () {
        opts.forEach(function (x) { x.setAttribute('aria-pressed', String(x === o)); x.disabled = true; });
        res.hidden = false;
        verdict.textContent = o.getAttribute('data-v') === card.getAttribute('data-answer') ? '和参考归类一样。' : '和参考归类不一样。下面是参考归类和理由。';
        $('.sort-reset', res).focus();
      });
    });
    $('.sort-reset', res).addEventListener('click', function () {
      opts.forEach(function (x) { x.disabled = false; x.setAttribute('aria-pressed', 'false'); });
      res.hidden = true; opts[0].focus();
    });
  });
})();
