import { cloneObject, isBlankValue, Timer } from 'pedigree/model/helpers';
import PedigreeEditorParameters from 'pedigree/pedigreeEditorParameters';
import { parseLocalIsoDate } from 'pedigree/model/localDate';

// A node's ID once a change set's removals are applied (its removedInternally IDs, as the view
// renumbers them).
function idAfterRemovals(id: any, changeSet: any): any {
  var removed = (changeSet && changeSet.removedInternally) || [];
  return id - removed.filter((r: any) => r < id).length;
}

export default class Controller {
  constructor() {
    document.addEventListener('pedigree:graph:clear',               (e) => this.handleClearGraph(e));
    document.addEventListener('pedigree:undo',                      (e) => this.handleUndo(e));
    document.addEventListener('pedigree:redo',                      (e) => this.handleRedo(e));
    document.addEventListener('pedigree:node:remove',               (e) => this.handleRemove(e));
    document.addEventListener('pedigree:node:setproperty',          (e) => this.handleSetProperty(e));
    document.addEventListener('pedigree:node:modify',               (e) => this.handleModification(e));
    document.addEventListener('pedigree:person:drag:newparent',     (e) => this.handlePersonDragToNewParent(e));
    document.addEventListener('pedigree:person:drag:newpartner',    (e) => this.handlePersonDragToNewPartner(e));
    document.addEventListener('pedigree:person:drag:newsibling',    (e) => this.handlePersonDragToNewSibling(e));
    document.addEventListener('pedigree:person:newparent',          (e) => this.handlePersonNewParents(e));
    document.addEventListener('pedigree:person:newsibling',         (e) => this.handlePersonNewSibling(e));
    document.addEventListener('pedigree:person:newpartnerandchild', (e) => this.handlePersonNewPartnerAndChild(e));
    document.addEventListener('pedigree:partnership:newchild',      (e) => this.handleRelationshipNewChild(e));
  }

  handleUndo(event: any): void {
    editor.getActionStack().undo();
  }

  handleRedo(event: any): void {
    editor.getActionStack().redo();
  }

  handleClearGraph(event: any): void {
    // (a Clear of what a failed load left is no work of the user's: automatic saves stay held, #175)
    editor.getSaveLoadEngine().keepHoldThrough(() => {
      var changeSet = editor.getGraph().clearAll();
      editor.getView().applyChanges(changeSet, true);

      editor.getWorkspace().centerAroundNode(0, false);

      if (!event.detail?.noUndoRedo) {
        editor.getActionStack().addState( event );
      }
    });
  }

  handleRemove(event: any): void {
    var nodeID = event.detail.nodeID;

    var disconnectedList = editor.getGraph().getDisconnectedSetIfNodeRemoved(nodeID);

    var removeSelected = function() {
      try {
        var changeSet = editor.getGraph().removeNodes(disconnectedList);

        editor.getView().applyChanges(changeSet, true);

        var changeSet = editor.getGraph().improvePosition();
        editor.getView().applyChanges(changeSet, true);

        if (!event.detail?.noUndoRedo) {
          editor.getActionStack().addState( event );
        }
      } catch(err) {
      }
    };

    if (disconnectedList.length <= 1 || event.detail?.hasOwnProperty('noUndoRedo')) {
      removeSelected();
      return;
    }

    editor.getView().unmarkAll();
    for (var i = 0; i < disconnectedList.length; i++) {
      var nextHighlight = disconnectedList[i];
      editor.getView().getNode(nextHighlight).getGraphics().markPermanently();
    }

    var unhighlightSelected = function() {
      for (var i = 0; i < disconnectedList.length; i++) {
        var nextHighlight = disconnectedList[i];
        editor.getView().getNode(nextHighlight).getGraphics().unmark();
      }
    };

    if (window.confirm('All highlighted nodes will be removed. Do you want to proceed?')) {
      removeSelected();
    } else {
      unhighlightSelected();
    }
  }

  // Genes are set before their results, whatever order an event lists them in: a result needs its
  // gene listed (Person.setGeneResults), and the undo memo, built from these, keeps the same order.
  static _genesBeforeResults(properties: any): any {
    if (!properties || !properties.hasOwnProperty('setGenes') || !properties.hasOwnProperty('setGeneResults')) {
      return properties;
    }
    var ordered: any = { setGenes: properties.setGenes };
    for (var key in properties) {
      if (properties.hasOwnProperty(key) && key !== 'setGenes') {
        ordered[key] = properties[key];
      }
    }
    return ordered;
  }

