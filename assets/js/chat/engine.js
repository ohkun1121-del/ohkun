/* O-kunの案内チャット: 質問と答えを結びつける仕組み（AIは使わない）
   - 入力の表記ゆれをそろえる（全角半角・カタカナとひらがな・記号）
   - 言い換えの辞書（concepts）と、答えごとの「言葉の組み合わせ」で点数を付ける
   - 例文との文字の近さ（2文字ずつの重なり）でも点数を足し、言い回しの違いを拾う
   - 営業日・補助金の締切など、日付で変わる答えを計算する
   ブラウザと Node（scripts/chat-test.mjs）の両方で動く。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OkunChatEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- 表記ゆれをそろえる ---------- */
  var PUNCT = /[\s　、。，．,.!?！？「」『』（）()［］\[\]【】{}〈〉《》・:：;；"'`’“”~〜～\-‐－—―…/／\\|＿_+＋=＝*＊#＃%％&＆@＠^＾<>＜＞]+/g;
  function norm(s, keepKana) {
    s = String(s == null ? '' : s);
    if (s.normalize) s = s.normalize('NFKC');
    s = s.toLowerCase();
    if (!keepKana) s = s.replace(/[ァ-ヶ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); });
    return s.replace(PUNCT, '');
  }
  /* 入力を、カタカナをひらがなにそろえたもの（n）と、カタカナのまま残したもの（r）の2通りで持つ */
  function query(text) { return { n: norm(text), r: norm(text, true) }; }

  function bigrams(s) {
    var out = {};
    if (s.length < 2) { if (s) out[s] = 1; return out; }
    for (var i = 0; i < s.length - 1; i++) {
      var g = s.substr(i, 2);
      out[g] = (out[g] || 0) + 1;
    }
    return out;
  }
  /* 2文字ずつの重なり（Dice係数）。0〜1 */
  function dice(a, b) {
    var ga = bigrams(a), gb = bigrams(b), inter = 0, na = 0, nb = 0, k;
    for (k in ga) na += ga[k];
    for (k in gb) { nb += gb[k]; if (ga[k]) inter += Math.min(ga[k], gb[k]); }
    return na + nb ? (2 * inter) / (na + nb) : 0;
  }

  /* ---------- 数字を読む（「300万」「4,500,000円」「450万円くらい」） ---------- */
  function parseYen(text) {
    var s = String(text || '');
    if (s.normalize) s = s.normalize('NFKC');
    s = s.replace(/[,，\s]/g, '');
    var m = s.match(/(\d+(?:\.\d+)?)(億|万|千)?/);
    if (!m) return null;
    var n = parseFloat(m[1]);
    if (m[2] === '億') n *= 100000000;
    else if (m[2] === '万') n *= 10000;
    else if (m[2] === '千') n *= 1000;
    // 「億」「万」の後にさらに続く数（例: 1億2000万）は扱わない。数字だけで1000未満なら万円とみなす
    if (!m[2] && n < 1000) n *= 10000;
    return Math.round(n);
  }
  function parseCount(text) {
    var s = String(text || '');
    if (s.normalize) s = s.normalize('NFKC');
    var m = s.match(/(\d+)/);
    return m ? parseInt(m[1], 10) : null;
  }

  function yen(n) { return Math.round(n).toLocaleString('ja-JP') + '円'; }
  function man(n) {
    if (n % 10000 === 0) return (n / 10000).toLocaleString('ja-JP') + '万円';
    return yen(n);
  }

  /* ---------- 日付（営業日・締切） ---------- */
  var WD = ['日', '月', '火', '水', '木', '金', '土'];
  function ymd(d) {
    var m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }
  function jpDate(d, withYear) {
    return (withYear ? d.getFullYear() + '年' : '') + (d.getMonth() + 1) + '月' + d.getDate() + '日（' + WD[d.getDay()] + '）';
  }
  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function isBusinessDay(d, holidays) {
    var w = d.getDay(), m = d.getMonth() + 1, day = d.getDate();
    if (w === 0 || w === 6) return false;
    if ((m === 12 && day >= 29) || (m === 1 && day <= 3)) return false;
    return !holidays || holidays.indexOf(ymd(d)) < 0;
  }
  /* 受け付けた日（営業日でなければ次の営業日）から数えて n 営業日目 */
  function addBusinessDays(from, n, holidays) {
    var d = startOfDay(from);
    while (!isBusinessDay(d, holidays)) d.setDate(d.getDate() + 1);
    var left = n;
    while (left > 0) {
      d.setDate(d.getDate() + 1);
      if (isBusinessDay(d, holidays)) left--;
    }
    return d;
  }
  function daysUntil(from, isoDate) {
    var p = isoDate.split('-');
    var target = new Date(+p[0], +p[1] - 1, +p[2]);
    return Math.round((target - startOfDay(from)) / 86400000);
  }

  /* ---------- 知識ベースの準備 ---------- */
  function compile(kb) {
    var concepts = {};
    Object.keys(kb.concepts).forEach(function (k) {
      concepts[k] = kb.concepts[k].map(term).filter(function (o) { return o.s; })
        .sort(function (a, b) { return b.s.length - a.s.length; });
    });
    var byId = {};
    var intents = kb.intents.map(function (it) {
      var c = {
        src: it,
        id: it.id,
        topic: it.topic || null,
        hidden: !!it.hidden,
        pats: (it.m || []).map(function (p) {
          var w = typeof p[p.length - 1] === 'number' ? p[p.length - 1] : 6;
          var terms = p.filter(function (x) { return typeof x === 'string'; });
          return { w: w, terms: terms };
        }),
        neg: (it.neg || []),
        samples: [it.title].concat(it.q || []).map(function (x) { return norm(x); }).filter(Boolean),
        titleN: norm(it.title)
      };
      byId[it.id] = c;
      return c;
    });
    return { kb: kb, concepts: concepts, intents: intents, byId: byId };
  }

  /* 1つの言葉（概念名または言葉そのもの）が入力にあるか。あれば一致した文字数を返す */
  /* 英字だけの短い言葉（AI・EC・LP など）は、前後が英字でないときだけ当たりにする（gmail の ai などを拾わない）
     先頭に = を付けた言葉は、カタカナのまま比べる（「デモ」が「それでも」の「でも」に当たらないように） */
  function term(raw) {
    var keep = raw.charAt(0) === '=';
    var t = norm(keep ? raw.slice(1) : raw, keep);
    var o = { s: t, re: null, raw: keep };
    if (/^[a-z0-9.]{1,4}$/.test(t) && /[a-z]/.test(t)) {
      o.re = new RegExp('(^|[^a-z])' + t.replace(/\./g, '\\.') + '(?![a-z])');
    }
    return o;
  }
  function has(q, o) {
    var t = o.raw ? q.r : q.n;
    return o.re ? o.re.test(t) : t.indexOf(o.s) >= 0;
  }
  var literalCache = {};
  function termHit(ck, q, name) {
    var list = ck.concepts[name];
    if (!list) {
      var o = literalCache[name] || (literalCache[name] = term(name));
      return o.s && has(q, o) ? o.s.length : 0;
    }
    for (var i = 0; i < list.length; i++) if (has(q, list[i])) return list[i].s.length;
    return 0;
  }

  function scoreIntent(ck, it, q, ctx) {
    var qn = q.n;
    var best = 0, bestTerms = null, bestLen = 0;
    for (var i = 0; i < it.pats.length; i++) {
      var p = it.pats[i], len = 0, ok = true;
      for (var j = 0; j < p.terms.length; j++) {
        var h = termHit(ck, q, p.terms[j]);
        if (!h) { ok = false; break; }
        len += h;
      }
      if (!ok) continue;
      var s = p.w + 0.6 * (p.terms.length - 1) + Math.min(len, 12) * 0.08;
      if (s > best) { best = s; bestTerms = p.terms; bestLen = len; }
    }
    for (var n = 0; n < it.neg.length; n++) {
      if (termHit(ck, q, it.neg[n])) { best -= 6; break; }
    }
    var sim = 0;
    if (qn.length >= 2) {
      for (var k = 0; k < it.samples.length; k++) {
        var d = dice(qn, it.samples[k]);
        if (d > sim) sim = d;
      }
    }
    var fuzzy = sim >= 0.34 ? (sim - 0.2) * 10 : 0;
    var score = best + fuzzy;
    if (ctx && ctx.topic && it.src.ctxSkip && it.src.ctxSkip.indexOf(ctx.topic) >= 0) return { id: it.id, score: 0, rule: 0, sim: sim, terms: [], len: 0 };
    if (score > 0 && ctx && ctx.topic && it.topic === ctx.topic) score += 3;
    return { id: it.id, score: score, rule: best, sim: sim, terms: bestTerms || [], len: bestLen };
  }

  var ANSWER = 7, SUGGEST = 3.5;

  function rank(ck, text, ctx, opts) {
    var q = query(text);
    var out = [];
    if (!q.n) return out;
    for (var i = 0; i < ck.intents.length; i++) {
      var it = ck.intents[i];
      if (it.hidden && !(opts && opts.includeHidden)) continue;
      var r = scoreIntent(ck, it, q, ctx);
      if (r.score > 0) out.push(r);
    }
    out.sort(function (a, b) { return b.score - a.score || b.len - a.len; });
    return out;
  }

  var JOIN = /と|あと|それと|それから|および|及び|や|また|、|,|\n/;

  /* 入力に対する応答の方針を決める
     kind: 'answer'（答える）・'multi'（2つ答える）・'suggest'（候補を出す）・'fallback'（分からない） */
  function decide(ck, text, ctx) {
    var r = rank(ck, text, ctx, { includeHidden: true });
    var top = r[0];
    if (top && top.score >= ANSWER) {
      var res = { kind: 'answer', ids: [top.id], ranked: r };
      var pair = JOIN.test(String(text)) ? bestPair(ck, r) : null;
      if (pair) { res.kind = 'multi'; res.ids = pair; }
      res.alt = r.slice(1, 4).filter(function (x) {
        return x.score >= SUGGEST && res.ids.indexOf(x.id) < 0 && !ck.byId[x.id].hidden;
      }).map(function (x) { return x.id; });
      return res;
    }
    var cands = r.filter(function (x) { return x.score >= SUGGEST && !ck.byId[x.id].hidden; }).slice(0, 4);
    if (cands.length) return { kind: 'suggest', ids: cands.map(function (x) { return x.id; }), ranked: r };
    return { kind: 'fallback', ids: [], ranked: r };
  }
  /* 2つのことを聞かれたときに答える組み合わせ。上位4つから、別々のことを聞いている2つを選ぶ。
     1位を外すときは、1位が拾った言葉を2つで言い尽くしている場合に限る（「研修の料金と補助金が使えるか」→ 研修の料金・補助金の対象） */
  function bestPair(ck, r) {
    var top = r[0];
    var c = r.slice(0, 4).filter(function (x) {
      return x.score >= ANSWER + 1 && x.rule >= 6 && ck.byId[x.id].topic !== 'meta';
    });
    var best = null, bestS = 0;
    for (var i = 0; i < c.length; i++) {
      for (var j = i + 1; j < c.length; j++) {
        var a = c[i], b = c[j];
        if (!disjoint(a.terms, b.terms)) continue;
        if (a !== top && b !== top) {
          var all = a.terms.concat(b.terms);
          if (top.terms.some(function (t) { return all.indexOf(t) < 0; })) continue;
        }
        // 入力の言葉を広く拾えている組み合わせを優先する
        var seen = {};
        a.terms.concat(b.terms).forEach(function (t) { seen[t] = 1; });
        var s = a.score + b.score + 2 * Object.keys(seen).length;
        if (s > bestS) { bestS = s; best = [a.id, b.id]; }
      }
    }
    return best;
  }
  /* 2つの答えが別のことを聞いているか。「ホームページ」「AI」など分野を表す言葉は比べない */
  var GENERIC = ['hp', 'ai', 'training', 'subsidy', 'company', 'make'];
  function disjoint(a, b) {
    a = a.filter(function (t) { return GENERIC.indexOf(t) < 0; });
    b = b.filter(function (t) { return GENERIC.indexOf(t) < 0; });
    if (!a.length || !b.length) return false;
    for (var i = 0; i < a.length; i++) if (b.indexOf(a[i]) >= 0) return false;
    return true;
  }

  /* 入力中の候補（タイプアヘッド）。題名の前方・部分一致を優先し、次に点数順 */
  function suggest(ck, text, limit) {
    var qn = norm(text);
    if (!qn) return [];
    var seen = {}, out = [];
    var r = rank(ck, text, null);
    ck.intents.forEach(function (it) {
      if (it.hidden) return;
      var i = it.titleN.indexOf(qn);
      if (i >= 0) { out.push({ id: it.id, s: 100 - i }); seen[it.id] = 1; }
    });
    r.forEach(function (x) {
      if (seen[x.id] || ck.byId[x.id].hidden) return;
      if (x.score >= (qn.length <= 2 ? 6 : 3)) out.push({ id: x.id, s: x.score });
    });
    out.sort(function (a, b) { return b.s - a.s; });
    return out.slice(0, limit || 4).map(function (x) { return x.id; });
  }

  /* 選択肢の中から、入力に合うものを探す（流れの途中で文字を打たれたとき） */
  function pickOption(options, text) {
    var qn = norm(text);
    if (!qn) return -1;
    var best = -1, bestS = 0;
    for (var i = 0; i < options.length; i++) {
      var o = options[i];
      var keys = [o.label].concat(o.keys || []);
      for (var k = 0; k < keys.length; k++) {
        var kn = norm(keys[k]);
        if (!kn) continue;
        var s = 0;
        if (qn === kn) s = 10;
        else if (kn.indexOf(qn) >= 0 && qn.length >= 2) s = 6 + qn.length / kn.length;
        else if (qn.indexOf(kn) >= 0) s = 5 + kn.length / qn.length;
        else { var d = dice(qn, kn); if (d >= 0.5) s = d * 5; }
        if (s > bestS) { bestS = s; best = i; }
      }
    }
    return best;
  }

  return {
    norm: norm,
    dice: dice,
    parseYen: parseYen,
    parseCount: parseCount,
    yen: yen,
    man: man,
    ymd: ymd,
    jpDate: jpDate,
    isBusinessDay: isBusinessDay,
    addBusinessDays: addBusinessDays,
    daysUntil: daysUntil,
    compile: compile,
    rank: rank,
    decide: decide,
    suggest: suggest,
    pickOption: pickOption,
    ANSWER: ANSWER,
    SUGGEST: SUGGEST
  };
});
