'use strict';

(() => {
  const DEF = 'main', host = window.__SINGULARITY__;
  if (!host?.idb) return;

  const { idb, $, execJs, getAppApi, cloudPost, renderHeader, say } = host;
  let busy = false;

  const GEMINI_MODELS = [
    { id: 'gemini-flash-latest', label: 'Gemini Flash Latest (Default)' },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
    { id: 'gemini-pro-latest', label: 'Gemini Pro Latest' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
    { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' }
  ];

  const clean = v => String(v || DEF).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || DEF;
  const cleanFile = f => String(f || 'app.js').trim().replace(/[^a-zA-Z0-9._-]/g, '_') || 'app.js';
  const pKey = (a, f) => `${clean(a)}::${cleanFile(f)}`;
  const aKey = a => `app_api::${clean(a)}`;
  const infer = f => (/\.css$/i.test(f) ? 'css' : /\.html?$/i.test(f) ? 'html' : /\.json$/i.test(f) ? 'json' : 'js');
  const parse = s => { const i = String(s || '').indexOf('::'); return i > 0 ? { appId: clean(s.slice(0, i)), fileName: s.slice(i + 2).trim() } : { appId: DEF, fileName: String(s || '').trim() }; };
  const parseKeys = raw => [...new Set(String(raw || '').split(/[\s,;]+/).map(s => s.trim()).filter(Boolean))];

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

  const store = async () => {
    const apps = new Set(), parts = [], metas = {};
    for (const m of (await idb('all')) || []) {
      const id = String(m?.id || '');
      if (id.startsWith('app_api::')) { const a = clean(id.slice(9)); apps.add(a); metas[a] = m; continue; }
      if (!id || id === 'core_api' || id === 'boot.js') continue;
      const p = parse(id);
      if (p.fileName) { parts.push({ id: pKey(p.appId, p.fileName), appId: p.appId, fileName: p.fileName, type: m.type || infer(p.fileName), code: m.code || '' }); apps.add(p.appId); }
    }
    return { apps: [...apps].sort(), parts: parts.sort((a, b) => a.fileName.localeCompare(b.fileName)), metas };
  };

  const push = async () => {
    try {
      const { d1Url, gasUrl, token } = getAppApi(), urls = [d1Url, gasUrl].filter(Boolean);
      if (!urls.length) return;
      const all = (await idb('all')) || [], boot = all.find(x => x?.id === 'boot.js');
      const apis = all.filter(x => String(x?.id || '').startsWith('app_api::')).map(({ id, d1 = '', gas = '', token: t = '', photo = '' }) => ({ id, d1, gas, token: t, photo }));
      const modules = [...(boot?.code?.trim() ? [{ id: 'boot.js', type: 'js', code: boot.code }] : []), ...apis, ...(await store()).parts.filter(m => m.code.trim()).map(({ id, type, code }) => ({ id, type, code }))];
      await Promise.all(urls.map(u => cloudPost(u, { a: 'push_kernel', appId: DEF, modules }, token)));
    } catch {}
  };

  // Mesin Failover Lokal saat Cloud AI tidak dapat dijangkau / offline
  const localFailover = (prompt, targetAid = '', existing = [], allApps = [], reason = '') => {
    const low = prompt.toLowerCase();
    const note = reason ? ` [LOCAL FAILOVER: ${reason}]` : ' [LOCAL FAILOVER]';

    if (/\b(hapus|delete|buang|remove)\b/.test(low)) {
      const found = targetAid || allApps.find(a => low.includes(a));
      if (found) return { action: 'delete', appId: found, summary: `Hapus ${found}${note}`, _failover: 'LOCAL' };
    }

    if (/\b(copy|duplikat|clone|salin)\b/.test(low)) {
      const m = low.match(/(?:copy|duplikat|clone|salin)\s+(?:app\s+)?([a-z0-9_-]+)(?:\s+(?:ke|to|jadi)\s+([a-z0-9_-]+))?/);
      const src = targetAid || clean(m?.[1] || allApps.find(a => low.includes(a)) || '');
      if (src) {
        const dst = clean(m?.[2] || `${src}_copy`);
        return { action: 'copy', sourceAppId: src, appId: dst, summary: `Duplikat ${src} -> ${dst}${note}`, _failover: 'LOCAL' };
      }
    }

    if (/\b(daftar|list|lihat|baca|info|status)\b/.test(low) && !/\b(buat|create|bikin|ubah|edit|tambah)\b/.test(low)) {
      const info = existing.length
        ? `File di ${targetAid}: ${existing.map(f => f.fileName).join(', ')}`
        : `Aplikasi tersimpan: ${allApps.join(', ') || 'kosong'}`;
      return { action: 'read', summary: `${info}${note}`, _failover: 'LOCAL' };
    }

    const mName = low.match(/(?:buat|create|bikin|app)\s+([a-z0-9_-]+)/);
    const aid = targetAid || clean(mName?.[1] || 'app_lokal');
    const title = aid.toUpperCase();
    const code = `'use strict';
(() => {
  const { idb, $, say, header } = window.__SINGULARITY__;
  const PREFIX = 'data::${aid}::';
  const main = document.querySelector('main'), foot = document.querySelector('footer');
  let q = '';
  const inp = $('input', { placeholder: 'Catatan / Item ${title}...' });
  const list = $('div', { style: 'display:contents' });

  const render = async () => {
    const rows = ((await idb('all')) || []).filter(x => String(x?.id || '').startsWith(PREFIX));
    const vis = rows.filter(r => !q || String(r.val || '').toLowerCase().includes(q));
    list.replaceChildren(...vis.map(r => $('div', { className: 'item' }, [
      $('span', { text: r.val }),
      $('button', { text: 'HAPUS', style: 'flex:0 0 72px', on: { click: async () => { await idb('del', r.id); say('DIHAPUS'); render(); } } })
    ])));
    say(vis.length ? '' : 'KOSONG');
  };

  header({
    placeholder: 'Cari di ${title}...',
    onSearch: v => { q = v.trim().toLowerCase(); render(); },
    onAdd: () => inp.focus()
  });

  main.replaceChildren($('div', { className: 'row' }, [inp]), list);
  foot.replaceChildren(
    $('button', { text: 'SIMPAN', on: { click: async () => {
      const val = inp.value.trim();
      if (!val) return say('ISI DATA');
      await idb('put', { id: PREFIX + Date.now(), val });
      inp.value = ''; say('TERSIMPAN'); render();
    } } })
  );
  render();
})();`;
    return {
      action: 'upsert',
      appId: aid,
      summary: `Template offline ${title} dibuat${note}`,
      files: [{ fileName: 'app.js', type: 'js', code }],
      _failover: 'LOCAL'
    };
  };

  const askGemini = async (prompt, targetAid = '', existing = [], cfg = {}, allApps = []) => {
    const keys = parseKeys(cfg.apiKey);
    const failoverOn = cfg.failover !== false;
    const primary = String(cfg.model || '').trim() || 'gemini-flash-latest';

    if (!keys.length) {
      if (failoverOn) return localFailover(prompt, targetAid, existing, allApps, 'TANPA API KEY');
      throw new Error('ISI GEMINI API KEY');
    }

    const sys = `Arsitek & Operator CRUD+COPY SINGULARITY / TRANSCENDENT CORE.
Aplikasi tersedia: [${allApps.join(', ') || 'kosong'}].
Tentukan action JSON:
- "upsert": buat/ubah aplikasi & file (isi appId & files).
- "copy": duplikat aplikasi sourceAppId ke appId baru (opsional sertakan files jika ada modifikasi).
- "delete": hapus aplikasi appId beserta seluruh filenya.
- "read": baca/jelaskan daftar app atau kode file di summary tanpa mengubah DB.
Aturan UI app: tanpa border selain button/input, berjalan di dalam <main> & <footer> (JANGAN timpa <header> & #u-note kecuali memanggil window.__SINGULARITY__.header({...})). Gunakan window.__SINGULARITY__ ({idb,$,say,header,getAppApi}) untuk penyimpanan data (id prefix "data::") dan pesan universal say().`;
    const ctx = existing.length ? `\nFile saat ini di ${targetAid}:\n${existing.map(f => `--- ${f.fileName} ---\n${f.code}`).join('\n')}` : '';
    const body = {
      systemInstruction: { parts: [{ text: sys }] },
      contents: [{ role: 'user', parts: [{ text: `${prompt}${ctx}` }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            action: { type: 'STRING', enum: ['upsert', 'copy', 'delete', 'read'] },
            sourceAppId: { type: 'STRING' },
            appId: { type: 'STRING' },
            summary: { type: 'STRING' },
            files: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: { fileName: { type: 'STRING' }, type: { type: 'STRING' }, code: { type: 'STRING' } },
                required: ['fileName', 'type', 'code']
              }
            }
          },
          required: ['action', 'summary']
        }
      }
    };

    const models = failoverOn
      ? [...new Set([primary, ...GEMINI_MODELS.map(m => m.id)])]
      : [primary];
    const activeKeys = failoverOn ? keys : [keys[0]];
    let lastErr = 'GEMINI GAGAL';

    for (let kIdx = 0; kIdx < activeKeys.length; kIdx++) {
      const apiKey = activeKeys[kIdx];
      for (let mIdx = 0; mIdx < models.length; mIdx++) {
        const model = models[mIdx];
        const isFailoverStep = kIdx > 0 || mIdx > 0;
        if (isFailoverStep) say(`FAILOVER -> KEY#${kIdx + 1} · ${model}`);
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

        for (let attempt = 0; attempt < 2; attempt++) {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 25000);
          try {
            const r = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
              signal: ctrl.signal
            });
            clearTimeout(timer);
            const j = await r.json().catch(() => ({}));
            if (r.ok) {
              const raw = j?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
              const cleanJson = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
              const parsed = JSON.parse(cleanJson);
              if (isFailoverStep) {
                parsed._failover = `KEY#${kIdx + 1}/${model}`;
                parsed.summary = `${parsed.summary || 'SELESAI'} [FAILOVER: KEY#${kIdx + 1} · ${model}]`;
              }
              return parsed;
            }
            const msg = j?.error?.message || `HTTP ${r.status}`;
            lastErr = msg;
            if (/api key|permission|quota|billing|exceeded/i.test(msg) || r.status === 403 || r.status === 429) break;
            if (r.status === 404 || r.status === 400) break;
            if (r.status >= 500) await new Promise(ok => setTimeout(ok, 800 * (2 ** attempt)));
            else break;
          } catch (e) {
            clearTimeout(timer);
            lastErr = e.name === 'AbortError' ? 'TIMEOUT' : (e.message || lastErr);
            if (e.name === 'SyntaxError') {
              lastErr = 'JSON AI TIDAK VALID';
              break;
            }
            if (attempt === 0) await new Promise(ok => setTimeout(ok, 600));
          }
        }
        if (/api key|permission|403/i.test(lastErr)) break;
      }
    }

    if (failoverOn) return localFailover(prompt, targetAid, existing, allApps, lastErr);
    throw new Error(lastErr);
  };

  const launch = async (appId = DEF, onFail = null) => {
    const aid = clean(appId);
    host.activeAppId = aid; host.activeAppApi = (await idb('get', aKey(aid))) || null;
    const files = (await store()).parts.filter(m => m.appId === aid && m.code.trim());
    if (!files.some(p => p.type === 'js' || p.type === 'html')) return false;
    document.head.querySelectorAll('link[data-vfs]').forEach(n => { URL.revokeObjectURL(n.href); n.remove(); });
    const main = $('main'), foot = $('footer');
    main.innerHTML = ''; foot.innerHTML = ''; foot.hidden = false;
    const cfgHeader = (opts = {}) => renderHeader({
      placeholder: `Cari di ${aid.toUpperCase()}...`, showGrid: false,
      onAdd: () => main.querySelector('input:not([type="file"]),textarea')?.focus(),
      ...opts,
      onMenu: () => (opts.onMenu ? opts.onMenu() : renderDataset(''))
    });
    host.header = cfgHeader;
    const { header, noteEl } = cfgHeader({ note: '' });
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

  const renderDataset = (initNote = '') => {
    host.header = renderHeader;
    document.head.querySelectorAll('link[data-vfs]').forEach(n => { URL.revokeObjectURL(n.href); n.remove(); });
    const st = { view: 'apps', appId: null, isNew: false, fileId: null, q: '', menu: false, grid: false, chat: [] };
    const main = $('main'), footer = $('footer');
    const lock = fn => async () => { if (!busy) { busy = true; try { await fn(); } finally { busy = false; } } };
    const match = (...v) => !st.q.trim() || v.join(' ').toLowerCase().includes(st.q.trim().toLowerCase());
    const btn = (text, fn) => $('button', { text, on: { click: fn } });
    const toggleGrid = () => { st.grid = !st.grid; main.classList.toggle('grid-mode', st.grid); say(st.grid ? 'GRID' : 'BARIS'); };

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
      if (sec) {
        sec.hidden = menuOn;
        sec.querySelectorAll('.item[data-filter]').forEach(el => { const ok = match(el.dataset.filter); el.hidden = !ok; if (ok) sVis++; });
      }
      footer.hidden = menuOn || isApps;
      if (!menuOn && sec?.querySelector('.item') && !sVis) say(fb);
      else if (menuOn && !mVis) say(fb);
      else if (document.getElementById('u-note')?.textContent === fb) say('');
    };

    const menuBox = () => $('div', { className: 'row menu-drawer', hidden: true }, [
      { l: 'DATASET APP', k: 'dataset app menu home daftar aplikasi', f: () => { st.menu = false; st.view = 'apps'; st.appId = st.fileId = null; st.q = ''; say(''); draw(); } },
      { l: 'CHAT AI', k: 'chat ai gemini buat aplikasi otomatis', f: () => { st.menu = false; st.view = 'ai_chat'; st.q = ''; say('CHAT AI GEMINI'); draw(); } },
      { l: 'KONFIGURASI GEMINI', k: 'konfigurasi gemini api key model ai failover', f: () => { st.menu = false; st.view = 'gemini_cfg'; st.q = ''; say('KONFIGURASI GEMINI'); draw(); } },
      { l: 'BOOT / API', k: 'boot api token shell d1 gas kernel', f: () => { st.menu = false; host.openBootloader?.(); } }
    ].map(i => $('button', { text: i.l, 'data-filter': `${i.l} ${i.k}`, on: { click: i.f } })));

    const draw = async () => {
      const { apps, parts, metas } = await store();

      if (st.view === 'gemini_cfg') {
        const core = (await idb('get', 'core_api')) || {};
        const curModel = core.gModel || 'gemini-flash-latest';
        let failoverOn = core.gFailover !== false;
        const taKeys = $('textarea', { placeholder: 'Gemini API Key (bisa multi-key dipisah baris baru / koma untuk Failover)', text: core.gKey || '' });
        const modelOpts = GEMINI_MODELS.some(m => m.id === curModel)
          ? GEMINI_MODELS
          : [{ id: curModel, label: curModel }, ...GEMINI_MODELS];
        const sModel = $('select', { value: curModel }, modelOpts.map(m => $('option', { value: m.id, text: m.label, selected: m.id === curModel })));
        const statusTxt = () => {
          const n = parseKeys(taKeys.value).length;
          return `${n ? `${n} KEY` : '0 KEY'} · ${sModel.value} · FO:${failoverOn ? 'ON' : 'OFF'}`;
        };
        const bFail = btn(`FAILOVER: ${failoverOn ? 'ON' : 'OFF'}`, () => {
          failoverOn = !failoverOn;
          bFail.textContent = `FAILOVER: ${failoverOn ? 'ON' : 'OFF'}`;
          say(statusTxt());
        });

        renderHeader({
          query: st.q, placeholder: 'Filter menu...', showGrid: false,
          note: st.menu ? 'MENU' : statusTxt(),
          onMenu: () => { st.menu = !st.menu; say(st.menu ? 'MENU' : statusTxt()); syncVis('KOSONG'); },
          onSearch: q => { st.q = q; syncVis('KOSONG'); },
          onAdd: () => { taKeys.value = ''; sModel.value = 'gemini-flash-latest'; failoverOn = true; bFail.textContent = 'FAILOVER: ON'; taKeys.focus(); say('RESET KE DEFAULT'); }
        });

        main.replaceChildren(
          menuBox(),
          $('div', { className: 'active-sec', style: 'display:contents' }, [
            $('div', { className: 'row' }, [sModel, bFail]),
            taKeys
          ])
        );

        footer.replaceChildren(
          btn('< KEMBALI', () => { st.view = st.appId ? 'app_form' : 'apps'; st.q = ''; say(''); draw(); }),
          btn('SIMPAN', lock(async () => {
            const gKey = parseKeys(taKeys.value).join('\n');
            const gModel = sModel.value || 'gemini-flash-latest';
            const ok = await idb('put', { ...core, id: 'core_api', gKey, gModel, gFailover: failoverOn });
            say(ok ? `DISIMPAN (${parseKeys(gKey).length} KEY · FO:${failoverOn ? 'ON' : 'OFF'})` : 'GAGAL SIMPAN DB');
          }))
        );
        return syncVis('KOSONG');
      }

      if (st.view === 'ai_chat') {
        const core = (await idb('get', 'core_api')) || {};
        const rawKey = (core.gKey || '').trim();
        const keyCount = parseKeys(rawKey).length;
        const curModel = (core.gModel || 'gemini-flash-latest').trim();
        const failoverOn = core.gFailover !== false;
        const iTarget = $('input', { placeholder: 'ID App (kosong=auto)', value: st.appId || '' });
        const taPrompt = $('textarea', { placeholder: 'Perintah CRUD / Copy app (misal: buat app kasir, copy app kasir ke toko2, hapus app lama)...' });
        const aiStatus = keyCount
          ? `${keyCount} KEY · ${curModel}${failoverOn ? ' · FO:ON' : ''}`
          : (failoverOn ? 'FAILOVER LOKAL AKTIF (0 KEY)' : 'BELUM KONFIGURASI GEMINI');

        renderHeader({
          query: st.q, placeholder: 'Filter riwayat AI / menu...', showGrid: false,
          note: st.menu ? 'MENU' : aiStatus,
          onMenu: () => { st.menu = !st.menu; say(st.menu ? 'MENU' : aiStatus); syncVis('KOSONG'); },
          onSearch: q => { st.q = q; syncVis('KOSONG'); },
          onAdd: () => { taPrompt.value = ''; taPrompt.focus(); say('PROMPT BARU'); }
        });

        main.replaceChildren(
          menuBox(),
          $('div', { className: 'active-sec', style: 'display:contents' }, [
            $('div', { className: 'row' }, [iTarget]),
            taPrompt,
            ...st.chat.map(c => $('div', { className: 'item', 'data-filter': `${c.role} ${c.text}` }, [
              $('strong', { text: `${c.role}: ${c.text}` })
            ]))
          ])
        );

        footer.replaceChildren(
          btn('< KEMBALI', () => { st.view = st.appId ? 'app_form' : 'apps'; st.q = ''; say(''); draw(); }),
          btn('KIRIM AI', lock(async () => {
            const prompt = taPrompt.value.trim();
            if (!prompt) return say('ISI PROMPT AI');
            if (!keyCount && !failoverOn) return say('BUKA MENU > KONFIGURASI GEMINI');
            const target = iTarget.value.trim() ? clean(iTarget.value) : '';
            const existing = target ? parts.filter(p => p.appId === target) : [];
            say(keyCount ? `GEMINI (${curModel}) MEMPROSES...` : 'FAILOVER LOKAL MEMPROSES...');
            try {
              const res = await askGemini(prompt, target, existing, { apiKey: rawKey, model: curModel, failover: failoverOn }, apps);
              const act = res.action || 'upsert';
              const aid = target || clean(res.appId || 'app_ai');
              const foTag = res._failover ? ` [FO:${res._failover}]` : '';

              if (act === 'read') {
                st.chat.unshift({ role: 'AI', text: res.summary || `APPS: ${apps.join(', ') || 'KOSONG'}` });
                say(`AI: INFO DITERIMA${foTag}`);
                return draw();
              }

              if (act === 'delete') {
                const delId = clean(res.appId || target);
                if (!delId || !apps.includes(delId)) return say(`APP TIDAK ADA: ${delId}`);
                await idb('del', aKey(delId));
                for (const f of parts.filter(p => p.appId === delId)) await idb('del', f.id);
                push();
                st.chat.unshift({ role: 'AI', text: `HAPUS ${delId.toUpperCase()} — ${res.summary || 'DIHAPUS'}` });
                if (st.appId === delId) st.appId = null;
                say(`APP DIHAPUS: ${delId.toUpperCase()}${foTag}`);
                return draw();
              }

              if (act === 'copy') {
                const srcId = clean(res.sourceAppId || target);
                const srcFiles = parts.filter(p => p.appId === srcId);
                if (!srcFiles.length && !(await idb('get', aKey(srcId)))) return say(`SUMBER KOSONG: ${srcId}`);
                let dstId = clean(res.appId || `${srcId}_copy`), n = 2;
                while (apps.includes(dstId)) dstId = `${clean(res.appId || `${srcId}_copy`)}${n++}`;
                const srcMeta = metas[srcId] || (await idb('get', aKey(srcId))) || {};
                await idb('put', { id: aKey(dstId), d1: srcMeta.d1 || '', gas: srcMeta.gas || '', token: srcMeta.token || '', photo: srcMeta.photo || '' });
                for (const f of srcFiles) await idb('put', { id: pKey(dstId, f.fileName), type: f.type, code: f.code });
                for (const f of (res.files || [])) {
                  const fn = cleanFile(f.fileName);
                  if (fn) await idb('put', { id: pKey(dstId, fn), type: infer(fn), code: String(f.code || '') });
                }
                push();
                st.chat.unshift({ role: 'AI', text: `COPY ${srcId.toUpperCase()} -> ${dstId.toUpperCase()} — ${res.summary || 'SELESAI'}` });
                st.view = 'app_form'; st.appId = dstId; st.isNew = false; st.q = '';
                say(`APP DICOPY: ${dstId.toUpperCase()}${foTag}`);
                return draw();
              }

              const validFiles = Array.isArray(res.files) ? res.files.filter(f => String(f?.code || '').trim()) : [];
              if (!validFiles.length) return say('HASIL AI KOSONG');
              if (!(await idb('get', aKey(aid)))) await idb('put', { id: aKey(aid), d1: '', gas: '', token: '', photo: '' });
              for (const f of validFiles) {
                const fn = cleanFile(f.fileName);
                await idb('put', { id: pKey(aid, fn), type: infer(fn), code: String(f.code) });
              }
              push();
              st.chat.unshift({ role: 'AI', text: `${aid.toUpperCase()} (${validFiles.length} file) — ${res.summary || 'SELESAI'}` });
              st.view = 'app_form'; st.appId = aid; st.isNew = false; st.q = '';
              say(`APP DISIMPAN: ${aid.toUpperCase()}${foTag}`);
              draw();
            } catch (e) { say(`AI ERROR: ${e.message || 'GAGAL'}`); }
          }))
        );
        return syncVis('KOSONG');
      }

      if (st.view === 'file_form' && st.appId) {
        const aid = clean(st.appId), isNew = st.fileId === '__NEW__';
        const cur = isNew ? { id: pKey(aid, 'modul.js'), fileName: 'modul.js', type: 'js', code: '' } : (parts.find(r => r.id === st.fileId) || { id: st.fileId, fileName: parse(st.fileId).fileName, type: 'js', code: '' });
        const iF = $('input', { placeholder: 'Nama File', value: cur.fileName });
        const sT = $('select', { value: cur.type }, ['js', 'css', 'html', 'json'].map(t => $('option', { value: t, text: t.toUpperCase() })));
        const ta = $('textarea', { placeholder: 'Kode', text: cur.code });
        const ctx = `${aid.toUpperCase()} / ${cur.fileName}`;

        renderHeader({
          query: st.q, placeholder: 'Cari kode / menu...', showGrid: false, note: st.menu ? 'MENU' : (document.getElementById('u-note')?.textContent || ctx),
          onMenu: () => { st.menu = !st.menu; say(st.menu ? 'MENU' : ctx); syncVis(ctx); },
          onSearch: q => {
            st.q = q; syncVis(ctx);
            if (!st.menu && !main.querySelector('.active-sec')?.hidden) {
              const idx = q ? ta.value.toLowerCase().indexOf(q.toLowerCase()) : -1;
              if (idx >= 0) { ta.setSelectionRange(idx, idx + q.length); say(`COCOK @${idx}`); } else say(q ? 'KOSONG' : ctx);
            }
          },
          onAdd: () => { st.menu = false; st.fileId = '__NEW__'; st.q = ''; say('FILE BARU'); draw(); }
        });

        main.replaceChildren(menuBox(), $('div', { className: 'active-sec', style: 'display:contents' }, [$('div', { className: 'row' }, [iF, sT]), ta]));
        const btns = [
          btn('< KEMBALI', () => { st.view = 'app_form'; st.fileId = null; st.q = ''; say(''); draw(); }),
          btn('SIMPAN', lock(async () => {
            const fn = cleanFile(iF.value.trim() || `modul.${sT.value}`), next = pKey(aid, fn);
            if ((isNew || cur.id !== next) && await idb('get', next)) return say('FILE ADA');
            if (!isNew && cur.id !== next) await idb('del', cur.id);
            await idb('put', { id: next, type: sT.value, code: ta.value }); push();
            st.view = 'app_form'; st.fileId = null; st.q = ''; say(`SIMPAN: ${fn}`); draw();
          }))
        ];
        if (!isNew) btns.push(
          btn('DUPLIKAT', lock(async () => {
            const raw = cleanFile(iF.value.trim() || cur.fileName || `modul.${sT.value}`), mk = k => raw.replace(/(\.[^.]+)$/, `${k}$1`) === raw ? `${raw}${k}` : raw.replace(/(\.[^.]+)$/, `${k}$1`);
            let fn = mk('_copy'), n = 2;
            while (await idb('get', pKey(aid, fn))) fn = mk(`_copy${n++}`);
            const cid = pKey(aid, fn);
            await idb('put', { id: cid, type: sT.value, code: ta.value }); push(); st.fileId = cid; say(`DUPLIKAT: ${fn}`); draw();
          })),
          delBtn(lock(async () => { await idb('del', cur.id); push(); st.view = 'app_form'; st.fileId = null; st.q = ''; say('DIHAPUS'); draw(); }))
        );
        footer.replaceChildren(...btns);
        return syncVis(ctx);
      }

      if (st.view === 'app_form') {
        const curAid = st.appId || 'app_baru', cfg = st.isNew ? {} : (metas[curAid] || (await idb('get', aKey(curAid))) || {});
        let photoVal = cfg.photo || '';
        const iAid = $('input', { placeholder: 'ID App', value: curAid }), iD1 = $('input', { placeholder: 'URL D1 App', value: cfg.d1 || '' }), iGas = $('input', { placeholder: 'URL GAS App', value: cfg.gas || '' }), iTok = $('input', { type: 'password', placeholder: 'Token App', value: cfg.token || '' });
        const imgPrev = $('img', { className: 'app-preview', src: photoVal, hidden: !photoVal });
        const iPhoto = $('input', { type: 'file', accept: 'image/*', on: { change: async e => {
          const f = e.target.files?.[0];
          if (!f) return;
          photoVal = await toPhoto(f);
          imgPrev.src = photoVal; imgPrev.hidden = !photoVal;
          say(`FOTO: ${f.name}`);
        } } });
        const files = st.isNew ? [] : parts.filter(p => p.appId === curAid);

        const syncApp = async () => {
          const next = clean(iAid.value);
          if ((st.isNew || next !== curAid) && apps.includes(next)) { say('ID APP ADA'); return null; }
          await idb('put', { id: aKey(next), d1: iD1.value.trim(), gas: iGas.value.trim(), token: iTok.value.trim(), photo: photoVal });
          if (!st.isNew && next !== curAid) await idb('del', aKey(curAid));
          for (const f of files) { const nid = pKey(next, f.fileName); await idb('put', { id: nid, type: f.type, code: f.code }); if (f.id !== nid) await idb('del', f.id); }
          st.appId = next; st.isNew = false; return next;
        };

        renderHeader({
          query: st.q, placeholder: 'Filter file / menu...', showGrid: false,
          note: st.menu ? 'MENU' : (!files.length ? 'KOSONG' : (document.getElementById('u-note')?.textContent === 'KOSONG' ? '' : undefined)),
          onMenu: () => { st.menu = !st.menu; say(st.menu ? 'MENU' : (!files.length ? 'KOSONG' : '')); syncVis('KOSONG'); },
          onSearch: q => { st.q = q; syncVis('KOSONG'); },
          onAdd: lock(async () => { st.menu = false; if (await syncApp()) { st.view = 'file_form'; st.fileId = '__NEW__'; st.q = ''; say(''); draw(); } })
        });

        main.replaceChildren(
          menuBox(),
          $('div', { className: 'active-sec', style: 'display:contents' }, [
            $('div', { className: 'row' }, [iAid, iPhoto]), imgPrev, $('div', { className: 'row' }, [iD1, iGas, iTok]),
            ...files.map(r => $('div', { className: 'item', 'data-filter': `${r.fileName} ${r.type} ${r.code}`, on: { click: () => { st.view = 'file_form'; st.fileId = r.id; st.q = ''; say(''); draw(); } } }, [$('strong', { text: r.fileName }), $('span', { className: 'tag', text: r.type.toUpperCase() })]))
          ])
        );

        const btns = [
          btn('< KEMBALI', () => { st.view = 'apps'; st.appId = null; st.q = ''; say(''); draw(); }),
          btn('SIMPAN', lock(async () => { const a = await syncApp(); if (a) { push(); st.view = 'apps'; st.appId = null; st.q = ''; say(`SIMPAN: ${a}`); draw(); } })),
          btn('CHAT AI', lock(async () => { const a = await syncApp(); if (a) { st.view = 'ai_chat'; st.appId = a; st.q = ''; say(`AI: ${a.toUpperCase()}`); draw(); } }))
        ];
        if (!st.isNew) btns.push(
          btn('DUPLIKAT', lock(async () => {
            const base = clean(iAid.value); let ca = `${base}_copy`, n = 2;
            while (apps.includes(ca)) { ca = `${base}_copy${n++}`; }
            await idb('put', { id: aKey(ca), d1: iD1.value.trim(), gas: iGas.value.trim(), token: iTok.value.trim(), photo: photoVal });
            for (const f of files) await idb('put', { id: pKey(ca, f.fileName), type: f.type, code: f.code });
            push(); st.appId = ca; say(`DUPLIKAT: ${ca}`); draw();
          })),
          delBtn(lock(async () => { await idb('del', aKey(curAid)); for (const f of files) await idb('del', f.id); push(); st.view = 'apps'; st.appId = null; st.q = ''; say('DIHAPUS'); draw(); }))
        );
        btns.push(btn('JALANKAN APP', lock(async () => { const a = await syncApp(); if (a && !(await launch(a, e => renderDataset(e)))) say(`KOSONG [${a}]`); })));
        footer.replaceChildren(...btns);
        return syncVis('KOSONG');
      }

      footer.replaceChildren();
      renderHeader({
        query: st.q, placeholder: 'Filter app / menu...', showGrid: true,
        note: st.menu ? 'MENU' : (!apps.length ? 'KOSONG' : (document.getElementById('u-note')?.textContent === 'KOSONG' ? '' : undefined)),
        onMenu: () => { st.menu = !st.menu; say(st.menu ? 'MENU' : (!apps.length ? 'KOSONG' : '')); syncVis('KOSONG'); },
        onSearch: q => { st.q = q; syncVis('KOSONG'); },
        onGrid: toggleGrid,
        onAdd: () => { st.menu = false; st.view = 'app_form'; st.appId = null; st.isNew = true; st.q = ''; say(''); draw(); }
      });

      main.replaceChildren(
        menuBox(),
        $('div', { className: 'active-sec', style: 'display:contents' }, apps.map(aid => {
          const idx = `${aid} ${parts.filter(p => p.appId === aid).map(p => `${p.fileName} ${p.type}`).join(' ')}`;
          const photo = metas[aid]?.photo || '';
          return $('div', { className: 'item', 'data-filter': idx, on: { click: () => { st.view = 'app_form'; st.appId = aid; st.isNew = false; st.q = ''; say(''); draw(); } } }, [
            photo ? $('img', { className: 'app-thumb', src: photo }) : null,
            $('strong', { text: aid.toUpperCase() })
          ]);
        }))
      );
      syncVis('KOSONG');
    };

    document.body.replaceChildren(document.querySelector('header') || $('header'), say(initNote), main, footer);
    draw();
  };

  renderDataset('');
})();