  /**
   * Life status before adoption: whether a person can be adopted depends on whether they're a fetus,
   * so an event that has them born and adopted is judged on the life status it leaves.
   */
  static _lifeStatusBeforeAdoption(properties: any): any {
    if (!properties || !properties.hasOwnProperty('setLifeStatus')
      || !Controller.ADOPTION_SETTERS.some((setter) => properties.hasOwnProperty(setter))) {
      return properties;
    }
    var ordered: any = { setLifeStatus: properties.setLifeStatus };
    for (var key in properties) {
      if (properties.hasOwnProperty(key) && key !== 'setLifeStatus') {
        ordered[key] = properties[key];
      }
    }
    return ordered;
  }

  /** The adoption twins share: a born twin's (a fetus has none), or null for no born twin but these. */
  static _twinsAdoption(nodeID: any, except: any): any {
    var graph = editor.getGraph();
    if (graph.getTwinGroupId(nodeID) === null || graph.getTwinGroupId(nodeID) === undefined) {
      return null;
    }
    var born = graph.getAllTwinsSortedByOrder(nodeID).filter((twin: any) => twin !== except
      && !(editor.getView().getNode(twin).isFetus && editor.getView().getNode(twin).isFetus()));
    return born.length ? editor.getView().getNode(born[0]).getAdoption() : null;
  }

