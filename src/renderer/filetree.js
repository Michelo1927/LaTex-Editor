// Albero dei file del progetto: espansione, selezione, rinomina inline,
// spostamento con drag&drop interno e importazione di file esterni.

const ICONS = {
  tex: ['TeX', 'tex'], bib: ['bib', 'bib'], sty: ['sty', 'tex'], cls: ['cls', 'tex'], bst: ['bst', 'bib'],
  png: ['img', 'img'], jpg: ['img', 'img'], jpeg: ['img', 'img'], gif: ['img', 'img'], svg: ['svg', 'img'],
  eps: ['eps', 'img'], pdf: ['pdf', 'pdf'], txt: ['txt', 'other'], md: ['md', 'other'], csv: ['csv', 'other'],
};

function iconFor(name) {
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  return ICONS[ext] || ['•', 'other'];
}

export class FileTree {
  constructor(container, handlers) {
    this.el = container;
    this.h = handlers; // { onOpen, onContextMenu, onDropExternal, onMove, onRename }
    this.tree = [];
    this.expanded = new Set();
    this.selected = null;
    this.mainFile = null;
    this.dragPath = null;
    this.renaming = null; // rinomina in corso: { cancel() }

    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'F2' && this.selected && !e.target.classList.contains('tree-rename')) {
        e.preventDefault();
        this.startRename(this.selected);
      }
    });
    this.el.addEventListener('contextmenu', (e) => {
      if (e.target === this.el) {
        e.preventDefault();
        this.h.onContextMenu?.(null, e);
      }
    });
    // Drop sullo sfondo dell'albero = cartella radice.
    this.el.addEventListener('dragover', (e) => {
      e.preventDefault();
      this.el.classList.add('drop-target');
    });
    this.el.addEventListener('dragleave', (e) => {
      if (e.target === this.el) this.el.classList.remove('drop-target');
    });
    this.el.addEventListener('drop', (e) => {
      e.preventDefault();
      this.el.classList.remove('drop-target');
      this._handleDrop(e, '');
    });
  }

  setTree(tree) {
    this.tree = tree;
    this.render();
  }

  setSelected(path) {
    this.selected = path;
    if (path) {
      // Espandi le cartelle che contengono il file selezionato.
      const parts = path.split('/');
      for (let i = 1; i < parts.length; i++) this.expanded.add(parts.slice(0, i).join('/'));
    }
    this.render();
  }

  setMainFile(path) {
    this.mainFile = path;
    this.render();
  }

  expand(path) {
    this.expanded.add(path);
    this.render();
  }

  render() {
    if (this.renaming) return; // si ridisegna alla fine della rinomina, senza interromperla
    const frag = document.createDocumentFragment();
    const walk = (nodes, depth) => {
      for (const n of nodes) {
        frag.appendChild(this._row(n, depth));
        if (n.type === 'dir' && this.expanded.has(n.path)) walk(n.children, depth + 1);
      }
    };
    walk(this.tree, 0);
    this.el.replaceChildren(frag);
    if (!this.tree.length) {
      const empty = document.createElement('div');
      empty.className = 'log-empty';
      empty.textContent = 'Il progetto è vuoto.';
      this.el.appendChild(empty);
    }
  }

  _row(n, depth) {
    const row = document.createElement('div');
    row.className = 'tree-item' + (n.path === this.selected ? ' selected' : '');
    row.style.paddingLeft = 8 + depth * 14 + 'px';
    row.dataset.path = n.path;
    row.draggable = true;

    const twisty = document.createElement('span');
    twisty.className = 'twisty';
    twisty.textContent = n.type === 'dir' ? (this.expanded.has(n.path) ? '▼' : '▶') : '';
    const icon = document.createElement('span');
    if (n.type === 'dir') {
      icon.className = 'ficon dir';
      icon.textContent = this.expanded.has(n.path) ? '📂' : '📁';
    } else {
      const [label, cls] = iconFor(n.name);
      icon.className = 'ficon ' + cls;
      icon.textContent = label;
    }
    const name = document.createElement('span');
    name.className = 'fname';
    name.textContent = n.name;
    name.title = n.path;
    row.append(twisty, icon, name);
    if (n.path === this.mainFile) {
      const b = document.createElement('span');
      b.className = 'main-badge';
      b.textContent = 'principale';
      row.appendChild(b);
    }

    row.addEventListener('click', () => {
      if (n.type === 'dir') {
        if (this.expanded.has(n.path)) this.expanded.delete(n.path);
        else this.expanded.add(n.path);
        this.selected = n.path;
        this.render();
      } else {
        this.selected = n.path;
        this.h.onOpen?.(n.path, n);
      }
    });
    row.addEventListener('dblclick', (e) => {
      if (n.type === 'file') return;
      e.preventDefault();
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.selected = n.path;
      this.render();
      this.h.onContextMenu?.(n, e);
    });

    // drag & drop interno
    row.addEventListener('dragstart', (e) => {
      this.dragPath = n.path;
      e.dataTransfer.setData('text/x-tree-path', n.path);
      e.dataTransfer.effectAllowed = 'move';
    });
    row.addEventListener('dragend', () => { this.dragPath = null; });
    row.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
      row.classList.add('drop-over');
    });
    row.addEventListener('dragleave', () => row.classList.remove('drop-over'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      row.classList.remove('drop-over');
      this.el.classList.remove('drop-target');
      const targetDir = n.type === 'dir' ? n.path : n.path.split('/').slice(0, -1).join('/');
      this._handleDrop(e, targetDir);
    });
    return row;
  }

  _handleDrop(e, targetDir) {
    const internal = e.dataTransfer.getData('text/x-tree-path') || this.dragPath;
    if (internal) {
      const name = internal.split('/').pop();
      const dest = targetDir ? `${targetDir}/${name}` : name;
      if (dest !== internal && !targetDir.startsWith(internal + '/') && targetDir !== internal) {
        this.h.onMove?.(internal, dest);
      }
      this.dragPath = null;
      return;
    }
    const files = [...(e.dataTransfer.files || [])];
    if (files.length) this.h.onDropExternal?.(files, targetDir);
  }

  /** Rinomina inline: sostituisce il nome con un campo di testo. */
  startRename(path) {
    const row = this.el.querySelector(`.tree-item[data-path="${CSS.escape(path)}"]`);
    if (!row || this.renaming) return;
    const nameEl = row.querySelector('.fname');
    const oldName = nameEl.textContent;
    const input = document.createElement('input');
    input.className = 'tree-rename';
    input.value = oldName;
    nameEl.replaceWith(input);
    row.draggable = false;
    input.focus();
    const dot = oldName.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : oldName.length);
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      this.renaming = null;
      const val = input.value.trim();
      if (commit && val && val !== oldName && !/[\\/:*?"<>|]/.test(val)) {
        const dir = path.split('/').slice(0, -1).join('/');
        this.h.onRename?.(path, dir ? `${dir}/${val}` : val);
      } else {
        this.render();
      }
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    this.renaming = { cancel: () => finish(false) };
    input.addEventListener('click', (e) => e.stopPropagation());
  }

  cancelRename() {
    this.renaming?.cancel();
  }

  /** Cartella "corrente" per creare file: la cartella selezionata o quella del file selezionato. */
  currentDir() {
    if (!this.selected) return '';
    const isDir = (nodes) => {
      for (const n of nodes) {
        if (n.path === this.selected) return n.type === 'dir';
        if (n.type === 'dir') {
          const r = isDir(n.children);
          if (r !== undefined) return r;
        }
      }
      return undefined;
    };
    if (isDir(this.tree)) return this.selected;
    return this.selected.split('/').slice(0, -1).join('/');
  }
}
