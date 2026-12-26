// Testo riscritto su disco (sostituzioni, ripristini, Zotero) mentre qualcuno continuava a scrivere nell'editor.
import { ChangeSet } from '@codemirror/state';
import { changesBetween } from './diff.js';

/**
 * Modifiche da fare nell'editor per portarci quelle del disco (da base a theirs), senza toccare quello che
 * intanto è stato scritto. written: ChangeSet delle modifiche fatte nell'editor a partire da base.
 */
export function rebase(written, base, theirs) {
  return ChangeSet.of(changesBetween(base, theirs), base.length).map(written);
}
