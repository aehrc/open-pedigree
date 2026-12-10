import Controller from 'pedigree/controller';
import SaveLoadEngine from 'pedigree/saveLoadEngine';
import View from 'pedigree/view';
import DynamicPositionedGraph from 'pedigree/model/dynamicGraph';

import Workspace from 'pedigree/view/workspace';
import DisorderLegend from 'pedigree/view/disorderLegend';
import PhenotypeLegend from 'pedigree/view/phenotypeLegend';
import GeneLegend from 'pedigree/view/geneLegend';
import ExportSelector from 'pedigree/view/exportSelector';
import ImportSelector from 'pedigree/view/importSelector';
import NodeMenu from 'pedigree/view/nodeMenu';
import NodetypeSelectionBubble from 'pedigree/view/nodetypeSelectionBubble';
import TemplateSelector from 'pedigree/view/templateSelector';
import { offerStartupTemplates } from 'pedigree/view/startupTemplates';
import ActionStack from 'pedigree/undoRedo';
import VersionUpdater from 'pedigree/versionUpdater';
import PedigreeEditorParameters from 'pedigree/pedigreeEditorParameters';
import DefaultFhirTerminologyHelper from 'pedigree/DefaultFhirTerminologyHelper';

import '../style/editor.css';
import CTSSTerminology from 'pedigree/terminology/CTSSTerminology';
import FHIRTerminology from 'pedigree/terminology/FHIRTerminology';
import DelegatingTerminology from 'pedigree/terminology/DelegatingTerminology';
import StaticTerminology from 'pedigree/terminology/StaticTerminology';
import EmptyTerminology from 'pedigree/terminology/EmptyTerminology';
import {DisorderTermType} from 'pedigree/terminology/disorderTerm';
import {PhenotypeTermType} from 'pedigree/terminology/phenotypeTerm';
import {GeneTermType} from 'pedigree/terminology/geneTerm';
import BioportalTerminology from './terminology/BioportalTerminology';
import EmptyPatientProvider from 'pedigree/patientProvider/EmptyPatientProvider';
import EmptyRecordLinkProvider from 'pedigree/recordLinkProvider/EmptyRecordLinkProvider';
import type AbstractRecordLinkProvider from 'pedigree/recordLinkProvider/AbstractRecordLinkProvider';
import type { RecordLinkAction } from 'pedigree/recordLinkProvider/AbstractRecordLinkProvider';
import { computeLinkedRecordRefresh, relinkRefreshInput, isUnusableAnswer } from 'pedigree/recordLinkProvider/linkedRecordRefresh';
import LinkedRowsCheck from 'pedigree/recordLinkProvider/linkedRowsCheck';
import { parseQuestionnaire, RESERVED_LEGEND_TARGETS, RESERVED_MAP_TARGETS, MAPS_TO_FIELD_TARGETS, LINKED_RECORD_TAB } from 'pedigree/questionnaire/questionnaireParser';
import { isBlankValue } from 'pedigree/model/helpers';
import Legend from 'pedigree/view/legend';
import { DEFAULT_QUESTIONNAIRE } from 'pedigree/questionnaire/defaultQuestionnaire';
import GA4GHFHIRConverter from 'pedigree/GA4GHFHIRConverter';

// Save, while the canvas holds just what a stored pedigree that couldn't be drawn left.
const SAVE_OVER_FAILED_LOAD_MESSAGE =
  'The stored pedigree couldn\'t be loaded. Saving now replaces it with what\'s on the canvas. Save anyway?';

// Close, with autosave on but nowhere to save to (no backend.save, no patientDataUrl).
const CLOSE_WITHOUT_SAVE_TARGET_MESSAGE =
  'This pedigree can\'t be saved here, so your changes will be lost. Close anyway?';

// How long the first load waits for a questionnaireUrl fetch before reading the pedigree against
// the built-in default (option questionnaireWaitMs; see pedigree-editor-load-after-questionnaire).
// setTimeout takes at most 2^31-1 ms; a longer delay fires at once.
const QUESTIONNAIRE_WAIT_MS = 10000;
const MAX_TIMEOUT_MS = 2147483647;
// The longest the editor waits, under its loading cover, for a backend's load that said (by
// returning a Promise) it would finish later.
const BACKEND_LOAD_WAIT_MS = 35000;

function isThenable(value: any): boolean {
  return Boolean(value) && typeof value.then === 'function';
}

// Person setter -> getter for the questionnaire targets (names don't always mirror, e.g.
// setHPO/getPhenotypes), used to read a node's current value during a linked-record refresh.
const SETTER_TO_GETTER: Record<string, string> = {};
Object.keys(RESERVED_LEGEND_TARGETS).forEach(function(linkId: string) {
  SETTER_TO_GETTER[RESERVED_LEGEND_TARGETS[linkId].setter] = RESERVED_LEGEND_TARGETS[linkId].getter;
});
Object.keys(MAPS_TO_FIELD_TARGETS).forEach(function(field: string) {
  SETTER_TO_GETTER[MAPS_TO_FIELD_TARGETS[field].setter] = MAPS_TO_FIELD_TARGETS[field].getter;
});
Object.keys(RESERVED_MAP_TARGETS).forEach(function(linkId: string) {
  SETTER_TO_GETTER[RESERVED_MAP_TARGETS[linkId].setter] = RESERVED_MAP_TARGETS[linkId].getter;
});

export default class PedigreeEditor {
  DEBUG_MODE: any;
  _omimServiceUrl: string;
  _hpoServiceUrl: string;
  _graphModel: any;
  _workspace: any;
  _nodeMenu: any;
  _nodeGroupMenu: any;
  _partnershipMenu: any;
  _nodetypeSelectionBubble: any;
  _siblingSelectionBubble: any;
  _disorderLegend: any;
  _geneLegend: any;
  _phenotypeLegend: any;
  _disorderTerminology: any;
  _geneTerminology: any;
  _phenotypeTerminology: any;
  _fhirTerminologyHelper: any;
  _view: any;
  _actionStack: any;
  _templateSelector: any;
  _importSelector: any;
  _exportSelector: any;
  _versionUpdater: any;
  _saveLoadEngine: any;
  _closing: any;
  _controller: any;
  _patientProvider: any;
  _recordLinkProvider: any;
  _linkedRowsCheck: any;
  _questionnaireSettled: Promise<void>;
  _firstLoadPending: boolean;
  _questionnaireConfig: any;
  _questionnaireTerminologies: any;
  _questionnaireLegends: any;

