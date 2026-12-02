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

// Run wmedian until it settles; returns the settled order. wmedian isn't guaranteed to converge
// in general (two orders can alternate), but this small fixture does; a fixture that doesn't
// would throw here rather than test anything.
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

  // From the settled ordering, try every swap of two vertices within a rank and run one pass:
  // whenever the pass moves anything, it must say so. Returns how many swaps it moved something
  // for, so a test can insist the pass was actually exercised.
  function checkEverySwap(DG, iter) {
    const settled = settle(DG, DG.order.copy());
    let reordered = 0;
    for (let rank = 1; rank <= DG.maxRank; rank++) {
      const len = settled.order[rank].length;
      for (let i = 0; i < len; i++) {
        for (let j = i + 1; j < len; j++) {
          const order = settled.copy();
          order.exchange(rank, i, j);
          const before = JSON.stringify(order.order);
          const changed = DG.wmedian(order, iter);
          if (JSON.stringify(order.order) !== before) {
            reordered++;
            expect(changed, `rank ${rank}, swap ${i}<->${j}`).toBe(true);
          }
        }
      }
    }
    return reordered;
  }

  // Even iterations sweep top to bottom, sorting each rank by the rank above it.
  it('returns true whenever its downward pass re-sorts a rank', () => {
    expect(checkEverySwap(positionedGraph(), 0)).toBeGreaterThan(0);
  });

  // Odd iterations sweep bottom to top, sorting each rank by the rank below it.
  it('returns true whenever its upward pass re-sorts a rank', () => {
    expect(checkEverySwap(positionedGraph(), 1)).toBeGreaterThan(0);
  });
});
