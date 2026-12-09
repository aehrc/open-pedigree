import TemplateSelector from 'pedigree/view/templateSelector';

/**
 * The template chooser offered when a load brings nothing to draw - one rule for every path that
 * offers it (SaveLoadEngine's loads, the transport backend's, the editor's own deferred first load),
 * since choosing a template replaces whatever is on the canvas.
 */

// Whether the editor's canvas has no pedigree yet (its own rule, when it has one).
export function canvasIsEmpty(): boolean {
  const editor = (window as any).editor;
  if (!editor) {
    return true;
  }
  if (typeof editor._graphIsEmpty === 'function') {
    return editor._graphIsEmpty();
  }
  const graph = editor.getGraph && editor.getGraph();
  return !graph || graph.getMaxNodeId() < 0;
}

// Whether a startup template chooser is showing. (Not the Templates button's: that one closes
// with Esc, which would leave an empty canvas and no chooser.)
export function startupChooserShowing(): boolean {
  return Array.from(document.querySelectorAll('.pedigree-template-chooser-startup')).some((box) => {
    const overlay = box.closest('.msdialog-modal-container') as HTMLElement | null;
    return !!overlay && overlay.style.display !== 'none';
  });
}

/**
 * Offers the startup template chooser for the editor whose save/load engine is `engine` - not if
 * there is no editor or it has been replaced, nor on top of a startup chooser already showing, nor over a pedigree on
 * the canvas. `evenOverAPedigree` drops the last: after a load that failed to draw, the canvas
 * holds only what the failure left (a failed load clears to a lone placeholder person).
 */
export function offerStartupTemplates(engine: any, evenOverAPedigree = false): void {
  const editor = (window as any).editor;
  if (!editor || (typeof editor.getSaveLoadEngine === 'function' && editor.getSaveLoadEngine() !== engine)) {
    return;
  }
  if (!evenOverAPedigree && !canvasIsEmpty()) {
    return;
  }
  if (startupChooserShowing()) {
    return;
  }
  new TemplateSelector(true);
}
