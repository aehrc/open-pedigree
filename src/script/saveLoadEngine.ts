import { offerStartupTemplates } from 'pedigree/view/startupTemplates';
import { ImportProblems, notesMessage } from 'pedigree/model/importProblems';

function unescapeRestData(data: any): any {
  var tempNode = document.createElement('div');
  tempNode.innerHTML = data.replace(/&amp;/, '&');
  return (tempNode as any).innerText || (tempNode as any).text || tempNode.textContent;
}

function getSelectorFromXML(responseXML: any, selectorName: any, attributeName: any, attributeValue: any): any {
  if (responseXML.querySelector) {
    return responseXML.querySelector(selectorName + '[' + attributeName + '=\'' + attributeValue + '\']');
  } else {
    var query = '//' + selectorName + '[@' + attributeName + '=\'' + attributeValue + '\']';
    try {
      return responseXML.selectSingleNode(query);
    } catch (e) {
      alert('your browser is unsupported');
      (window as any).stop && (window as any).stop();
      throw 'Unsupported browser';
    }
  }
}

function getSubSelectorTextFromXML(responseXML: any, selectorName: any, attributeName: any, attributeValue: any, subselectorName: any): any {
  var selector = getSelectorFromXML(responseXML, selectorName, attributeName, attributeValue);

  var value = selector.innerText || selector.text || selector.textContent;

  if (!value) {
    value = '';
  }

  return value;
}