  constructor(options: any) {
    options = options || {};

    var returnUrl = options.returnUrl || 'https://github.com/aehrc/open-pedigree';

    var patientDataUrl = options.patientDataUrl || '';
    var backend = options.backend || {};
    var enableAutosave = options.autosave || false;

    if (backend.save === undefined || typeof backend.save !== 'function') {
      console.error('No "save" function provided for backend');
    }
    if (backend.load === undefined || typeof backend.load !== 'function') {
      console.error('No "load" function provided for backend');
    }

    this.DEBUG_MODE = Boolean(options.DEBUG_MODE);
    this._omimServiceUrl = options.omimServiceUrl || '';
    this._hpoServiceUrl  = options.hpoServiceUrl  || '';

    this._patientProvider = options.patientProvider || new EmptyPatientProvider();
    this._recordLinkProvider = options.recordLinkProvider || new EmptyRecordLinkProvider();

    (window as any).editor = this;

    this._questionnaireTerminologies = {};
    this._questionnaireLegends = {};
    if (options.questionnaireLocal) {
      try {
        this._questionnaireConfig = this._parseQuestionnaireConfig(options.questionnaireLocal);
      } catch (err) {
        // (as a questionnaireUrl that can't be read: the built-in default, and why in the console)
        console.error('Could not read questionnaireLocal - continuing with the built-in default Questionnaire', err);
        this._questionnaireConfig = this._parseQuestionnaireConfig(DEFAULT_QUESTIONNAIRE);
      }
    } else {
      // Always an effective Questionnaire (see questionnaire-source-of-truth design D14) -
      // the built-in default until/unless a questionnaireUrl fetch resolves.
      this._questionnaireConfig = this._parseQuestionnaireConfig(DEFAULT_QUESTIONNAIRE);
    }

    this._graphModel = DynamicPositionedGraph.makeEmpty(PedigreeEditorParameters.attributes.layoutRelativePersonWidth, PedigreeEditorParameters.attributes.layoutRelativeOtherWidth);

    this._workspace = new Workspace();
    // Must run after Workspace exists - a legend-mapped item constructs a Legend instance,
    // whose constructor calls editor.getWorkspace().getWorkArea().
    this._initialiseQuestionnaireTerminologies(options);
    this._nodeMenu = this.generateNodeMenu();
    this._nodeGroupMenu = this.generateNodeGroupMenu();
    this._partnershipMenu = this.generatePartnershipMenu();
    this._nodetypeSelectionBubble = new NodetypeSelectionBubble(false);
    this._siblingSelectionBubble  = new NodetypeSelectionBubble(true);
    this._disorderTerminology = this._initialiseTerminology(DisorderTermType, options);
    this._geneTerminology = this._initialiseTerminology(GeneTermType, options);
    this._phenotypeTerminology = this._initialiseTerminology(PhenotypeTermType, options);
    this._disorderLegend = new DisorderLegend(this._disorderTerminology);
    this._geneLegend = new GeneLegend(this._geneTerminology);
    this._phenotypeLegend = new PhenotypeLegend(this._phenotypeTerminology);

    if (options.hasOwnProperty('fhirTerminologyHelper')){
      console.log('Using passed terminology helper');
      this._fhirTerminologyHelper = options.fhirTerminologyHelper;
    } else if (options.hasOwnProperty('fhirTerminologyHelperOptions')){
      let fhirTerminologyHelperOptions = options.fhirTerminologyHelperOptions;
      console.log('Creating terminology helper using options', fhirTerminologyHelperOptions);
      this._fhirTerminologyHelper = new DefaultFhirTerminologyHelper(
        fhirTerminologyHelperOptions.disorderCodeSystem,
        fhirTerminologyHelperOptions.phenotypeCodeSystem,
        fhirTerminologyHelperOptions.geneCodeSystem);
      console.log('Creating terminology helper using options', fhirTerminologyHelperOptions, this._fhirTerminologyHelper);
    } else {
      console.log('Creating default terminology helper with no options');
      this._fhirTerminologyHelper = new DefaultFhirTerminologyHelper();
    }

    this._view = new View();

    this._actionStack = new ActionStack();
    this._templateSelector = new TemplateSelector();
    this._importSelector = new ImportSelector();
    this._exportSelector = new ExportSelector();
    this._versionUpdater = new VersionUpdater();
    this._saveLoadEngine = new SaveLoadEngine(backend);

    // The check for linked records changed since the pedigree was saved
    // (pedigree-editor-stale-linked-rows) runs once, after the first load - which the backend may
    // finish before this constructor does, hence registering first and deferring the run - and
    // after any questionnaireUrl fetch settles, so it compares with the Questionnaire in effect.
    this._questionnaireSettled = Promise.resolve();
    var _this = this;
    var onFirstLoad = function() {
      document.removeEventListener('pedigree:load:finish', onFirstLoad);
      Promise.resolve()
        .then(function() { return _this._questionnaireSettled; })
        .then(function() { return _this._linkedRowsCheck.run(); })
        .catch(function(err: any) {
          console.warn('Checking linked records for changes failed - the pedigree is shown as saved', err);
        });
    };
    document.addEventListener('pedigree:load:finish', onFirstLoad);

    // With a questionnaireUrl, the stored pedigree is loaded once the fetch settles (end of this
    // constructor), so it's read against the Questionnaire in effect: the late catch-up
    // (applyPendingQuestionnaireResponses) can't bring back resource-mapped answers.
    var loadAfterQuestionnaire = Boolean(options.questionnaireUrl && !options.questionnaireLocal);
    if (!loadAfterQuestionnaire) {
      var pendingLoad = this._saveLoadEngine.load(patientDataUrl, this._saveLoadEngine);
      if (isThenable(pendingLoad)) {
        // An asynchronous backend's pedigree is still on its way: keep the user out (and saves
        // held) until it has arrived, as for the deferred load below.
        this._firstLoadPending = true;
        this._untilBackendLoaded(pendingLoad, this._showLoadingCover());
      }
    }
    this._closing = false;

    this._controller = new Controller();
    // After the Controller, so its listeners see each change applied first.
    this._linkedRowsCheck = new LinkedRowsCheck(this);

    var undoButton = document.getElementById('action-undo');
    undoButton && undoButton.addEventListener('click', function(event: any) {
      document.dispatchEvent(new CustomEvent('pedigree:undo'));
    });
    var redoButton = document.getElementById('action-redo');
    redoButton && redoButton.addEventListener('click', function(event: any) {
      document.dispatchEvent(new CustomEvent('pedigree:redo'));
    });

    var clearButton = document.getElementById('action-clear');
    clearButton && clearButton.addEventListener('click', function(event: any) {
      document.dispatchEvent(new CustomEvent('pedigree:graph:clear'));
    });

    var saveButton = document.getElementById('action-save');
    saveButton && saveButton.addEventListener('click', function(event: any) {
      editor.getView().unmarkAll();
      // (an explicit save of just what a failed load left replaces the stored pedigree: asked first)
      const engine = editor.getSaveLoadEngine();
      if (engine.canSave(patientDataUrl) && engine.unchangedSinceFailedLoad() && !confirm(SAVE_OVER_FAILED_LOAD_MESSAGE)) {
        return;
      }
      // save() decides whether there is anywhere to save to: a host's backend.save needs no
      // patientDataUrl.
      engine.save(patientDataUrl);
    });

    var templatesButton = document.getElementById('action-templates');
    templatesButton && templatesButton.addEventListener('click', function(event: any) {
      editor.getTemplateSelector().show();
    });
    var importButton = document.getElementById('action-import');
    importButton && importButton.addEventListener('click', function(event: any) {
      editor.getImportSelector().show();
    });
    // A toolbar toggle: switched by a click, or Enter or Space once per press (not per key repeat).
    var wireToggle = function(id: string, toggle: () => void) {
      var button = document.getElementById(id);
      button && button.addEventListener('click', toggle);
      button && button.addEventListener('keydown', function(event: any) {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (event.repeat) {
            return;
          }
          toggle();
        }
      });
    };
    // generation numbering (II-3) and black-and-white fill patterns: view state only, so not an undo
    // step and not saved
    wireToggle('action-numbering', function() {
      editor.getView().setGenerationNumbering(!editor.getView().isGenerationNumberingOn());
    });
    wireToggle('action-patterns', function() {
      editor.getView().setFillPatterns(!editor.getView().isFillPatternsOn());
    });

    var exportButton = document.getElementById('action-export');
    exportButton && exportButton.addEventListener('click', function(event: any) {
      editor.getExportSelector().show();
    });

    // Close is leaving and the user has nothing to be warned of: no "leave site?" on the way out -
    // and the warning back on if the page is still here a second later (a window.close() the
    // browser refused, a returnUrl that's only a #hash: a real navigation has asked by then).
    var leavingWithoutPrompt = function() {
      editor.flagClosing(true);
      setTimeout(() => editor.flagClosing(false), 1000);
    };

    var closeButton = document.getElementById('action-close');
    closeButton && closeButton.addEventListener('click', function(event: any) {
      // (nothing saved while the canvas holds just what a failed load left: it would replace the
      // stored pedigree - see SaveLoadEngine._failedLoadCanvases - and nothing would be lost by
      // leaving, so no "leave site?" either)
      if (enableAutosave && editor.getSaveLoadEngine().unchangedSinceFailedLoad()) {
        leavingWithoutPrompt();
      } else if (enableAutosave) {
        // With nowhere to save to, say so before leaving - not only the browser's generic
        // "leave site?" - and, once the user agrees, don't ask again on the way out.
        if (!editor.getSaveLoadEngine().canSave(patientDataUrl)) {
          if (!confirm(CLOSE_WITHOUT_SAVE_TARGET_MESSAGE)) {
            return;
          }
          leavingWithoutPrompt();
        }
        editor.getSaveLoadEngine().save(patientDataUrl);
      }
      if (returnUrl === '#CloseWindow'){
        console.log('Attempt to close the window');
        window.close();
      } else if (returnUrl) {
        (window as any).location = returnUrl;
      }
    });

    window.addEventListener('beforeunload', (event) => {
      if (!this._closing){
        event.preventDefault();
        event.returnValue = 'Are you sure you want to leave?';
      }
    });

    var unsupportedBrowserButton = document.getElementById('action-readonlymessage');
    unsupportedBrowserButton && unsupportedBrowserButton.addEventListener('click', function(event: any) {
      alert('Your browser does not support all the features required for ' +
                  'Pedigree Editor, so pedigree is displayed in read-only mode (and may have quirks).\n\n' +
                  'Supported browsers include Firefox v3.5+, Internet Explorer v9+, ' +
                  'Chrome, Safari v4+, Opera v10.5+ and most mobile browsers.');
    });

    if (enableAutosave) {
      const autosave = this.autosave(patientDataUrl);
      document.addEventListener('pedigree:graph:clear',               autosave);
      document.addEventListener('pedigree:undo',                      autosave);
      document.addEventListener('pedigree:redo',                      autosave);
      document.addEventListener('pedigree:node:remove',               autosave);
      document.addEventListener('pedigree:node:setproperty',          autosave);
      document.addEventListener('pedigree:node:modify',               autosave);
      document.addEventListener('pedigree:person:drag:newparent',     autosave);
      document.addEventListener('pedigree:person:drag:newpartner',    autosave);
      document.addEventListener('pedigree:person:drag:newsibling',    autosave);
      document.addEventListener('pedigree:person:newparent',          autosave);
      document.addEventListener('pedigree:person:newsibling',         autosave);
      document.addEventListener('pedigree:person:newpartnerandchild', autosave);
      document.addEventListener('pedigree:partnership:newchild',      autosave);
    }

