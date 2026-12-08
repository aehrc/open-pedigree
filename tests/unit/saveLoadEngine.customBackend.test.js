import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('pedigree/view/templateSelector', () => ({ default: vi.fn() }));

import TemplateSelector from 'pedigree/view/templateSelector';
import SaveLoadEngine from 'pedigree/saveLoadEngine';

// load() with no patientDataUrl: a host's own backend is asked for the pedigree; with no backend
// there is nothing to load, so the template chooser goes up at once - no fetch.
describe('SaveLoadEngine.load without a patientDataUrl', () => {
    let fetchSpy;

    beforeEach(() => {
        TemplateSelector.mockClear();
        fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ text: () => Promise.resolve('') });
    });

    afterEach(() => {
        fetchSpy.mockRestore();
    });

    it('with no backend, shows the template chooser at once and fetches nothing', () => {
        const engine = new SaveLoadEngine({});
        expect(engine._customBackend).toBe(false);
        engine.load('');
        expect(TemplateSelector).toHaveBeenCalledWith(true);
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('with a backend, asks it for the pedigree', () => {
        const load = vi.fn();
        const engine = new SaveLoadEngine({ load, save: vi.fn() });
        expect(engine._customBackend).toBe(true);
        engine.load('');
        expect(load).toHaveBeenCalledTimes(1);
        expect(TemplateSelector).not.toHaveBeenCalled();
        expect(fetchSpy).not.toHaveBeenCalled();
    });
});
