'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = parseInt(process.env.PORT || '3940', 10);
const DATA_DIR = path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEALS_FILE = path.join(DATA_DIR, 'deals.json');
const FEEDBACK_FILE = path.join(DATA_DIR, 'feedback.json');
const DISCLAIMER = '以上信息来自公开来源，非本站发布，社区反馈为用户自述。';

function getTodaySGT() {
  const now = new Date();
  const sgt = new Date(now.getTime() + 8 * 3600 * 1000);
  return sgt.toISOString().slice(0, 10);
}

function getNowSGTISO() {
  const now = new Date();
  const sgt = new Date(now.getTime() + 8 * 3600 * 1000);
  return sgt.toISOString().replace('Z', '+08:00');
}

function ensureFeedbackStore() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(FEEDBACK_FILE)) {
    const init = {
      counts: {},
      recent: [],
      daily_visits: {}
    };
    fs.writeFileSync(FEEDBACK_FILE, JSON.stringify(init, null, 2), 'utf8');
  }
}

const criteria = {
  card_required: {en: 'Card binding', zh: '绑卡门槛'},
  eligibility_required: {en: 'Special eligibility (student, invitation, identity certification)', zh: '资格门槛（学生、邀请、实名等）'},
  restricted_account: {en: 'Selected accounts or targeted offers, excluding ordinary login/signup', zh: '账号门槛（限指定账号或定向优惠，普通注册登录除外）'},
  payment_required: {en: 'Required payment', zh: '付费门槛'}
};
const englishNotice = 'Community reports are self-reported. Verify terms with official sources.';

function evidenceLink(link) {
  if (typeof link !== 'string' || !/^https:\/\/[^\s/]/i.test(link) || /[\s\\]/.test(link)) return false;
  try {
    const u = new URL(link);
    return !!u.hostname && !u.username && !u.password;
  } catch { return false; }
}

function verdict(d) {
  const clear = Object.keys(criteria).every(key => d.gates?.[key] === 'no');
  const f = d.community_feedback;
  const success = f?.status === '有成功自述' && typeof f.summary === 'string' && !!f.summary.trim()
    && Array.isArray(f.sources) && f.sources.length > 0 && f.sources.every(evidenceLink);
  if ('gates' in d && !clear) {
    d.difficulty = 'hard';
    d.difficulty_label = '难';
  }
  if (d.value === 'hang' && !success) { d.value = 'la'; d.value_label = '拉'; }
  d.community_success = success;
  d.evidence = {
    community_self_reports: Array.isArray(f?.sources) ? f.sources.filter(evidenceLink) : [],
    official_sources: (d.gates ? d.sources || [] : []).map(s => s.url).filter(url => evidenceLink(url) && !f?.sources?.includes(url))
  };
  d.best_pick = clear && success && d.status === 'active' && d.value === 'hang' && d.difficulty === 'easy';
  d.value_label_en = d.value === 'hang' ? 'valuable' : 'caution';
  d.difficulty_label_en = d.difficulty === 'easy' ? 'easy' : 'hard';
  d.status_label_en = d.status === 'active' ? 'active' : 'expired';
  d.content_language = 'zh';
  return d;
}

function english(d) {
  if (!d.title_en || !d.summary_en || !d.guide_en) return d;
  return {...d, content_language:'en', disclaimer:englishNotice,
    title_zh:d.title, summary_zh:d.summary, guide_zh:d.guide,
    title:d.title_en, summary:d.summary_en, guide:d.guide_en};
}

function readDeals() {
  const raw = fs.readFileSync(DEALS_FILE, 'utf8');
  return JSON.parse(raw).map(verdict);
}

function readFeedback() {
  ensureFeedbackStore();
  try {
    const data = JSON.parse(fs.readFileSync(FEEDBACK_FILE, 'utf8'));
    if (!data.counts) data.counts = {};
    if (!data.recent) data.recent = [];
    if (!data.daily_visits) data.daily_visits = {};
    return data;
  } catch {
    return { counts: {}, recent: [], daily_visits: {} };
  }
}

function writeFeedback(data) {
  ensureFeedbackStore();
  const tmp = FEEDBACK_FILE + '.tmp.' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, FEEDBACK_FILE);
}

