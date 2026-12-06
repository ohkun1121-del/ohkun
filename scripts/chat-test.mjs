#!/usr/bin/env node
/* 案内チャット（assets/js/chat/）の点検。
   使い方: node scripts/chat-test.mjs
   - 知識（kb.js）の書き間違い: 答えの id・ボタンの動き・リンク先のページ・相談の種類・禁止語・電話番号らしき文字列
   - よくある聞き方で、正しい答えが返るか（下の CASES）
   - 各答えの題名と例文が、その答えに当たるか
   - 営業日と補助金の計算
   誤りがあれば一覧を出して終了コード 1 で止まる。 */
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const E = require(path.join(ROOT, 'assets/js/chat/engine.js'));
const KB = require(path.join(ROOT, 'assets/js/chat/kb.js'));
const ck = E.compile(KB);

const errors = [];
const err = (m) => errors.push(m);

/* ---------- 知識の書き間違い ---------- */
const ids = new Set();
for (const it of KB.intents) {
  if (ids.has(it.id)) err(`id が重複: ${it.id}`);
  ids.add(it.id);
}
const kinds = new Set(Object.values(KB.kinds));
const formKinds = new Set([...fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/<option>([^<]+)<\/option>/g)].map((m) => m[1]));
for (const k of kinds) if (!formKinds.has(k)) err(`相談の種類「${k}」がトップのフォームに無い`);

function checkPath(p, where) {
  if (/^https?:/.test(p)) return;
  const clean = p.split('#')[0].split('?')[0];
  const file = clean === '' ? 'index.html' : clean.endsWith('/') ? clean + 'index.html' : clean;
  if (!fs.existsSync(path.join(ROOT, file))) err(`${where}: リンク先が無い ${p}`);
}
function checkAction(a, where) {
  const [kind, ...rest] = a.split(':');
  const arg = rest.join(':');
  if (kind === 'ask' && !ids.has(arg)) err(`${where}: 無い答え ${arg}`);
  else if (kind === 'flow' && !KB.flows[arg]) err(`${where}: 無い流れ ${arg}`);
  else if (kind === 'go') checkPath(arg, where);
  else if (kind === 'contact' && arg && !kinds.has(arg)) err(`${where}: 無い相談の種類 ${arg}`);
  else if (!['ask', 'flow', 'go', 'contact', 'mail', 'home', 'draft'].includes(kind)) err(`${where}: 知らない動き ${a}`);
}
const BANNED = ['革新的', 'シームレス', '次世代', '圧倒的', '画期的', '最先端', 'を実現します', 'ワンストップ'];
const PHONE = /0\d{1,4}-\d{1,4}-\d{3,4}/;
function checkText(t, where) {
  for (const w of BANNED) if (t.includes(w)) err(`${where}: 禁止語「${w}」`);
  if (PHONE.test(t)) err(`${where}: 電話番号らしき文字列`);
  for (const m of t.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)) checkPath(m[2], where);
  if (/[\u{1F300}-\u{1FAFF}☀-➿]/u.test(t)) err(`${where}: 絵文字・飾り記号`);
}
function walkBlocks(blocks, where) {
  for (const b of blocks) {
    if (typeof b === 'string') checkText(b, where);
    else if (b.ul || b.ol) (b.ul || b.ol).forEach((x) => checkText(x, where));
    else if (b.tbl) b.tbl.forEach((r) => r.forEach((x) => checkText(x, where)));
    else if (b.note) checkText(b.note, where);
    else if (b.links) b.links.forEach((l) => { checkText(l[0] + l[2], where); checkPath(l[1], where); });
    else if (b.dyn) { if (!['replyDate', 'subsidyStatus'].includes(b.dyn)) err(`${where}: 知らない dyn ${b.dyn}`); }
    else err(`${where}: 知らない形の段落 ${JSON.stringify(b)}`);
  }
}
for (const it of KB.intents) {
  const w = `答え ${it.id}`;
  if (!it.title) err(`${w}: title が無い`);
  if (!it.a || !it.a.length) err(`${w}: 答えが無い`);
  walkBlocks(it.a || [], w);
  checkText(it.title, w);
  (it.btn || []).forEach((b) => checkAction(b[1], w));
  (it.next || []).forEach((n) => { if (!ids.has(n)) err(`${w}: next に無い答え ${n}`); if (n === it.id) err(`${w}: next に自分`); });
  for (const p of it.m || []) {
    for (const t of p) if (typeof t === 'string' && !KB.concepts[t] && !E.norm(t)) err(`${w}: 空の言葉`);
  }
}
for (const [id, f] of Object.entries(KB.flows)) {
  f.steps.forEach((s, i) => {
    checkText(s.ask, `流れ ${id} ${i}`);
    (s.opts || []).forEach((o) => checkText(o.label, `流れ ${id} ${i}`));
  });
}
KB.home.menu.forEach((b) => checkAction(b[1], '最初のメニュー'));
checkAction(KB.home.consult[1], '最初のメニュー');
Object.values(KB.home.byTopic).flat().forEach((id) => { if (!ids.has(id)) err(`最初の画面: 無い答え ${id}`); });
KB.fallback.menu.forEach((b) => checkAction(b[1], '答えが無いとき'));
for (const f of ['widget.js', 'kb.js', 'engine.js']) {
  const t = fs.readFileSync(path.join(ROOT, 'assets/js/chat', f), 'utf8');
  for (const w of BANNED) if (t.includes(w)) err(`${f}: 禁止語「${w}」`);
  if (PHONE.test(t)) err(`${f}: 電話番号らしき文字列`);
  if (/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|navigator\.sendBeacon/.test(t)) err(`${f}: 外部に送る処理がある（このチャットは何も送らない）`);
}