  handleSetProperty(event: any): void {
    var nodeID     = event.detail.nodeID;
    var node    = editor.getView().getNode(nodeID);
    var properties = Controller._lifeStatusBeforeAdoption(Controller._genesBeforeResults(Controller._orderDatePair(node, event.detail.properties)));
    var undoEvent  = {'eventName': event.type, 'memo': {'nodeID': nodeID, 'properties': cloneObject(properties)}};
    // Record each property's value from before this event only once: setters change other
    // properties as side effects (setLifeStatus clears the death date, and so on), so a later
    // write would store a value from part-way through the event and undo couldn't restore it.
    var remembered: any = {};
    var remember = function(setter: string, value: any): void {
      if (!remembered[setter]) {
        remembered[setter] = true;
        undoEvent.memo.properties[setter] = value;
      }
    };

    var changed = false;
    // A linked-record refresh (Pedigree._dispatchLinkedRecordRefresh) has already worked out the
    // real changes: compare strictly (0/''/false aren't "the same"). Twin-group rules apply as
    // usual.
    var isLinkedRecordRefresh = !!event.detail.linkedRecordRefresh;
    if (isLinkedRecordRefresh) {
      // Carried in the memo so undoing a refresh is also treated as one.
      (undoEvent.memo as any).linkedRecordRefresh = true;
    }

    var twinUpdate: any = undefined;
    var needUpdateAncestors = false;
    var needUpdateRelationship = false;
    var needUpdateAllRelationships = false;

    var changedValue = false;

    for (var propertySetFunction in properties) {
      if (properties.hasOwnProperty(propertySetFunction)) {
        var propValue = properties[propertySetFunction];
        // (any adoption code but in and out is "not adopted", as the setter takes it: so picking
        // "Not adopted" for someone who isn't is no change)
        if (propertySetFunction == 'setAdoption' && propValue !== 'in' && propValue !== 'out') {
          propValue = '';
        }

        if (!Controller._validatePropertyValue( nodeID, propertySetFunction, propValue)) {
          continue;
        }

        var propertyGetFunction =  propertySetFunction.replace('set','get');
        var oldValue = node[propertyGetFunction]();
        // A refresh compares strictly. Otherwise loosely, as ever - except that clearing a real
        // answer such as 0 (which == takes for '') is a change.
        var unchanged = isLinkedRecordRefresh
          ? oldValue === propValue
          : oldValue == propValue && isBlankValue(oldValue) === isBlankValue(propValue);
        if (unchanged) {
          continue;
        }

        if (Object.prototype.toString.call(oldValue) === '[object Array]') {
          oldValue = oldValue.slice(0);
        }

        remember(propertySetFunction, oldValue);

        if (propertySetFunction == 'setDeathDate' || propertySetFunction == 'setBirthDate') {
          if (propValue != '') {
            // 'YYYY-MM-DD' is that day here, not UTC midnight.
            var parsedDate = parseLocalIsoDate(propValue);
            if (parsedDate) {
              propValue = parsedDate.toDateString();
            }
          }
        }

        if (propertySetFunction == 'setLifeStatus') {
          remember('setDeathDate', node.getDeathDate());
          remember('setGestationAge', node.getGestationAge());
          remember('setBirthDate', node.getBirthDate());
          remember('setAdoption', node.getAdoption());
        }
        // Either direction's setter can clear the other: undo restores the direction as it was
        // (applied after the setter's own value, in the memo's key order).
        if (propertySetFunction == 'setAdopted' || propertySetFunction == 'setAdoptedOut') {
          remember('setAdoption', node.getAdoption());
        }
        if (propertySetFunction == 'setDeathDate') {
          remember('setLifeStatus', node.getLifeStatus());
        }
        // Dropping a gene drops its result: undo brings both back. Remembered here, before the
        // setters run (so before setGenes drops any result), and after setGenes in the memo's key
        // order, so undo restores the genes first and then their results.
        if (propertySetFunction == 'setGenes' && node.getGeneResults) {
          remember('setGeneResults', node.getGeneResults());
        }
        if (propertySetFunction == 'setDisorders') {
          remember('setCarrierStatus', node.getCarrierStatus());
        }
        if (propertySetFunction == 'setCarrierStatus') {
          remember('setDisorders', node.getDisorders().slice(0));
        }

        var field = propertySetFunction.replace(/^set/, '').toLowerCase();
        var adoptionBefore = node.getAdoption ? node.getAdoption() : '';
        var wasFetus = !!(node.isFetus && node.isFetus());
        node[propertySetFunction](propValue);
        // A fetal twin, when born, takes the adoption its twins share (it was skipped while a fetus).
        if (propertySetFunction == 'setLifeStatus' && wasFetus && !node.isFetus()) {
          var shared = Controller._twinsAdoption(nodeID, nodeID);
          if (shared) {
            node.setAdoption(shared);
          }
        }
        // (becoming a fetus clears an adoption: redraw the child lines and ancestors, as for any
        // change of adoption)
        if (node.getAdoption && node.getAdoption() !== adoptionBefore) {
          needUpdateAncestors = true;
        }
        document.dispatchEvent(new CustomEvent(`pedigree:person:set:${field}`, { detail: {
          'node': node,
          'value': propValue,
        }}));

        if (propertySetFunction == 'setDisorders') {
          var newDisorders = node[propertyGetFunction]();
          if (JSON.stringify(oldValue) == JSON.stringify(newDisorders)) {
            continue;
          }
        }

        // Bookkeeping, not a visible change: on its own it's no reason for an undo step.
        if (propertySetFunction != 'setLinkedRecordSnapshot') {
          changedValue = true;
        }

        if (propertySetFunction == 'setGender') {
          if (node.getMonozygotic()) {
            if (!twinUpdate) {
              twinUpdate = {};
            }
            twinUpdate[propertySetFunction] = propValue;
          }
        }

        if (propertySetFunction == 'setAdopted' || propertySetFunction == 'setAdoptedOut' || propertySetFunction == 'setAdoption') {
          // (also redraws every couple's child lines: an adopted-in child's is dashed)
          needUpdateAncestors = true;
          if (!twinUpdate) {
            twinUpdate = {};
          }
          twinUpdate[propertySetFunction] = propValue;
        }

        if (propertySetFunction == 'setMonozygotic') {
          needUpdateRelationship = true;
          if (!twinUpdate) {
            twinUpdate = {};
          }
          twinUpdate[propertySetFunction] = propValue;
        }

        if (propertySetFunction == 'setConsanguinity' || propertySetFunction == 'setBrokenStatus') {
          needUpdateRelationship = true;
        }

        if (propertySetFunction == 'setLostContact') {
          needUpdateAllRelationships = true;
        }
      }
    }

    if (twinUpdate) {
      var allTwins = editor.getGraph().getAllTwinsSortedByOrder(nodeID);
      for (var propertySetFunction in twinUpdate) {
        if (twinUpdate.hasOwnProperty(propertySetFunction)) {
          var propValue = twinUpdate[propertySetFunction];

          for (var i = 0; i < allTwins.length; i++) {
            var twin = allTwins[i];
            if (twin == nodeID) {
              continue;
            }
            var twinNode = editor.getView().getNode(twin);
            // (a fetus has no adoption)
            if (Controller.ADOPTION_SETTERS.indexOf(propertySetFunction) !== -1 && twinNode.isFetus && twinNode.isFetus()) {
              continue;
            }
            twinNode[propertySetFunction](propValue);
            var twinProperties = twinNode.getProperties();
            editor.getGraph().setProperties( twin, twinProperties );
          }
        }
      }
    }

    var allProperties = node.getProperties();
    editor.getGraph().setProperties( nodeID, allProperties );

    if (needUpdateAncestors) {
      var changeSet = editor.getGraph().updateAncestors();
      editor.getView().applyChanges(changeSet, true);
    }

    if (needUpdateAllRelationships) {
      var rels = editor.getGraph().getAllRelatedRelationships(nodeID);
      var changeSet: any = {'moved': rels};
      editor.getView().applyChanges(changeSet, true);
    }

    if (needUpdateRelationship) {
      var relID = editor.getGraph().isRelationship(nodeID) ? nodeID : editor.getGraph().getParentRelationship(nodeID);
      var changeSet: any = {'moved': [relID]};
      editor.getView().applyChanges(changeSet, true);
    }

    // (a longer name or comment can push the generation numerals further left)
    editor.getView().updateGenerationNumbering();

    editor.getNodeMenu().update();

    if (!event.detail?.noUndoRedo && changedValue) {
      editor.getActionStack().addState( event, undoEvent );
    }
  }