function escapeRegExp(string: any): any {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function encodeHTMLEntities(string: any): any {
  let el = document.createElement('div');
  el.textContent = string;
  return el.innerHTML;
}

function uriAsRegex(uri: any): any {
  return escapeRegExp(
    encodeHTMLEntities(uri)
  );
}

function canvasToSvg(element: any): any {
  var bbox = element.firstElementChild.getBBox();

  return element.innerHTML
    .replace(/xmlns:xlink=".*?"/, '')
    .replace(/width=".*?"/, '')
    .replace(/height=".*?"/, '')
    .replace(/viewBox=".*?"/, 'viewBox="' + bbox.x + ' ' + bbox.y + ' ' + bbox.width + ' ' + bbox.height + '" width="' + bbox.width + '" height="' + bbox.height + '" xmlns:xlink="http://www.w3.org/1999/xlink"')
    .replaceAll(new RegExp(uriAsRegex(window.location.href), 'g'), '');
}

export default class SaveLoadEngine {
  _saveFunction: any;
  _loadFunction: any;
  _customBackend: any;
  _customSave: boolean;
  _warnedNoSaveTarget = false;
  _saveInProgress: any;
  // While the canvas is cleared after a pedigree that couldn't be drawn (autosave mustn't save it).
  _clearingAfterFailedLoad = false;
  // What a stored pedigree that couldn't be drawn left on the canvas (serialized): the lone
  // placeholder a failed draw clears to, or the empty canvas of a failed import - and what changes
  // that aren't the user's own work made of it (keepHoldThrough: a Clear, a host linking the
  // placeholder). While the canvas still holds one of these, an automatic save would store it over
  // the pedigree that couldn't be read - but may well be recoverable (#169, #175). Null when no
  // load has failed, or once the user has changed the canvas.
  _failedLoadCanvases: Set<string> | null = null;
  // While keepHoldThrough runs a change: the saves it sets off are held too.
  _keepingHold = false;

  _defaultSaveFunction(args: any): void {
    var me = this;
    args.setSaveInProgress(true);
    fetch(args.patientDataUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ 'property#data': args.jsonData, 'property#image': args.svgData })
    })
      .catch(err => console.log('[SAVE] Error: ' + err))
      .finally(() => {
        args.setSaveInProgress(false);
        me._saveInProgress = false;
      });
  }

  _defaultLoadFunction(args: any): void {
    var didLoadData = false;
    // (data that came but couldn't be drawn: the canvas may hold what the failure left, such as
    // the lone placeholder a failed draw clears to)
    var drawFailed = false;

    document.dispatchEvent(new CustomEvent('pedigree:load:start'));
    fetch(args.patientDataUrl, { method: 'GET' })
      .then(response => response.text())
      .then(text => {
        try {
          var parser = new DOMParser();
          var responseXML = parser.parseFromString(text, 'application/xml');
          var rawdata = getSubSelectorTextFromXML(responseXML, 'property', 'name', 'data', 'value');
          var jsonData = unescapeRestData(rawdata);
          if (jsonData.trim()) {
            console.log('[LOAD] recived JSON: ' + JSON.stringify(jsonData));
            // (assumed failed until drawn: onSuccess may return false, or throw)
            drawFailed = true;
            if (args.onSuccess(jsonData) !== false) {
              drawFailed = false;
              didLoadData = true;
            }
          }
        } catch (err) {
          console.log('[LOAD] Error parsing response: ' + err);
        }
      })
      .catch(err => console.log('[LOAD] Fetch error: ' + err))
      .finally(() => {
        if (!didLoadData) {
          if (drawFailed) {
            // (nothing automatic saves over the stored pedigree until the canvas changes)
            this.holdAfterFailedLoad();
          }
          // (even over the placeholder a failed draw leaves)
          offerStartupTemplates(this, drawFailed);
        }
      })
      .catch((err) => {
        console.error('Showing the template chooser failed', err);
      });
  }

  constructor(options: any) {
    // A host's save/load only if it is a function (as _customBackend below), not any truthy value.
    this._saveFunction = typeof options.save === 'function' ? options.save : this._defaultSaveFunction.bind(this);
    this._loadFunction = typeof options.load === 'function' ? options.load : this._defaultLoadFunction.bind(this);
    // Whether the host supplied its own load, which load() then asks even without a
    // patientDataUrl. (Not by comparing the functions' text: the defaults are bound, and a bound
    // function's text is always "[native code]", so every editor looked custom - one with no
    // backend and no patientDataUrl then fetched its own page, and put up the template chooser
    // only once that fetch came back.)
    this._customBackend = typeof options.load === 'function';
    // The same for save: without a host's save and a patientDataUrl there is nowhere to save to.
    this._customSave = typeof options.save === 'function';
    this._saveInProgress = false;
  }

  serialize(): any {
    return editor.getGraph().toJSON();
  }

  // Returns whether the pedigree loaded (false when its data couldn't be read: the graph is cleared).
  createGraphFromSerializedData(JSONString: any, noUndo?: any, centerAround0?: any): boolean {
    console.log('---- load: parsing data ----', JSONString);
    document.dispatchEvent(new CustomEvent('pedigree:load:start'));

    try {
      var changeSet = editor.getGraph().fromJSON(JSONString);
      editor.applyPendingQuestionnaireResponses();
    } catch(err) {
      console.log('ERROR loading the graph: ', err);
      alert('Error loading the graph');
      // (never autosaved: the placeholder isn't the user's change - and after a stored pedigree,
      // the load path holds automatic saves off, see _failedLoadCanvases. Still an undo step, which
      // the user's first change can be undone back to.)
      this._clearingAfterFailedLoad = true;
      try {
        document.dispatchEvent(new CustomEvent('pedigree:graph:clear'));
      } finally {
        this._clearingAfterFailedLoad = false;
      }
      document.dispatchEvent(new CustomEvent('pedigree:load:finish'));
      return false;
    }

    if (editor.getView().applyChanges(changeSet, false)) {
      editor.getWorkspace().adjustSizeToScreen();
    }

    if (centerAround0) {
      editor.getWorkspace().centerAroundNode(0);
    }

    if (!noUndo) {
      editor.getActionStack().addState(null, null, JSONString);
    }

    this._resolveLinkedPatientNames();

    document.dispatchEvent(new CustomEvent('pedigree:load:finish'));

    return true;
  }

  // A name found here isn't an undo step: the user didn't make it, and a step made after an undo or
  // redo reloaded a state would drop the steps that could be redone. It goes into the current
  // step's state instead, so an undo back to it keeps the name even if it can't be found again.
  _resolveLinkedPatientNames(): void {
    const provider = (editor as any).getPatientProvider();
    if (!provider || !provider.isConfigured()) return;
    const graph = editor.getGraph();
    const view = editor.getView();
    for (let i = 0; i <= graph.getMaxNodeId(); i++) {
      if (!graph.isPerson(i)) continue;
      const node = view.getNode(i);
      if (!node || !node.getLinkedPatientRef || !node.getLinkedPatientRef()) continue;
      if (node.getFirstName() || node.getLastName()) continue;
      const fhirRef = node.getLinkedPatientRef();
      provider.lookupPatient(fhirRef,
        (displayName: string) => {
          // (only for the person it was looked up for, under the ID they have now: by the time it's
          // found, an undo or redo may have reloaded the pedigree, and started a lookup of its own)
          if (editor.getView().getNode(node.getID()) !== node || node.getLinkedPatientRef() !== fhirRef) {
            return;
          }
          if (!node.getFirstName() && !node.getLastName()) {
            document.dispatchEvent(new CustomEvent('pedigree:node:setproperty', {
              detail: { nodeID: node.getID(), properties: { setFirstName: displayName }, noUndoRedo: true }
            }));
            editor.getActionStack().updateCurrentState();
          }
        },
        (_err: string) => {}
      );
    }
  }

  createGraphFromImportData(importString: any, importType: any, importOptions: any, noUndo?: any, centerAround0?: any): any {
    console.log('---- import: parsing data ----');
    document.dispatchEvent(new CustomEvent('pedigree:load:start'));

    try {
      var changeSet = editor.getGraph().fromImport(importString, importType, importOptions);
      if (changeSet == null) {
        throw 'unable to create a pedigree from imported data';
      }
      editor.applyPendingQuestionnaireResponses();
    } catch(err) {
      console.log('Error importing pedigree:');
      console.log(err);
      if (err instanceof ImportProblems) {
        // (several problems already say the import failed; one, carried with notes, reads as itself)
        const message = (importOptions && importOptions.showNotes) ? err.messageWithNotes() : err.message;
        alert((err.problems.length === 1 ? 'Error importing pedigree: ' : '') + message);
      } else {
        alert('Error importing pedigree: ' + err);
      }
      document.dispatchEvent(new CustomEvent('pedigree:load:finish'));
      return false;
    }

    var JSONString: any;
    if (!noUndo) {
      JSONString = editor.getGraph().toJSON();
    }

    if (editor.getView().applyChanges(changeSet, false)) {
      editor.getWorkspace().adjustSizeToScreen();
    }

    if (centerAround0) {
      editor.getWorkspace().centerAroundNode(0);
    }

    if (!noUndo) {
      editor.getActionStack().addState(null, null, JSONString);
    }

    document.dispatchEvent(new CustomEvent('pedigree:load:finish'));

    // what the import left out, told to whoever imported it (the import dialog asks; loading a stored
    // pedigree doesn't, so a record never shows the same notes each time it's opened)
    if (importOptions && importOptions.showNotes && changeSet.notes && changeSet.notes.length > 0) {
      alert(notesMessage(changeSet.notes));
    }
    return true;
  }

  setSaveInProgress(status: any): void {
    this._saveInProgress = status;
  }

  // A stored pedigree couldn't be drawn: what's on the canvas now is what the failure left, which
  // unchangedSinceFailedLoad() then keeps automatic saves from storing over it. (Called by the
  // stored-load paths only - not an undo or a template that fails to draw.)
  holdAfterFailedLoad(): void {
    this._failedLoadCanvases = new Set([JSON.stringify(this.serialize())]);
  }

  /**
   * Runs `change` - one that isn't the user's own work, such as a Clear of what a failed load left
   * (#175), or a host linking that placeholder to its patient - without ending the hold: the saves
   * it sets off are held, and the canvas it makes is held too, as is an undo or redo back to it.
   * Without a hold, just runs `change`.
   */
  keepHoldThrough(change: () => void): void {
    // (the canvas itself, not unchangedSinceFailedLoad: its flags say "held" for a failed draw's
    // own clear, or an outer keepHoldThrough's change part-way, whatever is on the canvas)
    const held = this._failedLoadCanvases !== null
      && this._failedLoadCanvases.has(JSON.stringify(this.serialize()));
    if (!held) {
      change();
      return;
    }
    const wasKeeping = this._keepingHold;
    this._keepingHold = true;
    try {
      change();
      // (not a canvas a change left part-way when it threw)
      if (this._failedLoadCanvases !== null) {
        this._failedLoadCanvases.add(JSON.stringify(this.serialize()));
      }
    } finally {
      this._keepingHold = wasKeeping;
    }
  }

  // Whether the canvas still holds just what a failed load left (or keepHoldThrough made of it) - so
  // saving it would replace the stored pedigree with nothing of the user's. (Compared, not tracked
  // by event: an undo or redo with nowhere to go, or one back to the placeholder, is no change.)
  // Ends once the canvas is anything else: the user's pedigree from then on.
  unchangedSinceFailedLoad(): boolean {
    if (this._clearingAfterFailedLoad || this._keepingHold) {
      return true;
    }
    if (this._failedLoadCanvases === null) {
      return false;
    }
    if (this._failedLoadCanvases.has(JSON.stringify(this.serialize()))) {
      return true;
    }
    this._failedLoadCanvases = null;
    return false;
  }

  // Whether save() has anywhere to save to: a host's backend.save, or a patientDataUrl for the
  // default save.
  canSave(patientDataUrl: any): boolean {
    return Boolean(patientDataUrl) || this._customSave;
  }

  save(patientDataUrl: any): void {
    if (this._saveInProgress) {
      return;
    }
    // No host save and no patientDataUrl: nowhere to save to. (The default save would POST to
    // fetch(''), the page's own address - the Save button, Close with autosave on, and
    // autosave all get here.)
    // Warned once: autosave gets here on every edit.
    if (!this.canSave(patientDataUrl)) {
      if (!this._warnedNoSaveTarget) {
        this._warnedNoSaveTarget = true;
        console.warn('[SAVE] Skipped: no backend and no patientDataUrl to save to');
      }
      return;
    }
    // Saving before the stored pedigree has loaded would overwrite it (an autosave, or a host's
    // save, while waiting for a questionnaireUrl; the loading cover keeps the user out).
    if (editor.isAwaitingFirstLoad()) {
      console.warn('[SAVE] Skipped: the stored pedigree has not loaded yet');
      return;
    }

    var jsonData = this.serialize();

    console.log('[SAVE] data: ' + JSON.stringify(jsonData));

    var image = document.getElementById('canvas');
    var background = image.getElementsByClassName('panning-background')[0];
    var backgroundPosition = background.nextSibling;
    var backgroundParent =  background.parentNode;
    backgroundParent.removeChild(background);

    this._saveFunction({
      patientDataUrl: patientDataUrl,
      jsonData: jsonData,
      setSaveInProgress: this.setSaveInProgress.bind(this),
      // (the saved image never has generation numbering: it's view state)
      svgData: editor.getView().withoutPatterns(() => editor.getView().withoutGenerationNumbering(() => canvasToSvg(image)))
    });
    backgroundParent.insertBefore(background, backgroundPosition);
  }

  // False if the data couldn't be drawn (createGraphFromSerializedData has then alerted and
  // cleared the canvas).
  _displayData(jsonData: any): boolean {
    const drawn = this.createGraphFromSerializedData(
      editor.getVersionUpdater().updateToCurrentVersion(jsonData)
    ) !== false;
    if (!drawn) {
      // (a stored pedigree: nothing automatic saves over it until the canvas changes)
      this.holdAfterFailedLoad();
    }
    return drawn;
  }

  /**
   * Returns what the backend's load returns: a Promise when the backend loads asynchronously and
   * says when it's done (e.g. createTransportBackend), which the editor waits for before letting
   * the user in.
   */
  load(patientDataUrl: any): any {
    console.log('initiating load process');
    if (patientDataUrl || this._customBackend) {
      return this._loadFunction({
        patientDataUrl: patientDataUrl,
        onSuccess: this._displayData.bind(this),
        onFailure: () => { offerStartupTemplates(this); }
      });
    } else {
      // Nothing to load: the template chooser, once the constructor is done - unless this editor
      // has been replaced, or the host has put a pedigree on the canvas by then. That covers one
      // added straight after initialiseEditor, in the same task; one the host adds later (after an
      // await or a fetch) gets the chooser over it, so such a host should pass a backend instead.
      Promise.resolve().then(() => offerStartupTemplates(this)).catch((err) => {
        console.error('Showing the template chooser failed', err);
      });
    }
  }
}
