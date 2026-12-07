/* O-kunの案内チャット: 画面（右下のボタンと会話の窓）
   AIにはつながず、入力内容を外部に送らない。答えは kb.js、選び方は engine.js。
   会話はページを移っても続くように、このタブの sessionStorage にだけ保存する。 */
(function () {
  'use strict';

  var E = window.OkunChatEngine, KB = window.OkunChatKB;
  if (!E || !KB || document.getElementById('okc')) return;

  var ck = E.compile(KB);
  var STORE = 'okun.chat.v1';
  var DRAFT = 'okun.chat.draft';
  var MAX_MSGS = 80;

  /* ---------- サイトの場所 ---------- */
  var me = document.currentScript || document.querySelector('script[src*="chat/widget.js"]');
  var ROOT = new URL('../../../', me ? me.src : location.href);
  function url(path) {
    if (/^https?:/.test(path)) return path;
    return new URL(path, ROOT).href;
  }
  function pagePath() {
    var p = location.pathname, r = ROOT.pathname;
    return p.indexOf(r) === 0 ? p.slice(r.length) : p.replace(/^\//, '');
  }
  function pageTopic() {
    var p = pagePath();
    if (/^web\/samples/.test(p)) return 'samples';
    if (/^web\//.test(p)) return 'web';
    if (/^ai\/subsidy/.test(p)) return 'subsidy';
    if (/^ai\/training/.test(p)) return 'training';
    if (/^ai\/demo/.test(p)) return 'demo';
    if (/^ai\//.test(p)) return 'ai';
    if (/^column\//.test(p)) return 'column';
    if (/^company\//.test(p)) return 'company';
    if (/^faq\//.test(p)) return 'faq';
    if (/^privacy\//.test(p)) return 'privacy';
    return 'top';
  }
  var TOPIC_CTX = { web: 'web', samples: 'web', ai: 'ai', demo: 'ai', training: 'training', subsidy: 'subsidy', company: 'company' };
  var isTop = pagePath() === '' || pagePath() === 'index.html';

  var mqMobile = window.matchMedia('(max-width: 780px)');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- 保存 ---------- */
  var state = load() || { msgs: [], ctx: null, flow: null, open: false, teased: false };
  function load() {
    try { var s = JSON.parse(sessionStorage.getItem(STORE)); return s && s.msgs ? s : null; } catch (e) { return null; }
  }
  function save() {
    try {
      if (state.msgs.length > MAX_MSGS) state.msgs = state.msgs.slice(-MAX_MSGS);
      sessionStorage.setItem(STORE, JSON.stringify(state));
    } catch (e) { /* 保存できない環境では、このページの中だけで動く */ }
  }

  /* ---------- 部品 ---------- */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function svg(path, size) {
    var s = size || 20;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + path + '</svg>';
  }
  /* 丸い吹き出しの中に「?」（右下のボタン） */
  var ICON_ASK = '<path d="M12 4.5c4.4 0 8 3 8 6.8s-3.6 6.8-8 6.8c-1 0-2-.15-2.9-.45L5 19.5l1.2-3.4C4.8 14.9 4 13.2 4 11.3 4 7.5 7.6 4.5 12 4.5z"/>' +
    '<path d="M10.1 9.7a1.95 1.95 0 1 1 2.6 1.85c-.42.16-.7.52-.7.95v.3"/><circle cx="12" cy="14.6" r=".5" fill="currentColor"/>';
  var ICON_CLOSE = '<path d="M6 6l12 12M18 6L6 18"/>';
  var ICON_SEND = '<path d="M5 12h13M13 6l6 6-6 6"/>';

  /* 文中の [名前](パス) と **語** を、安全に要素へ変える */
  function rich(parent, text) {
    var re = /\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|\{\{(\w+)\}\}/g, last = 0, m;
    text = String(text);
    while ((m = re.exec(text))) {
      if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      if (m[1]) parent.appendChild(link(m[1], m[2]));
      else if (m[3]) parent.appendChild(el('strong', null, m[3]));
      else if (m[4]) parent.appendChild(document.createTextNode(vars(m[4])));
      last = re.lastIndex;
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
    return parent;
  }
  function link(label, path) {
    var a = el('a', 'okc-a', label);
    a.href = url(path);
    if (/^https?:/.test(path) && path.indexOf(ROOT.origin) !== 0) { a.target = '_blank'; a.rel = 'noopener'; }
    else a.addEventListener('click', function () { keepOpen(); });
    return a;
  }
  function vars(name) {
    if (name === 'reply') return E.jpDate(E.addBusinessDays(new Date(), 2, KB.holidays));
    return '';
  }

  /* 日付で変わる答え */
  function dyn(name) {
    var now = new Date();
    if (name === 'replyDate') {
      var biz = E.isBusinessDay(now, KB.holidays);
      var d = E.addBusinessDays(now, 2, KB.holidays);
      return (biz ? '今日' : '今日は営業日ではないため次の営業日の受付として、今日') +
        'お送りいただいた場合、**' + E.jpDate(d) + 'まで**にご連絡します（目安）。';
    }
    if (name === 'subsidyStatus') {
      var left = E.daysUntil(now, KB.subsidy.deadline);
      if (left > 0) return '今日は' + E.jpDate(now) + 'で、申請の締切まで**あと' + left + '日**です。先着順のため、準備はお早めに。';
      if (left === 0) return '**今日が申請の締切日**です。最新の受付状況は、徳島県の募集ページでご確認ください。';
      return '**この補助金の申請の受付は、2027年1月29日で終了しました。**次の募集があるかは、徳島県の募集ページでご確認ください。';
    }
    return '';
  }

  /* ---------- 窓をつくる ---------- */
  var wrap = el('div', 'okc');
  wrap.id = 'okc';
  wrap.innerHTML =
    '<button type="button" class="okc-launch" aria-expanded="false" aria-controls="okc-panel">' + svg(ICON_ASK, 20) + '<span>質問する</span></button>' +
    '<div class="okc-teaser" hidden><button type="button" class="okc-teaser-open">料金・補助金・進め方など、<br>このサイトの内容にすぐお答えします</button><button type="button" class="okc-teaser-x" aria-label="案内を閉じる">' + svg(ICON_CLOSE, 14) + '</button></div>' +
    '<section class="okc-panel" id="okc-panel" role="dialog" aria-modal="false" aria-labelledby="okc-title" aria-describedby="okc-sub" hidden>' +
      '<div class="okc-head">' +
        '<div class="okc-ttl"><h2 id="okc-title" tabindex="-1">O-kunの案内</h2><p id="okc-sub">AIを使わない自動案内です</p></div>' +
        '<button type="button" class="okc-reset">最初から</button>' +
        '<button type="button" class="okc-x" aria-label="チャットを閉じる">' + svg(ICON_CLOSE, 20) + '</button>' +
      '</div>' +
      '<div class="okc-log" role="log" aria-live="polite" aria-label="会話"></div>' +
      '<div class="okc-sug" id="okc-sug" role="listbox" aria-label="入力の候補" hidden></div>' +
      '<form class="okc-form" autocomplete="off">' +
        '<label class="okc-sr" for="okc-in">質問を入力</label>' +
        '<input id="okc-in" class="okc-in" type="text" enterkeyhint="send" maxlength="200" placeholder="質問を入力してください" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="okc-sug">' +
        '<button type="submit" class="okc-send" aria-label="送信">' + svg(ICON_SEND, 20) + '</button>' +
      '</form>' +
      '<p class="okc-foot">入力した内容は外部に送信されません。</p>' +
    '</section>';
  document.body.appendChild(wrap);
  document.body.classList.add('has-okc');

  var launch = wrap.querySelector('.okc-launch');
  var teaser = wrap.querySelector('.okc-teaser');
  var panel = wrap.querySelector('.okc-panel');
  var title = wrap.querySelector('#okc-title');
  var log = wrap.querySelector('.okc-log');
  var form = wrap.querySelector('.okc-form');
  var input = wrap.querySelector('.okc-in');
  var sug = wrap.querySelector('.okc-sug');

  /* ---------- 開け閉め ---------- */
  var lastFocus = null;
  function open(opts) {
    if (!panel.hidden) return;
    hideTeaser(true);
    lastFocus = document.activeElement;
    panel.hidden = false;
    wrap.classList.add('is-open');
    launch.setAttribute('aria-expanded', 'true');
    syncModal();
    if (!log.childNodes.length) renderAll();
    if (!state.msgs.length) showHome();
    state.open = true; save();
    requestAnimationFrame(function () {
      panel.classList.add('in');
      scrollBottom(true);
      if (opts && opts.noFocus) return;
      if (mqMobile.matches) title.focus(); else input.focus();
    });
  }
  function close() {
    if (panel.hidden) return;
    panel.classList.remove('in');
    hideSug();
    panel.hidden = true;
    wrap.classList.remove('is-open');
    launch.setAttribute('aria-expanded', 'false');
    document.documentElement.classList.remove('okc-lock');
    state.open = false; save();
    (lastFocus && document.contains(lastFocus) && lastFocus !== document.body ? lastFocus : launch).focus();
  }
  function syncModal() {
    var modal = mqMobile.matches && !panel.hidden;
    panel.setAttribute('aria-modal', modal ? 'true' : 'false');
    document.documentElement.classList.toggle('okc-lock', modal);
    fitViewport();
  }
  /* スマホでキーボードが出たときに、窓を見えている範囲に合わせる */
  function fitViewport() {
    var vv = window.visualViewport;
    if (!vv || !mqMobile.matches || panel.hidden) { panel.style.height = ''; panel.style.top = ''; return; }
    panel.style.height = vv.height + 'px';
    panel.style.top = vv.offsetTop + 'px';
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', fitViewport);
    window.visualViewport.addEventListener('scroll', fitViewport);
  }
  if (mqMobile.addEventListener) mqMobile.addEventListener('change', syncModal);

  /* ページ内のリンクで移ったときは、移った先でも開いておく（パソコンのみ） */
  function keepOpen() { state.reopen = true; save(); }

  launch.addEventListener('click', function () { open(); });
  wrap.querySelector('.okc-x').addEventListener('click', close);
  wrap.querySelector('.okc-reset').addEventListener('click', function () {
    state.msgs = []; state.ctx = null; state.flow = null; state.draft = null; save();
    log.textContent = '';
    showHome();
    input.value = ''; hideSug();
    if (!mqMobile.matches) input.focus();
  });
  panel.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (!sug.hidden) { hideSug(); return; }
      e.preventDefault(); close(); return;
    }
    if (e.key === 'Tab' && panel.getAttribute('aria-modal') === 'true') {
      var f = Array.prototype.filter.call(panel.querySelectorAll('a[href],button:not([disabled]),input,[tabindex="0"]'), function (n) { return n.offsetParent !== null; });
      if (!f.length) return;
      var first = f[0], lastEl = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === title)) { e.preventDefault(); lastEl.focus(); }
      else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); first.focus(); }
    }
  });

  /* 最初の声かけ（パソコンで、このタブで一度だけ） */
  function hideTeaser(forever) {
    teaser.hidden = true;
    if (forever) { state.teased = true; save(); }
  }
  teaser.querySelector('.okc-teaser-open').addEventListener('click', function () { open(); });
  teaser.querySelector('.okc-teaser-x').addEventListener('click', function () { hideTeaser(true); launch.focus(); });
  if (!state.teased && !state.msgs.length) {
    setTimeout(function () {
      if (state.teased || !panel.hidden || mqMobile.matches) return;
      teaser.hidden = false;
      state.teased = true; save();
    }, 9000);
  }

  /* ---------- 会話を描く ---------- */
  function scrollBottom(instant) {
    log.scrollTo({ top: log.scrollHeight, behavior: instant || reduce ? 'auto' : 'smooth' });
  }
  /* 長い答えは、答えの頭が見えるところまでだけ送る */
  function scrollToMsg(node) {
    var top = node.offsetTop - 12;
    var room = log.clientHeight;
    var target = node.offsetHeight > room - 24 ? top : log.scrollHeight;
    log.scrollTo({ top: target, behavior: reduce ? 'auto' : 'smooth' });
  }

  function renderAll() {
    log.textContent = '';
    state.msgs.forEach(function (m, i) { draw(m, i === state.msgs.length - 1); });
  }
  function push(m) {
    clearLive();
    state.msgs.push(m); save();
    var node = draw(m, true);
    if (m.who === 'bot') scrollToMsg(node); else scrollBottom();
    return node;
  }
  /* 前の答えに付けた「次の質問」と選択肢は、新しい発言が来たら消す */
  function clearLive() {
    Array.prototype.forEach.call(log.querySelectorAll('.okc-live'), function (n) { n.remove(); });
  }

  function draw(m, latest) {
    if (m.who === 'user') {
      var u = el('div', 'okc-msg okc-user');
      u.appendChild(el('span', 'okc-sr', 'あなた: '));
      u.appendChild(document.createTextNode(m.text));
      log.appendChild(u);
      return u;
    }
    var b = el('div', 'okc-msg okc-bot');
    b.appendChild(el('span', 'okc-sr', 'O-kunの案内: '));
    (m.blocks || []).forEach(function (blk) { b.appendChild(block(blk)); });
    if (m.btn && m.btn.length) b.appendChild(buttons(m.btn, 'okc-acts'));
    log.appendChild(b);
    if (latest) {
      if (m.opts && m.opts.length) log.appendChild(options(m.opts));
      if (m.menu) log.appendChild(menu(m.menu));
      if (m.chips && m.chips.length) log.appendChild(chips(m.chips));
    }
    return b;
  }

  function block(blk) {
    if (typeof blk === 'string') return rich(el('p', 'okc-p'), blk);
    if (blk.ul || blk.ol) {
      var list = el(blk.ol ? 'ol' : 'ul', 'okc-list');
      (blk.ul || blk.ol).forEach(function (t) { list.appendChild(rich(el('li'), t)); });
      return list;
    }
    if (blk.tbl) {
      var dl = el('dl', 'okc-tbl');
      blk.tbl.forEach(function (row) {
        var d = el('div');
        d.appendChild(rich(el('dt'), row[0]));
        d.appendChild(rich(el('dd'), row[1]));
        dl.appendChild(d);
      });
      return dl;
    }
    if (blk.note) return rich(el('p', 'okc-note'), blk.note);
    if (blk.dyn) return rich(el('p', 'okc-p okc-dyn'), dyn(blk.dyn));
    if (blk.html === 'sys') return el('p', 'okc-sys', blk.text);
    if (blk.links) {
      var ul = el('ul', 'okc-links');
      blk.links.forEach(function (l) {
        var li = el('li');
        var a = link('', l[1]);
        a.className = 'okc-card';
        a.appendChild(el('b', null, l[0]));
        if (l[2]) a.appendChild(el('span', null, l[2]));
        li.appendChild(a);
        ul.appendChild(li);
      });
      return ul;
    }
    return el('span');
  }

  function actionButton(label, act) {
    var isLink = /^go:/.test(act);
    var n;
    if (isLink) {
      var path = act.slice(3);
      n = link(label, path);
      n.className = 'okc-btn';
    } else if (act === 'mail') {
      n = el('a', 'okc-btn', label);
      n.href = mailto();
    } else {
      n = el('button', 'okc-btn', label);
      n.type = 'button';
      n.addEventListener('click', function () { run(act, label); });
    }
    if (/^contact:|^draft$/.test(act)) n.classList.add('okc-primary');
    return n;
  }
  function buttons(list, cls) {
    var d = el('div', cls);
    list.forEach(function (b) { d.appendChild(actionButton(b[0], b[1])); });
    return d;
  }
  function chips(ids) {
    var d = el('div', 'okc-chips okc-live');
    d.appendChild(el('p', 'okc-chips-h', 'あわせてよく聞かれること'));
    ids.forEach(function (id) {
      var it = ck.byId[id];
      if (!it) return;
      var c = el('button', 'okc-chip', it.src.title);
      c.type = 'button';
      c.addEventListener('click', function () { run('ask:' + id, it.src.title); });
      d.appendChild(c);
    });
    return d;
  }
  function options(opts) {
    var d = el('div', 'okc-opts okc-live');
    d.setAttribute('role', 'group');
    d.setAttribute('aria-label', '選択肢');
    opts.forEach(function (o, i) {
      var c = el('button', 'okc-opt', o.label);
      c.type = 'button';
      c.addEventListener('click', function () { answerFlow(i, o.label); });
      d.appendChild(c);
    });
    return d;
  }
  function menu(spec) {
    var d = el('div', 'okc-home okc-live');
    var grid = el('div', 'okc-grid');
    KB.home.menu.forEach(function (b) {
      var c = el('button', 'okc-tile', b[0]);
      c.type = 'button';
      c.addEventListener('click', function () { run(b[1], b[0]); });
      grid.appendChild(c);
    });
    d.appendChild(grid);
    var cons = el('button', 'okc-btn okc-primary okc-wide', KB.home.consult[0]);
    cons.type = 'button';
    cons.addEventListener('click', function () { run(KB.home.consult[1], KB.home.consult[0]); });
    d.appendChild(cons);
    var faq = KB.home.byTopic[spec.topic] || KB.home.byTopic.top;
    var h = el('p', 'okc-chips-h', spec.topic === 'top' ? 'よく聞かれること' : 'このページについてよく聞かれること');
    d.appendChild(h);
    var ul = el('ul', 'okc-faq');
    faq.forEach(function (id) {
      var it = ck.byId[id];
      if (!it) return;
      var li = el('li');
      var c = el('button', null, it.src.title);
      c.type = 'button';
      c.addEventListener('click', function () { run('ask:' + id, it.src.title); });
      li.appendChild(c);
      ul.appendChild(li);
    });
    d.appendChild(ul);
    return d;
  }

  /* ---------- 答える ---------- */
  var busy = 0;
  function typing(cb) {
    var t = el('div', 'okc-msg okc-bot okc-typing');
    t.setAttribute('aria-hidden', 'true');
    t.innerHTML = '<i></i><i></i><i></i>';
    log.appendChild(t);
    scrollBottom();
    busy++;
    setTimeout(function () { t.remove(); busy--; cb(); }, reduce ? 150 : 420);
  }
  function say(m) {
    typing(function () { push(m); });
  }

  function showHome() {
    var topic = pageTopic();
    if (!state.ctx && TOPIC_CTX[topic]) state.ctx = TOPIC_CTX[topic];
    push({ who: 'bot', blocks: [KB.home.hello, { note: 'このチャットはAIを使っていません。用意した答えから選んでお返しする仕組みで、入力した内容が外部に送られることはありません。' }], menu: { topic: topic } });
  }

  function intentMsg(id, lead) {
    var it = ck.byId[id].src;
    var blocks = (lead ? [lead] : []).concat(it.a);
    if (it.topic && it.topic !== 'meta' && it.topic !== 'column') state.ctx = it.topic === 'demo' ? 'ai' : it.topic;
    return { who: 'bot', blocks: blocks, btn: (it.btn || []).slice(), chips: (it.next || []).slice(0, 3) };
  }
  /* 答えを返す。流れ（ボタンで答えていく質問）につながる答えは、そのまま流れを始める */
  function respond(id) {
    var it = ck.byId[id].src;
    if (it.flow) { startFlow(it.flow, it.a); return; }
    say(intentMsg(id));
  }

  function answer(text) {
    var d = E.decide(ck, text, { topic: state.ctx });
    if ((d.kind === 'answer' || d.kind === 'multi') && ck.byId[d.ids[0]].src.flow) { respond(d.ids[0]); return; }
    if (d.kind === 'answer' || d.kind === 'multi') {
      if (d.ids[1] && ck.byId[d.ids[1]].src.flow) d.ids.length = 1;
      var m = intentMsg(d.ids[0]);
      if (d.kind === 'multi') {
        var m2 = intentMsg(d.ids[1]);
        m.blocks = m.blocks.concat([{ html: 'sys', text: '―' }]).concat(m2.blocks);
        m.btn = m.btn.concat(m2.btn).slice(0, 4);
      }
      /* 次の質問には、2番目に近かった答えも入れる（別の意味で聞かれた場合のため） */
      var alt = (d.alt || []).filter(function (id) { return m.chips.indexOf(id) < 0; });
      if (alt.length && d.ranked[1] && d.ranked[0].score - d.ranked[1].score < 2.5) m.chips = [alt[0]].concat(m.chips).slice(0, 3);
      say(m);
      return;
    }
    if (d.kind === 'suggest') {
      say({ who: 'bot', blocks: ['お探しの内容は、次のどれに近いですか？'], chips: d.ids, sugg: true, btn: [['どれでもない', 'notfound:' + text]] });
      return;
    }
    notFound(text);
  }
  function notFound(text) {
    state.lastUnknown = text;
    say({
      who: 'bot',
      blocks: [KB.fallback.text, { note: KB.fallback.sendText }],
      btn: KB.fallback.menu.concat([['この質問をフォームに入れる', 'askform']])
    });
  }

  /* ---------- ボタンの動き ---------- */
  function run(act, label) {
    var i = act.indexOf(':'), kind = i < 0 ? act : act.slice(0, i), arg = i < 0 ? '' : act.slice(i + 1);
    hideSug();
    if (kind === 'ask') {
      state.flow = null;
      push({ who: 'user', text: label });
      respond(arg);
    } else if (kind === 'flow') {
      push({ who: 'user', text: label });
      startFlow(arg);
    } else if (kind === 'home') {
      state.flow = null;
      showHome();
    } else if (kind === 'contact') {
      goContact(arg, state.draft && state.draft.kind === arg ? state.draft.msg : '');
    } else if (kind === 'draft') {
      if (state.draft) goContact(state.draft.kind, state.draft.msg);
    } else if (kind === 'askform') {
      var q = state.lastUnknown || '';
      goContact(KB.kinds.etc, q ? '【チャットで聞いた質問】\n' + q + '\n' : '');
    } else if (kind === 'notfound') {
      push({ who: 'user', text: label });
      notFound(arg);
    }
  }

  function mailto() {
    var body = state.draft ? state.draft.msg : '';
    return 'mailto:' + KB.email + '?subject=' + encodeURIComponent('【O-kun】ご相談') + (body ? '&body=' + encodeURIComponent(body) : '');
  }

  /* お問い合わせフォームへ。同じページにフォームがあれば、その場で入れて移る */
  function goContact(kind, msg) {
    var f = document.getElementById('ctForm');
    if (isTop && f) {
      fillForm(kind, msg);
      if (msg) state.msgs.push({ who: 'bot', blocks: ['フォームにご相談の内容を入れました。お名前とメールアドレスを入れ、内容を確かめてから送信してください。'] });
      close();
      var target = document.getElementById('contact');
      if (target) target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      var name = f.querySelector('input:not([type=hidden])');
      if (name) setTimeout(function () { name.focus({ preventScroll: true }); }, reduce ? 0 : 450);
      if (log.lastChild) renderAll();
      save();
      return;
    }
    try { if (kind || msg) sessionStorage.setItem(DRAFT, JSON.stringify({ kind: kind, msg: msg })); } catch (e) { /* 保存できなくてもフォームには移る */ }
    /* フォームの上に窓が重ならないよう、移った先では閉じておく */
    if (msg) state.msgs.push({ who: 'bot', blocks: ['フォームにご相談の内容を入れました。お名前とメールアドレスを入れ、内容を確かめてから送信してください。'] });
    state.reopen = false; state.open = false; save();
    location.href = url(kind ? '?kind=' + encodeURIComponent(kind) + '#contact' : '#contact');
  }
  function fillForm(kind, msg) {
    var sel = document.getElementById('f-kind'), ta = document.getElementById('f-msg');
    if (sel && kind) Array.prototype.forEach.call(sel.options, function (o) { if (o.value === kind) sel.value = kind; });
    if (ta && msg && ta.value.indexOf(msg.trim()) < 0) ta.value = ta.value ? ta.value.replace(/\s*$/, '\n\n') + msg : msg;
  }

  /* ---------- 流れ（ボタンで答えていく） ---------- */
  var KIND_GROUP = {};
  KIND_GROUP[KB.kinds.web] = 'web'; KIND_GROUP[KB.kinds.ops] = 'ops'; KIND_GROUP[KB.kinds.ai] = 'ai'; KIND_GROUP[KB.kinds.con] = 'ai';
  KIND_GROUP[KB.kinds.tr] = 'tr'; KIND_GROUP[KB.kinds.sub] = 'sub'; KIND_GROUP[KB.kinds.etc] = 'etc';

  function stepOpts(step, data) {
    if (step.optsBy) return (step.optsBy[KIND_GROUP[data.kind] || 'etc'] || []).map(function (t) { return { label: t, value: t }; });
    return step.opts || [];
  }
  function startFlow(id, lead) {
    if (id === 'subsidy_check' || id === 'subsidy_calc') {
      if (E.daysUntil(new Date(), KB.subsidy.deadline) < 0) {
        state.flow = null;
        say({ who: 'bot', blocks: [{ dyn: 'subsidyStatus' }], btn: [['徳島県の募集ページ', 'go:' + KB.subsidy.page]] });
        return;
      }
    }
    state.flow = { id: id, step: 0, data: {} };
    if (id === 'subsidy_check' || id === 'subsidy_calc') state.ctx = 'subsidy';
    if (id === 'simulate') state.ctx = 'web';
    askStep(lead);
  }
  function askStep(lead) {
    var f = state.flow, step = KB.flows[f.id].steps[f.step];
    var opts = stepOpts(step, f.data);
    var blocks = (lead || []).concat([step.ask]);
    if (step.allowText) blocks.push({ note: 'あてはまるものが無ければ、文字で入力してください。' });
    save();
    say({ who: 'bot', blocks: blocks, opts: opts.map(function (o) { return { label: o.label }; }), btn: [['やめる', 'home']] });
    if (step.text && !mqMobile.matches) setTimeout(function () { input.focus(); }, 500);
    input.placeholder = step.placeholder || (step.number ? '数字で入力することもできます' : '選ぶか、入力してください');
  }
  function answerFlow(index, label) {
    var f = state.flow;
    if (!f) return;
    var step = KB.flows[f.id].steps[f.step];
    var o = stepOpts(step, f.data)[index];
    push({ who: 'user', text: label });
    takeValue(o.value, label);
  }
  /* 流れの途中で文字が打たれたとき。選択肢・数字・文として読めなければ、流れを終えて普通の質問として答える */
  function flowText(text) {
    var f = state.flow, step = KB.flows[f.id].steps[f.step];
    var opts = stepOpts(step, f.data);
    /* 数字が入っていれば、まず数として読む（「250万」を「450万円」の選択肢と取り違えない） */
    if (step.number && /[0-9０-９]/.test(text)) {
      var num = step.number.parse === 'yen' ? E.parseYen(text) : E.parseCount(text);
      if (num != null && num >= step.number.min && num <= step.number.max) return takeValue(num, text);
    }
    var idx = E.pickOption(opts, text);
    if (idx >= 0 && !(step.text && E.norm(text) !== E.norm(opts[idx].label) && !(opts[idx].keys || []).some(function (k) { return E.norm(k) === E.norm(text); }))) {
      return takeValue(opts[idx].value, text);
    }
    if (step.number) {
      var n = step.number.parse === 'yen' ? E.parseYen(text) : E.parseCount(text);
      if (n != null && n >= step.number.min && n <= step.number.max) return takeValue(n, text);
      if (n != null) {
        say({ who: 'bot', blocks: [step.number.parse === 'yen' ? '1万円以上の金額で入力してください（例: 200万円）。' : step.number.min + '〜' + step.number.max + 'の数で入力してください。'], opts: opts.map(function (o) { return { label: o.label }; }), btn: [['やめる', 'home']] });
        return;
      }
    }
    if (step.text || step.allowText) return takeValue(text.slice(0, 120), text);
    state.flow = null;
    input.placeholder = '質問を入力してください';
    answer(text);
  }
  function takeValue(v, label) {
    var f = state.flow, def = KB.flows[f.id];
    f.data[def.steps[f.step].key] = v;
    f.data[def.steps[f.step].key + 'Label'] = label;
    f.step++;
    if (f.step < def.steps.length) { askStep(); return; }
    state.flow = null;
    input.placeholder = '質問を入力してください';
    finish(f.id, f.data);
  }

  function finish(id, d) {
    var r = RESULTS[id](d);
    save();
    say(r);
  }

  var RESULTS = {
    simulate: function (d) {
      var y = d.years, months = 12 * y, total = 50000 + 10000 * months;
      var rows = [];
      if (y <= 5) {
        for (var i = 1; i <= y; i++) rows.push([i + '年目', E.yen((i === 1 ? 50000 : 0) + 120000) + (i === 1 ? '（初期制作費＋月額12か月）' : '（月額12か月）')]);
        if (y > 1) rows.push([y + '年間の合計', '**' + E.yen(total) + '**']);
      }
      var blocks = [
        y + '年間（' + months + 'か月）使った場合の総額は、**' + E.yen(total) + '**です。',
        { tbl: rows.length ? rows : [['初期制作費', '50,000円'], ['月額 × ' + months + 'か月', E.yen(10000 * months)]] },
        '1か月あたりにならすと、約' + E.yen(Math.round(total / months)) + 'です。更新・サーバー・ドメイン・セキュリティ対策・運用のご相談まで、この中に含まれます。',
        { note: '表示の料金がお支払いの総額です（別途、消費税はいただきません）。大規模な機能の追加など、内容によっては別にお見積りします。契約期間などの条件は、ご契約の前にご説明します。' }
      ];
      return { who: 'bot', blocks: blocks, btn: [['別の年数で試算する', 'flow:simulate'], ['ホームページを相談する', 'contact:' + KB.kinds.web]], chips: ['web_includes', 'web_free', 'web_features'] };
    },
    subsidy_calc: function (d) {
      var cost = d.cost;
      var raw = Math.floor(cost * 2 / 3 / 1000) * 1000;
      var sub = Math.min(raw, 3000000);
      var self = cost - sub;
      var blocks = [
        '費用の見込みが' + E.man(cost) + 'の場合の試算です。',
        { tbl: [['補助の対象になる費用（見込み）', E.yen(cost)], ['補助額（最大）', E.yen(sub)], ['貴社の負担', E.yen(self)]] }
      ];
      if (raw > 3000000) blocks.push('補助額は上限の300万円に達しています（工場・機械設備と組む場合は上限500万円）。');
      else if (cost < 4500000) blocks.push('上限の300万円を使い切るには、費用が450万円必要です。');
      blocks.push('補助金は事業の後に支払われるため、いったん' + E.yen(cost) + 'をお支払いいただき、その後に県から補助金が支払われます。');
      blocks.push({ dyn: 'subsidyStatus' });
      blocks.push({ note: '試算です。補助額は費用の3分の2以内で、千円未満は切り捨てます。補助の対象になる費用と額は県の審査で決まります。消費税の扱いは事業者の課税の状況で変わります（出典: 徳島県の募集要項）。' });
      return { who: 'bot', blocks: blocks, btn: [['別の金額で試算する', 'flow:subsidy_calc'], ['対象になるか確かめる', 'flow:subsidy_check'], ['補助金で相談する', 'contact:' + KB.kinds.sub]], chips: ['sub_flow', 'sub_payment', 'sub_deadline'] };
    },
    subsidy_check: function (d) {
      var steps = KB.flows.subsidy_check.steps;
      var no = [], unk = [];
      var why = {
        place: ['徳島県内に本社・事業所があり、補助事業を県内で行うことが条件です。', '本社・事業所が県内にあるか'],
        form: ['医療法人・社会福祉法人・一般社団法人などは対象外です。', '事業の形が対象になるか'],
        size: ['中小企業が対象です。', '中小企業にあたるか（業種ごとの資本金・従業員数）'],
        tax: ['県税の未納がないことが条件です。', '県税の未納がないか']
      };
      steps.forEach(function (s) {
        if (d[s.key] === 'no') no.push(why[s.key][0]);
        else if (d[s.key] === 'unknown') unk.push(why[s.key][1]);
      });
      var blocks, btn;
      if (no.length) {
        blocks = ['お答えの内容では、**この補助金の対象にならない可能性が高い**です。', { ul: no }, '補助金を使わない形でのAI導入や研修も、ご相談いただけます。'];
        btn = [['AIの支援を見る', 'ask:ai_overview'], ['相談する', 'contact:' + KB.kinds.ai]];
      } else if (unk.length) {
        blocks = ['ほかの条件にはあてはまっています。次の点を確かめると、対象かどうかが分かります。', { ul: unk }, 'ご相談の際に、一緒に確かめることもできます。', { dyn: 'subsidyStatus' }];
        btn = [['補助額を試算する', 'flow:subsidy_calc'], ['補助金で相談する', 'contact:' + KB.kinds.sub]];
      } else {
        blocks = ['お答えの内容では、**この補助金の対象になる可能性があります**。', '県内の学生起業家（O-kun）からAIなどを導入して試す費用の3分の2以内（上限300万円）が補助されます。補助の可否と額は、県の審査で決まります。', { dyn: 'subsidyStatus' }];
        btn = [['補助額を試算する', 'flow:subsidy_calc'], ['補助金で相談する', 'contact:' + KB.kinds.sub]];
      }
      blocks.push({ note: '交付決定の前に契約・発注した費用は、補助の対象になりません。最新の情報は徳島県の募集ページでご確認ください。' });
      btn.push(['徳島県の募集ページ', 'go:' + KB.subsidy.page]);
      return { who: 'bot', blocks: blocks, btn: btn, chips: ['sub_flow', 'sub_who', 'sub_calc_intro'] };
    },
    ai_finder: function (d) {
      var m = intentMsg(d.task, 'その作業なら、次のような形でAIを使えます。');
      if (d.task === 'ai_overview') m.blocks[0] = 'まだ決まっていなくても大丈夫です。困っている作業と時間をうかがって、どこにAIを使うかを一緒に決めます。';
      m.btn = [['この作業を相談する', 'contact:' + (d.task === 'tr_overview' ? KB.kinds.tr : KB.kinds.ai)]].concat(m.btn.filter(function (b) { return !/^contact:/.test(b[1]); })).slice(0, 3);
      m.chips = ['sub_overview', 'ai_price', 'ai_effect'];
      return m;
    },
    training_finder: function (d) {
      var pick = {
        intro: ['はじめての方向けの**入門**がおすすめです。', '「知る」と「頼む」を中心に、まず自分の仕事で1回使えるところまで練習します。目安は2時間程度です。'],
        practice: ['**実務で使うための研修**がおすすめです。', '「頼む」「任せる」「守る」を、貴社の書類や業務の流れを題材に練習し、社内ルールの案もつくります。目安は半日〜1日です。'],
        support: ['**定着までの伴走**がおすすめです。', '研修のあと、実際に仕事を1つ任せるところまで一緒に進めます。試した結果を見て直し、社内で共有する流れをつくります。目安は月1回程度を数か月です。']
      }[d.level];
      return {
        who: 'bot',
        blocks: pick.concat([{ note: '人数・時間・回数・会場（貴社に伺うかオンラインか）は、ご相談に合わせて決めます。料金は内容と期間により個別にお見積りします（無料）。' }]),
        btn: [['研修を相談する', 'contact:' + KB.kinds.tr], ['AI研修のページ', 'go:ai/training/']],
        chips: ['tr_outputs', 'tr_materials', 'tr_price']
      };
    },
    consult: function (d) {
      var lines = ['【チャットで整理した内容】', 'ご相談の種類: ' + d.kind, 'いまの状況: ' + d.state, '希望の時期: ' + d.when];
      if (d.biz) lines.push('業種・事業の内容: ' + d.biz);
      var msg = lines.join('\n') + '\n\n（ここに、くわしい内容やご質問を書き足してください）';
      state.draft = { kind: d.kind, msg: msg };
      var rows = [['ご相談の種類', d.kind], ['いまの状況', d.state], ['希望の時期', d.when]];
      if (d.biz) rows.push(['業種・事業の内容', d.biz]);
      var blocks = ['ご相談の内容を次のように整理しました。', { tbl: rows }];
      if (d.kind === KB.kinds.sub) blocks.push({ dyn: 'subsidyStatus' });
      blocks.push('「この内容でフォームを開く」を押すと、お問い合わせフォームにこの内容を入れておきます。お名前とメールアドレスを入れ、内容を確かめてから送信してください。');
      blocks.push({ note: 'このチャットからは何も送信されません。送るかどうかは、フォームで決めていただけます。' });
      return { who: 'bot', blocks: blocks, btn: [['この内容でフォームを開く', 'draft'], ['メールで送る', 'mail'], ['やり直す', 'flow:consult']], chips: ['ct_reply', 'web_free', 'ct_pushy'] };
    }
  };

  /* ---------- 入力 ---------- */
  var composing = false, compEnd = 0;
  input.addEventListener('compositionstart', function () { composing = true; });
  input.addEventListener('compositionend', function () { composing = false; compEnd = Date.now(); });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229 || composing || Date.now() - compEnd < 60)) { e.preventDefault(); return; }
    if (sug.hidden) return;
    var items = sug.querySelectorAll('.okc-sug-i');
    var cur = sug.querySelector('[aria-selected="true"]');
    var idx = Array.prototype.indexOf.call(items, cur);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      idx = e.key === 'ArrowDown' ? (idx + 1) % items.length : (idx <= 0 ? items.length - 1 : idx - 1);
      Array.prototype.forEach.call(items, function (n, i) { n.setAttribute('aria-selected', i === idx ? 'true' : 'false'); });
      input.setAttribute('aria-activedescendant', items[idx].id);
    } else if (e.key === 'Enter' && cur) {
      e.preventDefault();
      cur.click();
    }
  });
  var sugTimer = null;
  input.addEventListener('input', function () {
    clearTimeout(sugTimer);
    sugTimer = setTimeout(updateSug, 90);
  });
  input.addEventListener('blur', function () { setTimeout(hideSug, 150); });
  function updateSug() {
    var v = input.value.trim();
    if (!v || state.flow) { hideSug(); return; }
    var ids = E.suggest(ck, v, 4);
    if (!ids.length) { hideSug(); return; }
    sug.textContent = '';
    ids.forEach(function (id, i) {
      var b = el('div', 'okc-sug-i', ck.byId[id].src.title);
      b.id = 'okc-sug-' + i;
      b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', 'false');
      b.addEventListener('mousedown', function (e) { e.preventDefault(); });
      b.addEventListener('click', function () {
        input.value = '';
        hideSug();
        run('ask:' + id, ck.byId[id].src.title);
      });
      sug.appendChild(b);
    });
    sug.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }
  function hideSug() {
    sug.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = input.value.trim();
    if (!text) return;
    input.value = '';
    hideSug();
    push({ who: 'user', text: text });
    if (state.flow) flowText(text); else answer(text);
  });

  /* デモを操作する場所（.stage）が画面に入っている間は、右下のボタンを引っ込めて重ならないようにする */
  if ('IntersectionObserver' in window) {
    var stages = document.querySelectorAll('.stage');
    if (stages.length) {
      var seenStage = new Set();
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) { if (e.isIntersecting) seenStage.add(e.target); else seenStage.delete(e.target); });
        wrap.classList.toggle('okc-away', seenStage.size > 0);
      }, { rootMargin: '0px 0px -35% 0px' });
      Array.prototype.forEach.call(stages, function (n) { io.observe(n); });
    }
  }

  /* ---------- 始める ---------- */
  /* チャットから別のページに移ったときは、パソコンなら開いた状態で続ける */
  if (state.reopen) {
    state.reopen = false; save();
    if (!mqMobile.matches && state.msgs.length) open({ noFocus: true });
  }
  window.addEventListener('pageshow', function (e) {
    if (e.persisted) { var s = load(); if (s) { state = s; if (!panel.hidden) renderAll(); } }
  });
})();