    if (loadAfterQuestionnaire) {
      this._questionnaireSettled = this._loadQuestionnaireFromUrl(options.questionnaireUrl, options);
      this._loadOnceQuestionnaireSettled(patientDataUrl, options.questionnaireWaitMs);
    }
  }

  /**
   * Runs the backend's first load once the questionnaireUrl fetch has settled, or once waitMs has
   * passed, whichever is first. After the wait, the pedigree is read against the built-in default
   * and a late Questionnaire is applied as before.
   *
   * While waiting, a cover keeps the user from acting on the empty editor, and saving is held
   * (isAwaitingFirstLoad). The load is skipped if the host put a pedigree on the canvas meanwhile,
   * so that one is never replaced (undo can't empty the canvas again), or if this editor has been
   * replaced (the load acts on window.editor).
   */
  _loadOnceQuestionnaireSettled(patientDataUrl: any, waitMs: any): void {
    var _this = this;
    var validWait = (typeof waitMs === 'number' && waitMs >= 0)
      || (typeof waitMs === 'string' && /^\s*\d+\s*$/.test(waitMs));
    var ms = validWait ? Math.min(Number(waitMs), MAX_TIMEOUT_MS) : QUESTIONNAIRE_WAIT_MS;
    this._firstLoadPending = true;
    var cover = this._showLoadingCover();

    var timer: any;
    var cap = new Promise<void>(function(resolve) {
      timer = setTimeout(resolve, ms);
    });
    var run = function() {
      clearTimeout(timer);
      var pendingLoad: any = null;
      try {
        if (!_this._graphIsEmpty() || (window as any).editor !== _this) {
          return;
        }
        pendingLoad = _this._saveLoadEngine.load(patientDataUrl, _this._saveLoadEngine);
      } catch (err) {
        console.error('Loading the stored pedigree failed', err);
        offerStartupTemplates(_this._saveLoadEngine);
      } finally {
        if (isThenable(pendingLoad)) {
          // The backend said it finishes later: hold until then (capped).
          _this._untilBackendLoaded(pendingLoad, cover);
        } else {
          // Held only this far otherwise: a backend that doesn't say when it's done (e.g. the
          // default fetch backend) is still fetching now, as it always was after the
          // constructor, and must not hold saving forever.
          _this._firstLoadPending = false;
          cover.remove();
        }
      }
    };
    // _questionnaireSettled doesn't reject; if it ever did, the load still runs.
    Promise.race([this._questionnaireSettled, cap]).then(run, run);
  }

  /**
   * Keeps the loading cover up, and saving held (isAwaitingFirstLoad), until a backend's load
   * Promise settles, or BACKEND_LOAD_WAIT_MS has passed.
   */
  _untilBackendLoaded(pendingLoad: any, cover: { remove: () => void }): void {
    var _this = this;
    var timer: any;
    var cap = new Promise<void>(function(resolve) {
      timer = setTimeout(resolve, BACKEND_LOAD_WAIT_MS);
    });
    var release = function() {
      clearTimeout(timer);
      _this._firstLoadPending = false;
      cover.remove();
    };
    Promise.race([Promise.resolve(pendingLoad), cap]).then(release, release);
  }

  /**
   * A full-page cover saying the pedigree is loading, which can't be dismissed. The rest of the
   * page is made inert under it, so the toolbar can't be reached with Tab either. It fades in
   * after a moment (CSS), so a quick fetch doesn't flash it, but blocks the pointer at once.
   * Returns it with a remove() that takes it away and undoes the inert.
   */
  _showLoadingCover(): { remove: () => void } {
    var cover = document.createElement('div');
    cover.className = 'pedigree-loading-cover';
    var box = document.createElement('div');
    box.className = 'msdialog-box msdialog-top';
    box.setAttribute('role', 'status');
    cover.appendChild(box);
    var madeInert: Element[] = [];
    Array.prototype.forEach.call(document.body.children, function(element: Element) {
      if (!element.hasAttribute('inert')) {
        element.setAttribute('inert', '');
        madeInert.push(element);
      }
    });
    document.body.appendChild(cover);
    // Set once the status region is in the page, so screen readers announce it.
    box.textContent = 'Loading the pedigree...';
    return {
      remove: function() {
        madeInert.forEach(function(element) { element.removeAttribute('inert'); });
        cover.remove();
      }
    };
  }

  _graphIsEmpty(): boolean {
    var graph = this.getGraph();
    return !graph || graph.getMaxNodeId() < 0;
  }

  /**
   * True while the stored pedigree's first load is waiting for a questionnaireUrl: saving now
   * could overwrite it with an empty or unrelated pedigree.
   */
  isAwaitingFirstLoad(): boolean {
    return Boolean(this._firstLoadPending);
  }

  autosave(patientDataUrl: any): any {
    return () => {
      const engine = editor.getSaveLoadEngine();
      // (not while the canvas holds just what a failed load left: see SaveLoadEngine._failedLoadCanvases)
      if (engine.unchangedSinceFailedLoad()) {
        return;
      }
      engine.save(patientDataUrl);
    };
  }

  /**
   * Gives a new person - one added in the editor (View.applyChanges with markNew) or in a pedigree
   * just started from a template, never one loaded, imported, restored or kept by Clear - each
   * choice's marked default (answerOption.initialSelected) as their answer, where they have none:
   * the property for a mapped item, through its own setter, else the Questionnaire answer. Then the
   * graph takes the person's properties, as after any change (pedigree-editor-choice-defaults D2).
   * A failure is logged: it never stops the drawing this runs in.
   */
  applyInitialAnswers(node: any): void {
    var config = this._questionnaireConfig;
    if (!config || !node || !node.getType || node.getType() !== 'Person') {
      return;
    }
    // (a placeholder - the hidden child of a couple with no children - has no answers)
    var graph = this.getGraph();
    if (graph && typeof graph.isPlaceholder === 'function' && graph.isPlaceholder(node.getID())) {
      return;
    }
    var tried = false;
    var summary: any = null;
    // Passes until nothing more applies: a default can show an item (enableWhen) earlier in the list.
    var done: any = {};
    var applied = true;
    for (var pass = 0; applied && pass <= config.items.length; pass++) {
      applied = false;
      config.items.forEach(function(item: any) {
        // (not an item whose answer only a linked record gives)
        if (!item.initialOptions || item.linkedRecordSource || done[item.linkId]) {
          return;
        }
        // nor one hidden for this person (enableWhen), e.g. a fetus-only item for someone born
        try {
          summary = summary || node.getSummary();
        } catch (err) {
          summary = {};
        }
        if (summary[item.linkId] && summary[item.linkId].inactive === true) {
          return;
        }
        // one item's failure doesn't keep the others from their defaults
        try {
          if (item.mapping && item.mapping.kind === 'field') {
            // A mapped property that is never blank (gender, life status) keeps its own default.
            var target = MAPS_TO_FIELD_TARGETS[item.mapping.field];
            if (!target || typeof node[target.setter] !== 'function' || typeof node[target.getter] !== 'function'
              || !isBlankValue(node[target.getter]())) {
              return;
            }
            // (a mapped property holds one value, even for a repeating item)
            tried = true;
            node[target.setter](item.initialOptions[0].value);
            summary = null; // (another item may show only with this answer)
            applied = true;
            done[item.linkId] = true;
          } else if (!item.mapping) {
            if (!isBlankValue(node.getQuestionnaireAnswer(item.linkId))) {
              return;
            }
            var answers = item.initialOptions.map(function(option: any) {
              return option.answer !== undefined ? option.answer : option.value;
            });
            tried = true;
            node.setQuestionnaireAnswer(item.linkId, item.repeats ? answers : answers[0]);
            summary = null; // (another item may show only with this answer)
            applied = true;
            done[item.linkId] = true;
          }
        } catch (err) {
          done[item.linkId] = true; // (not tried again on the next pass)
          console.warn('Couldn\'t give a new person the default for ' + item.linkId, err);
        }
      });
    }
    if (tried) {
      try {
        this.getGraph().setProperties(node.getID(), node.getProperties());
      } catch (err) {
        console.warn('Couldn\'t record a new person\'s defaults', err);
      }
    }
  }

  /**
   * Gives every person on the canvas their defaults (applyInitialAnswers), for a pedigree just
   * started from a template, and updates the undo step that loaded it to include them.
   */
  applyInitialAnswersToAll(): void {
    var view = this.getView();
    var nodeMap = view.getNodeMap();
    for (var id in nodeMap) {
      if (nodeMap.hasOwnProperty(id)) {
        this.applyInitialAnswers(nodeMap[id]);
      }
    }
    this.getActionStack().updateCurrentState();
  }

  /**
   * Turns each person's kept-aside QuestionnaireResponses (loaded for a Questionnaire that
   * wasn't the one in effect) that match the current Questionnaire into answers, in the graph.
   * Answers the person already has win. Runs whenever a pedigree is loaded or restored (import,
   * serialized load, undo/redo), and when a questionnaireUrl fetch resolves, so answers that
   * arrive late aren't lost to an undo. Returns the ids of the people it changed.
   */
  applyPendingQuestionnaireResponses(): any[] {
    var graph = this.getGraph();
    var config = this._questionnaireConfig;
    var changed: any[] = [];
    if (!graph || !config) {
      return changed;
    }
    for (var id = 0; id <= graph.getMaxNodeId(); id++) {
      if (!graph.isPerson(id)) {
        continue;
      }
      var properties = graph.getProperties(id);
      var pending = properties.unrenderedQuestionnaireResponses;
      if (!pending || pending.length === 0) {
        continue;
      }
      var stillPending: any[] = [];
      var answers: any = {};
      pending.forEach(function(qr: any) {
        var fromQr = GA4GHFHIRConverter.answersFromQuestionnaireResponse(qr, config, { skipResourceMapped: true });
        if (fromQr === null) {
          stillPending.push(qr);
        } else {
          Object.assign(answers, fromQr);
        }
      });
      if (stillPending.length === pending.length) {
        continue;
      }
      properties.questionnaireAnswers = Object.assign({}, answers, properties.questionnaireAnswers || {});
      if (stillPending.length > 0) {
        properties.unrenderedQuestionnaireResponses = stillPending;
      } else {
        delete properties.unrenderedQuestionnaireResponses;
      }
      graph.setProperties(id, properties);
      changed.push(id);
    }
    return changed;
  }

  /**
   * Fetches a Questionnaire from questionnaireUrl and, once resolved, replaces the editor's
   * effective Questionnaire and entirely rebuilds the node menu from it (tabs and all - see
   * questionnaire-source-of-truth design D14). Node instances constructed before the fetch
   * resolved get their per-item setters retroactively re-synthesized. On failure, the editor
   * keeps rendering the built-in default Questionnaire it started with.
   */
  _loadQuestionnaireFromUrl(url: any, options: any): Promise<void> {
    var _this = this;
    return fetch(url)
      .then(function(response: any) {
        if (!response.ok) {
          throw new Error('Unexpected response status ' + response.status);
        }
        return response.json();
      })
      .then(function(questionnaire: any) {
        if (!questionnaire || questionnaire.resourceType !== 'Questionnaire') {
          throw new Error('Resource at questionnaireUrl is not a Questionnaire');
        }
        _this._questionnaireConfig = _this._parseQuestionnaireConfig(questionnaire);
        _this._questionnaireTerminologies = {};
        _this._questionnaireLegends = {};
        _this._initialiseQuestionnaireTerminologies(options);

        var view = _this.getView();
        if (view) {
          var nodeMap = view.getNodeMap();
          for (var nodeID in nodeMap) {
            if (nodeMap.hasOwnProperty(nodeID) && nodeMap[nodeID].getType && nodeMap[nodeID].getType() === 'Person') {
              nodeMap[nodeID]._synthesizeQuestionnaireSetters();
            }
          }
        }

        // A pedigree loaded before this fetch resolved was matched against the built-in
        // default, so its QuestionnaireResponses were kept aside: apply those that match now.
        var changed = _this.applyPendingQuestionnaireResponses();
        if (view) {
          // (new custom legends: fill patterns follow the legends' order)
          view.fillOrderChanged();
          changed.forEach(function(nodeID: any) {
            // assignProperties resets the node to what the graph holds, so the view shows the applied
            // responses too (its disorder/phenotype/gene lists through their setters, see Person).
            view.getNode(nodeID).assignProperties(_this.getGraph().getProperties(nodeID));
          });
        }

        _this._rebuildNodeMenu();
      })
      .catch(function(err: any) {
        console.error('Failed to load questionnaireUrl - continuing with the built-in default Questionnaire', err);
      });
  }

  /**
   * Discards the current node menu (if any) and regenerates it from the (now possibly
   * updated) effective Questionnaire config.
   */
  _rebuildNodeMenu(): void {
    if (this._nodeMenu && this._nodeMenu.menuBox && this._nodeMenu.menuBox.parentNode) {
      this._nodeMenu.hide();
      this._nodeMenu.menuBox.parentNode.removeChild(this._nodeMenu.menuBox);
    }
    this._nodeMenu = this.generateNodeMenu();
  }

  _initialiseQuestionnaireTerminologies(options: any): void {
    if (!this._questionnaireConfig) {
      return;
    }
    var _this = this;
    this._questionnaireConfig.items.forEach(function(item: any) {
      if (item.fieldType !== 'questionnaire-choice-picker' && item.fieldType !== 'questionnaire-legend-picker') {
        return;
      }
      if (RESERVED_LEGEND_TARGETS.hasOwnProperty(item.linkId)) {
        return;
      }
      var termOptionsKey = item.linkId + 'Options';
      var termOptions = (options.questionnaireTerminologyOptions && options.questionnaireTerminologyOptions[item.linkId])
        || options[termOptionsKey];
      if (!termOptions) {
        var baseUrl = options.questionnaireTerminologyBaseUrl;
        if (!baseUrl) {
          console.warn('Questionnaire item ' + item.linkId + ' has an answerValueSet but no questionnaireTerminologyBaseUrl (or per-item options) configured - falling back to plain rendering');
          item.fieldType = item.answerOption ? 'select' : 'text';
          return;
        }
        termOptions = { type: 'FHIR', fhirBaseUrl: baseUrl, valueSet: item.answerValueSet };
      }
      var syntheticOptions: any = {};
      syntheticOptions[termOptionsKey] = termOptions;
      _this._questionnaireTerminologies[item.linkId] = _this._initialiseTerminology(item.linkId, syntheticOptions);

      if (item.fieldType === 'questionnaire-legend-picker') {
        _this._questionnaireLegends[item.linkId] = new Legend(item.label, _this._questionnaireTerminologies[item.linkId], 'legend-' + item.linkId);
      }
    });
  }

  /**
   * Builds NodeMenu field descriptors for the "Custom" tab from the parsed Questionnaire
   * config. mapsToField-mapped items are excluded (see design D9) - they read/write the
   * existing property directly and are not rendered separately.
   */
  /**
   * Wraps parseQuestionnaire() with the three built-in record-link-provider action items
   * (linkRecord/createNewRecord/editRecord - see record-link-provider design D1/D2), appended
   * onto the reserved LINKED_RECORD_TAB so they flow through the same generic
   * enableWhen/getSummary()/dispatch machinery as every other Questionnaire-driven action
   * (mirroring linkPatient/importClinicalData exactly). Kept out of parseQuestionnaire() itself
   * so the parser's own output stays a pure function of the raw Questionnaire.
   */
  _parseQuestionnaireConfig(questionnaire: any): any {
    var config = parseQuestionnaire(questionnaire);
    var provider: Partial<Pick<AbstractRecordLinkProvider, 'getActionLabel'>> = this.getRecordLinkProvider();
    // A provider may relabel its actions (AbstractRecordLinkProvider.getActionLabel); anything
    // other than a non-blank string keeps the generic default. Checked by presence, since a host
    // can pass a duck-typed provider that doesn't extend AbstractRecordLinkProvider. A throw is
    // contained here: this runs in the constructor and in the questionnaireUrl reload, and a
    // cosmetic label must never stop the editor loading or discard a fetched Questionnaire.
    var labelFor = function(action: RecordLinkAction, fallback: string): string {
      var custom: unknown;
      try {
        custom = typeof provider.getActionLabel === 'function' ? provider.getActionLabel(action) : undefined;
      } catch (e) {
        console.warn('recordLinkProvider.getActionLabel("' + action + '") threw - using the default label', e);
        custom = undefined;
      }
      return (typeof custom === 'string' && custom.trim() !== '') ? custom : fallback;
    };
    var actionItem = function(linkId: RecordLinkAction, defaultLabel: string, predicate: string): any {
      var label = labelFor(linkId, defaultLabel);
      return {
        linkId: linkId,
        label: label,
        itemType: 'display',
        fieldType: 'button-action',
        tab: LINKED_RECORD_TAB,
        repeats: false,
        mapping: { kind: 'action', action: linkId },
        enableWhen: [{ predicate: predicate, negate: false }],
        enableBehavior: 'all',
        disabledWhen: undefined,
        disabledBehavior: 'all',
        disablingPredicate: null,
        disablingPredicateTarget: 'inactive',
        buttonLabel: label,
        parentGroup: null,
        linkedRecordSource: false
      };
    };
    // Prepended, not appended: the linked-record-tab capability requires the actions to render
    // "at the top, followed by the read-only linked items" - since _buildFieldDescriptors()
    // renders LINKED_RECORD_TAB fields in overall _questionnaireConfig.items array order, these
    // three must sort before every (possibly-regrouped) linkedRecordSource item.
    config.items = [
      actionItem('linkRecord', 'Link to existing record', 'canLinkRecord'),
      actionItem('createNewRecord', 'Create new linked record', 'canCreateNewRecord'),
      actionItem('editRecord', 'Edit linked record', 'canEditLinkedRecord')
    ].concat(config.items);
    return config;
  }

  /**
   * Builds NodeMenu field descriptors (and the tabs array) entirely from the parsed
   * effective Questionnaire config - see questionnaire-source-of-truth design D13.
   * - `invokesAction` items dispatch to a named function in `_questionnaireActions`.
   * - `RESERVED_LEGEND_TARGETS` items (disorders/candidate_genes/hpo_positive) and
   *   `mapsToField` items dispatch straight to their existing real Person setter.
   * - Everything else dispatches through the synthesized `setQuestionnaireAnswer_<linkId>`.
   * - Items marked `linkedRecordSource` are regrouped onto LINKED_RECORD_TAB (sub-headed by
   *   their original parentGroup), and that whole tab (regrouped items and the built-in
   *   link/create-new/edit actions alike) is omitted entirely unless `recordLinkProvider` is
   *   configured - see record-link-provider design D6 and the linked-record-tab capability.
   */
  _buildFieldDescriptors(): any {
    if (!this._questionnaireConfig) {
      return { fields: [], tabs: [] };
    }
    var _this = this;
    var fields: any[] = [];
    var recordLinkConfigured = this.getRecordLinkProvider().isConfigured();
    // Tracks the parentGroup.key of the most recently emitted linkedRecordSource item (not a
    // "seen ever" set) so a new sub-heading is emitted whenever the run of consecutive
    // linkedRecordSource items changes group - including a group reappearing non-contiguously
    // (e.g. interrupted by a nested subgroup's own linkedRecordSource items), which otherwise
    // would misattribute the later item under the wrong (in-between) heading.
    var lastLinkedRecordGroupKey: any = undefined;
    var linkedRecordHeadingCounts: any = {};
    // A nested group's key -> its enclosing group's key, and the keys of the groups (at any
    // depth) that still hold a field on their own tab - see the heading filter below.
    var enclosingGroupKeys: any = {};
    var groupsWithFields: any = {};

    this._questionnaireConfig.items.forEach(function(item: any) {
      if (item.tab && item.tab.key === LINKED_RECORD_TAB.key && !recordLinkConfigured) {
        return;
      }

      var tab = item.tab;
      if (recordLinkConfigured && item.linkedRecordSource) {
        tab = LINKED_RECORD_TAB;
        var groupKey = item.parentGroup ? item.parentGroup.key : null;
        if (groupKey !== lastLinkedRecordGroupKey) {
          if (item.parentGroup) {
            var occurrence = linkedRecordHeadingCounts[groupKey] = (linkedRecordHeadingCounts[groupKey] || 0) + 1;
            fields.push({
              'name': '__linked_record_heading_' + groupKey + '_' + occurrence,
              'label': item.parentGroup.label,
              'type': 'heading',
              'tab': LINKED_RECORD_TAB
            });
          }
          lastLinkedRecordGroupKey = groupKey;
        }
      }

      var descriptor: any = {
        'name': item.linkId,
        'label': item.label,
        'type': item.fieldType,
        'tab': tab,
        'linkId': item.linkId,
        'repeats': item.repeats
      };

      if (item.fieldType === 'select' || item.fieldType === 'radio') {
        // A mapped item's setter takes the option's code (e.g. setChildlessStatus('none')); any
        // other item stores the option's typed answer (see parseAnswerOptions).
        var mapped = !!(item.mapping && item.mapping.kind === 'field');
        if (item.answerOption) {
          descriptor.values = item.answerOption.map(function(opt: any) {
            return { 'actual': opt.value, 'displayed': opt.display, 'answer': mapped ? undefined : opt.answer };
          });
        }
        if (item.range) {
          descriptor.range = item.range;
        }
        // A drop-down gets a '-' choice to show it's unanswered (not its first choice, as if that
        // were the answer) - unless it's mapped (its property's own default shows, e.g. heredity's
        // "None"), repeating, or an option's value is '' already (that option means unanswered).
        // A required item's '-' shows a blank answer but can't be chosen. `nullValue` asks for a
        // choosable '-' on any drop-down (e.g. gestation age's).
        var hasEmptyOption = !!(item.answerOption && item.answerOption.some(function(opt: any) { return opt.value === ''; }));
        var hasChoices = (item.answerOption && item.answerOption.length > 0) || item.range;
        // Whether the choice can show it's unanswered: a drop-down's '-', a radio choice's "reset".
        var canBeUnanswered = hasChoices && !item.repeats && !mapped && !hasEmptyOption;
        if (item.fieldType === 'select' && item.nullValue) {
          descriptor.nullValue = true;
        } else if (item.fieldType === 'select' && canBeUnanswered) {
          descriptor.nullValue = true;
          descriptor.nullValueChoosable = !item.required;
        }
        // A radio choice gets a "reset" to clear it back to unanswered, as REDCap's own forms have -
        // on the same terms as a drop-down's choosable '-'.
        if (item.fieldType === 'radio' && canBeUnanswered && !item.required) {
          descriptor.clearable = true;
        }
        // A mapped property that stores some codes as blank (heredity) shows such an option for a
        // blank value: the one coded "none" if there is one, else the first (e.g. REDCap's "0, None")
        // (pedigree-editor-choice-defaults D3).
        var mappedTarget = mapped ? MAPS_TO_FIELD_TARGETS[item.mapping.field] : null;
        // Only for a list that has the property's real codes: with none of them (e.g. numbered codes,
        // against the README), every option would count as blank, and the first would show falsely.
        if (mappedTarget && mappedTarget.isBlankCode && item.answerOption
          && item.answerOption.some(function(opt: any) { return !mappedTarget.isBlankCode(opt.value); })) {
          var blankOptions = item.answerOption.filter(function(opt: any) { return mappedTarget.isBlankCode(opt.value); });
          var shown = blankOptions.find(function(opt: any) { return opt.value === 'none'; }) || blankOptions[0];
          if (shown) {
            descriptor.blankShows = shown.value;
          }
        }
        if (item.columns) {
          descriptor.columns = item.columns;
        }
      }
      if (item.fieldType === 'textarea') {
        descriptor.rows = 2;
      }

      if (item.fieldType === 'button-action') {
        descriptor.buttonLabel = item.buttonLabel;
        descriptor.action = item.mapping && _this._questionnaireActions[item.mapping.action];
      } else if (item.fieldType !== 'heading') {
        descriptor.function = _this._resolveQuestionnaireSetter(item.linkId);
      }

      if (item.fieldType === 'heading') {
        enclosingGroupKeys[item.linkId] = item.parentGroup ? item.parentGroup.key : null;
      } else if (!tab || tab.key !== LINKED_RECORD_TAB.key) {
        for (var key = item.parentGroup ? item.parentGroup.key : null; key && !groupsWithFields[key]; key = enclosingGroupKeys[key]) {
          groupsWithFields[key] = true;
        }
      }

      fields.push(descriptor);
    });

    // A tab or heading with no field left under it isn't shown - e.g. a group whose fields were
    // all regrouped onto the Linked Record tab (a host's instrument whose section headers become
    // groups, with all its fields linked; they're sub-headed there instead), or one holding
    // nothing the form can render. That also drops every heading on a left-out tab, which
    // NodeMenu would otherwise put at the form's root, on every tab. The Linked Record tab
    // always has its action buttons, and its headings are kept as-is (each is emitted just
    // before a regrouped item, except a linkedRecordSource group's own heading, which is kept
    // even if none of its items were regrouped).
    fields = fields.filter(function(field: any) {
      return field.type !== 'heading' || (field.tab && field.tab.key === LINKED_RECORD_TAB.key) || groupsWithFields[field.name];
    });
    var tabs = this._questionnaireConfig.tabs.filter(function(tab: any) {
      return fields.some(function(field: any) {
        return field.tab && field.tab.key === tab.key && field.type !== 'heading';
      });
    });
    if (recordLinkConfigured) {
      tabs.push(LINKED_RECORD_TAB);
    }

    return { fields: fields, tabs: tabs };
  }

  /**
   * Resolves the real Person setter method name for a Questionnaire linkId, using the same
   * priority `_buildFieldDescriptors()` uses when rendering the form: a reserved legend target
   * (disorders/candidate_genes/hpo_positive), then a mapsToField target, then the item's generic
   * synthesized `setQuestionnaireAnswer_<linkId>` setter. Also used by `importClinicalData` (see
   * design D2 of generalize-patient-provider-import) to dispatch imported answers generically.
   */
  _resolveQuestionnaireSetter(linkId: any): any {
    if (RESERVED_MAP_TARGETS.hasOwnProperty(linkId)) {
      // (e.g. a linked record's gene results: reserved, with or without a Questionnaire item)
      return RESERVED_MAP_TARGETS[linkId].setter;
    }
    if (RESERVED_LEGEND_TARGETS.hasOwnProperty(linkId)) {
      return RESERVED_LEGEND_TARGETS[linkId].setter;
    }
    var item = this._questionnaireConfig && this._questionnaireConfig.items.find(function(i: any) { return i.linkId === linkId; });
    if (item && item.mapping && item.mapping.kind === 'field') {
      return MAPS_TO_FIELD_TARGETS[item.mapping.field].setter;
    }
    return 'setQuestionnaireAnswer_' + linkId;
  }

  /**
   * Built-in named actions for `invokesAction` Questionnaire items (see design D17) - lifted
   * out of the old hardcoded `link_patient`/`import_from_record` button-action descriptors.
   */
  _questionnaireActions: any = {
    linkPatient: function(menu: any): void {
      var nodeId = menu.targetNode.getID();
      (window as any).editor.getPatientProvider().openPatientPickerModal(nodeId,
        function(patientRef: string, details: any) {
          var properties: any = { setLinkedPatientRef: patientRef, setFirstName: details.firstName };
          if (details.lastName)   properties.setLastName   = details.lastName;
          if (details.gender)     properties.setGender     = details.gender;
          if (details.birthDate)  properties.setBirthDate  = details.birthDate;
          if (details.lifeStatus) properties.setLifeStatus = details.lifeStatus;
          document.dispatchEvent(new CustomEvent('pedigree:node:setproperty', {
            detail: { nodeID: nodeId, properties: properties }
          }));
        }
      );
    },
    importClinicalData: function(menu: any): void {
      var nodeId = menu.targetNode.getID();
      var node = (window as any).editor.getView().getNode(nodeId);
      var patientRef = node && node.getLinkedPatientRef ? node.getLinkedPatientRef() : '';
      if (!patientRef) {
        return;
      }
      (window as any).editor.getPatientProvider().openClinicalImportModal(nodeId, patientRef,
        function(answers: {linkId: string, value: any}[]) {
          if (!answers || answers.length === 0) {
            return;
          }
          var n = (window as any).editor.getView().getNode(nodeId);
          var properties: any = {};
          answers.forEach(function(answer: any) {
            var linkId = answer.linkId;
            var setterName = (window as any).editor._resolveQuestionnaireSetter(linkId);
            if (RESERVED_LEGEND_TARGETS.hasOwnProperty(linkId)) {
              var target = RESERVED_LEGEND_TARGETS[linkId];
              var existing = (n && n[target.getter]) ? n[target.getter]().slice(0) : [];
              var existingIds = new Set(existing);
              var incoming = (answer.value || [])
                .filter(function(v: any) { return !existingIds.has(v.id); })
                .map(function(v: any) { return v.id; });
              properties[setterName] = existing.concat(incoming);
            } else {
              properties[setterName] = answer.value;
            }
          });
          document.dispatchEvent(new CustomEvent('pedigree:node:setproperty', {
            detail: { nodeID: nodeId, properties: properties }
          }));
        }
      );
    },
    linkRecord: function(menu: any): void {
      var nodeId = menu.targetNode.getID();
      var node = (window as any).editor.getView().getNode(nodeId);
      (window as any).editor.getRecordLinkProvider().openPicker(nodeId,
        function(recordRef: string, _details: any, answers?: {linkId: string, value: any}[]) {
          // The record's values come too if the provider sent them (link-record-brings-answers).
          (window as any).editor._applyLinkedRecord(nodeId, recordRef, answers, node);
        }
      );
    },
    createNewRecord: function(menu: any): void {
      var nodeId = menu.targetNode.getID();
      var node = (window as any).editor.getView().getNode(nodeId);
      (window as any).editor.getRecordLinkProvider().createNew(nodeId,
        function(recordRef: string, answers: {linkId: string, value: any}[]) {
          // Without answers (a provider that can't read the new record back), only the ref.
          (window as any).editor._applyLinkedRecord(nodeId, recordRef, answers, node);
        }
      );
    },
    editRecord: function(menu: any): void {
      var nodeId = menu.targetNode.getID();
      var node = (window as any).editor.getView().getNode(nodeId);
      var recordRef = node && node.getLinkedRecordRef ? node.getLinkedRecordRef() : '';
      if (!recordRef) {
        return;
      }
      (window as any).editor.getRecordLinkProvider().openEditor(nodeId,
        function(answers: {linkId: string, value: any}[]) {
          // recordRef as it was when editing began: if the node has since been relinked (or ids
          // shifted), these answers belong to a different record and aren't applied.
          (window as any).editor._dispatchLinkedRecordRefresh(nodeId, answers, recordRef);
        }
      );
    }
  };

  /**
   * Dispatches an `{linkId, value}[]` answer bag through the same per-linkId setter-resolution
   * priority `importClinicalData` uses (see record-link-provider design D3) - shared by
   * `createNewRecord`/`editRecord`, which reuse the exact answer-bag shape and dispatch path
   * `generalize-patient-provider-import` established for patient-provider's onImported.
   */
  _dispatchQuestionnaireAnswers(nodeId: any, answers: {linkId: string, value: any}[]): void {
    if (!answers || answers.length === 0) {
      return;
    }
    var n = (window as any).editor.getView().getNode(nodeId);
    var properties: any = {};
    answers.forEach(function(answer: any) {
      var linkId = answer.linkId;
      var setterName = (window as any).editor._resolveQuestionnaireSetter(linkId);
      if (RESERVED_LEGEND_TARGETS.hasOwnProperty(linkId)) {
        var target = RESERVED_LEGEND_TARGETS[linkId];
        var existing = (n && n[target.getter]) ? n[target.getter]().slice(0) : [];
        var existingIds = new Set(existing);
        var incoming = (answer.value || [])
          .filter(function(v: any) { return !existingIds.has(v.id); })
          .map(function(v: any) { return v.id; });
        properties[setterName] = existing.concat(incoming);
      } else {
        properties[setterName] = answer.value;
      }
    });
    document.dispatchEvent(new CustomEvent('pedigree:node:setproperty', {
      detail: { nodeID: nodeId, properties: properties }
    }));
  }

  /**
   * Applies a linked record's answers (record-link-provider `onDone`/`onCreated`): the record's
   * changes since its last refresh are applied - set, cleared (only where the node still holds
   * the record's value) or, for legend lists, reconciled - and nothing entered in the diagram is
   * wiped. The answers are taken as the record's full state: a linkId left out drops from the
   * snapshot (without clearing the node). See linked-record-round-trip, and linkedRecordRefresh.ts for the rules. Unlike
   * _dispatchQuestionnaireAnswers (patient-provider's one-off import, which merges), only real
   * changes are sent, as one flagged event, and a refresh with no changes adds no undo step.
   */
  _dispatchLinkedRecordRefresh(nodeId: any, answers: {linkId: string, value: any}[], expectedRef?: string): void {
    var node = (window as any).editor.getView().getNode(nodeId);
    if (!node) {
      return;
    }
    if (expectedRef !== undefined && node.getLinkedRecordRef() !== expectedRef) {
      console.warn('Linked-record refresh for ' + expectedRef + ' skipped: node ' + nodeId + ' is now linked to "' + node.getLinkedRecordRef() + '"');
      return;
    }
    var changes = this._linkedRecordRefreshChanges(node, answers, false);
    if (!changes.valuesChanged && !changes.snapshotChanged) {
      return;
    }
    // Only the bookkeeping changed - nothing the user could see or want to undo.
    this._dispatchLinkedRecordChanges(nodeId, changes, undefined, !changes.valuesChanged);
  }

  /**
   * Links a node to `recordRef` (record-link-provider `onLinked`/`onCreated`). With `answers`, the
   * record's values are applied in the same event, so one undo removes the link and its values
   * together. For a different record than the node's current one, every value the record has is
   * applied, and the previous record's values are cleared where it has none - while the node
   * still holds them, so anything entered in the diagram stays (relinkRefreshInput). The snapshot
   * then becomes this record's. Re-linking the same record is an ordinary refresh. Without
   * `answers`, only the ref is stored (see _linkedRecordRefProperties).
   *
   * `expectedNode` is the node the action was started on: a provider may call back after an async
   * step, by when that node may be gone, or node IDs may have shifted so `nodeId` names someone else.
   */
  _applyLinkedRecord(nodeId: any, recordRef: string, answers: {linkId: string, value: any}[] | undefined, expectedNode?: any): void {
    var node = (window as any).editor.getView().getNode(nodeId);
    if (!node || (expectedNode !== undefined && node !== expectedNode)) {
      console.warn('Linking to ' + recordRef + ' skipped: node ' + nodeId + ' is no longer the person it was started on');
      return;
    }
    if (!Array.isArray(answers)) {
      document.dispatchEvent(new CustomEvent('pedigree:node:setproperty', {
        detail: { nodeID: nodeId, properties: this._linkedRecordRefProperties(nodeId, recordRef) }
      }));
      return;
    }
    var relink = (node.getLinkedRecordRef() || '') !== (recordRef || '');
    var changes = this._linkedRecordRefreshChanges(node, answers, relink);
    this._dispatchLinkedRecordChanges(nodeId, changes, recordRef, false);
  }

  /**
   * Sends a linked record's changes (from _linkedRecordRefreshChanges) as one flagged setproperty
   * event. With `recordRef` (linking), the ref goes ahead of the values, so the value setters'
   * events already see the node linked to this record, and the snapshot is always replaced;
   * otherwise it's sent only if it changed.
   */
  _dispatchLinkedRecordChanges(nodeId: any, changes: { properties: any, snapshot: any, snapshotChanged: boolean }, recordRef: string | undefined, noUndoRedo: boolean): void {
    var properties: any = {};
    if (recordRef !== undefined) {
      properties.setLinkedRecordRef = recordRef;
    }
    Object.keys(changes.properties).forEach(function(setter: string) { properties[setter] = changes.properties[setter]; });
    if (changes.snapshotChanged || recordRef !== undefined) {
      properties.setLinkedRecordSnapshot = changes.snapshot;
    }
    document.dispatchEvent(new CustomEvent('pedigree:node:setproperty', {
      detail: { nodeID: nodeId, properties: properties, linkedRecordRefresh: true, noUndoRedo: noUndoRedo }
    }));
  }

  /**
   * The setproperty changes a linked record's `answers` make to `node`, compared with the node's
   * snapshot (see _dispatchLinkedRecordRefresh) - or, for `relink` (a different record), with the
   * baseline relinkRefreshInput() makes from it: `properties` to send, the new `snapshot`, and
   * whether any values or the snapshot changed.
   */
  _linkedRecordRefreshChanges(node: any, answers: {linkId: string, value: any}[], relink: boolean): { properties: any, snapshot: any, valuesChanged: boolean, snapshotChanged: boolean } {
    var editor = (window as any).editor;
    var resolveSetter = function(linkId: string): string {
      return editor._resolveQuestionnaireSetter(linkId);
    };
    var current = function(setter: string): any {
      var getter = SETTER_TO_GETTER[setter] || setter.replace(/^set/, 'get');
      return typeof node[getter] === 'function' ? node[getter]() : undefined;
    };
    var itemFor = function(linkId: string): any {
      var config = editor._questionnaireConfig;
      return config && config.items.find(function(i: any) { return i.linkId === linkId; });
    };
    var isReserved = function(linkId: string): boolean {
      return RESERVED_LEGEND_TARGETS.hasOwnProperty(linkId);
    };
    // Reserved legends store sanitised IDs (terminology.sanitizeID, e.g. "HP:1" -> "HP_C_1"),
    // so compare through the same function; custom legend items store {system, code, display}.
    var sanitise = function(linkId: string, id: any): string {
      var terminology = editor.getQuestionnaireTerminology(linkId);
      var raw = id === undefined || id === null ? '' : String(id);
      return terminology && typeof terminology.sanitizeID === 'function' ? terminology.sanitizeID(raw) : raw;
    };
    // A legend entry may arrive as {id, name}, {system, code, display} or a plain code.
    var entryId = function(entry: any): string {
      if (entry && typeof entry === 'object') {
        return String(entry.id !== undefined && entry.id !== null ? entry.id : entry.code);
      }
      return String(entry);
    };
    var isLegend = function(linkId: string): boolean {
      var item = itemFor(linkId);
      return isReserved(linkId)
        || !!(item && item.mapping && (item.mapping.kind === 'legendCondition' || item.mapping.kind === 'legendObservation'));
    };
    var legendKey = function(linkId: string, entry: any): string {
      return isReserved(linkId) ? sanitise(linkId, entryId(entry)) : entryId(entry);
    };
    // Reserved maps (gene results) are keyed by a legend's IDs, compared as that legend keys them.
    var isMap = function(linkId: string): boolean {
      return RESERVED_MAP_TARGETS.hasOwnProperty(linkId);
    };
    var mapKey = function(linkId: string, key: string): string {
      return sanitise(RESERVED_MAP_TARGETS[linkId].keyedBy, key);
    };
    var mapValueUsable = function(linkId: string, value: any): boolean {
      return RESERVED_MAP_TARGETS[linkId].isUsable(value);
    };
    var previousSnapshot = node.getLinkedRecordSnapshot();
    var baseline = previousSnapshot;
    if (relink) {
      var input = relinkRefreshInput(answers || [], previousSnapshot, isLegend, legendKey, function(linkId: string, value: any): boolean {
        return isUnusableAnswer(resolveSetter(linkId), value);
      }, isMap, mapKey, mapValueUsable);
      answers = input.answers;
      baseline = input.snapshot;
    }
    // An answer for a linkId the effective Questionnaire doesn't declare has no setter on the node.
    var usable = (answers || []).filter(function(answer: any) {
      return answer && typeof node[resolveSetter(answer.linkId)] === 'function';
    });
    var result = computeLinkedRecordRefresh({
      answers: usable,
      resolveSetter: resolveSetter,
      isLegend: isLegend,
      legendKey: legendKey,
      legendSetterEntry: function(linkId: string, entry: any): any {
        if (isReserved(linkId)) {
          return entryId(entry);
        }
        // Custom legend items store {system, code, display}.
        if (entry && typeof entry === 'object') {
          var code = entryId(entry);
          return { system: entry.system, code: code, display: entry.display || entry.name || code };
        }
        return { code: String(entry), display: String(entry) };
      },
      current: current,
      isMap: isMap,
      mapKey: mapKey,
      mapValueUsable: mapValueUsable,
      snapshot: baseline
    });
    return {
      properties: result.properties,
      snapshot: result.snapshot,
      valuesChanged: result.valuesChanged,
      snapshotChanged: JSON.stringify(result.snapshot) !== JSON.stringify(previousSnapshot)
    };
  }

  /**
   * The setproperty payload for linking a node to `recordRef` without the record's answers: the
   * ref, plus a reset of the record snapshot when the ref actually changes (what one record sent
   * says nothing about another). Sent in one event so undo restores both. With answers,
   * _applyLinkedRecord replaces the snapshot instead.
   */
  _linkedRecordRefProperties(nodeId: any, recordRef: string): any {
    var node = (window as any).editor.getView().getNode(nodeId);
    var properties: any = { setLinkedRecordRef: recordRef };
    if (node && (node.getLinkedRecordRef() || '') !== (recordRef || '')) {
      properties.setLinkedRecordSnapshot = {};
    }
    return properties;
  }

  getQuestionnaireConfig(): any {
    return this._questionnaireConfig;
  }

  getQuestionnaireTerminology(linkId: any): any {
    switch (linkId) {
    case 'disorders':
      return this._disorderTerminology;
    case 'candidate_genes':
      return this._geneTerminology;
    case 'hpo_positive':
      return this._phenotypeTerminology;
    default:
      return this._questionnaireTerminologies[linkId];
    }
  }

  getQuestionnaireLegend(linkId: any): any {
    switch (linkId) {
    case 'disorders':
      return this._disorderLegend;
    case 'candidate_genes':
      return this._geneLegend;
    case 'hpo_positive':
      return this._phenotypeLegend;
    default:
      return this._questionnaireLegends[linkId];
    }
  }

  getNode(nodeID: any): any {
    return this.getView().getNode(nodeID);
  }

  flagClosing(isClosing: any): void {
    this._closing = isClosing;
  }

  getView(): any {
    return this._view;
  }

  getVersionUpdater(): any {
    return this._versionUpdater;
  }

  getGraph(): any {
    return this._graphModel;
  }

  getController(): any {
    return this._controller;
  }

  getActionStack(): any {
    return this._actionStack;
  }

  getNodetypeSelectionBubble(): any {
    return this._nodetypeSelectionBubble;
  }

  getSiblingSelectionBubble(): any {
    return this._siblingSelectionBubble;
  }

  getWorkspace(): any {
    return this._workspace;
  }

  getLegend(termType: any): any {
    switch (termType){
    case DisorderTermType:
      return this.getDisorderLegend();
    case PhenotypeTermType:
      return this.getPhenotypeLegend();
    case GeneTermType:
      return this.getGeneLegend();
    }
    console.log('Unknown term type ' + termType);
    return null;
  }

  getDisorderLegend(): any {
    return this._disorderLegend;
  }

  getPhenotypeLegend(): any {
    return this._phenotypeLegend;
  }

  getGeneLegend(): any {
    return this._geneLegend;
  }

  getFhirTerminologyHelper(): any {
    return this._fhirTerminologyHelper;
  }

  getPaper(): any {
    return this.getWorkspace().getPaper();
  }

  isReadOnlyMode(): any {
    if (this.isUnsupportedBrowser()) {
      return true;
    }
    return false;
  }

  isUnsupportedBrowser(): any {
    if (!document.implementation.hasFeature('http://www.w3.org/TR/SVG11/feature#BasicStructure', '1.1')) {
      return true;
    }
    if (!(window as any).JSON) {
      alert('Your browser is not supported and is unable to load and display any pedigrees.\n\n' +
                  'Suported browsers include Internet Explorer version 9 and higher, Safari version 4 and higher, '+
                  'Firefox version 3.6 and higher, Opera version 10.5 and higher, any version of Chrome and most '+
                  'other modern browsers (including mobile). IE8 is able to display pedigrees in read-only mode.');
      (window as any).stop && (window as any).stop();
      return true;
    }
    return false;
  }

  getSaveLoadEngine(): any {
    return this._saveLoadEngine;
  }

  getPatientProvider(): any {
    return this._patientProvider;
  }

  getRecordLinkProvider(): any {
    return this._recordLinkProvider;
  }

  getTemplateSelector(): any {
    return this._templateSelector;
  }

  getImportSelector(): any {
    return this._importSelector;
  }

  getExportSelector(): any {
    return this._exportSelector;
  }

  isAnyMenuVisible(): any {
    if (this.getNodeMenu().isVisible() || this.getNodeGroupMenu().isVisible() || this.getPartnershipMenu().isVisible()) {
      return;
    }
  }

  generateNodeMenu(): any {
    if (this.isReadOnlyMode()) {
      return null;
    }
    var built = this._buildFieldDescriptors();
    return new NodeMenu(built.fields, built.tabs);
  }

  getNodeMenu(): any {
    return this._nodeMenu;
  }

  generateNodeGroupMenu(): any {
    if (this.isReadOnlyMode()) {
      return null;
    }
    var _this = this;
    return new NodeMenu([
      {
        'name' : 'identifier',
        'label' : '',
        'type'  : 'hidden'
      },
      {
        'name' : 'gender',
        'label' : 'Gender',
        'type' : 'radio',
        'columns': 3,
        'values' : [
          { 'actual' : 'M', 'displayed' : 'Male' },
          { 'actual' : 'F', 'displayed' : 'Female' },
          { 'actual' : 'U', 'displayed' : 'Unknown' }
        ],
        'default' : 'U',
        'function' : 'setGender'
      },
      {
        'name' : 'numInGroup',
        'label': 'Number of persons in this group',
        'type' : 'select',
        'values' : [{'actual': 1, displayed: 'N'}, {'actual': 2, displayed: '2'}, {'actual': 3, displayed: '3'},
          {'actual': 4, displayed: '4'}, {'actual': 5, displayed: '5'}, {'actual': 6, displayed: '6'},
          {'actual': 7, displayed: '7'}, {'actual': 8, displayed: '8'}, {'actual': 9, displayed: '9'}],
        'function' : 'setNumPersons'
      },
      {
        'name' : 'external_ids',
        'label': 'Identifier(s)',
        'type' : 'text',
        'function' : 'setExternalID'
      },
      {
        'name' : 'disorders',
        'label' : 'Known disorders<br>(common to all individuals in the group)',
        'type' : 'disease-picker',
        'function' : 'setDisorders'
      },
      {
        'name' : 'comments',
        'label' : 'Comments',
        'type' : 'textarea',
        'rows' : 2,
        'function' : 'setComments'
      },
      {
        'name' : 'state',
        'label' : 'All individuals in the group are',
        'type' : 'radio',
        'values' : [
          { 'actual' : 'alive', 'displayed' : 'Alive' },
          { 'actual' : 'aborted', 'displayed' : 'Aborted' },
          { 'actual' : 'deceased', 'displayed' : 'Deceased' },
          { 'actual' : 'miscarriage', 'displayed' : 'Miscarriage' }
        ],
        'default' : 'alive',
        'function' : 'setLifeStatus'
      },
      {
        'name' : 'evaluatedGrp',
        'label' : 'Documented evaluation',
        'type' : 'checkbox',
        'function' : 'setEvaluated'
      },
      {
        'name' : 'adoption',
        'label' : 'Adoption',
        'type' : 'radio',
        'columns': 3,
        'values' : [
          { 'actual' : '', 'displayed' : 'Not adopted' },
          { 'actual' : 'in', 'displayed' : 'Adopted in' },
          { 'actual' : 'out', 'displayed' : 'Adopted out' }
        ],
        'default' : '',
        'function' : 'setAdoption'
      }
    ], []);
  }

  getNodeGroupMenu(): any {
    return this._nodeGroupMenu;
  }

  generatePartnershipMenu(): any {
    if (this.isReadOnlyMode()) {
      return null;
    }
    var _this = this;
    return new NodeMenu([
      {
        'label' : 'Heredity options',
        'name' : 'childlessSelect',
        'values' : [{'actual': 'none', displayed: 'None'},{'actual': 'childless', displayed: 'Childless'},{'actual': 'infertile', displayed: 'Infertile'}],
        'type' : 'select',
        'function' : 'setChildlessStatus'
      },
      {
        'name' : 'consangr',
        'label' : 'Consanguinity of this relationship',
        'type' : 'radio',
        'values' : [
          { 'actual' : 'A', 'displayed' : 'Automatic' },
          { 'actual' : 'Y', 'displayed' : 'Yes' },
          { 'actual' : 'N', 'displayed' : 'No' }
        ],
        'default' : 'A',
        'function' : 'setConsanguinity'
      },
      {
        'name' : 'broken',
        'label' : 'Separated',
        'type' : 'checkbox',
        'function' : 'setBrokenStatus'
      }
    ], [], 'relationship-menu');
  }

  getPartnershipMenu(): any {
    return this._partnershipMenu;
  }

  getOmimServiceUrl(): string {
    return this._omimServiceUrl;
  }

  getHpoServiceUrl(): string {
    return this._hpoServiceUrl;
  }

  convertGraphCoordToCanvasCoord(x: any, y: any): any {
    var scale = PedigreeEditorParameters.attributes.layoutScale;
    return { x: x * scale.xscale,
      y: y * scale.yscale };
  }

  _initialiseTerminology(termType: any, options: any): any {
    const defaultIdRegex = /.+/;
    const defaultSearchCount = 20;
    const defaultTermOptions: any = {
      'disorder': {
        'type' : 'CTSS',
        'ctssBaseUrl' : this._omimServiceUrl,
        'valueColumn' : 'id',
        'textColumn' : 'name'
      },
      'phenotype': {
        'type' : 'CTSS',
        'validIdRegex' : /^HP:(\d)+$/i,
        'ctssBaseUrl' : this._hpoServiceUrl,
        'valueColumn' : 'id',
        'textColumn' : 'name'
      },
      'gene': {
        'type' : 'Empty'
      }
    };

    if (options.hasOwnProperty(termType + 'Terminology')){
      return options[termType + 'Terminology'];
    }
    let resultTerminology: any;
    let termOptions = options.hasOwnProperty(termType + 'Options') ? options[termType + 'Options'] : Object.assign({}, defaultTermOptions[termType]);
    switch (termOptions.type){
    case 'CTSS':
      resultTerminology = new CTSSTerminology(termType,
        termOptions.validIdRegex ? termOptions.validIdRegex : defaultIdRegex,
        termOptions.searchCount ? termOptions.searchCount : defaultSearchCount,
        termOptions.ctssBaseUrl, termOptions.valueColumn, termOptions.textColumn);
      break;
    case 'FHIR':
      resultTerminology =  new FHIRTerminology(termType, termOptions.codeSystem,
        termOptions.validIdRegex ? termOptions.validIdRegex : defaultIdRegex,
        termOptions.searchCount ? termOptions.searchCount : defaultSearchCount,
        termOptions.fhirBaseUrl, termOptions.valueSet,
        termOptions.lookupAjaxOptions ? termOptions.lookupAjaxOptions : {},
        termOptions.searchAjaxOptions ? termOptions.searchAjaxOptions : {});
      break;
    case 'Bioportal':
      resultTerminology = new BioportalTerminology(termType,
        termOptions.validIdRegex ? termOptions.validIdRegex : defaultIdRegex,
        termOptions.searchCount ? termOptions.searchCount : defaultSearchCount,
        termOptions.bioportalBaseUrl, termOptions.ontology, termOptions.apiKey,
        termOptions.lookupAjaxOptions ? termOptions.lookupAjaxOptions : {},
        termOptions.searchAjaxOptions ? termOptions.searchAjaxOptions : {});
      break;
    case 'Delegating':
      resultTerminology = new DelegatingTerminology(termType,
        termOptions.validIdRegex ? termOptions.validIdRegex : defaultIdRegex,
        termOptions.searchCount ? termOptions.searchCount : defaultSearchCount,
        termOptions.lookupUrlFn, termOptions.processLookupResponseFn, termOptions.lookupAjaxOptionsFn,
        termOptions.searchUrlFn, termOptions.processSearchResponseFn, termOptions.searchAjaxOptionsFn);
      break;
    case 'Static':
      resultTerminology = new StaticTerminology(termType,
        termOptions.validIdRegex ? termOptions.validIdRegex : defaultIdRegex,
        termOptions.searchCount ? termOptions.searchCount : defaultSearchCount,
        termOptions.terms
      );
      break;
    case 'Empty':
      resultTerminology = new EmptyTerminology(termType,
        termOptions.validIdRegex ? termOptions.validIdRegex : defaultIdRegex,
        termOptions.searchCount ? termOptions.searchCount : defaultSearchCount);
      break;
    default:
      console.error('Unknown terminology type ' + termOptions.type);
      resultTerminology = new EmptyTerminology(termType, defaultIdRegex, defaultSearchCount);
    }
    return resultTerminology;
  }
}
