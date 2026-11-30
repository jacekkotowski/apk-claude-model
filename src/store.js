(function (root, factory) {
  const m = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.SGStore = m;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const KEY = 'skillgraph:v1';
  const MAX_TEXT = 1024 * 1024;
  const NO_STRIP_ROOTS = { skills: 1, agents: 1, '.claude': 1, '.claude-plugin': 1 };

  function core() {
    if (typeof SGCore !== 'undefined') return SGCore;
    if (root && root.SGCore) return root.SGCore;
    return require('./core.js');
  }
  function zip() {
    if (typeof SGZip !== 'undefined') return SGZip;
    if (root && root.SGZip) return root.SGZip;
    return require('./zip.js');
  }

  function load() {
    try {
      const s = root.localStorage.getItem(KEY);
      if (!s) return null;
      const p = JSON.parse(s);
      return p && typeof p === 'object' ? p : null;
    } catch (e) { return null; }
  }

  function save(project) {
    try {
      root.localStorage.setItem(KEY, JSON.stringify(project));
      try { root.localStorage.setItem(KEY + ':savedAt', new Date().toISOString()); } catch (e) { /* ignore */ }
      return true;
    } catch (e) { return false; }
  }
  function savedAt() {
    try { return Date.parse(root.localStorage.getItem(KEY + ':savedAt')) || 0; } catch (e) { return 0; }
  }
  function setSavedAt(iso) { try { root.localStorage.setItem(KEY + ':savedAt', iso); } catch (e) { /* ignore */ } }

  function cloudMod() { return (root && root.SGCloud) || null; }
  // true when a download of this file name is possible (host downloads reject .R/.py/.sql etc.)
  function canDownload(filename) {
    const C = cloudMod(), ns = C && C.downloadsSync && C.downloadsSync();
    return !ns || /\.canvas$/i.test(filename) || C.allowedExt(filename);
  }
  // Resolves {status, filename, via}. Host namespace first; <a download> only when there is no namespace.
  // Rejects with the host's {code, message} (declined, rate_limited, host_unavailable, ...).
  async function downloadBlob(blob, filename) {
    const C = cloudMod(), ns = C && C.downloads ? await C.downloads() : null;
    if (ns) {
      const fn = /\.canvas$/i.test(filename) ? filename + '.json' : filename;
      if (!C.allowedExt(fn)) throw { code: 'ext_not_allowed', message: 'This file type cannot be downloaded here; use Copy instead' };
      const r = await ns.save({ filename: fn, data: blob });
      return { status: (r && r.status) || 'saved', filename: fn, via: 'host' };
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
    return { status: 'saved', filename: filename, via: 'anchor' };
  }

  function downloadText(text, filename, mime) {
    return downloadBlob(new Blob([text], { type: mime || 'text/plain;charset=utf-8' }), filename);
  }

  async function exportPluginZip(project) {
    const files = core().compileProject(project);
    const prefix = project.project.pluginName + '/';
    const out = {};
    for (const p of Object.keys(files)) out[prefix + p] = files[p];
    return zip().writeZip(out);
  }

  async function exportSkillZip(project, nodeId) {
    const copy = JSON.parse(JSON.stringify(project));
    const node = copy.nodes.find(function (n) { return n.id === nodeId; });
    if (!node) throw new Error('Node not found');
    node.target = 'portable';
    const files = core().compileProject(copy);
    const src = 'skills/' + node.name + '/';
    const out = {};
    for (const p of Object.keys(files)) {
      if (p.startsWith(src)) out[node.name + '/' + p.slice(src.length)] = files[p];
    }
    if (!out[node.name + '/SKILL.md']) throw new Error('Node is not a skill: ' + node.name);
    return zip().writeZip(out);
  }

  function isAllowedDot(path) {
    return path === '.mcp.json' || path === '.claude-plugin/plugin.json';
  }

  function normalizeZipPaths(entries, warnings) {
    // entries: { path: Uint8Array }
    let paths = Object.keys(entries).map(function (raw) {
      return { raw: raw, path: raw.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '') };
    }).filter(function (e) {
      return e.path && e.path.split('/').indexOf('__MACOSX') < 0;
    });
    // common root folder
    if (paths.length) {
      const first = paths[0].path.split('/');
      const root0 = first[0];
      const common = first.length > 1 && !NO_STRIP_ROOTS[root0] && paths.every(function (e) {
        const s = e.path.split('/');
        return s.length > 1 && s[0] === root0;
      });
      if (common) {
        const stripped = paths.map(function (e) { return e.path.slice(root0.length + 1); });
        // keep the folder if stripping would leave a bare root SKILL.md (single skill folder)
        if (stripped.indexOf('SKILL.md') < 0) {
          paths.forEach(function (e, i) { e.path = stripped[i]; });
        }
      }
    }
    const out = {};
    for (const e of paths) {
      let p = e.path;
      if (p.startsWith('.claude/')) p = p.slice(8);
      if (!isAllowedDot(p) && p.split('/').some(function (s) { return s.charAt(0) === '.'; })) continue;
      const bytes = entries[e.raw];
      if (bytes.length > MAX_TEXT || bytes.indexOf(0) >= 0) {
        warnings.push('Skipped binary or large file: ' + p);
        continue;
      }
      let text = new TextDecoder('utf-8').decode(bytes);
      if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
      out[p] = text;
    }
    return out;
  }

  async function importFileList(fileList) {
    const C = core();
    const warnings = [];
    const files = {};
    let projectFromJson = null;
    const list = Array.prototype.slice.call(fileList || []);
    for (const f of list) {
      const lower = (f.name || '').toLowerCase();
      if (lower.endsWith('.zip')) {
        const entries = await zip().readZip(await f.arrayBuffer());
        Object.assign(files, normalizeZipPaths(entries, warnings));
      } else if (lower.endsWith('.json')) {
        const text = await f.text();
        let obj;
        try { obj = JSON.parse(text); } catch (e) { throw new Error('Invalid JSON in ' + f.name + ': ' + e.message); }
        if (f.name === '.mcp.json' || f.name === 'plugin.json') {
          files[f.name] = text;
        } else {
          if (!obj || obj.format !== 'skillgraph/1') throw new Error(f.name + ' is not a skillgraph/1 project (format mismatch)');
          projectFromJson = obj;
        }
      } else {
        const bytes = new Uint8Array(await f.arrayBuffer());
        if (bytes.length > MAX_TEXT || bytes.indexOf(0) >= 0) {
          warnings.push('Skipped binary or large file: ' + f.name);
          continue;
        }
        files[f.name] = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
      }
    }
    if (projectFromJson && !Object.keys(files).length) return { project: projectFromJson, warnings: warnings };
    if (projectFromJson) files['skillgraph.json'] = JSON.stringify(projectFromJson);
    const res = C.importFiles(files);
    return { project: res.project, warnings: warnings.concat(res.warnings || []) };
  }

  return {
    load: load, save: save, savedAt: savedAt, setSavedAt: setSavedAt, canDownload: canDownload, downloadBlob: downloadBlob, downloadText: downloadText,
    exportPluginZip: exportPluginZip, exportSkillZip: exportSkillZip, importFileList: importFileList
  };
});