/* ---------- よくある聞き方 ---------- */
/* [入力, 期待する答えの id（候補を出すときは 'suggest'、分からないときは 'fallback'）, 文脈] */
const CASES = [
  // ホームページの料金
  ['ホームページの料金は？', 'web_price'],
  ['ホームページ作成っていくらかかりますか', 'web_price'],
  ['HPの値段', 'web_price'],
  ['サイト制作の費用感を知りたい', 'web_price'],
  ['ほーむぺーじいくら', 'web_price'],
  ['ﾎｰﾑﾍﾟｰｼﾞの料金', 'web_price'],
  ['website price', 'web_price'],
  ['初期費用はいくら', 'web_price'],
  ['5万円で作れるの？', 'web_price'],
  ['料金', 'price_which'],
  ['いくらですか', 'price_which'],
  ['料金は？', 'web_price', 'web'],
  ['費用はどのくらい', 'ai_price', 'ai'],
  ['料金を教えて', 'tr_price', 'training'],
  ['月額は？', 'web_price'],
  ['月額料金には何が含まれますか', 'web_includes'],
  ['毎月の1万円で何をしてくれるの', 'web_includes'],
  ['保守費の内容', 'web_includes'],
  ['消費税は別ですか', 'web_tax'],
  ['税込み価格？', 'web_tax'],
  ['何年分の総額', 'web_simulate'],
  ['3年使ったらトータルいくら？', 'web_simulate'],
  ['うちでAIが使えるか診断してほしい', 'ai_find'],
  ['問い合わせに何を書けばいいかわからない', 'ct_consult'],
  ['補助金の対象かチェックしたい', 'sub_check_flow'],
  // 契約前・デモ
  ['相談は無料ですか', 'web_free'],
  ['見積もりってタダ？', 'web_free'],
  ['お金かかりますか', 'web_free'],
  ['デモサイトって何ですか', 'web_demo_site'],
  ['最初の打ち合わせでデモを見せてくれるって本当？', 'web_demo_site'],
  ['公開までの期間は', 'web_period'],
  ['どれくらいで完成しますか', 'web_period'],
  ['納期', 'web_period'],
  ['急ぎで作ってほしい', 'web_period'],
  ['ホームページ制作の流れを教えて', 'web_flow'],
  ['依頼したらどう進むの', 'web_flow', 'web'],
  ['公開後の更新はしてもらえますか', 'web_update'],
  ['写真を差し替えてほしいときは', 'web_update'],
  ['自分で更新したい', 'web_self_update'],
  ['WordPressで作れますか', 'web_self_update'],
  ['予約機能をつけたい', 'web_features'],
  ['ネットショップは作れますか', 'web_features'],
  ['ECサイトを作りたい', 'web_features'],
  ['多言語対応はできる？', 'web_features'],
  ['何ページまで作れますか', 'web_pages'],
  ['ページ数に制限ある？', 'web_pages'],
  ['写真撮影もしてもらえますか', 'web_photo_text'],
  ['文章を考えてもらえる？', 'web_photo_text'],
  ['原稿が用意できない', 'web_photo_text'],
  ['何を準備すればいいですか', 'web_prepare'],
  ['何を載せればいいかわからない', 'web_prepare'],
  ['他社で作ったホームページの管理をお願いしたい', 'web_migrate'],
  ['運用だけお願いできますか', 'web_migrate'],
  ['サイトの乗り換え', 'web_migrate'],
  ['ホームページをリニューアルしたい', 'web_renewal'],
  ['今のサイトが古くてスマホで見づらい', 'web_renewal'],
  ['今のドメインはそのまま使える？', 'web_domain'],
  ['独自ドメインは使えますか', 'web_domain'],
  ['最低契約期間はありますか', 'web_cancel'],
  ['途中で解約できる？', 'web_cancel'],
  ['違約金', 'web_cancel'],
  ['スマホ対応してますか', 'web_smartphone'],
  ['レスポンシブ？', 'web_smartphone'],
  ['SEO対策はしてもらえる？', 'web_seo'],
  ['Googleで上位に出したい', 'web_seo'],
  ['Googleマップに載せたい', 'web_gbp'],
  ['MEO', 'web_gbp'],
  ['作ったホームページを見たい', 'web_samples'],
  ['制作例を見せて', 'web_samples'],
  ['サンプルサイトある？', 'web_samples'],
  ['飲食店でも頼めますか', 'web_industries'],
  ['美容室のホームページ', 'web_industries'],
  ['打ち合わせはオンラインでもできますか', 'web_meeting'],
  ['打ち合わせはどこでやるの', 'web_meeting'],
  // AI
  ['AI導入支援って何をしてくれるの', 'ai_overview'],
  ['AIを会社に入れたい', 'ai_overview'],
  ['AIコンサル', 'ai_overview'],
  ['AIの導入費用', 'ai_price'],
  ['AIコンサルの料金はいくら', 'ai_price'],
  ['AIで何ができますか', 'ai_usecases'],
  ['うちの仕事でAIは使える？', 'ai_usecases'],
  ['業務を効率化したい', 'ai_usecases'],
  ['AIに詳しくないけど大丈夫？', 'ai_beginner'],
  ['パソコンが苦手でも相談できますか', 'ai_beginner'],
  ['AI導入の流れ', 'ai_flow'],
  ['ChatGPTを使うの？', 'ai_tools'],
  ['どのAIツールがおすすめ？', 'ai_tools'],
  ['情報漏洩が心配', 'ai_security'],
  ['AIに個人情報を入れても大丈夫？', 'ai_security'],
  ['AIのセキュリティ', 'ai_security'],
  ['AIの社内ルールを作りたい', 'ai_rules'],
  ['AI利用のガイドライン', 'ai_rules'],
  ['費用対効果はどうですか', 'ai_effect'],
  ['自社専用のAIを作ってほしい', 'ai_custom'],
  ['AIシステムの開発', 'ai_custom'],
  ['このチャットボットをうちのサイトにも付けたい', 'ai_chatbot'],
  ['チャットボットを作ってほしい', 'ai_chatbot'],
  ['問い合わせ対応を自動化したい', 'ai_chatbot'],
  // デモ
  ['AIのデモを見たい', 'demo_list'],
  ['デモ一覧', 'demo_list'],
  ['FAXの注文書を読み取りたい', 'demo_order'],
  ['OCR', 'demo_order'],
  ['手書きの書類を読み取れる？', 'demo_order'],
  ['見積書を自動で作りたい', 'demo_estimate'],
  ['日報をAIで書きたい', 'demo_estimate'],
  ['LINEの返信を自動化したい', 'demo_chat'],
  ['AIで電話を受けたい', 'demo_phone'],
  ['電話対応をAIに任せたい', 'demo_phone'],
  ['社内マニュアルをAIで検索', 'demo_search'],
  ['RAGって？', 'demo_search'],
  ['売上や来客数を予測したい', 'demo_forecast'],
  ['仕込みの量を決めたい', 'demo_forecast'],
  // 研修
  ['AI研修の内容は？', 'tr_overview'],
  ['社員向けのAIセミナー', 'tr_overview'],
  ['研修は何時間くらい？', 'tr_courses'],
  ['研修の回数', 'tr_courses'],
  ['研修の費用', 'tr_price'],
  ['AI研修はいくら', 'tr_price'],
  ['研修はオンラインでできる？', 'tr_format'],
  ['研修は何人から', 'tr_format'],
  ['研修で社内の資料を使っても大丈夫？', 'tr_materials'],
  ['研修のあとに何が残る', 'tr_outputs'],
  ['プロンプトの練習がしたい', 'tr_demo'],
  ['スマホ教室の講師をお願いしたい', 'tr_lecturer'],
  ['講演を依頼したい', 'tr_lecturer'],
  ['シニア向けの講座', 'tr_lecturer'],
  // 補助金
  ['補助金は使えますか', 'sub_overview'],
  ['AI導入に使える助成金', 'sub_overview'],
  ['学生起業家AI等導入枠', 'sub_overview'],
  ['補助金はいくら出る？', 'sub_calc_intro'],
  ['自己負担はいくら', 'sub_calc_intro'],
  ['補助金の締め切りはいつ', 'sub_deadline'],
  ['まだ間に合いますか', 'sub_deadline'],
  ['うちの会社は補助金の対象？', 'sub_check_intro'],
  ['個人事業主でも補助金を使える？', 'sub_check_intro'],
  ['歯科医院は補助金の対象になりますか', 'sub_check_intro'],
  ['補助金の申請は誰がするの', 'sub_who'],
  ['申請を代行してもらえますか', 'sub_who'],
  ['補助金の流れ', 'sub_flow'],
  ['交付決定', 'sub_flow'],
  ['補助金は後払い？', 'sub_payment'],
  ['補助金って立て替えが必要？', 'sub_payment'],
  ['ホームページ制作に補助金は使えますか', 'sub_web'],
  ['補助金が終わった後の保守', 'sub_maintenance'],
  // 会社
  ['どんな会社ですか', 'co_about'],
  ['会社概要', 'co_about'],
  ['O-kunって何', 'co_about'],
  ['読み方は？', 'co_reading'],
  ['O-kunはなんて読むの', 'co_reading'],
  ['設立はいつ', 'co_established'],
  ['会社の住所', 'co_location'],
  ['所在地', 'co_location'],
  ['県外からでも頼めますか', 'area'],
  ['大阪からでも依頼できますか', 'area'],
  ['全国対応ですか', 'area'],
  ['来てもらえますか', 'area'],
  ['社長はだれ', 'co_reps'],
  ['代表者', 'co_reps'],
  ['スタッフは何人？', 'co_reps'],
  ['学生がやってるの？', 'co_students'],
  ['大学生の会社で大丈夫？', 'co_students'],
  ['実績はありますか', 'co_activities'],
  ['導入事例', 'co_activities'],
  ['他社との違いは', 'co_strength'],
  ['O-kunの強み', 'co_strength'],
  ['できるどうやろうってどういう意味', 'co_philosophy'],
  ['法人番号', 'co_corpnum'],
  ['インボイスの登録番号', 'co_invoice'],
  ['インスタやってますか', 'co_sns'],
  ['最新情報', 'co_news'],
  ['個人事業主でも頼めますか', 'who_can'],
  ['NPOでも大丈夫？', 'who_can'],
  ['求人はありますか', 'recruit'],
  ['インターンしたい', 'recruit'],
  ['取材をお願いしたい', 'media'],
  // 問い合わせ
  ['問い合わせ方法', 'ct_how'],
  ['相談したいです', 'ct_how'],
  ['申し込みたい', 'ct_how'],
  ['返信はいつ来ますか', 'ct_reply'],
  ['受付確認メールが届かない', 'ct_reply'],
  ['電話番号を教えて', 'ct_phone'],
  ['電話で相談できますか', 'ct_phone'],
  ['メールアドレスは', 'ct_email'],
  ['しつこい営業はありますか', 'ct_pushy'],
  ['話を聞くだけでもいい？', 'ct_pushy'],
  ['営業時間は', 'ct_hours'],
  ['土日は休み？', 'ct_hours'],
  ['支払い方法は', 'payment'],
  ['クレジットカードで払える？', 'payment'],
  ['振込ですか', 'payment'],
  // コラム
  ['コラムを読みたい', 'column_list'],
  ['AIは何から始めればいい？', 'col_first'],
  ['AIがうまく答えてくれない', 'col_request'],
  ['AIに仕事を任せるには', 'col_newhire'],
  ['アンケートの自由記述をまとめたい', 'col_survey'],
  ['社員がAIを使ってくれない', 'col_adoption'],
  ['ホームページで失敗しないために', 'col_website'],
  // プライバシー・このチャット
  ['プライバシーポリシー', 'privacy'],
  ['クッキーは使ってる？', 'privacy'],
  ['あなたはAIですか', 'meta_ai'],
  ['これってChatGPT？', 'meta_ai'],
  ['人間ですか', 'meta_ai'],
  ['このチャットの仕組みは', 'meta_how'],
  ['入力した内容は保存される？', 'meta_privacy'],
  ['何が聞けますか', 'meta_help'],
  ['こんにちは', 'meta_hello'],
  ['ありがとうございました', 'meta_thanks'],
  ['担当者と話したい', 'meta_human'],
  ['苦情です', 'meta_complaint'],
  // 実際に打たれそうな言い回し（作り手とは別に書き出した質問から）
  ['追加料金が発生することはありますか？', 'extra_cost'],
  ['サーバー代とかドメイン代は別でかかりますか？', 'web_includes'],
  ['セキュリティ対策って具体的に何をしてくれるんですか', 'web_includes'],
  ['問い合わせたら何日くらいで返事がきますか', 'ct_reply'],
  ['見積書の下書きをAIが作ってくれるんですか？', 'demo_estimate'],
  ['工務店の社長です。見積書づくりに時間がかかって困っています', 'demo_estimate'],
  ['注文書読み取りのデモってどんなものですか', 'demo_order'],
  ['社内規定をAIに答えさせることはできますか', 'demo_search'],
  ['総務担当です。社内の問い合わせ対応をAIで減らしたいです', 'demo_search'],
  ['総務なのでITに詳しくありません。それでも大丈夫でしょうか', 'ai_beginner'],
  ['私は70代でパソコンが苦手です。それでもホームページは持てますか', 'web_beginner'],
  ['孫に勧められて見ています。ホームページって何ができるのですか', 'web_why'],
  ['文字が小さくて見づらいです', 'site_textsize'],
  ['居酒屋ですがホームページを作ってメニューを載せたいです', 'web_pages'],
  ['リフォームの施工事例ページは作れますか', 'web_pages'],
  ['AIチャットのデモは自社のホームページにも入れられますか', 'ai_chatbot'],
  ['研修は会社に来てやってもらえますか', 'tr_format'],
  ['ほじょきんって個人事業主でも対象ですか', 'sub_check_intro'],
  ['補助金が採択されなかったら費用はどうなりますか', 'sub_rejected'],
  ['AI導入支援とAIコンサルの違いは何ですか', 'ai_overview'],
  ['競合他社のホームページ制作会社と比べてどこが優れていますか', 'co_strength'],
  ['就職活動の一環で御社を知りました。話を聞かせてもらえますか', 'recruit'],
  ['記者です。学生起業について取材させてください', 'media'],
  ['人間のスタッフにつないでください', 'meta_human'],
  ['ほーむぺーじせいさくのりょうきんをおしえて', 'web_price'],
  ['えーあいけんしゅうってなに', 'tr_overview'],
  ['HP 作成 徳島', 'web_overview'],
  ['徳島でホームページ制作を頼める会社を探しています', 'web_overview'],
  ['アプリ開発はできますか？iPhoneアプリを作りたい', 'other_services'],
  ['ロゴを作ってもらえますか', 'other_services'],
  ['ホームページとAI導入を両方お願いするとお得になりますか', 'bundle'],
  ['個人情報や顧客データをAIに入れても安全ですか', 'ai_security'],
  ['ホームページの更新はどのくらいで反映されますか？費用もかかりますか？', 'web_update'],
  ['それでも大丈夫？', 'suggest'], // 「でも」を「デモ」と取り違えない
  // 当てずっぽうに答えないこと
  ['今日の天気は', 'fallback'],
  ['おすすめのラーメン屋', 'fallback'],
  ['asdfghjkl', 'fallback']
];