  handleModification(event: any): void {
    try {
      var nodeID        = event.detail.nodeID;
      var modifications = event.detail.modifications;

      var node = editor.getView().getNode(nodeID);

      for (var modificationType in modifications) {
        if (modifications.hasOwnProperty(modificationType)) {
          var modValue = modifications[modificationType];

          if (modificationType == 'addTwin') {
            var numNewTwins = modValue - 1;
            for (var i = 0; i < numNewTwins; i++ ) {
              // (twins share their adoption: their shared line of descent is drawn from it)
              var twinProperty: any = { 'gender': node.getGender() };
              // (a born twin's: added from a fetus, the new twin still shares its born twins' adoption)
              var shared = Controller._twinsAdoption(nodeID, null);
              var adoption = shared !== null ? shared : (node.getAdoption ? node.getAdoption() : '');
              if (adoption === 'in') {
                twinProperty['isAdopted'] = true;
              } else if (adoption === 'out') {
                twinProperty['isAdoptedOut'] = true;
              }
              var changeSet = editor.getGraph().addTwin( nodeID, twinProperty );
              editor.getView().applyChanges(changeSet, true);
            }
            node.assignProperties(editor.getGraph().getProperties(nodeID));
          }

        }
      }

      if (!event.detail?.noUndoRedo) {
        editor.getActionStack().addState( event );
      }

    } catch(err) {
    }
  }

  handlePersonDragToNewParent(event: any): void {
    var personID = event.detail.personID;
    var parentID = event.detail.parentID;
    if (!editor.getGraph().isPerson(personID) || !editor.getGraph().isValidID(parentID)) {
      return;
    }

    if (editor.getGraph().childrenMustBeAdopted(parentID)) {
      editor.getController().handleSetProperty( { 'detail': { 'nodeID': personID, 'properties': { 'setAdopted': true }, 'noUndoRedo': true } } );
    }

    try {
      var changeSet = editor.getGraph().assignParent(parentID, personID);
      editor.getView().applyChanges(changeSet, true);

      // (a couple's first child takes their placeholder's place, which shifts the IDs above it)
      var movedPersonID = idAfterRemovals(personID, changeSet);
      if (changeSet.moved.indexOf(movedPersonID) != -1) {
        editor.getWorkspace().centerAroundNode(movedPersonID, true);
      }

      if (!event.detail?.noUndoRedo) {
        editor.getActionStack().addState( event );
      }

    } catch(err) {
    }
  }

