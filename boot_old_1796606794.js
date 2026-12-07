'use strict';

(() => {
  const DEF = 'main', host = window.__SINGULARITY__;
  if (!host?.idb) return;

  const { idb, execJs, rescueShell } = host;
  let busy = false;

  // 1. Injeksi CSS Global Core dari boot.js (index.html bebas CSS)
  if (!document.getElementById('ooda-core-style')) {
    const st = document.createElement('style');
    st.id = 'ooda-core-style';
    st.textContent = `:root{--bg:#09090b;--fg:#fafafa;--g:4px;--h:44px}*{box-sizing:border-box;margin:0;padding:0;border:0;border-radius:0;font:13px/1.35 system-ui,-apple-system,sans-serif;color-scheme:dark;touch-action:manipulation}html,body{background:var(--bg);color:var(--fg);height:100dvh;overflow:hidden;display:flex;flex-direction:column}header,footer{position:sticky;z-index:20;background:var(--bg);padding:var(--g);display:flex;flex-wrap:wrap;gap:var(--g);align-items:center}header{top:0;flex-wrap:nowrap}footer{bottom:0;margin-top:auto}header .u-btn{flex:0 0 var(--h);width:var(--h);padding:0;text-align:center}header .u-search{flex:1 1 auto;min-width:0}#u-note{padding:6px var(--g);font-weight:600;word-break:break-word;flex:0 0 auto}#ai-inline-bar{padding:var(--g);background:var(--bg);display:flex;flex-wrap:wrap;gap:var(--g);align-items:center;flex:0 0 auto}main{flex:1 1 auto;overflow-y:auto;padding:var(--g);display:flex;flex-direction:column;gap:var(--g)}main.grid-mode{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-content:start}main.grid-mode :is(.row,textarea,.menu-drawer){grid-column:1/-1}main.grid-mode .item{flex-direction:column;align-items:flex-start;justify-content:flex-start}main.grid-mode .app-thumb{width:100%;height:96px}input,select,button{border:1px solid var(--fg)}input,select,textarea,button{height:var(--h);padding:0 10px;background:var(--bg);color:var(--fg);flex:1 1 110px;min-width:0}input[type="file"]{padding:10px}textarea{height:auto;min-height:110px;padding:10px;font-family:monospace;flex:1 1 auto;resize:vertical}button{font-weight:600;text-transform:uppercase;flex:1 1 84px}.row{display:flex;flex-wrap:wrap;gap:var(--g);width:100%;flex:0 0 auto}.item{padding:8px 6px;font-weight:600;word-break:break-word;flex:0 0 auto;display:flex;justify-content:space-between;align-items:center;gap:var(--g)}.app-thumb{width:44px;height:44px;object-fit:cover;flex:0 0 auto}.app-preview{width:100%;max-height:140px;object-fit:contain;flex:0 0 auto}.tag{font:11px monospace}[hidden]{display:none!important}`;
    document.head.append(st);
  }

  // 2. Kernel Primitives & Enkripsi Vault Kunci API Lokal
  const stripMd = r => String(r).trim().replace(/^```[^\n]*\n([\s\S]*?)\n?```$/, '$1').trim();
  const VAULT_SEED = `OODA_L99::${navigator.userAgent.slice(0, 24)}::TRANSCENDENT`;
  const sealSecret = raw => {
    const s = String(raw || '').trim();
    if (!s || s.startsWith('enc:')) return s;
    const bytes = new TextEncoder().encode(s);
    const out = Array.from(bytes, (b, i) => String.fromCharCode(b ^ VAULT_SEED.charCodeAt(i % VAULT_SEED.length))).join('');
    return `enc:${btoa(out)}`;
  };
  const openSecret = val => {
    const s = String(val || '').trim();
    if (!s.startsWith('enc:')) return s;
    try {
      const bin = atob(s.slice(4));
      const bytes = Uint8Array.from(bin, (c, i) => c.charCodeAt(0) ^ VAULT_SEED.charCodeAt(i % VAULT_SEED.length));
      return new TextDecoder().decode(bytes);
    } catch { return ''; }
  };

  const $ = (t, a = {}, c = []) => {
    const n = document.createElement(t);
    for (const [k, v] of Object.entries(a)) {
      if (v == null || v === false) continue;
      if (k === 'text') n.textContent = String(v);
      else if (k === 'on') Object.entries(v).forEach(([ev, fn]) => n.addEventListener(ev, fn));
      else if (k in n) n[k] = v;
      else n.setAttribute(k, String(v));
    }
    (Array.isArray(c) ? c : [c]).forEach(x => x != null && x !== false && n.append(x instanceof Node ? x : document.createTextNode(String(x))));
    return n;
  };

  const say = t => {
    const h = document.querySelector('header');
    let n = document.getElementById('u-note');
    if (!n) { n = $('div', { id: 'u-note', hidden: true }); h ? h.after(n) : document.body.prepend(n); }
    else if (h && n.previousElementSibling !== h) h.after(n);
    n.textContent = t || ''; n.hidden = !t;
    return n;
  };

  const clearCaches = async () => {
    try {
      if ('caches' in window) await Promise.all((await caches.keys()).map(k => caches.delete(k)));
      if (navigator.serviceWorker?.getRegistrations) await Promise.all((await navigator.serviceWorker.getRegistrations()).map(r => r.unregister()));
    } catch {}
  };

  const hardRefresh = async () => {
    say('HARD REFRESH...');
    await clearCaches();
    const u = new URL(location.href);
    u.searchParams.set('_hr', String(Date.now()));
    location.replace(u.toString());
  };

  const pickFile = (accept, fn) => {
    const inp = $('input', { type: 'file', accept, hidden: true, on: { change: async e => {
      const f = e.target.files?.[0]; inp.remove();
      if (f) { const raw = await f.text(); fn(f, /\.md$/i.test(f.name) ? stripMd(raw) : raw); }
    } } });
    document.body.append(inp); inp.click();
  };

  const cloudPost = async (url, payload, token = '') => {
    if (!url) return null;
    const isGas = /script\.google(usercontent)?\.com/i.test(url);
    try {
      const r = await fetch(url, {
        method: 'POST', redirect: 'follow',
        headers: isGas ? { 'Content-Type': 'text/plain;charset=utf-8' } : { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(token ? { ...payload, token } : payload)
      });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  };

  const renderHeader = ({ onMenu, onSearch, onGrid, onRefresh, onAdd, onAiToggle, showGrid = false, showRefresh = true, showAi = true, query = '', placeholder = 'Cari...', note } = {}) => {
    const h = document.querySelector('header') || $('header');
    h.replaceChildren(
      $('button', { className: 'u-btn', text: '☰', title: 'Menu', on: { click: () => onMenu?.() } }),
      $('input', { type: 'search', className: 'u-search', placeholder, value: query, on: { input: e => {
        const q = e.target.value;
        if (onSearch) return onSearch(q);
        const lq = q.trim().toLowerCase();
        let vis = 0;
        document.querySelectorAll('main :is(.item,[data-filter])').forEach(el => {
          const show = !lq || el.textContent.toLowerCase().includes(lq);
          el.hidden = !show; if (show) vis++;
        });
        say(lq && !vis ? 'KOSONG' : '');
      } } }),
      $('button', { className: 'u-btn', text: '✦', title: 'Inline AI Console', hidden: !showAi, on: { click: () => (onAiToggle ? onAiToggle() : window.__SINGULARITY_AI__?.toggleInline()) } }),
      $('button', { className: 'u-btn', text: '#', title: 'Grid/Baris', hidden: !showGrid, on: { click: () => (onGrid ? onGrid() : say(document.querySelector('main')?.classList.toggle('grid-mode') ? 'GRID' : 'BARIS')) } }),
      $('button', { className: 'u-btn', text: '↻', title: 'Hard Refresh', hidden: !showRefresh, on: { click: () => (onRefresh ? onRefresh() : hardRefresh()) } }),
      $('button', { className: 'u-btn', text: '+', title: 'Tambah', on: { click: () => onAdd?.() } })
    );
    if (!h.parentNode) document.body.prepend(h);
    return { header: h, noteEl: say(note ?? (document.getElementById('u-note')?.textContent || '')), say };
  };

  // Ekspos API Lengkap ke window.__SINGULARITY__ untuk sub-aplikasi
  let cachedCfg = {};
  const syncLogs = [];
  const logSyncErr = (ctx, msg) => { syncLogs.unshift({ ts: new Date().toISOString(), ctx, msg: String(msg) }); if (syncLogs.length > 30) syncLogs.pop(); };
  const refreshCfg = async () => {
    const raw = (await idb('get', 'core_api')) || {};
    cachedCfg = { ...raw, gKeyPlain: openSecret(raw.gKey || '') };
    return cachedCfg;
  };

  Object.assign(host, {
    $, pickFile, cloudPost, renderHeader, header: renderHeader, hardRefresh, say,
    activeAppId: DEF, activeAppApi: null, syncLogs,
    getAppApi: () => {
      const a = host.activeAppApi || {};
      return {
        appId: host.activeAppId || DEF,
        d1Url: a.d1 || cachedCfg.d1 || '', gasUrl: a.gas || cachedCfg.gas || '', token: a.token || cachedCfg.token || '',
        gKey: cachedCfg.gKeyPlain || '', gProvider: cachedCfg.gProvider || 'gemini', gModel: cachedCfg.gModel || '',
        localUrl: cachedCfg.localUrl || ''
      };
    },
    openBootloader: () => renderDataset('', 'boot_cfg')
  });

  // 3. Konfigurasi Multi-Provider Singularity + Local Router (9Router / Ollama)
  const PROVIDERS = [
    { id: 'gemini', label: 'Google Gemini (Free/Paid Key · Primary)', key: 1, keyUrl: 'https://aistudio.google.com/apikey', models: ['gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-4-neon', 'gemini-3.6-flash'] },
    { id: 'local_9router', label: 'Local 9Router Gateway (localhost:20128)', key: 0, localDefault: 'http://localhost:20128/v1/chat/completions', models: ['auto', 'gemini-2.5-flash', 'claude-sonnet-4', 'gpt-4o', 'deepseek-r1'] },
    { id: 'local_ollama', label: 'Local Ollama LLM (localhost:11434)', key: 0, localDefault: 'http://localhost:11434/v1/chat/completions', models: ['qwen2.5-coder:7b', 'llama3.2', 'deepseek-r1:8b', 'mistral'] },
    { id: 'keyless_qwen', label: 'Keyless · Qwen 2.5 Coder 32B (Free No Key)', key: 0, models: ['qwen-coder', 'qwen'] },
    { id: 'keyless_deepseek', label: 'Keyless · DeepSeek V3 / R1 (Free No Key)', key: 0, models: ['deepseek', 'deepseek-r1'] },
    { id: 'keyless_openai', label: 'Keyless · OpenAI GPT-4o / o3-mini (Free No Key)', key: 0, models: ['openai', 'openai-fast', 'openai-reasoning'] },
    { id: 'keyless_llama', label: 'Keyless · Llama 3.3 70B / Mistral (Free No Key)', key: 0, models: ['llama', 'mistral'] },
    { id: 'keyless_gemini', label: 'Keyless · Gemini / Gemma / SearchGPT (Free No Key)', key: 0, models: ['gemini', 'gemma', 'searchgpt'] },
    { id: 'keyless_claude', label: 'Keyless · Claude Haiku / Sonnet Bridge (Free No Key)', key: 0, models: ['claude-hybridspace', 'claude'] },
    { id: 'keyless_phi', label: 'Keyless · Microsoft Phi-4 / Command-R (Free No Key)', key: 0, models: ['phi', 'command-r'] },
    { id: 'openrouter', label: 'OpenRouter Free Models (:free Key)', key: 1, keyUrl: 'https://openrouter.ai/settings/keys', endpoint: 'https://openrouter.ai/api/v1/chat/completions', models: ['google/gemini-2.0-flash-exp:free', 'deepseek/deepseek-r1:free', 'qwen/qwen-2.5-coder-32b-instruct:free', 'meta-llama/llama-3.3-70b-instruct:free', 'mistralai/mistral-small-24b-instruct-2501:free'] },
    { id: 'groq', label: 'Groq LPU Free Tier (Fast Key)', key: 1, keyUrl: 'https://console.groq.com/keys', endpoint: 'https://api.groq.com/openai/v1/chat/completions', models: ['llama-3.3-70b-versatile', 'deepseek-r1-distill-llama-70b', 'qwen-2.5-coder-32b', 'gemma2-9b-it'] },
    { id: 'cerebras', label: 'Cerebras Wafer-Scale Free Tier (Ultra Fast Key)', key: 1, keyUrl: 'https://cloud.cerebras.ai/', endpoint: 'https://api.cerebras.ai/v1/chat/completions', models: ['llama-3.3-70b', 'qwen-3-32b', 'llama3.1-8b'] },
    { id: 'sambanova', label: 'SambaNova Cloud Free Tier (Key)', key: 1, keyUrl: 'https://cloud.sambanova.ai/apis', endpoint: 'https://api.sambanova.ai/v1/chat/completions', models: ['DeepSeek-R1-Distill-Llama-70B', 'Qwen2.5-Coder-32B-Instruct', 'Meta-Llama-3.3-70B-Instruct'] },
    { id: 'together', label: 'Together AI Free Models (Key)', key: 1, keyUrl: 'https://api.together.xyz/settings/api-keys', endpoint: 'https://api.together.xyz/v1/chat/completions', models: ['meta-llama/Llama-3.3-70B-Instruct-Turbo-Free', 'deepseek-ai/DeepSeek-R1-Distill-Llama-70B-free'] },
    { id: 'mistral_api', label: 'Mistral La Plateforme Free Tier (Key)', key: 1, keyUrl: 'https://console.mistral.ai/api-keys', endpoint: 'https://api.mistral.ai/v1/chat/completions', models: ['codestral-latest', 'mistral-small-latest', 'open-mistral-nemo'] },
    { id: 'github', label: 'GitHub Models Free Azure AI (PAT Key)', key: 1, keyUrl: 'https://github.com/settings/tokens', endpoint: 'https://models.inference.ai.azure.com/chat/completions', models: ['gpt-4o', 'gpt-4o-mini', 'DeepSeek-R1', 'Meta-Llama-3.3-70B-Instruct'] },
    { id: 'cohere', label: 'Cohere Trial Free Tier (Key)', key: 1, keyUrl: 'https://dashboard.cohere.com/api-keys', endpoint: 'https://api.cohere.ai/compatibility/v1/chat/completions', models: ['command-r-plus-08-2024', 'command-r-08-2024'] },
    { id: 'huggingface', label: 'HuggingFace Serverless Free Token (HF Key)', key: 1, keyUrl: 'https://huggingface.co/settings/tokens', endpoint: 'https://router.huggingface.co/v1/chat/completions', models: ['Qwen/Qwen2.5-Coder-32B-Instruct', 'deepseek-ai/DeepSeek-R1-Distill-Qwen-32B', 'meta-llama/Llama-3.3-70B-Instruct'] }
  ];

  const HF_MAP = {
    openai: 'Qwen/Qwen2.5-72B-Instruct', 'openai-fast': 'Qwen/Qwen2.5-Coder-32B-Instruct', 'openai-reasoning': 'deepseek-ai/DeepSeek-R1-Distill-Qwen-32B',
    deepseek: 'deepseek-ai/DeepSeek-V3', 'deepseek-r1': 'deepseek-ai/DeepSeek-R1-Distill-Qwen-32B',
    'qwen-coder': 'Qwen/Qwen2.5-Coder-32B-Instruct', qwen: 'Qwen/Qwen2.5-72B-Instruct',
    llama: 'meta-llama/Llama-3.3-70B-Instruct', mistral: 'mistralai/Mistral-Small-24B-Instruct-2501',
    gemini: 'google/gemma-2-27b-it', gemma: 'google/gemma-2-27b-it', searchgpt: 'Qwen/Qwen2.5-72B-Instruct',
    'claude-hybridspace': 'Qwen/Qwen2.5-72B-Instruct', claude: 'Qwen/Qwen2.5-Coder-32B-Instruct',
    phi: 'microsoft/Phi-4', 'command-r': 'CohereForAI/c4ai-command-r-plus'
  };

  const KEYLESS_CHAIN = ['keyless_qwen', 'keyless_deepseek', 'keyless_openai', 'keyless_llama', 'keyless_gemini', 'keyless_claude', 'keyless_phi'];

  // 4. Utilitas Ringkas & Normalisasi Data
  const getProv = pid => PROVIDERS.find(p => p.id === String(pid || '').replace(/^pollinations_/, 'keyless_')) || PROVIDERS[0];
  const normModel = (pid, m) => (p => (p.models.includes(m) || (pid?.startsWith('local_') && m) ? m : p.models[0]))(getProv(pid));
  const clean = v => String(v || DEF).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || DEF;
  const cleanFile = f => String(f || 'app.js').trim().replace(/[^a-zA-Z0-9._-]/g, '_') || 'app.js';
  const pKey = (a, f) => `${clean(a)}::${cleanFile(f)}`;
  const aKey = a => `app_api::${clean(a)}`;
  const dKey = (a, k) => `data::${clean(a)}::${clean(k)}`;
  const infer = f => (/\.css$/i.test(f) ? 'css' : /\.html?$/i.test(f) ? 'html' : /\.json$/i.test(f) ? 'json' : 'js');
  const parse = s => (i => (i > 0 ? { appId: clean(s.slice(0, i)), fileName: s.slice(i + 2).trim() } : { appId: DEF, fileName: String(s || '').trim() }))(String(s || '').indexOf('::'));
  const parseKeys = raw => [...new Set(String(openSecret(raw) || '').split(/[\s,;]+/).filter(Boolean))];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const noteText = () => document.getElementById('u-note')?.textContent || '';

  const extractJson = raw => {
    const txt = String(raw || '').trim().replace(/^<think>[\s\S]*?<\/think>|^```(?:json)?\s*|\s*```$/gi, '').trim();
    try { return JSON.parse(txt); } catch {}
    const s = txt.indexOf('{'), e = txt.lastIndexOf('}');
    if (s >= 0 && e > s) try { return JSON.parse(txt.slice(s, e + 1)); } catch {}
    throw new SyntaxError('JSON_INVALID');
  };

  const toPhoto = f => new Promise(res => {
    if (!f) return res('');
    const rd = new FileReader();
    rd.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const sc = Math.min(1, 320 / Math.max(img.width || 1, img.height || 1));
          const c = $('canvas', { width: Math.round(img.width * sc), height: Math.round(img.height * sc) });
          c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
          res(c.toDataURL('image/webp', 0.8));
        } catch { res(String(rd.result || '')); }
      };
      img.onerror = () => res(String(rd.result || ''));
      img.src = String(rd.result || '');
    };
    rd.onerror = () => res('');
    rd.readAsDataURL(f);
  });

  // 5. Abstraksi Virtual File System + Self-Healing Data Anomaly Guard
  const store = async () => {
    const apps = new Set(), parts = [], metas = {}, datas = [];
    for (const m of (await idb('all')) || []) {
      const id = String(m?.id || '');
      if (id.startsWith('data::')) { datas.push(m); continue; }
      if (id.startsWith('app_api::')) { const a = clean(id.slice(9)); apps.add(a); metas[a] = m; continue; }
      if (!id || id === 'core_api' || id === 'boot.js') continue;
      const p = parse(id);
      if (p.fileName) { parts.push({ id: pKey(p.appId, p.fileName), ...p, type: m.type || infer(p.fileName), code: m.code || '' }); apps.add(p.appId); }
    }
    return { apps: [...apps].sort(), parts: parts.sort((a, b) => a.fileName.localeCompare(b.fileName)), metas, datas };
  };

  // Self-Healing Payload Validator & Type Coercer
  const guardPayload = (payload, schema = {}) => {
    const fixed = structuredClone(payload && typeof payload === 'object' ? payload : {});
    const repairs = [];
    if (!fixed.id) { fixed.id = dKey(host.activeAppId || DEF, `rec_${Date.now()}`); repairs.push('auto_id'); }
    if (!fixed.updatedAt || Number.isNaN(Date.parse(fixed.updatedAt))) { fixed.updatedAt = new Date().toISOString(); repairs.push('iso_ts'); }
    for (const [field, spec] of Object.entries(schema || {})) {
      const t = typeof spec === 'string' ? spec : spec?.type;
      let val = fixed[field];
      if (val == null && spec?.default !== undefined) { fixed[field] = spec.default; repairs.push(`${field}:default`); continue; }
      if (val == null) continue;
      if (t === 'number' && typeof val !== 'number') {
        const n = Number(String(val).replace(/[^0-9.-]/g, ''));
        fixed[field] = Number.isFinite(n) ? n : 0; repairs.push(`${field}->number`);
      } else if (t === 'boolean' && typeof val !== 'boolean') {
        fixed[field] = /^(true|1|yes|ya|on)$/i.test(String(val).trim()); repairs.push(`${field}->boolean`);
      } else if (t === 'string' && typeof val !== 'string') {
        fixed[field] = typeof val === 'object' ? JSON.stringify(val) : String(val); repairs.push(`${field}->string`);
      } else if (t === 'array' && !Array.isArray(val)) {
        fixed[field] = String(val).split(',').map(s => s.trim()).filter(Boolean); repairs.push(`${field}->array`);
      }
    }
    return { data: fixed, repaired: repairs.length > 0, repairs };
  };

  const saveMeta = (aid, m = {}) => idb('put', { id: aKey(aid), d1: m.d1 || '', gas: m.gas || '', token: m.token || '', photo: m.photo || '' });
  const writeFiles = (aid, files) => Promise.all(files.map(f => {
    const fn = cleanFile(f.fileName);
    return fn && String(f.code ?? '').trim() ? idb('put', { id: pKey(aid, fn), type: f.type || infer(fn), code: String(f.code) }) : null;
  }));
  const purgeApp = (aid, files) => Promise.all([idb('del', aKey(aid)), ...files.map(f => idb('del', f.id))]);

  const push = async () => {
    try {
      const { d1Url, gasUrl, token } = host.getAppApi(), urls = [d1Url, gasUrl].filter(Boolean);
      if (!urls.length) return { ok: true, synced: 0 };
      const all = (await idb('all')) || [], boot = all.find(x => x?.id === 'boot.js');
      const apis = all.filter(x => String(x?.id || '').startsWith('app_api::')).map(({ id, d1 = '', gas = '', token: t = '', photo = '' }) => ({ id, d1, gas, token: t, photo }));
      const modules = [...(boot?.code?.trim() ? [{ id: 'boot.js', type: 'js', code: boot.code }] : []), ...apis, ...(await store()).parts.filter(m => m.code.trim()).map(({ id, type, code }) => ({ id, type, code }))];
      const res = await Promise.all(urls.map(u => cloudPost(u, { a: 'push_kernel', appId: DEF, modules }, token)));
      const failed = res.filter(r => !r).length;
      if (failed) logSyncErr('push_kernel', `${failed}/${urls.length} endpoint gagal merespon`);
      return { ok: !failed, synced: urls.length - failed };
    } catch (e) { logSyncErr('push_kernel', e?.message || 'ERR'); return { ok: false, synced: 0 }; }
  };

  // 6. Mesin Komunikasi AI (Mendukung SSE Streaming, Local Router, & Multi-Gateway)
  const fetchOpenAI = async (url, model, sys, userPrompt, signal, headers = {}, extra = {}, onStream = null) => {
    const useStream = typeof onStream === 'function';
    const r = await fetch(url, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: sys }, { role: 'user', content: userPrompt }], temperature: 0.2, ...(useStream ? { stream: true } : {}), ...extra })
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw new Error(`(${r.status}) ${j?.error?.message || 'API_ERR'}`);
    }
    if (useStream && r.body && /text\/event-stream/i.test(r.headers.get('content-type') || '')) {
      const reader = r.body.getReader(), dec = new TextDecoder();
      let buf = '', full = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const ln of lines) {
          const s = ln.trim();
          if (!s.startsWith('data:') || s === 'data: [DONE]') continue;
          try {
            const delta = JSON.parse(s.slice(5).trim())?.choices?.[0]?.delta?.content || '';
            if (delta) { full += delta; onStream(delta, full); }
          } catch {}
        }
      }
      if (!full.trim()) throw new Error('EMPTY_SSE');
      return extractJson(full);
    }
    const j = await r.json().catch(() => ({}));
    const content = j?.choices?.[0]?.message?.content || '';
    if (!content.trim()) throw new Error('EMPTY_RESPONSE');
    if (useStream) onStream(content, content);
    return extractJson(content);
  };

  const callKeyless = async ({ model, sys, userPrompt, signal, onStream }) => {
    const hfModel = HF_MAP[model] || 'Qwen/Qwen2.5-Coder-32B-Instruct';
    const compact = `${sys}\n\nUSER:\n${userPrompt}`.slice(0, 6000);
    const poll = async (url, opts) => {
      const r = await fetch(url, { ...opts, signal }), t = await r.text();
      if (!r.ok || /payment required|402|unauthorized/i.test(t.slice(0, 120))) throw new Error(`GW(${r.status})`);
      if (onStream) onStream(t, t);
      return extractJson(t);
    };
    const routes = [
      () => poll(`https://text.pollinations.ai/${encodeURIComponent(compact)}?model=${encodeURIComponent(model)}&json=true&seed=${Math.random() * 99999 | 0}`),
      () => poll('https://text.pollinations.ai/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'system', content: sys }, { role: 'user', content: userPrompt }], model, jsonMode: true, private: true }) }),
      () => fetchOpenAI(`https://api-inference.huggingface.co/models/${encodeURIComponent(hfModel)}/v1/chat/completions`, hfModel, sys, userPrompt, signal, {}, { max_tokens: 4096 }, onStream),
      () => fetchOpenAI('https://api.deepinfra.com/v1/openai/chat/completions', hfModel, sys, userPrompt, signal, {}, {}, onStream)
    ];
    const errs = [];
    for (const run of routes) { try { return await run(); } catch (e) { errs.push(e?.message || 'GW_ERR'); } }
    throw new Error(errs.join('/'));
  };

  const execNode = async ({ providerId, model, apiKey, localUrl, sys, userPrompt, onStream }) => {
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 65000);
    try {
      if (providerId === 'gemini') {
        if (!apiKey) throw new Error('NO_KEY');
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: sys }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: {
              maxOutputTokens: 65536, responseMimeType: 'application/json',
              responseSchema: {
                type: 'OBJECT', required: ['action', 'summary'],
                properties: {
                  action: { type: 'STRING', enum: ['upsert', 'copy', 'delete', 'read', 'upsert_data', 'delete_data', 'filter_data'] },
                  sourceAppId: { type: 'STRING' }, appId: { type: 'STRING' }, summary: { type: 'STRING' }, filterQuery: { type: 'STRING' },
                  records: { type: 'ARRAY', items: { type: 'OBJECT', properties: { id: { type: 'STRING' }, payload: { type: 'STRING' } } } },
                  files: { type: 'ARRAY', items: { type: 'OBJECT', properties: { fileName: { type: 'STRING' }, type: { type: 'STRING' }, code: { type: 'STRING' } } } }
                }
              }
            }
          })
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(`(${r.status}) ${j?.error?.message || 'GEMINI_ERR'}`);
        const cand = j?.candidates?.[0];
        if (cand?.finishReason === 'SAFETY' || cand?.finishReason === 'RECITATION') throw new Error(`BLOCKED_${cand.finishReason}`);
        const parts = cand?.content?.parts || [];
        const raw = ([...parts].reverse().find(p => p?.text?.trim() && !p.thought) || parts[0])?.text || '';
        if (!raw.trim()) throw new Error('EMPTY_GEMINI');
        if (onStream) onStream(raw, raw);
        return extractJson(raw);
      }
      if (providerId.startsWith('local_')) {
        const prov = getProv(providerId);
        const ep = (localUrl || '').trim() || prov.localDefault;
        const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
        return await fetchOpenAI(ep, model, sys, userPrompt, ctrl.signal, headers, {}, onStream);
      }
      if (providerId.startsWith('keyless_')) return await callKeyless({ model, sys, userPrompt, signal: ctrl.signal, onStream });
      if (!apiKey) throw new Error('NO_KEY');
      const headers = { Authorization: `Bearer ${apiKey}`, ...(providerId === 'openrouter' ? { 'HTTP-Referer': location.origin || 'https://singularity.core', 'X-Title': 'OODA L99 SINGULARITY' } : {}) };
      return await fetchOpenAI(getProv(providerId).endpoint, model, sys, userPrompt, ctrl.signal, headers, {}, onStream);
    } finally { clearTimeout(timer); }
  };

  // 7. Embedded Autonomous AI Agent (window.__SINGULARITY_AI__)
  const appSchemas = new Map();

  const askOodaAI = async (prompt, targetAid = '', existing = [], cfg = {}, allApps = [], onStream = null) => {
    const prov = getProv(cfg.provider), model = normModel(prov.id, cfg.model), fo = cfg.failover !== false, keys = parseKeys(cfg.apiKey);
    const activeSchema = appSchemas.get(targetAid || host.activeAppId) || {};
    const sys = `OODA L99 SINGULARITY / TRANSCENDENT AUTONOMOUS AI AGENT.
Aplikasi: [${allApps.join(', ') || 'kosong'}]. Target aktif: "${targetAid || host.activeAppId || DEF}".
SCHEMA aktif: ${JSON.stringify(activeSchema)}.
Balas HANYA JSON valid:
{"action":"upsert"|"copy"|"delete"|"read"|"upsert_data"|"delete_data"|"filter_data","sourceAppId":"opsional","appId":"nama_app","summary":"ringkasan","filterQuery":"opsional","records":[{"id":"data::app::key","payload":"json_string"}],"files":[{"fileName":"app.js","type":"js","code":"kode lengkap"}]}
Aturan:
- upsert: buat/ubah kode file aplikasi.
- copy: duplikat sourceAppId->appId.
- delete: hapus aplikasi appId.
- upsert_data / delete_data / filter_data: batch CRUD dataset aplikasi target sesuai SCHEMA.
- read: tanya/audit/lihat daftar (tulis analisis lengkap di summary).
UI App: tanpa border selain button/input, render di <main> & <footer> (JANGAN timpa <header> & #u-note kecuali via window.__SINGULARITY__.header). Wajib integrasikan window.__SINGULARITY__ ({idb,$,say,header,getAppApi}) & window.__SINGULARITY_AI__ ({ask,dispatch,registerSchema,guard}), prefix data "data::".`;
    const userPrompt = `${prompt}${existing.length ? `\nKonteks file di ${targetAid}:\n${existing.map(f => `--- ${f.fileName} ---\n${f.code}`).join('\n')}` : ''}`;

    const pipeline = [
      ...(prov.key
        ? [...keys.map((k, i) => ({ providerId: prov.id, model, apiKey: k, localUrl: cfg.localUrl, tag: `${prov.id}#${i + 1}/${model}` })),
           ...(keys.length && fo ? prov.models.filter(m => m !== model).map(m => ({ providerId: prov.id, model: m, apiKey: keys[0], localUrl: cfg.localUrl, tag: `${prov.id}/${m}` })) : [])]
        : [{ providerId: prov.id, model, apiKey: keys[0] || '', localUrl: cfg.localUrl, tag: `${prov.id}/${model}` }]),
      ...(fo ? KEYLESS_CHAIN.map(id => ({ providerId: id, model: getProv(id).models[0], apiKey: '', tag: `FO:${id.slice(8)}(NoKey)` })) : [])
    ].filter((v, i, a) => a.findIndex(x => x.providerId === v.providerId && x.model === v.model && x.apiKey === v.apiKey) === i);

    if (!pipeline.length) throw new Error(`ISI API KEY ${prov.id.toUpperCase()} ATAU AKTIFKAN FAILOVER`);

    const logs = [];
    for (let i = 0; i < pipeline.length; i++) {
      const step = pipeline[i], isFo = i > 0 || (prov.key && !keys.length);
      if (i > 0) say(`OODA FAILOVER -> ${step.tag}`);
      try {
        const res = await execNode({ ...step, sys, userPrompt, onStream });
        if (isFo) { res._failover = step.tag; res.summary = `${res.summary || 'SELESAI'} [${step.tag}]`; }
        return res;
      } catch (e) { logs.push(`${step.tag}: ${e?.message || 'ERR'}`); await sleep(250); }
    }
    throw new Error(logs.slice(-3).join(' | ') || 'SEMUA GATEWAY GAGAL');
  };

  // Eksekutor JSON Action Dispatch (Zero-Reload State Update)
  const dispatchAction = async (res, targetOverride = '') => {
    const { apps, parts, metas } = await store();
    const act = res?.action || 'upsert';
    const aid = clean(targetOverride || res?.appId || host.activeAppId || 'app_ai');
    const foTag = res?._failover ? ` [${res._failover}]` : '';
    const normF = f => ({ fileName: f?.fileName || f?.filename || f?.name || 'app.js', code: String(f?.code ?? f?.content ?? f?.source ?? '') });

    if (act === 'read') return { ok: true, act, text: res.summary || `APPS: ${apps.join(', ') || 'KOSONG'}`, foTag };

    if (act === 'filter_data') {
      const q = String(res.filterQuery || '').trim().toLowerCase();
      let vis = 0;
      document.querySelectorAll('main :is(.item,[data-filter])').forEach(el => {
        const show = !q || el.textContent.toLowerCase().includes(q);
        el.hidden = !show; if (show) vis++;
      });
      return { ok: true, act, text: `FILTER "${q}" -> ${vis} item${foTag}`, foTag };
    }

    if (act === 'upsert_data') {
      const recs = Array.isArray(res.records) ? res.records : [];
      const schema = appSchemas.get(aid) || {};
      let count = 0, healed = 0;
      for (const r of recs) {
        let obj = typeof r.payload === 'string' ? extractJson(r.payload) : (r.payload || r);
        if (r.id && !obj.id) obj.id = r.id.startsWith('data::') ? r.id : dKey(aid, r.id);
        const guarded = guardPayload(obj, schema);
        if (guarded.repaired) healed++;
        await idb('put', guarded.data);
        count++;
      }
      window.dispatchEvent(new CustomEvent('singularity:data-changed', { detail: { appId: aid, count } }));
      return { ok: true, act, appId: aid, text: `BATCH UPSERT ${count} DATA${healed ? ` (${healed} AUTO-HEALED)` : ''}${foTag}`, foTag };
    }

    if (act === 'delete_data') {
      const recs = Array.isArray(res.records) ? res.records : [];
      for (const r of recs) {
        const id = String(r.id || r).startsWith('data::') ? String(r.id || r) : dKey(aid, String(r.id || r));
        await idb('del', id);
      }
      window.dispatchEvent(new CustomEvent('singularity:data-changed', { detail: { appId: aid, deleted: recs.length } }));
      return { ok: true, act, appId: aid, text: `HAPUS ${recs.length} DATA${foTag}`, foTag };
    }

    if (act === 'delete') {
      const delId = clean(res.appId || targetOverride);
      if (!delId || !apps.includes(delId)) throw new Error(`APP TIDAK ADA: ${delId}`);
      await purgeApp(delId, parts.filter(p => p.appId === delId)); push();
      return { ok: true, act, appId: delId, text: `HAPUS ${delId.toUpperCase()} — ${res.summary || 'DIHAPUS'}${foTag}`, foTag };
    }

    if (act === 'copy') {
      const srcId = clean(res.sourceAppId || targetOverride), srcFiles = parts.filter(p => p.appId === srcId);
      if (!srcFiles.length && !(await idb('get', aKey(srcId)))) throw new Error(`SUMBER KOSONG: ${srcId}`);
      let dstId = clean(res.appId || `${srcId}_copy`), n = 2;
      while (apps.includes(dstId)) dstId = `${clean(res.appId || `${srcId}_copy`)}${n++}`;
      await saveMeta(dstId, metas[srcId] || (await idb('get', aKey(srcId))) || {});
      await writeFiles(dstId, [...srcFiles, ...(res.files || []).map(normF)]);
      push();
      return { ok: true, act, appId: dstId, text: `COPY ${srcId.toUpperCase()} -> ${dstId.toUpperCase()}${foTag}`, foTag };
    }

    const validFiles = Array.isArray(res.files) ? res.files.map(normF).filter(f => f.code.trim()) : [];
    if (!validFiles.length) return { ok: true, act: 'read', text: res.summary?.trim() || 'HASIL AI KOSONG', foTag };
    if (!(await idb('get', aKey(aid)))) await saveMeta(aid);
    await writeFiles(aid, validFiles);
    push();
    return { ok: true, act: 'upsert', appId: aid, text: `${aid.toUpperCase()} (${validFiles.length} file) — ${res.summary || 'SELESAI'}${foTag}`, foTag };
  };

  // Slash Commands & Autonomous Agent Public Interface (window.__SINGULARITY_AI__)
  const agent = window.__SINGULARITY_AI__ = {
    registerSchema: (appId, schema) => appSchemas.set(clean(appId || host.activeAppId), schema || {}),
    getSchema: appId => appSchemas.get(clean(appId || host.activeAppId)) || {},
    guard: guardPayload,
    getProfiles: async () => {
      const c = await refreshCfg();
      return Array.isArray(c.aiProfiles) ? c.aiProfiles : [];
    },
    switchProfile: async idx => {
      const c = await refreshCfg();
      const list = Array.isArray(c.aiProfiles) ? c.aiProfiles : [];
      const p = list[idx];
      if (!p) return false;
      await idb('put', { ...c, id: 'core_api', gProvider: p.gProvider, gModel: p.gModel, gKey: p.gKey, localUrl: p.localUrl || '' });
      await refreshCfg();
      say(`PROFIL AI: ${p.name || p.gProvider.toUpperCase()}`);
      return true;
    },
    ask: async (rawPrompt, opts = {}) => {
      const core = await refreshCfg();
      const target = clean(opts.appId || host.activeAppId || '');
      const { apps, parts, datas } = await store();
      const cmd = String(rawPrompt || '').trim();

      // Slash Commands Cepat (/audit, /sync, /schema, /crud, /build)
      if (/^\/sync\b/i.test(cmd)) {
        const r = await push();
        return { action: 'read', summary: r.ok ? `SINKRONISASI CLOUD SUKSES (${r.synced} endpoint).` : `SYNC ERROR: ${syncLogs[0]?.msg || 'CEK URL D1/GAS'}` };
      }
      if (/^\/schema\b/i.test(cmd)) {
        return { action: 'read', summary: `SCHEMA [${target}]: ${JSON.stringify(agent.getSchema(target))}` };
      }
      if (/^\/audit\b/i.test(cmd)) {
        const appDatas = datas.filter(d => String(d.id).startsWith(`data::${target}::`));
        const sch = agent.getSchema(target);
        let fixed = 0;
        for (const item of appDatas) {
          const g = guardPayload(item, sch);
          if (g.repaired) { await idb('put', g.data); fixed++; }
        }
        const errInfo = syncLogs.length ? ` | Log Error Terakhir: ${syncLogs[0].ctx}: ${syncLogs[0].msg}` : ' | Log Sync: BERSIH';
        return { action: 'read', summary: `AUDIT [${target.toUpperCase()}]: ${appDatas.length} record diperiksa, ${fixed} anomali diperbaiki otomatis${errInfo}` };
      }

      const cleanPrompt = cmd.replace(/^\/(build|crud)\s*/i, '');
      const existing = target ? parts.filter(p => p.appId === target) : [];
      const appDataSample = datas.filter(d => String(d.id).startsWith(`data::${target}::`)).slice(0, 15);
      const fullPrompt = appDataSample.length ? `${cleanPrompt}\nSample Data Lokal [${target}]: ${JSON.stringify(appDataSample)}` : cleanPrompt;

      return askOodaAI(fullPrompt, target, existing, {
        provider: opts.provider || core.gProvider || 'gemini',
        model: opts.model || core.gModel,
        apiKey: opts.apiKey ?? core.gKeyPlain,
        localUrl: opts.localUrl ?? core.localUrl,
        failover: core.gFailover !== false
      }, apps, opts.onStream);
    },
    dispatch: dispatchAction,
    toggleInline: (onDone = null) => {
      let bar = document.getElementById('ai-inline-bar');
      if (bar) { bar.remove(); return; }
      const inp = $('input', { placeholder: 'Perintah AI /slash (/crud, /build, /audit, /sync)...' });
      const run = async () => {
        const q = inp.value.trim();
        if (!q || busy) return;
        busy = true;
        say('AGEN AI OTONOM STREAMING...');
        try {
          const res = await agent.ask(q, {
            onStream: (_d, full) => { say(`AI STREAM: ${full.slice(-72).replace(/\s+/g, ' ')}`); }
          });
          const out = await dispatchAction(res);
          say(out.text);
          inp.value = '';
          if (out.act === 'upsert' && out.appId && host.activeAppId === out.appId) await launch(out.appId);
          onDone?.(out, res);
        } catch (e) {
          say(`AI ERR: ${e.message || 'GAGAL'}`);
        } finally { busy = false; }
      };
      inp.onkeydown = e => { if (e.key === 'Enter') run(); };
      bar = $('div', { id: 'ai-inline-bar' }, [
        inp,
        $('button', { text: 'KIRIM', on: { click: run } }),
        $('button', { text: '✕', style: 'flex:0 0 44px', on: { click: () => bar.remove() } })
      ]);
      const anchor = document.getElementById('u-note') || document.querySelector('header');
      anchor ? anchor.after(bar) : document.body.prepend(bar);
      inp.focus();
    }
  };

  // 8. VFS App Runtime Launcher
  const launch = async (appId = DEF, onFail = null) => {
    const aid = clean(appId);
    host.activeAppId = aid; host.activeAppApi = (await idb('get', aKey(aid))) || null;
    const files = (await store()).parts.filter(m => m.appId === aid && m.code.trim());
    if (!files.some(p => p.type === 'js' || p.type === 'html')) return false;
    document.head.querySelectorAll('link[data-vfs]').forEach(n => { URL.revokeObjectURL(n.href); n.remove(); });
    const main = $('main'), foot = $('footer');
    main.innerHTML = ''; foot.innerHTML = ''; foot.hidden = false;
    host.header = (opts = {}) => renderHeader({
      placeholder: `Cari di ${aid.toUpperCase()}...`, showGrid: false, showRefresh: true, showAi: true,
      onAdd: () => main.querySelector('input:not([type="file"]),textarea')?.focus(), ...opts,
      onMenu: () => (opts.onMenu ? opts.onMenu() : renderDataset(''))
    });
    const { header, noteEl } = host.header({ note: '' });
    document.body.replaceChildren(header, noteEl, main, foot);
    files.filter(p => p.type === 'css').forEach(c => document.head.append($('link', { rel: 'stylesheet', href: URL.createObjectURL(new Blob([c.code], { type: 'text/css' })), 'data-vfs': '1' })));
    const html = files.filter(p => p.type === 'html').map(p => p.code).join('\n');
    if (html) main.innerHTML = html;
    for (const js of files.filter(p => p.type === 'js')) {
      try { await execJs(js.code, `${encodeURIComponent(aid)}/${encodeURIComponent(js.fileName)}`); }
      catch (err) { onFail?.(`GAGAL [${aid}/${js.fileName}]: ${err?.message || ''}`); return false; }
    }
    return true;
  };

  // 9. Antarmuka Dataset, AI, & Boot/API Shell
  const renderDataset = async (initNote = '', initView = 'apps') => {
    await refreshCfg();
    host.header = renderHeader;
    document.head.querySelectorAll('link[data-vfs]').forEach(n => { URL.revokeObjectURL(n.href); n.remove(); });
    const st = { view: initView, appId: null, isNew: false, fileId: null, q: '', menu: false, grid: false, chat: [] };
    const main = $('main'), footer = $('footer');
    const lock = fn => async () => { if (!busy) { busy = true; try { await fn(); } finally { busy = false; } } };
    const match = (...v) => !st.q.trim() || v.join(' ').toLowerCase().includes(st.q.trim().toLowerCase());
    const btn = (text, fn) => $('button', { text, on: { click: fn } });
    const row = (...c) => $('div', { className: 'row' }, c);
    const nav = (view, extra = {}) => { Object.assign(st, { view, q: '', menu: false, ...extra }); say(extra.note ?? ''); draw(); };

    const delBtn = fn => {
      let ok = false, t = null;
      const b = btn('HAPUS', () => {
        if (!ok) { ok = true; b.textContent = 'YAKIN HAPUS?'; clearTimeout(t); t = setTimeout(() => { ok = false; b.textContent = 'HAPUS'; }, 3000); return; }
        clearTimeout(t); ok = false; b.textContent = 'HAPUS'; fn();
      });
      return b;
    };

    const syncVis = (fb = 'KOSONG') => {
      const isApps = st.view === 'apps';
      main.classList.toggle('grid-mode', isApps && st.grid);
      const d = main.querySelector('.menu-drawer'), sec = main.querySelector('.active-sec');
      let mVis = 0, sVis = 0;
      d?.querySelectorAll('button[data-filter]').forEach(b => { const ok = match(b.dataset.filter); b.hidden = !ok; if (ok) mVis++; });
      const menuOn = st.menu || Boolean(st.q.trim() && mVis);
      if (d) d.hidden = !menuOn;
      if (sec) { sec.hidden = menuOn; sec.querySelectorAll('.item[data-filter]').forEach(el => { const ok = match(el.dataset.filter); el.hidden = !ok; if (ok) sVis++; }); }
      footer.hidden = menuOn || isApps;
      if (!menuOn && sec?.querySelector('.item') && !sVis) say(fb);
      else if (menuOn && !mVis) say(fb);
      else if (noteText() === fb) say('');
    };

    const menuBox = () => $('div', { className: 'row menu-drawer', hidden: true }, [
      { l: 'DATASET APP', k: 'dataset app menu home daftar aplikasi', f: () => nav('apps', { appId: null, fileId: null }) },
      { l: 'CHAT AI (OODA L99)', k: 'chat ai gemini keyless deepseek qwen claude buat aplikasi', f: () => nav('ai_chat', { note: 'OODA L99 AUTONOMOUS AI' }) },
      { l: 'KONFIGURASI AI', k: 'konfigurasi gemini provider api key model failover free link 9router ollama', f: () => nav('ai_cfg', { note: 'KONFIGURASI MULTI-PROVIDER & VAULT' }) },
      { l: 'BOOT / API KERNEL', k: 'boot api token shell d1 gas kernel', f: () => nav('boot_cfg', { note: 'BOOT / KERNEL SHELL' }) }
    ].map(i => $('button', { text: i.l, 'data-filter': `${i.l} ${i.k}`, on: { click: i.f } })));

    const renderView = (placeholder, idleNote, content, buttons, extraHeader = {}) => {
      const resolveNote = () => (typeof idleNote === 'function' ? idleNote() : idleNote);
      renderHeader({
        query: st.q, placeholder, showGrid: false, showAi: true,
        note: st.menu ? 'MENU' : resolveNote(),
        onAiToggle: () => agent.toggleInline(() => draw()),
        onMenu: () => { st.menu = !st.menu; say(st.menu ? 'MENU' : (resolveNote() || '')); syncVis('KOSONG'); },
        onSearch: q => { st.q = q; syncVis('KOSONG'); },
        ...extraHeader
      });
      main.replaceChildren(menuBox(), $('div', { className: 'active-sec', style: 'display:contents' }, content));
      footer.replaceChildren(...buttons);
      syncVis('KOSONG');
    };

    const draw = async () => {
      const { apps, parts, metas } = await store();

      // VIEW 0: BOOT / API KERNEL SHELL
      if (st.view === 'boot_cfg') {
        const cfg = await refreshCfg(), bootCode = (await idb('get', 'boot.js'))?.code || '';
        const curMode = cfg.bootMode === 'hard' ? 'hard' : 'front';
        const sMode = $('select', { value: curMode }, ['front', 'hard'].map(v => $('option', { value: v, text: `BOOT: ${v.toUpperCase()}`, selected: curMode === v })));
        const iD1 = $('input', { placeholder: 'URL D1', value: cfg.d1 || '' });
        const iGas = $('input', { placeholder: 'URL GAS', value: cfg.gas || '' });
        const iTok = $('input', { type: 'password', placeholder: 'Token', value: cfg.token || '' });
        const ta = $('textarea', { placeholder: 'Kode kernel boot.js (klik + untuk unggah file)', text: bootCode });
        const bootStatus = () => `OODA L99 · BOOT · ${sMode.value.toUpperCase()}`;

        return renderView('Cari di boot.js...', bootStatus, [row(sMode, iD1, iGas, iTok), ta], [
          btn('< KEMBALI', () => nav('apps')),
          btn('PULL CLOUD', lock(async () => {
            const urls = [iD1.value.trim(), iGas.value.trim()].filter(Boolean);
            if (!urls.length) return say('ISI URL D1 / GAS');
            say('MENARIK KERNEL...');
            for (const u of urls) {
              const j = await cloudPost(u, { a: 'pull_kernel', appId: DEF }, iTok.value.trim());
              const m = Array.isArray(j?.modules) ? j.modules.find(x => x?.id === 'boot.js' && x?.code?.trim()) : null;
              if (m) { ta.value = m.code; return say('KERNEL DITARIK · KLIK SIMPAN'); }
            }
            say('KERNEL CLOUD KOSONG');
          })),
          btn('SIMPAN & REBOOT', lock(async () => {
            const d1 = iD1.value.trim(), gas = iGas.value.trim(), token = iTok.value.trim(), bootMode = sMode.value === 'hard' ? 'hard' : 'front', code = stripMd(ta.value);
            await Promise.all([idb('put', { ...cfg, id: 'core_api', d1, gas, token, bootMode }), idb('put', { id: 'boot.js', code })]);
            await refreshCfg();
            if (code) [d1, gas].filter(Boolean).forEach(u => cloudPost(u, { a: 'push_kernel', appId: DEF, modules: [{ id: 'boot.js', type: 'js', code }] }, token));
            if (bootMode === 'hard') await clearCaches();
            if (code) {
              try { await execJs(code, 'reboot/boot.js'); return; }
              catch (e) { return say(`ERR BOOT: ${e.message}`); }
            }
            say('DISIMPAN (BOOT.JS KOSONG)');
          }))
        ], {
          onSearch: q => {
            st.q = q; syncVis('KOSONG');
            if (!st.menu && !main.querySelector('.active-sec')?.hidden) {
              const i = q ? ta.value.toLowerCase().indexOf(q.toLowerCase()) : -1;
              if (i >= 0) ta.setSelectionRange(i, i + q.length);
              say(i >= 0 ? `COCOK @${i}` : (q ? 'KOSONG' : bootStatus()));
            }
          },
          onAdd: () => pickFile('.js,.md,text/*', (f, txt) => { ta.value = txt; say(`${f.name} · KLIK SIMPAN`); })
        });
      }

      // VIEW 1: KONFIGURASI AI + ENCRYPTED KEY VAULT + PROFIL AKUN + 9ROUTER/OLLAMA
      if (st.view === 'ai_cfg') {
        const core = await refreshCfg();
        let curProv = getProv(core.gProvider).id, curModel = normModel(curProv, core.gModel), foOn = core.gFailover !== false;
        const profiles = Array.isArray(core.aiProfiles) ? [...core.aiProfiles] : [];
        const sProf = $('select', {}, [$('option', { value: '-1', text: `PROFIL TERSIMPAN (${profiles.length})` }), ...profiles.map((p, idx) => $('option', { value: String(idx), text: `${p.name || p.gProvider.toUpperCase()} · ${p.gModel}` }))]);
        const sProv = $('select', { value: curProv }, PROVIDERS.map(p => $('option', { value: p.id, text: p.label, selected: p.id === curProv })));
        const sModel = $('select', { value: curModel });
        const iLocal = $('input', { placeholder: 'Endpoint Local Router (9Router / Ollama)', value: core.localUrl || '' });
        const taKeys = $('textarea', { text: core.gKeyPlain || '' });
        const bFail = btn(`FAILOVER KEYLESS: ${foOn ? 'ON' : 'OFF'}`, () => { foOn = !foOn; bFail.textContent = `FAILOVER KEYLESS: ${foOn ? 'ON' : 'OFF'}`; say(status()); });
        const bGetKey = btn('AMBIL API KEY ↗', () => {
          const p = getProv(sProv.value);
          if (p.keyUrl) { window.open(p.keyUrl, '_blank', 'noopener,noreferrer'); say(`BUKA: ${p.keyUrl}`); }
        });
        const bSaveProf = btn('+ PROFIL', lock(async () => {
          const gProvider = getProv(sProv.value).id, gModel = normModel(gProvider, sModel.value);
          profiles.push({ name: `${gProvider.toUpperCase()}#${profiles.length + 1}`, gProvider, gModel, gKey: sealSecret(taKeys.value), localUrl: iLocal.value.trim() });
          await idb('put', { ...core, id: 'core_api', aiProfiles: profiles });
          say(`PROFIL DITAMBAH (${profiles.length})`); draw();
        }));

        const syncModels = mId => {
          const p = getProv(sProv.value), m = normModel(p.id, mId);
          sModel.replaceChildren(...p.models.map(x => $('option', { value: x, text: x, selected: x === m })));
          sModel.value = m;
          iLocal.hidden = !p.localDefault;
          if (p.localDefault && !iLocal.value) iLocal.value = p.localDefault;
          bGetKey.hidden = !p.keyUrl;
          bGetKey.textContent = `KEY ${p.id.toUpperCase()} ↗`;
          bGetKey.title = p.keyUrl || '';
          taKeys.placeholder = p.key
            ? `API Key ${p.label} (terenkripsi lokal · multi-key pisah baris/koma).\nLink buat key: ${p.keyUrl}\nOtomatis failover ke 7 node Keyless gratis jika limit/gagal.`
            : (p.localDefault ? `Opsional Token Local Router (${p.localDefault}). Otomatis failover ke cloud keyless jika offline.` : `${p.label} TIDAK BUTUH API KEY (Keyless Free).`);
        };
        syncModels(curModel);

        sProf.onchange = () => {
          const p = profiles[Number(sProf.value)];
          if (!p) return;
          sProv.value = getProv(p.gProvider).id;
          iLocal.value = p.localUrl || '';
          syncModels(p.gModel);
          taKeys.value = openSecret(p.gKey || '');
          say(`MUAT PROFIL: ${p.name}`);
        };

        const status = () => `${getProv(sProv.value).id.toUpperCase()} · ${sModel.value} · ${getProv(sProv.value).key ? `${parseKeys(taKeys.value).length} KEY (ENC)` : 'KEYLESS'} · FO:${foOn ? 'ON' : 'OFF'}`;
        sProv.onchange = () => { iLocal.value = ''; syncModels(null); say(status()); };
        sModel.onchange = () => say(status());

        return renderView('Filter menu...', status, [row(sProf, bSaveProf), row(sProv, sModel), iLocal, row(bFail, bGetKey), taKeys], [
          btn('< KEMBALI', () => nav(st.appId ? 'app_form' : 'apps')),
          btn('TES KONEKSI', lock(async () => {
            say(`MENGUJI ${sProv.value.toUpperCase()}...`);
            try {
              const res = await askOodaAI('Balas read singkat: OODA L99 ONLINE', '', [], { provider: sProv.value, model: sModel.value, apiKey: taKeys.value, localUrl: iLocal.value, failover: foOn }, apps);
              say(`SUKSES (${res._failover || `${sProv.value.toUpperCase()}/${sModel.value}`}): AKTIF`);
            } catch (e) { say(`GAGAL: ${e.message || 'ERROR'}`); }
          })),
          btn('SIMPAN', lock(async () => {
            const gProvider = getProv(sProv.value).id, gModel = normModel(gProvider, sModel.value), gKey = sealSecret(parseKeys(taKeys.value).join('\n'));
            const ok = await idb('put', { ...core, id: 'core_api', gProvider, gModel, gKey, localUrl: iLocal.value.trim(), gFailover: foOn, aiProfiles: profiles });
            await refreshCfg();
            say(ok ? `DISIMPAN (VAULT TERENKRIPSI): ${gProvider.toUpperCase()} · ${gModel}` : 'GAGAL SIMPAN DB');
          }))
        ], {
          onAdd: () => { sProv.value = 'gemini'; iLocal.value = ''; syncModels('gemini-3.8-flash'); taKeys.value = ''; foOn = true; bFail.textContent = 'FAILOVER KEYLESS: ON'; say('RESET DEFAULT'); }
        });
      }

      // VIEW 2: CHAT AI (OODA L99 AUTONOMOUS AGENT)
      if (st.view === 'ai_chat') {
        const core = await refreshCfg();
        const pObj = getProv(core.gProvider), curModel = normModel(pObj.id, core.gModel);
        const keyCount = parseKeys(core.gKeyPlain).length, foOn = core.gFailover !== false;
        const iTarget = $('input', { placeholder: 'ID App (kosong=auto)', value: st.appId || '' });
        const taPrompt = $('textarea', { placeholder: 'Perintah /build, /crud, /audit, /sync atau bahasa alami (misal: buat app kasir, tambah 3 data produk, copy app kasir ke toko2)...' });
        const aiStatus = `${pObj.id.toUpperCase()} · ${curModel}${!pObj.key || !keyCount ? ' · KEYLESS' : ` · ${keyCount}KEY`}${foOn ? ' · FO:ON' : ''}`;

        return renderView('Filter riwayat AI / menu...', aiStatus, [
          row(iTarget), taPrompt,
          ...st.chat.map(c => $('div', { className: 'item', 'data-filter': `${c.role} ${c.text}` }, [$('strong', { text: `${c.role}: ${c.text}` })]))
        ], [
          btn('< KEMBALI', () => nav(st.appId ? 'app_form' : 'apps')),
          btn('AUDIT DATA', lock(async () => {
            const res = await agent.ask('/audit', { appId: iTarget.value.trim() || st.appId });
            st.chat.unshift({ role: 'AUDIT', text: res.summary });
            nav('ai_chat', { note: 'SELF-HEALING AUDIT SELESAI' });
          })),
          btn('KIRIM AI', lock(async () => {
            const prompt = taPrompt.value.trim();
            if (!prompt) return say('ISI PROMPT AI');
            if (pObj.key && !keyCount && !foOn) return say('ISI API KEY DI KONFIGURASI AI');
            const target = iTarget.value.trim() ? clean(iTarget.value) : '';
            say(`AGEN OTONOM (${pObj.id.toUpperCase()}) STREAMING...`);
            try {
              const res = await agent.ask(prompt, {
                appId: target,
                onStream: (_d, full) => say(`STREAMING: ${full.slice(-64).replace(/\s+/g, ' ')}`)
              });
              const out = await dispatchAction(res, target);
              st.chat.unshift({ role: 'AI', text: out.text });
              if (out.act === 'upsert' || out.act === 'copy') return nav('app_form', { appId: out.appId, isNew: false, note: out.text });
              nav('ai_chat', { appId: out.act === 'delete' && st.appId === out.appId ? null : st.appId, note: out.text });
            } catch (e) {
              const msg = e.message || 'GAGAL';
              st.chat.unshift({ role: 'ERR', text: msg });
              nav('ai_chat', { note: `AI ERROR: ${msg}` });
            }
          }))
        ], { onAdd: () => { taPrompt.value = ''; taPrompt.focus(); say('PROMPT BARU'); } });
      }

      // VIEW 3: EDITOR FILE
      if (st.view === 'file_form' && st.appId) {
        const aid = clean(st.appId), isNew = st.fileId === '__NEW__';
        const cur = isNew ? { id: pKey(aid, 'modul.js'), fileName: 'modul.js', type: 'js', code: '' } : (parts.find(r => r.id === st.fileId) || { id: st.fileId, fileName: parse(st.fileId).fileName, type: 'js', code: '' });
        const iF = $('input', { placeholder: 'Nama File', value: cur.fileName });
        const sT = $('select', { value: cur.type }, ['js', 'css', 'html', 'json'].map(t => $('option', { value: t, text: t.toUpperCase() })));
        const ta = $('textarea', { placeholder: 'Kode', text: cur.code });
        const ctx = `${aid.toUpperCase()} / ${cur.fileName}`;

        const btns = [
          btn('< KEMBALI', () => nav('app_form', { fileId: null })),
          btn('SIMPAN', lock(async () => {
            const fn = cleanFile(iF.value.trim() || `modul.${sT.value}`), next = pKey(aid, fn);
            if ((isNew || cur.id !== next) && await idb('get', next)) return say('FILE ADA');
            if (!isNew && cur.id !== next) await idb('del', cur.id);
            await idb('put', { id: next, type: sT.value, code: ta.value }); push();
            nav('app_form', { fileId: null, note: `SIMPAN: ${fn}` });
          }))
        ];
        if (!isNew) btns.push(
          btn('DUPLIKAT', lock(async () => {
            const raw = cleanFile(iF.value.trim() || cur.fileName || `modul.${sT.value}`), mk = k => raw.replace(/(\.[^.]+)$/, `${k}$1`) === raw ? `${raw}${k}` : raw.replace(/(\.[^.]+)$/, `${k}$1`);
            let fn = mk('_copy'), n = 2;
            while (await idb('get', pKey(aid, fn))) fn = mk(`_copy${n++}`);
            const cid = pKey(aid, fn);
            await idb('put', { id: cid, type: sT.value, code: ta.value }); push();
            nav('file_form', { fileId: cid, note: `DUPLIKAT: ${fn}` });
          })),
          delBtn(lock(async () => { await idb('del', cur.id); push(); nav('app_form', { fileId: null, note: 'DIHAPUS' }); }))
        );

        return renderView('Cari kode / menu...', () => noteText() || ctx, [row(iF, sT), ta], btns, {
          onSearch: q => {
            st.q = q; syncVis(ctx);
            if (!st.menu && !main.querySelector('.active-sec')?.hidden) {
              const idx = q ? ta.value.toLowerCase().indexOf(q.toLowerCase()) : -1;
              if (idx >= 0) { ta.setSelectionRange(idx, idx + q.length); say(`COCOK @${idx}`); } else say(q ? 'KOSONG' : ctx);
            }
          },
          onAdd: () => nav('file_form', { fileId: '__NEW__', note: 'FILE BARU' })
        });
      }

      // VIEW 4: KONFIGURASI APP
      if (st.view === 'app_form') {
        const curAid = st.appId || 'app_baru', cfg = st.isNew ? {} : (metas[curAid] || (await idb('get', aKey(curAid))) || {});
        let photoVal = cfg.photo || '';
        const iAid = $('input', { placeholder: 'ID App', value: curAid }), iD1 = $('input', { placeholder: 'URL D1 App', value: cfg.d1 || '' }), iGas = $('input', { placeholder: 'URL GAS App', value: cfg.gas || '' }), iTok = $('input', { type: 'password', placeholder: 'Token App', value: cfg.token || '' });
        const imgPrev = $('img', { className: 'app-preview', src: photoVal, hidden: !photoVal });
        const iPhoto = $('input', { type: 'file', accept: 'image/*', on: { change: async e => {
          const f = e.target.files?.[0]; if (!f) return;
          photoVal = await toPhoto(f); imgPrev.src = photoVal; imgPrev.hidden = !photoVal; say(`FOTO: ${f.name}`);
        } } });
        const files = st.isNew ? [] : parts.filter(p => p.appId === curAid);

        const syncApp = async () => {
          const next = clean(iAid.value);
          if ((st.isNew || next !== curAid) && apps.includes(next)) { say('ID APP ADA'); return null; }
          await saveMeta(next, { d1: iD1.value.trim(), gas: iGas.value.trim(), token: iTok.value.trim(), photo: photoVal });
          if (!st.isNew && next !== curAid) await idb('del', aKey(curAid));
          for (const f of files) { const nid = pKey(next, f.fileName); await idb('put', { id: nid, type: f.type, code: f.code }); if (f.id !== nid) await idb('del', f.id); }
          st.appId = next; st.isNew = false; return next;
        };

        const btns = [
          btn('< KEMBALI', () => nav('apps', { appId: null })),
          btn('SIMPAN', lock(async () => { const a = await syncApp(); if (a) { push(); nav('apps', { appId: null, note: `SIMPAN: ${a}` }); } })),
          btn('CHAT AI', lock(async () => { const a = await syncApp(); if (a) nav('ai_chat', { appId: a, note: `AI: ${a.toUpperCase()}` }); }))
        ];
        if (!st.isNew) btns.push(
          btn('DUPLIKAT', lock(async () => {
            const base = clean(iAid.value); let ca = `${base}_copy`, n = 2;
            while (apps.includes(ca)) ca = `${base}_copy${n++}`;
            await saveMeta(ca, { d1: iD1.value.trim(), gas: iGas.value.trim(), token: iTok.value.trim(), photo: photoVal });
            await writeFiles(ca, files);
            push(); nav('app_form', { appId: ca, note: `DUPLIKAT: ${ca}` });
          })),
          delBtn(lock(async () => { await purgeApp(curAid, files); push(); nav('apps', { appId: null, note: 'DIHAPUS' }); }))
        );
        btns.push(btn('JALANKAN APP', lock(async () => { const a = await syncApp(); if (a && !(await launch(a, e => renderDataset(e)))) say(`KOSONG [${a}]`); })));

        return renderView('Filter file / menu...', () => (!files.length ? 'KOSONG' : (noteText() === 'KOSONG' ? '' : undefined)), [
          row(iAid, iPhoto), imgPrev, row(iD1, iGas, iTok),
          ...files.map(r => $('div', { className: 'item', 'data-filter': `${r.fileName} ${r.type} ${r.code}`, on: { click: () => nav('file_form', { fileId: r.id }) } }, [$('strong', { text: r.fileName }), $('span', { className: 'tag', text: r.type.toUpperCase() })]))
        ], btns, {
          onAdd: lock(async () => { st.menu = false; if (await syncApp()) nav('file_form', { fileId: '__NEW__' }); })
        });
      }

      // VIEW 5: DAFTAR APLIKASI (HOME)
      renderView('Filter app / menu...', () => (!apps.length ? 'KOSONG' : (noteText() === 'KOSONG' ? '' : undefined)), apps.map(aid => {
        const idx = `${aid} ${parts.filter(p => p.appId === aid).map(p => `${p.fileName} ${p.type}`).join(' ')}`;
        const photo = metas[aid]?.photo || '';
        return $('div', { className: 'item', 'data-filter': idx, on: { click: () => nav('app_form', { appId: aid, isNew: false }) } }, [
          photo ? $('img', { className: 'app-thumb', src: photo }) : null,
          $('strong', { text: aid.toUpperCase() })
        ]);
      }), [], {
        showGrid: true,
        onGrid: () => { st.grid = !st.grid; main.classList.toggle('grid-mode', st.grid); say(st.grid ? 'GRID' : 'BARIS'); },
        onAdd: () => nav('app_form', { appId: null, isNew: true })
      });
    };

    document.body.replaceChildren(document.querySelector('header') || $('header'), say(initNote), main, footer);
    draw();
  };

  renderDataset('');
})();