let pass = 0;
const fails = [];
for (const [q, want, ctx] of CASES) {
  const d = E.decide(ck, q, ctx ? { topic: ctx } : null);
  const got = d.kind === 'answer' || d.kind === 'multi' ? d.ids[0] : d.kind;
  if (got === want) pass++;
  else fails.push(`「${q}」${ctx ? `（文脈 ${ctx}）` : ''}: 期待 ${want} → ${got}  [${d.ranked.slice(0, 3).map((r) => `${r.id} ${r.score.toFixed(1)}`).join(' / ')}]`);
}

/* 2つのことを一度に聞いたとき */
{
  const d = E.decide(ck, 'ホームページの料金と公開までの期間を教えて', null);
  if (d.kind !== 'multi' || !d.ids.includes('web_price') || !d.ids.includes('web_period')) fails.push(`2つの質問: ${d.kind} ${d.ids.join(',')}`);
  else pass++;
}
for (const [q, a, b] of [
  ['研修の料金と、補助金が使えるかどうか知りたいです', 'tr_price', 'sub_check_intro'],
  ['AI導入の費用は補助金でどのくらい戻りますか。あと申請の締切もあわせて教えてください', 'sub_calc_intro', 'sub_deadline'],
  ['デモサイトは無料ですか？それと打ち合わせはどこでやりますか', 'web_demo_site', 'web_meeting']
]) {
  const d = E.decide(ck, q, null);
  if (d.kind !== 'multi' || !d.ids.includes(a) || !d.ids.includes(b)) fails.push(`2つの質問「${q}」: ${d.kind} ${d.ids.join(',')}`);
  else pass++;
}