  handlePersonNewParents(event: any): any {
    var personID = event.detail.personID;
    if (!editor.getGraph().isPerson(personID)) {
      return;
    }

    var changeSet = editor.getGraph().addNewParents(personID);
    editor.getView().applyChanges(changeSet, true);

    if (!event.detail?.noUndoRedo) {
      editor.getActionStack().addState( event );
    }

    return changeSet['new'][0];
  }

  handlePersonNewSibling(event: any): void {
    var personID    = event.detail.personID;
    var childParams = event.detail.childParams ? cloneObject(event.detail.childParams) : {};
    var numTwins    = event.detail.twins ? event.detail.twins : 1;
    var numPersons  = event.detail.groupSize ? event.detail.groupSize : 0;

    var parentRelationship = editor.getGraph().getParentRelationship(personID);

    if (parentRelationship === null) {
      parentRelationship = editor.getController().handlePersonNewParents( { 'detail': { 'personID': personID, 'noUndoRedo': true } } );
    }

    if (event.detail.twins) {
      var nextEvent: any = { 'nodeID': personID, 'modifications': { 'addTwin': event.detail.twins }, 'noUndoRedo': true };
      editor.getController().handleModification( { 'detail': nextEvent } );
    } else {
      var nextEvent: any = { 'partnershipID': parentRelationship, 'childParams': childParams, 'noUndoRedo': true };
      if (event.detail.groupSize) {
        nextEvent['groupSize'] = event.detail.groupSize;
      }

      editor.getController().handleRelationshipNewChild( { 'detail': nextEvent } );
    }

    if (!event.detail?.noUndoRedo) {
      editor.getActionStack().addState( event );
    }
  }

  handlePersonDragToNewSibling(event: any): void {
    var sibling1 = event.detail.sibling1ID;
    var sibling2 = event.detail.sibling2ID;

    var parentRelationship = editor.getGraph().getParentRelationship(sibling1);
    if (parentRelationship == null) {
      parentRelationship = editor.getGraph().getParentRelationship(sibling2);
    }

    if (parentRelationship === null) {
      parentRelationship = editor.getController().handlePersonNewParents( { 'detail': { 'personID': sibling1, 'noUndoRedo': true } } );
    }

    if (editor.getGraph().getParentRelationship(sibling2) != parentRelationship) {
      editor.getController().handlePersonDragToNewParent( { 'detail': { 'personID': sibling2, 'parentID': parentRelationship, 'noUndoRedo': true } } );
    } else {
      editor.getController().handlePersonDragToNewParent( { 'detail': { 'personID': sibling1, 'parentID': parentRelationship, 'noUndoRedo': true } } );
    }

    if (!event.detail?.noUndoRedo) {
      editor.getActionStack().addState( event );
    }
  }

  handlePersonNewPartnerAndChild(event: any): void {
    var timer = new Timer();

    try {
      var personID    = event.detail.personID;
      if (!editor.getGraph().isPerson(personID)) {
        return;
      }
      var preferLeft  = event.detail.preferLeft;
      var childParams = event.detail.childParams ? cloneObject(event.detail.childParams) : {};
      var numTwins    = event.detail.twins ? event.detail.twins : 1;
      var numPersons  = event.detail.groupSize ? event.detail.groupSize : 0;

      if (editor.getGraph().isChildless(personID)) {
        childParams['isAdopted'] = true;
      }

      if (numPersons > 0) {
        childParams['numPersons'] = numPersons;
      }

      // (the partner handle asks for a partner only: the couple then has a placeholder child)
      var changeSet = editor.getGraph().addNewRelationship(personID, event.detail.withoutChild ? null : childParams, preferLeft, numTwins);
      editor.getView().applyChanges(changeSet, true);

      if (!event.detail?.noUndoRedo) {
        editor.getActionStack().addState( event );
      }

    } catch(err) {
    }

    timer.printSinceLast('=== Total new partner+child runtime: ');
  }

