'use strict';

(() => {
  const DEF = 'main', host = window.__SINGULARITY__;
  if (!host?.idb) return;

  const { idb, $, execJs, getAppApi, cloudPost, renderHeader, say } = host;
  let busy = false;

  const clean = v => String(v || DEF).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || DEF;
  const pKey = (a, f) => `${clean(a)}::${String(f || '').trim()}`;
  const aKey = a => `app_api::${clean(a)}`;
  const infer = f => (/\.css$/i.test(f) ? 'css' : /\.html?$/i.test(f) ? 'html' : /\.json$/i.test(f) ? 'json' : 'js');
  const parse = s => { const i = String(s || '').indexOf('::'); return i > 0 ? { appId: clean(s.slice(0, i)), fileName: s.slice(i + 2).trim() } : { appId: DEF, fileName: String(s || '').trim() }; };

  const toPhoto = f => new Promise(res => {
    if (!f) return res('');
    const rd = new FileReader();
    rd.onload = () => {
      const img = new Image();
      img.onload = () => {
        const sc = Math.min(1, 320 / Math.max(img.width || 1, img.height || 1));
        const c = $('canvas', { width: Math.round(img.width * sc), height: Math.round(img.height * sc) });
        c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL('image/webp', 0.8));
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
    const { d1Url, gasUrl, token } = getAppApi(), urls = [d1Url, gasUrl].filter(Boolean);
    if (!urls.length) return;
    const all = (await idb('all')) || [], boot = all.find(x => x?.id === 'boot.js');
    const apis = all.filter(x => String(x?.id || '').startsWith('app_api::')).map(({ id, d1 = '', gas = '', token: t = '', photo = '' }) => ({ id, d1, gas, token: t, photo }));
    const modules = [...(boot?.code?.trim() ? [{ id: 'boot.js', type: 'js', code: boot.code }] : []), ...apis, ...(await store()).parts.filter(m => m.code.trim()).map(({ id, type, code }) => ({ id, type, code }))];
    await Promise.all(urls.map(u => cloudPost(u, { a: 'push_kernel', appId: DEF, modules }, token)));
  };

  const launch = async (appId = DEF, onFail = null) => {
    const aid = clean(appId);
    host.activeAppId = aid; host.activeAppApi = (await idb('get', aKey(aid))) || null;
    const files = (await store()).parts.filter(m => m.appId === aid && m.code.trim());
    if (!files.some(p => p.type === 'js' || p.type === 'html')) return false;
    document.head.querySelectorAll('link[data-vfs]').forEach(n => { URL.revokeObjectURL(n.href); n.remove(); });
    const main = $('main'), foot = $('footer');
    main.innerHTML = ''; foot.innerHTML = ''; foot.hidden = false;
    const { header, noteEl } = renderHeader({
      placeholder: `Cari di ${aid.toUpperCase()}...`, note: '',
      onMenu: () => renderDataset(''),
      onGrid: () => say(main.classList.toggle('grid-mode') ? 'GRID' : 'BARIS'),
      onAdd: () => main.querySelector('input:not([type="file"]),textarea')?.focus()
    });
    document.body.replaceChildren(header, noteEl, main, foot);
    files.filter(p => p.type === 'css').forEach(c => document.head.append($('link', { rel: 'stylesheet', href: URL.createObjectURL(new Blob([c.code], { type: 'text/css' })), 'data-vfs': '1' })));
    const html = files.filter(p => p.type === 'html').map(p => p.code).join('\n');
    if (html) main.innerHTML = html;
    for (const js of files.filter(p => p.type === 'js')) {
      try { await execJs(js.code, `${encodeURIComponent(aid)}/${encodeURIComponent(js.fileName)}`); }
      catch { onFail?.(`GAGAL [${aid}/${js.fileName}]`); return false; }
    }
    return true;
  };

  const renderDataset = (initNote = '') => {
    document.head.querySelectorAll('link[data-vfs]').forEach(n => { URL.revokeObjectURL(n.href); n.remove(); });
    const st = { view: 'apps', appId: null, isNew: false, fileId: null, q: '', menu: false, grid: false };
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
      main.classList.toggle('grid-mode', st.grid);
      const d = main.querySelector('.menu-drawer'), sec = main.querySelector('.active-sec');
      let mVis = 0, sVis = 0;
      d?.querySelectorAll('button[data-filter]').forEach(b => { const ok = match(b.dataset.filter); b.hidden = !ok; if (ok) mVis++; });
      const menuOn = st.menu || Boolean(st.q.trim() && mVis);
      if (d) d.hidden = !menuOn;
      if (sec) {
        sec.hidden = menuOn;
        sec.querySelectorAll('.item[data-filter]').forEach(el => { const ok = match(el.dataset.filter); el.hidden = !ok; if (ok) sVis++; });
      }
      footer.hidden = menuOn || st.view === 'apps';
      if (!menuOn && sec?.querySelector('.item') && !sVis) say(fb);
      else if (menuOn && !mVis) say(fb);
      else if (document.getElementById('u-note')?.textContent === fb) say('');
    };

    const menuBox = () => $('div', { className: 'row menu-drawer', hidden: true }, [
      { l: 'DATASET APP', k: 'dataset app menu home daftar aplikasi', f: () => { st.menu = false; st.view = 'apps'; st.appId = st.fileId = null; st.q = ''; say(''); draw(); } },
      { l: 'BOOT / API', k: 'boot api token shell d1 gas kernel', f: () => { st.menu = false; host.openBootloader?.(); } }
    ].map(i => $('button', { text: i.l, 'data-filter': `${i.l} ${i.k}`, on: { click: i.f } })));

    const draw = async () => {
      const { apps, parts, metas } = await store();

      if (st.view === 'file_form' && st.appId) {
        const aid = clean(st.appId), isNew = st.fileId === '__NEW__';
        const cur = isNew ? { id: pKey(aid, 'modul.js'), fileName: 'modul.js', type: 'js', code: '' } : (parts.find(r => r.id === st.fileId) || { id: st.fileId, fileName: parse(st.fileId).fileName, type: 'js', code: '' });
        const iF = $('input', { placeholder: 'Nama File', value: cur.fileName });
        const sT = $('select', { value: cur.type }, ['js', 'css', 'html', 'json'].map(t => $('option', { value: t, text: t.toUpperCase() })));
        const ta = $('textarea', { placeholder: 'Kode', text: cur.code });
        const ctx = `${aid.toUpperCase()} / ${cur.fileName}`;

        renderHeader({
          query: st.q, placeholder: 'Cari kode / menu...', note: st.menu ? 'MENU' : (document.getElementById('u-note')?.textContent || ctx),
          onMenu: () => { st.menu = !st.menu; say(st.menu ? 'MENU' : ctx); syncVis(ctx); },
          onSearch: q => {
            st.q = q; syncVis(ctx);
            if (!st.menu && !main.querySelector('.active-sec')?.hidden) {
              const idx = q ? ta.value.toLowerCase().indexOf(q.toLowerCase()) : -1;
              if (idx >= 0) { ta.setSelectionRange(idx, idx + q.length); say(`COCOK @${idx}`); } else say(q ? 'KOSONG' : ctx);
            }
          },
          onGrid: toggleGrid,
          onAdd: () => { st.menu = false; st.fileId = '__NEW__'; st.q = ''; say('FILE BARU'); draw(); }
        });

        main.replaceChildren(menuBox(), $('div', { className: 'active-sec', style: 'display:contents' }, [$('div', { className: 'row' }, [iF, sT]), ta]));
        const btns = [
          btn('< KEMBALI', () => { st.view = 'app_form'; st.fileId = null; st.q = ''; say(''); draw(); }),
          btn('SIMPAN', lock(async () => {
            const fn = iF.value.trim() || `modul.${sT.value}`, next = pKey(aid, fn);
            if ((isNew || cur.id !== next) && await idb('get', next)) return say('FILE ADA');
            if (!isNew && cur.id !== next) await idb('del', cur.id);
            await idb('put', { id: next, type: sT.value, code: ta.value }); push();
            st.view = 'app_form'; st.fileId = null; st.q = ''; say(`SIMPAN: ${fn}`); draw();
          }))
        ];
        if (!isNew) btns.push(
          btn('DUPLIKAT', lock(async () => {
            const raw = iF.value.trim() || cur.fileName || `modul.${sT.value}`, mk = k => raw.replace(/(\.[^.]+)$/, `${k}$1`) === raw ? `${raw}${k}` : raw.replace(/(\.[^.]+)$/, `${k}$1`);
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
          query: st.q, placeholder: 'Filter file / menu...',
          note: st.menu ? 'MENU' : (!files.length ? 'KOSONG' : (document.getElementById('u-note')?.textContent === 'KOSONG' ? '' : undefined)),
          onMenu: () => { st.menu = !st.menu; say(st.menu ? 'MENU' : (!files.length ? 'KOSONG' : '')); syncVis('KOSONG'); },
          onSearch: q => { st.q = q; syncVis('KOSONG'); },
          onGrid: toggleGrid,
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
          btn('SIMPAN', lock(async () => { const a = await syncApp(); if (a) { push(); st.view = 'apps'; st.appId = null; st.q = ''; say(`SIMPAN: ${a}`); draw(); } }))
        ];
        if (!st.isNew) btns.push(
          btn('DUPLIKAT', lock(async () => {
            const base = clean(iAid.value); let ca = `${base}_copy`, n = 2;
            while (apps.includes(ca)) ca = `${base}_copy${n++}`;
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
        query: st.q, placeholder: 'Filter app / menu...',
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