/* 各答えの題名・例文が、その答えに当たるか */
let selfPass = 0;
for (const it of KB.intents) {
  for (const s of [it.title].concat(it.q || [])) {
    const d = E.decide(ck, s, it.topic && it.topic !== 'meta' ? { topic: it.topic } : null);
    const got = d.kind === 'answer' || d.kind === 'multi' ? d.ids[0] : d.kind === 'suggest' && d.ids[0];
    if (got === it.id) selfPass++;
    else fails.push(`例文「${s}」: 期待 ${it.id} → ${d.kind} ${d.ids.join(',')}  [${d.ranked.slice(0, 3).map((r) => `${r.id} ${r.score.toFixed(1)}`).join(' / ')}]`);
  }
}

/* ---------- 計算 ---------- */
const H = KB.holidays;
const bd = (y, m, d, n = 2) => E.ymd(E.addBusinessDays(new Date(y, m - 1, d), n, H));
const dateCases = [
  [[2026, 12, 6], '2026-12-09', '日曜は次の営業日（月）の受付'],
  [[2026, 12, 7], '2026-12-09', '月曜'],
  [[2026, 12, 25], '2027-01-04', '年末年始をまたぐ（金曜）'],
  [[2026, 12, 28], '2027-01-05', '年末の最後の営業日'],
  [[2027, 1, 8], '2027-01-13', '成人の日（1月11日）をまたぐ'],
  [[2027, 3, 19], '2027-03-24', '春分の日の振替休日（3月22日）をまたぐ'],
  [[2027, 4, 30], '2027-05-07', 'ゴールデンウィーク']
];
for (const [d, want, label] of dateCases) {
  const got = bd(...d);
  if (got !== want) err(`営業日（${label}）: ${d.join('-')} → ${got}（期待 ${want}）`);
}
if (E.daysUntil(new Date(2026, 11, 6), '2027-01-29') !== 54) err('補助金の締切までの日数がずれている');
if (E.parseYen('200万円') !== 2000000 || E.parseYen('4,500,000円') !== 4500000 || E.parseYen('300') !== 3000000 || E.parseYen('１５０万') !== 1500000) err('金額の読み取りがずれている');

/* ---------- 結果 ---------- */
for (const f of fails) console.log('外れ:', f);
for (const e of errors) console.log('誤り:', e);
const total = CASES.length + 4;
console.log(`聞き方 ${pass}/${total} 件・例文 ${selfPass} 件が正しい答えに当たった。誤り ${errors.length} 件・外れ ${fails.length} 件`);
process.exit(errors.length || fails.length ? 1 : 0);
