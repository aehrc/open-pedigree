import { describe, it, expect } from 'vitest';
import DynamicPositionedGraph from 'pedigree/model/dynamicGraph';

// PositionedGraph.wmedian() re-sorts each rank by the weighted median of its neighbours and
// reports whether it moved anything. ordering() uses that report to decide when to stop
// iterating, so it must be true whenever a rank was re-sorted. It used to compute
// `changed != this.sort_orders(...)` and throw the result away, so it always returned false.

// Two couples, a child each; the two children marry and have a child of their own.
const PED = [
  'F1 f1 0 0 1 1',
  'F1 m1 0 0 2 1',
  'F1 c1 f1 m1 1 1',
  'F1 f2 0 0 1 1',
  'F1 m2 0 0 2 1',
  'F1 c2 f2 m2 2 1',
  'F1 g c1 c2 1 1',
].join('\n');

function positionedGraph() {
  const graph = DynamicPositionedGraph.makeEmpty(10, 2);
  graph.fromImport(PED, 'ped', { externalIdMark: true });
  return graph.DG;
}

function personVertex(DG, ext) {
  for (let v = 0; v < DG.GG.getNumVertices(); v++) {
    if (DG.GG.isPerson(v) && DG.GG.properties[v].externalID === ext) {
      return v;
    }
  }
  throw new Error('no person ' + ext);
}

// Run wmedian until it settles; returns the settled order.
function settle(DG, order) {
  for (let iter = 0; iter < 50; iter++) {
    const changedDown = DG.wmedian(order, 2 * iter);
    const changedUp = DG.wmedian(order, 2 * iter + 1);
    if (!changedDown && !changedUp) {
      return order;
    }
  }
  throw new Error('wmedian never settled');
}

describe('PositionedGraph.wmedian reports whether it changed the ordering', () => {
  it('returns false once the ordering has settled', () => {
    const DG = positionedGraph();
    const order = settle(DG, DG.order.copy());
    expect(DG.wmedian(order, 0)).toBe(false);
    expect(DG.wmedian(order, 1)).toBe(false);
  });

  it('returns true when it re-sorts a rank that is out of median order', () => {
    const DG = positionedGraph();
    const order = settle(DG, DG.order.copy());

    // Swap the two founder couples' children, so each sits above the other couple.
    const c1 = personVertex(DG, 'c1');
    const c2 = personVertex(DG, 'c2');
    const rank = DG.ranks[c1];
    expect(DG.ranks[c2]).toBe(rank);
    order.exchange(rank, order.vOrder[c1], order.vOrder[c2]);
    const before = order.order[rank].slice();

    const changed = DG.wmedian(order, 0) || DG.wmedian(order, 1);

    expect(order.order[rank]).not.toEqual(before);
    expect(changed).toBe(true);
  });
});
