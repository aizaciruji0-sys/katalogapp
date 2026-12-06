'use strict';

(() => {
  const DEFAULT_APP = 'main', host = window.__SINGULARITY__;
  if (!host?.idb) return;

  const { idb, $, execJs, pickFile, getAppApi, cloudPost } = host;
  let busy = false;

  const isCore = id => !id || id === 'core_api' || id === 'boot.js';
  const cleanAppId = v => String(v || DEFAULT_APP).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || DEFAULT_APP;
  const partKey = (appId, fn) => `${cleanAppId(appId)}::${String(fn || '').trim()}`;
  const parsePart = raw => {
    const s = String(raw || ''), i = s.indexOf('::');
    return i > 0 ? { appId: cleanAppId(s.slice(0, i)), fileName: s.slice(i + 2).trim() } : { appId: DEFAULT_APP, fileName: s.trim() };
  };
  const inferType = fn => (/\.css$/i.test(fn) ? 'css' : /\.html?$/i.test(fn) ? 'html' : /\.json$/i.test(fn) ? 'json' : 'js');

  const postCloud = async (url, payload, token) => {
    if (cloudPost) return cloudPost(url, payload, token);
    const isGas = /script\.google(usercontent)?\.com/i.test(url);
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: isGas ? { 'Content-Type': 'text/plain;charset=utf-8' } : { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(token ? { ...payload, token } : payload),
        redirect: 'follow'
      });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  };

  const getStoreData = async () => {
    const appSet = new Set(), parts = [];
    for (const m of (await idb('all')) || []) {
      if (isCore(m?.id)) continue;
      const p = parsePart(m.id);
      if (!p.fileName) continue;
      parts.push({ id: partKey(p.appId, p.fileName), appId: p.appId, fileName: p.fileName, type: m.type || inferType(p.fileName), code: m.code || '' });
      appSet.add(p.appId);
    }
    return { apps: [...appSet].sort(), parts: parts.sort((a, b) => a.fileName.localeCompare(b.fileName)) };
  };

  const upsertModules = async (list, overrideAid = null) => {
    let cnt = 0;
    for (const m of (Array.isArray(list) ? list : (list?.id ? [list] : []))) {
      if (!m?.id || m.id === 'core_api' || typeof m.code !== 'string') continue;
      if (m.id === 'boot.js') {
        if (!overrideAid && m.code.trim()) { await idb('put', { id: 'boot.js', code: m.code }); cnt++; }
        continue;
      }
      const p = parsePart(m.id);
      if (!p.fileName) continue;
      await idb('put', { id: partKey(overrideAid || m.appId || p.appId, p.fileName), type: m.type || inferType(p.fileName), code: m.code });
      cnt++;
    }
    return cnt;
  };

  const pushAllClouds = async () => {
    const { d1Url, gasUrl, token } = getAppApi(), urls = [d1Url, gasUrl].filter(Boolean);
    if (!urls.length) return -1;
    const bootRec = await idb('get', 'boot.js');
    const modules = (await getStoreData()).parts.filter(m => m.code.trim()).map(({ id, type, code }) => ({ id, type, code }));
    if (bootRec?.code?.trim()) modules.unshift({ id: 'boot.js', type: 'js', code: bootRec.code });
    const res = await Promise.all(urls.map(async u => Boolean((await postCloud(u, { a: 'push_kernel', appId: DEFAULT_APP, modules }, token))?.ok)));
    return res.filter(Boolean).length;
  };

  const launch = async (appId = DEFAULT_APP, onFail = null) => {
    const aid = cleanAppId(appId);
    host.activeAppId = aid;
    const files = (await getStoreData()).parts.filter(m => m.appId === aid && m.code.trim());
    if (!files.some(p => p.type === 'js' || p.type === 'html')) return false;
    document.head.querySelectorAll('link[data-vfs]').forEach(n => { URL.revokeObjectURL(n.href); n.remove(); });
    const mainEl = $('main');
    document.body.replaceChildren($('header'), mainEl, $('footer'));
    for (const css of files.filter(p => p.type === 'css')) {
      document.head.append($('link', { rel: 'stylesheet', href: URL.createObjectURL(new Blob([css.code], { type: 'text/css' })), 'data-vfs': '1' }));
    }
    const htmlCode = files.filter(p => p.type === 'html').map(p => p.code).join('\n');
    if (htmlCode) mainEl.innerHTML = htmlCode;
    for (const js of files.filter(p => p.type === 'js')) {
      try {
        await execJs(js.code, `${encodeURIComponent(aid)}/${encodeURIComponent(js.fileName)}`);
      } catch {
        onFail?.(`GAGAL [${aid}/${js.fileName}]`);
        return false;
      }
    }
    return true;
  };

  const renderDataset = (initNote = '') => {
    document.head.querySelectorAll('link[data-vfs]').forEach(n => { URL.revokeObjectURL(n.href); n.remove(); });
    const st = { view: 'apps', appId: null, isNewApp: false, fileId: null };
    const note = $('div', { className: 'bar', hidden: !initNote, text: initNote });
    const say = t => { note.textContent = t || ''; note.hidden = !t; };
    const main = $('main'), footer = $('footer');
    const lock = fn => async () => { if (!busy) { busy = true; try { await fn(); } finally { busy = false; } } };

    const cloudSync = dir => lock(async () => {
      const { d1Url, gasUrl, token } = getAppApi(), urls = [d1Url, gasUrl].filter(Boolean);
      if (!urls.length) return say('ATUR URL D1/GAS');
      if (dir === 'pull') {
        for (const u of urls) {
          const j = await postCloud(u, { a: 'pull_kernel', appId: DEFAULT_APP }, token);
          if (Array.isArray(j?.modules) && j.modules.length) {
            await upsertModules(j.modules);
            st.view = 'apps'; st.fileId = null; say('TARIK OK'); return draw();
          }
        }
        return say('GAGAL TARIK');
      }
      const okCount = await pushAllClouds();
      say(okCount > 0 ? `UNGGAH OK (${okCount}/${urls.length})` : 'GAGAL UNGGAH');
    });

    const importJson = (overrideAid = null) => pickFile('.json', async (_, txt) => {
      try {
        const j = JSON.parse(txt);
        await upsertModules(j.modules || j, overrideAid);
        pushAllClouds();
        say('IMPOR OK');
        draw();
      } catch { say('JSON INVALID'); }
    });

    const draw = async () => {
      const { apps, parts } = await getStoreData();

      if (st.view === 'file_form' && st.appId) {
        const aid = cleanAppId(st.appId), isNewFile = st.fileId === '__NEW__';
        const cur = isNewFile
          ? { id: partKey(aid, 'modul.js'), fileName: 'modul.js', type: 'js', code: '' }
          : (parts.find(r => r.id === st.fileId) || { id: st.fileId, fileName: parsePart(st.fileId).fileName, type: 'js', code: '' });

        const iF = $('input', { placeholder: 'Nama File', value: cur.fileName });
        const sT = $('select', { value: cur.type }, ['js', 'css', 'html', 'json'].map(t => $('option', { value: t, text: t.toUpperCase() })));
        const ta = $('textarea', { placeholder: 'Kode', text: cur.code });

        main.replaceChildren(note, $('div', { className: 'bar', text: `${aid.toUpperCase()} / ${cur.fileName}` }), $('div', { className: 'row' }, [iF, sT]), ta);

        const btns = [
          $('button', { text: '< KEMBALI', on: { click: () => { st.view = 'app_form'; st.fileId = null; say(''); draw(); } } }),
          $('button', { text: 'SIMPAN', on: { click: lock(async () => {
            const fn = iF.value.trim() || `modul.${sT.value}`, nextId = partKey(aid, fn);
            if ((isNewFile || cur.id !== nextId) && await idb('get', nextId)) return say('FILE ADA');
            if (!isNewFile && cur.id !== nextId) await idb('del', cur.id);
            await idb('put', { id: nextId, type: sT.value, code: ta.value });
            pushAllClouds();
            st.view = 'app_form'; st.fileId = null; say(`SIMPAN: ${fn}`); draw();
          }) } }),
          $('button', { text: 'IMPOR', on: { click: () => pickFile('.js,.css,.html,.htm,.json,.md', (f, txt) => {
            const cleanName = f.name.replace(/\.md$/i, '');
            if (isNewFile) { iF.value = cleanName; sT.value = inferType(cleanName); }
            ta.value = txt;
            say(f.name);
          }) } })
        ];
        if (!isNewFile) {
          btns.push(
            $('button', { text: 'DUPLIKAT', on: { click: lock(async () => {
              const rawFn = iF.value.trim() || cur.fileName || `modul.${sT.value}`;
              let copyFn = rawFn.replace(/(\.[^.]+)$/, '_copy$1');
              if (copyFn === rawFn) copyFn = `${rawFn}_copy`;
              let copyId = partKey(aid, copyFn), idx = 2;
              while (await idb('get', copyId)) {
                copyFn = rawFn.replace(/(\.[^.]+)$/, `_copy${idx}$1`);
                if (copyFn === rawFn) copyFn = `${rawFn}_copy${idx}`;
                copyId = partKey(aid, copyFn);
                idx++;
              }
              await idb('put', { id: copyId, type: sT.value, code: ta.value });
              pushAllClouds();
              st.fileId = copyId;
              say(`DUPLIKAT: ${copyFn}`);
              draw();
            }) } }),
            $('button', { text: 'HAPUS', on: { click: lock(async () => { await idb('del', cur.id); pushAllClouds(); st.view = 'app_form'; st.fileId = null; say('DIHAPUS'); draw(); }) } })
          );
        }
        return footer.replaceChildren(...btns);
      }

      if (st.view === 'app_form') {
        const curAid = st.appId || 'app_baru';
        const iAid = $('input', { placeholder: 'ID App', value: curAid });
        const appFiles = st.isNewApp ? [] : parts.filter(p => p.appId === curAid);

        const syncApp = async () => {
          const nextAid = cleanAppId(iAid.value);
          if ((st.isNewApp || nextAid !== curAid) && apps.includes(nextAid)) { say('ID APP ADA'); return null; }
          for (const f of appFiles) {
            const nextId = partKey(nextAid, f.fileName);
            await idb('put', { id: nextId, type: f.type, code: f.code });
            if (f.id !== nextId) await idb('del', f.id);
          }
          st.appId = nextAid; st.isNewApp = false;
          return nextAid;
        };

        main.replaceChildren(
          note,
          $('div', { className: 'row' }, [iAid]),
          ...(appFiles.length ? appFiles.map(r => $('div', { className: 'item', tabIndex: 0, on: { click: () => { st.view = 'file_form'; st.fileId = r.id; say(''); draw(); } } }, [
            $('strong', { text: r.fileName }),
            $('span', { className: 'tag', text: r.type.toUpperCase() })
          ])) : [$('div', { className: 'bar', text: 'KOSONG' })])
        );

        const appBtns = [
          $('button', { text: '+ FILE', on: { click: lock(async () => { if (await syncApp()) { st.view = 'file_form'; st.fileId = '__NEW__'; say(''); draw(); } }) } }),
          $('button', { text: '< KEMBALI', on: { click: () => { st.view = 'apps'; st.appId = null; say(''); draw(); } } }),
          $('button', { text: 'SIMPAN', on: { click: lock(async () => { const aid = await syncApp(); if (aid) { pushAllClouds(); st.view = 'apps'; st.appId = null; say(`SIMPAN: ${aid}`); draw(); } }) } })
        ];
        if (!st.isNewApp) {
          appBtns.push(
            $('button', { text: 'DUPLIKAT', on: { click: lock(async () => {
              if (!appFiles.length) return say('APP KOSONG');
              const baseAid = cleanAppId(iAid.value);
              let copyAid = `${baseAid}_copy`, idx = 2;
              while (apps.includes(copyAid)) { copyAid = `${baseAid}_copy${idx}`; idx++; }
              for (const f of appFiles) {
                await idb('put', { id: partKey(copyAid, f.fileName), type: f.type, code: f.code });
              }
              pushAllClouds();
              st.appId = copyAid;
              say(`DUPLIKAT: ${copyAid}`);
              draw();
            }) } }),
            $('button', { text: 'HAPUS', on: { click: lock(async () => { for (const f of appFiles) await idb('del', f.id); pushAllClouds(); st.view = 'apps'; st.appId = null; say('DIHAPUS'); draw(); }) } })
          );
        }
        appBtns.push(
          $('button', { text: 'IMPOR', on: { click: lock(async () => { const aid = await syncApp(); if (aid) importJson(aid); }) } }),
          $('button', { text: 'JALANKAN APP', on: { click: lock(async () => { const aid = await syncApp(); if (aid && !(await launch(aid, e => renderDataset(e)))) say(`KOSONG [${aid}]`); }) } })
        );
        return footer.replaceChildren(...appBtns);
      }

      main.replaceChildren(
        note,
        ...(apps.length ? apps.map(aid => $('div', { className: 'item', tabIndex: 0, on: { click: () => { st.view = 'app_form'; st.appId = aid; st.isNewApp = false; say(''); draw(); } } }, [
          $('strong', { text: aid.toUpperCase() })
        ])) : [$('div', { className: 'bar', text: 'KOSONG' })])
      );

      footer.replaceChildren(
        $('button', { text: '+ APP', on: { click: () => { st.view = 'app_form'; st.appId = null; st.isNewApp = true; say(''); draw(); } } }),
        $('button', { text: 'TARIK', on: { click: cloudSync('pull') } }),
        $('button', { text: 'UNGGAH', on: { click: cloudSync('push') } }),
        $('button', { text: 'IMPOR', on: { click: () => importJson() } }),
        $('button', { text: 'EKSPOR', on: { click: lock(async () => {
          const payload = (await getStoreData()).parts.map(({ id, type, code }) => ({ id, type, code }));
          const u = URL.createObjectURL(new Blob([JSON.stringify({ core: 'singularity_dataset', modules: payload }, null, 2)], { type: 'application/json' }));
          const a = $('a', { href: u, download: 'dataset_singularity.json' });
          document.body.append(a); a.click();
          setTimeout(() => { a.remove(); URL.revokeObjectURL(u); }, 300);
          say('EKSPOR');
        }) } })
      );
    };

    document.body.replaceChildren(
      $('header', {}, [$('button', { text: 'BOOT', on: { click: () => host.openBootloader?.() } })]),
      main, footer
    );
    draw();
  };

  (async () => {
    if (host.forceUi || location.hash === '#core' || !(await launch(DEFAULT_APP, e => renderDataset(e)))) {
      renderDataset('');
    }
  })();
})();