  handlePersonDragToNewPartner(event: any): void {
    var personID  = event.detail.personID;
    var partnerID = event.detail.partnerID;
    if (!editor.getGraph().isPerson(personID) || !editor.getGraph().isPerson(partnerID)) {
      return;
    }

    var node1 = editor.getView().getNode(personID);
    var node2 = editor.getView().getNode(partnerID);

    if (node1.getGender() == 'U' && node2.getGender() != 'U') {
      var gender1 = editor.getGraph().getOppositeGender(partnerID);
      node1.setGender(gender1);
      editor.getGraph().setProperties( personID, node1.getProperties() );
    } else if (node1.getGender() != 'U' && node2.getGender() == 'U') {
      var gender2 = editor.getGraph().getOppositeGender(personID);
      node2.setGender(gender2);
      editor.getGraph().setProperties( partnerID, node2.getProperties() );
    }

    // a couple with no children (a placeholder child): a child is added from the couple
    var changeSet = editor.getGraph().assignPartner(personID, partnerID, null);
    editor.getView().applyChanges(changeSet, true);

    if (!event.detail?.noUndoRedo) {
      editor.getActionStack().addState( event );
    }
  }

  handleRelationshipNewChild(event: any): void {
    var partnershipID = event.detail.partnershipID;
    if (!editor.getGraph().isRelationship(partnershipID)) {
      return;
    }

    var numTwins = event.detail.twins ? event.detail.twins : 1;

    var childParams = cloneObject(event.detail.childParams);
    if (editor.getGraph().childrenMustBeAdopted(partnershipID)) {
      childParams['isAdopted'] = true;
    }

    var numPersons = event.detail.groupSize ? event.detail.groupSize : 0;
    if (numPersons > 0) {
      childParams['numPersons'] = numPersons;
    }

    var changeSet = editor.getGraph().addNewChild(partnershipID, childParams, numTwins);
    editor.getView().applyChanges(changeSet, true);

    if (!event.detail?.noUndoRedo) {
      editor.getActionStack().addState( event );
    }
  }

  /**
   * setBirthDate rejects a birth date after the current death date, and setDeathDate a death
   * date before the current birth date - so when an event sets both (a linked-record refresh, an
   * undo replaying both, a form edit), apply the death date first if the new birth date is on or
   * after the current death date, otherwise the birth date first. Only the two dates are
   * reordered, where the first of them stands: other properties keep their positions - e.g. an
   * undo memo restores setLifeStatus before the dates, so restoring a fetus status (which clears
   * dates) doesn't wipe the dates just put back.
   */
  static _orderDatePair(node: any, properties: any): any {
    if (!node || !properties || !properties.hasOwnProperty('setBirthDate') || !properties.hasOwnProperty('setDeathDate')) {
      return properties;
    }
    var currentDeath = node.getDeathDate();
    var newBirth = parseLocalIsoDate(properties.setBirthDate);
    var deathFirst = !!(currentDeath && newBirth && newBirth.getTime() >= currentDeath.getTime());
    var ordered: any = {};
    var pair = deathFirst ? ['setDeathDate', 'setBirthDate'] : ['setBirthDate', 'setDeathDate'];
    Object.keys(properties).forEach(function(setter) {
      if (pair.indexOf(setter) === -1) {
        ordered[setter] = properties[setter];
      } else if (!ordered.hasOwnProperty(pair[0])) {
        ordered[pair[0]] = properties[pair[0]];
        ordered[pair[1]] = properties[pair[1]];
      }
    });
    return ordered;
  }

  static ADOPTION_SETTERS = ['setAdopted', 'setAdoptedOut', 'setAdoption'];

  static _validatePropertyValue(nodeID: any, propertySetFunction: any, propValue: any): any {
    if (propertySetFunction == 'setGender') {
      var possibleGenders = editor.getGraph().getPossibleGenders(nodeID);
      return possibleGenders[propValue];
    }
    if (Controller.ADOPTION_SETTERS.indexOf(propertySetFunction) !== -1 && editor.getGraph().isPerson(nodeID)) {
      // the direction this would leave: 'in', 'out' or '' (a yes/no false clears adopted in only)
      var node = editor.getView().getNode(nodeID);
      var resulting = propertySetFunction == 'setAdoption' ? propValue
        : propertySetFunction == 'setAdopted' ? (propValue ? 'in' : (node.isAdoptedOut() ? 'out' : ''))
          : (propValue ? 'out' : (node.isAdopted() ? 'in' : ''));
      // A fetus has no adoption.
      if (resulting !== '' && node.isFetus && node.isFetus()) {
        return false;
      }
      // A child of a childless or infertile couple is adopted in, and stays so.
      if (resulting !== 'in' && editor.getGraph().hasToBeAdopted(nodeID)) {
        return false;
      }
    }
    return true;
  }
}
