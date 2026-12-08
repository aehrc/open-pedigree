import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('pedigree/view/templateSelector', () => ({ default: vi.fn() }));

import TemplateSelector from 'pedigree/view/templateSelector';
import SaveLoadEngine from 'pedigree/saveLoadEngine';

// The editor whose engine this is, with `nodes` people on its canvas.
function editorFor(engine, nodes) {
    return { getSaveLoadEngine: () => engine, _graphIsEmpty: () => nodes === 0 };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// load() with no patientDataUrl: a host's own load is asked for the pedigree; with none there is
// nothing to load, so the template chooser goes up once the constructor is done - no fetch.
describe('SaveLoadEngine.load without a patientDataUrl', () => {
    let fetchSpy;

    beforeEach(() => {
        TemplateSelector.mockClear();
        fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ text: () => Promise.resolve('') });
    });

    afterEach(() => {
        fetchSpy.mockRestore();
        delete globalThis.editor;
    });

    it('with no backend, shows the template chooser after the constructor and fetches nothing', async () => {
        const engine = new SaveLoadEngine({});
        globalThis.editor = editorFor(engine, 0);
        expect(engine._customBackend).toBe(false);
        engine.load('');
        expect(TemplateSelector).not.toHaveBeenCalled();
        await settle();
        expect(TemplateSelector).toHaveBeenCalledWith(true);
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('with no backend, shows no chooser when the host has put a pedigree on the canvas meanwhile', async () => {
        const engine = new SaveLoadEngine({});
        globalThis.editor = editorFor(engine, 0);
        engine.load('');
        globalThis.editor = editorFor(engine, 3);
        await settle();
        expect(TemplateSelector).not.toHaveBeenCalled();
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('with no backend, shows no chooser when the editor has been replaced meanwhile', async () => {
        const engine = new SaveLoadEngine({});
        globalThis.editor = editorFor(engine, 0);
        engine.load('');
        globalThis.editor = editorFor(new SaveLoadEngine({}), 0);
        await settle();
        expect(TemplateSelector).not.toHaveBeenCalled();
    });

    it('with a backend, asks it for the pedigree', async () => {
        const load = vi.fn();
        const engine = new SaveLoadEngine({ load, save: vi.fn() });
        expect(engine._customBackend).toBe(true);
        engine.load('');
        await settle();
        expect(load).toHaveBeenCalledTimes(1);
        expect(TemplateSelector).not.toHaveBeenCalled();
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('a load that is not a function is not used, and nothing is fetched without a patientDataUrl', async () => {
        const engine = new SaveLoadEngine({ load: 'not a function', save: vi.fn() });
        globalThis.editor = editorFor(engine, 0);
        expect(engine._customBackend).toBe(false);
        expect(typeof engine._loadFunction).toBe('function');
        engine.load('');
        await settle();
        expect(TemplateSelector).toHaveBeenCalledWith(true);
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('a load that is not a function falls back to the default load with a patientDataUrl', async () => {
        const engine = new SaveLoadEngine({ load: 'not a function', save: vi.fn() });
        globalThis.editor = editorFor(engine, 0);
        expect(() => engine.load('http://example.org/pedigree')).not.toThrow();
        expect(fetchSpy).toHaveBeenCalledWith('http://example.org/pedigree', { method: 'GET' });
    });

    it('an error showing the template chooser is logged, not left unhandled', async () => {
        const engine = new SaveLoadEngine({});
        globalThis.editor = editorFor(engine, 0);
        TemplateSelector.mockImplementationOnce(() => { throw new Error('no modal'); });
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        engine.load('');
        await settle();
        expect(logged).toHaveBeenCalledWith('Showing the template chooser failed', expect.any(Error));
        logged.mockRestore();
    });

    it('with a backend that has only a load, still asks it for the pedigree', async () => {
        const load = vi.fn();
        const engine = new SaveLoadEngine({ load });
        expect(engine._customBackend).toBe(true);
        engine.load('');
        await settle();
        expect(load).toHaveBeenCalledTimes(1);
        expect(TemplateSelector).not.toHaveBeenCalled();
    });
});
