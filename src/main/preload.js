// Ponte sicuro tra renderer e processo principale.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (ch, ...args) => ipcRenderer.invoke(ch, ...args);
const on = (ch) => (cb) => {
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(ch, listener);
  return () => ipcRenderer.removeListener(ch, listener);
};

contextBridge.exposeInMainWorld('api', {
  project: {
    openDialog: () => invoke('project:openDialog'),
    open: (dir) => invoke('project:open', dir),
    createFromTemplate: (id) => invoke('project:createFromTemplate', id),
    templates: () => invoke('project:templates'),
    recent: () => invoke('project:recent'),
    current: () => invoke('project:current'),
    close: () => invoke('project:close'),
    setMainFile: (rel) => invoke('project:setMainFile', rel),
    setLastFile: (rel) => invoke('project:setLastFile', rel),
    setOpenTabs: (list) => invoke('project:setOpenTabs', list),
  },
  fs: {
    tree: () => invoke('fs:tree'),
    // dir: cartella del progetto a cui appartiene il file (se manca, quello aperto)
    open: (rel, dir) => invoke('fs:open', rel, dir),
    read: (rel, dir) => invoke('fs:read', rel, dir),
    readBinary: (rel) => invoke('fs:readBinary', rel),
    write: (rel, text, dir) => invoke('fs:write', rel, text, dir),
    createFile: (rel, text) => invoke('fs:createFile', rel, text),
    createFolder: (rel) => invoke('fs:createFolder', rel),
    saveImage: (relDir, name, ext, data) => invoke('fs:saveImage', relDir, name, ext, data),
    rename: (rel, newRel) => invoke('fs:rename', rel, newRel),
    remove: (rel) => invoke('fs:remove', rel),
    importDialog: (targetDir) => invoke('fs:importDialog', targetDir),
    importPaths: (paths, targetDir) => invoke('fs:importPaths', paths, targetDir),
    indexSources: () => invoke('fs:indexSources'),
    linkSources: (dir) => invoke('fs:linkSources', dir),
    applyEdits: (edits, dir) => invoke('fs:applyEdits', edits, dir),
    pathForFile: (file) => webUtils.getPathForFile(file),
    onChanged: on('fs:changed'),
  },
  compile: {
    run: (opts) => invoke('compile:run', opts),
    cancel: () => invoke('compile:cancel'),
    onOutput: on('compile:output'),
    onPartial: on('compile:partial'),
  },
  tectonic: {
    status: () => invoke('tectonic:status'),
    download: () => invoke('tectonic:download'),
    chooseExe: () => invoke('tectonic:chooseExe'),
    onProgress: on('tectonic:progress'),
  },
  synctex: {
    forward: (q) => invoke('synctex:forward', q),
    inverse: (q) => invoke('synctex:inverse', q),
  },
  pdf: { export: (extract) => invoke('pdf:export', extract) },
  archive: {
    exportZip: () => invoke('archive:export'),
    importZip: () => invoke('archive:import'),
  },
  projects: {
    reveal: (dir) => invoke('projects:reveal', dir),
    forget: (dir) => invoke('projects:forget', dir),
    rename: (dir, name) => invoke('projects:rename', dir, name),
    duplicate: (dir) => invoke('projects:duplicate', dir),
    trash: (dir) => invoke('projects:trash', dir),
  },
  search: {
    run: (opts) => invoke('search:run', opts),
    replace: (opts) => invoke('search:replace', opts),
  },
  history: {
    list: () => invoke('history:list'),
    read: (id, rel) => invoke('history:read', id, rel),
    label: (id, label) => invoke('history:label', id, label),
    snapshot: (label) => invoke('history:snapshot', label),
    protect: (rels) => invoke('history:protect', rels),
    restoreFile: (id, rel) => invoke('history:restoreFile', id, rel),
    restoreAll: (id) => invoke('history:restoreAll', id),
    onChanged: on('history:changed'),
  },
  zotero: {
    status: () => invoke('zotero:status'),
    pick: () => invoke('zotero:pick'),
    library: () => invoke('zotero:library'),
    merge: (bib, dir) => invoke('zotero:merge', bib, dir),
  },
  doi: { fetch: (doi, existingKeys) => invoke('doi:fetch', doi, existingKeys) },
  settings: {
    get: () => invoke('settings:get'),
    set: (partial) => invoke('settings:set', partial),
  },
  window: {
    toggleFullScreen: () => invoke('window:toggleFullScreen'),
    onFullScreen: on('window:fullscreen'),
  },
  showInFolder: (file) => invoke('shell:showInFolder', file),
  openExternal: (url) => invoke('shell:openExternal', url),
  app: {
    version: () => invoke('app:version'),
    checkUpdates: () => invoke('app:checkUpdates'),
  },
  onMenu: on('menu'),
});