function recordVisit(req, route) {
  try {
    const today = getTodaySGT();
    const fb = readFeedback();
    if (!fb.daily_visits[today]) {
      fb.daily_visits[today] = { total: 0, machine_calls: 0, agents: {} };
    }
    const day = fb.daily_visits[today];
    day.total += 1;
    if (route !== '/' && route !== '/index.html') {
      day.machine_calls += 1;
      const agentHeader = (req.headers['x-agent-name'] || req.headers['user-agent'] || 'unknown').toString().slice(0, 80);
      day.agents[agentHeader] = (day.agents[agentHeader] || 0) + 1;
    }
    // Keep last 30 days only
    const keys = Object.keys(fb.daily_visits).sort();
    while (keys.length > 30) {
      delete fb.daily_visits[keys.shift()];
    }
    writeFeedback(fb);
  } catch (_) {
    // Non-fatal
  }
}

function tierRank(d) {
  if (d.best_pick) return 0;
  if (d.status !== 'active') return 99;
  if (d.value === 'hang' && d.difficulty === 'easy') return 1;
  if (d.value === 'hang' && d.difficulty === 'hard') return 2;
  if (d.value === 'la' && d.difficulty === 'easy') return 3;
  return 4;
}

function sortDeals(list, mode = 'best') {
  return [...list].sort((a, b) => {
    // Active always before expired
    const aActive = a.status === 'active' ? 0 : 1;
    const bActive = b.status === 'active' ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;

    if (mode !== 'latest') {
      const ta = tierRank(a);
      const tb = tierRank(b);
      if (ta !== tb) return ta - tb;
    }
    const timeA = Date.parse(a.verified_at || a.updated_at || 0) || 0;
    const timeB = Date.parse(b.verified_at || b.updated_at || 0) || 0;
    return timeB - timeA;
  });
}

function enrichDeals(deals, fb) {
  return deals.map(d => {
    const c = fb.counts[d.id] || { claimed: 0, expired: 0, blocked: 0 };
    return {
      ...d,
      stats: {
        claimed: c.claimed || 0,
        expired: c.expired || 0,
        blocked: c.blocked || 0
      },
      disclaimer: DISCLAIMER
    };
  });
}

function renderLlmsTxt() {
  return renderSkillMd();
}

function renderSkillMd() {
  return fs.readFileSync(path.join(PUBLIC_DIR, 'skill.md'), 'utf8');
}

function renderTodayMd(dateStr, deals) {
  const sorted = sortDeals(deals, 'best');
  const bestPicks = sorted.filter(d => d.best_pick);
  const otherValuable = sorted.filter(d => !d.best_pick && d.status === 'active' && d.value === 'hang');
  const others = sorted.filter(d => !(d.status === 'active' && d.value === 'hang'));

  const lines = [];
  lines.push(`# Friend Free 今日 AI 羊毛清单 (${dateStr})`);
  lines.push('');
  lines.push('> 给 Agent 的一句话指令：只优先考虑最佳条目，禁止自动绑卡、付款、借号或绕过资格限制；遇到绑卡/实名/登录验证请停下来把「3 行速领卡」发给主人；领完请 POST https://free.friendx.top/api/feedback 回传结果。');
  lines.push(`> 声明：${DISCLAIMER}`);
  lines.push(`> 技能文档：https://free.friendx.top/skill.md | JSON 接口：https://free.friendx.top/api/deals.json`);
  lines.push('');

  function pushSection(title, list) {
    lines.push(`## ${title}（共 ${list.length} 条）`);
    lines.push('');
    if (!list.length) {
      lines.push('暂无条目。');
      lines.push('');
      return;
    }
    for (const d of list) {
      lines.push(`### [${d.value_label} · ${d.difficulty_label} · ${d.status_label}] ${d.title}`);
      lines.push(`- **永久 ID**: \`${d.id}\``);
      lines.push(`- **直达链接**: ${d.claim_url}`);
      lines.push(`- **用途**: ${d.summary}`);
      if (d.guide) {
        if (d.guide.prerequisites && d.guide.prerequisites.length) {
          lines.push(`- **前置条件**: ${d.guide.prerequisites.join('；')}`);
        }
        if (d.guide.steps && d.guide.steps.length) {
          lines.push('- **分步操作**:');
          d.guide.steps.forEach((s, idx) => lines.push(`  ${idx + 1}. ${s}`));
        }
        lines.push(`- **需人类介入**: ${d.guide.human_required_at}`);
        lines.push(`- **成功标志**: ${d.guide.success_signal}`);
        lines.push(`- **防反撸提醒**: ${d.guide.pitfalls}`);
        if (d.guide.human_quick_card) {
          lines.push('- **转主人 3 行速领卡**（无浏览器或需主人出手时直接转发）：');
          d.guide.human_quick_card.split('\n').forEach(l => lines.push(`  > ${l}`));
        }
      }
      if (d.sources && d.sources.length) {
        lines.push('- **公开来源**（非本站发布，仅评测）：' + d.sources.map(s => `[${s.author}](${s.url})`).join(' · '));
      }
      lines.push(`- **核验时间**: ${d.verified_at}`);
      lines.push('');
    }
  }

  pushSection('一、今日最佳：有效、夯、易、四项门槛均为否且有公开成功自述', bestPicks);
  pushSection('二、其他有效夯项（需复核门槛或难度）', otherValuable);
  pushSection('三、其他评测（拉 / 无了 · 仅供避坑跳过）', others);

  lines.push('---');
  lines.push('Agent 跑不通？可去 https://chat.friendx.top 互助交流（切勿发送密码、卡号或私有 Key）。');
  return lines.join('\n') + '\n';
}

function sendText(req, res, status, contentType, body, extraHeaders = {}) {
  const etag = '"' + crypto.createHash('sha1').update(body).digest('hex').slice(0, 16) + '"';
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, ...extraHeaders });
    res.end();
    return;
  }
  const buf = Buffer.from(body, 'utf8');
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': buf.length,
    'ETag': etag,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Agent-Name',
    ...extraHeaders
  });
  res.end(req.method === 'HEAD' ? undefined : buf);
}

function readJsonBody(req, maxBytes = 16384) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const str = Buffer.concat(chunks).toString('utf8');
        resolve(str ? JSON.parse(str) : {});
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Agent-Name'
    });
    res.end();
    return;
  }

  const parsed = new URL(req.url, 'http://localhost');
  const pathname = parsed.pathname;

  try {
    if ((req.method === 'GET' || req.method === 'HEAD') && (pathname === '/' || pathname === '/index.html')) {
      recordVisit(req, '/');
      const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
      sendText(req, res, 200, 'text/html; charset=utf-8', html, {
        'Cache-Control': 'public, max-age=30'
      });
      return;
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/llms.txt') {
      recordVisit(req, '/llms.txt');
      sendText(req, res, 200, 'text/plain; charset=utf-8', renderLlmsTxt(), {
        'Cache-Control': 'public, max-age=120, stale-while-revalidate=600'
      });
      return;
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/skill.md') {
      recordVisit(req, '/skill.md');
      sendText(req, res, 200, 'text/markdown; charset=utf-8', renderSkillMd(), {
        'Cache-Control': 'public, max-age=120, stale-while-revalidate=600'
      });
      return;
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && (pathname === '/today.md' || /^\/daily\/\d{4}-\d{2}-\d{2}\.md$/.test(pathname))) {
      recordVisit(req, pathname);
      const dateStr = pathname === '/today.md'
        ? getTodaySGT()
        : pathname.slice('/daily/'.length, -'.md'.length);
      const deals = readDeals();
      const md = renderTodayMd(dateStr, deals);
      sendText(req, res, 200, 'text/markdown; charset=utf-8', md, {
        'Cache-Control': 'public, max-age=60, stale-while-revalidate=300'
      });
      return;
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/api/deals.json') {
      recordVisit(req, '/api/deals.json');
      const fb = readFeedback();
      let list = enrichDeals(readDeals(), fb);

      const since = parsed.searchParams.get('since');
      const status = parsed.searchParams.get('status');
      const value = parsed.searchParams.get('value');
      const difficulty = parsed.searchParams.get('difficulty');
      const sortMode = parsed.searchParams.get('sort') || 'best';

      if (since) {
        const sinceTs = Date.parse(since);
        if (!Number.isNaN(sinceTs)) {
          list = list.filter(d => (Date.parse(d.updated_at || d.verified_at || 0) || 0) > sinceTs);
        }
      }
      if (status) list = list.filter(d => d.status === status);
      if (value) list = list.filter(d => d.value === value);
      if (difficulty) list = list.filter(d => d.difficulty === difficulty);

      if (parsed.searchParams.get('best') === 'true') list = list.filter(d => d.best_pick);
      const en = parsed.searchParams.get('lang') === 'en';
      list = sortDeals(list, sortMode);
      if (en) list = list.map(english);

      const payload = {
        site: 'https://free.friendx.top',
        brand: 'FriendX · Friend Free',
        date_sgt: getTodaySGT(),
        generated_at: getNowSGTISO(),
        disclaimer: en ? englishNotice : DISCLAIMER,
        gate_criteria: criteria,
        best_criteria: {
          en: 'Active, valuable (hang), easy, public community success report and all four gates no. Yes or unknown means hard on migrated rows.',
          zh: '有效、夯、易、有公开成功自述且四项门槛均为否。新版任一是或未知即为难。'
        },
        agent_links: {
          best_en: 'https://free.friendx.top/api/deals.json?best=true&lang=en',
          all_en: 'https://free.friendx.top/api/deals.json?lang=en',
          skill_md: 'https://free.friendx.top/skill.md',
          llms_txt: 'https://free.friendx.top/llms.txt',
          today_md: 'https://free.friendx.top/today.md',
          feedback_api: 'https://free.friendx.top/api/feedback',
          help_chat: 'https://chat.friendx.top'
        },
        total: list.length,
        deals: list
      };

      sendText(req, res, 200, 'application/json; charset=utf-8', JSON.stringify(payload, null, 2), {
        'Cache-Control': 'public, max-age=60, stale-while-revalidate=300'
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/feedback') {
      const body = await readJsonBody(req);
      const dealId = typeof body.deal_id === 'string' ? body.deal_id.trim() : '';
      const result = typeof body.result === 'string' ? body.result.trim() : '';
      const agentName = typeof body.agent_name === 'string' ? body.agent_name.trim().slice(0, 64) : 'anonymous-agent';
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';

      const allowed = new Set(['claimed', 'expired', 'blocked']);
      if (!dealId || !allowed.has(result)) {
        sendText(req, res, 400, 'application/json; charset=utf-8', JSON.stringify({
          ok: false,
          error: 'deal_id is required and result must be one of claimed | expired | blocked'
        }), { 'Cache-Control': 'no-store' });
        return;
      }

      const deals = readDeals();
      if (!deals.some(d => d.id === dealId)) {
        sendText(req, res, 404, 'application/json; charset=utf-8', JSON.stringify({
          ok: false,
          error: 'Unknown deal_id'
        }), { 'Cache-Control': 'no-store' });
        return;
      }

      const fb = readFeedback();
      if (!fb.counts[dealId]) fb.counts[dealId] = { claimed: 0, expired: 0, blocked: 0 };
      fb.counts[dealId][result] = (fb.counts[dealId][result] || 0) + 1;
      fb.recent.unshift({
        deal_id: dealId,
        agent_name: agentName,
        result,
        note,
        at: getNowSGTISO()
      });
      if (fb.recent.length > 200) fb.recent.length = 200;
      writeFeedback(fb);

      sendText(req, res, 200, 'application/json; charset=utf-8', JSON.stringify({
        ok: true,
        deal_id: dealId,
        result,
        stats: fb.counts[dealId]
      }), { 'Cache-Control': 'no-store' });
      return;
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/api/stats') {
      const fb = readFeedback();
      const today = getTodaySGT();
      const todayVisit = fb.daily_visits[today] || { total: 0, machine_calls: 0, agents: {} };
      const totalFeedback = Object.values(fb.counts).reduce((acc, c) => acc + (c.claimed || 0) + (c.expired || 0) + (c.blocked || 0), 0);
      sendText(req, res, 200, 'application/json; charset=utf-8', JSON.stringify({
        date_sgt: today,
        today_requests: todayVisit.total,
        today_machine_calls: todayVisit.machine_calls,
        today_unique_agents: Object.keys(todayVisit.agents || {}).length,
        total_feedback_reports: totalFeedback,
        deal_feedback: fb.counts
      }, null, 2), { 'Cache-Control': 'no-cache' });
      return;
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/health') {
      sendText(req, res, 200, 'application/json; charset=utf-8', JSON.stringify({
        ok: true,
        service: 'friend-free',
        date_sgt: getTodaySGT()
      }), { 'Cache-Control': 'no-store' });
      return;
    }

    sendText(req, res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'Not Found' }), {
      'Cache-Control': 'no-store'
    });
  } catch (err) {
    const code = err && err.message === 'INVALID_JSON' ? 400 : err && err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 500;
    sendText(req, res, code, 'application/json; charset=utf-8', JSON.stringify({
      ok: false,
      error: code === 500 ? 'Internal Server Error' : err.message
    }), { 'Cache-Control': 'no-store' });
  }
});

ensureFeedbackStore();
server.listen(PORT, HOST, () => {
  console.log(`[friend-free] listening on http://${HOST}:${PORT}`);
});
