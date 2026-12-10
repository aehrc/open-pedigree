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

// save(): the default save POSTs to patientDataUrl, so with no host save and no patientDataUrl
// there is nowhere to save to - it must not POST to fetch(''), the page's own address. Close
// (with autosave on) and autosave both call save('') in such an editor.
describe('SaveLoadEngine.save', () => {
    let fetchSpy;
    let warned;

    beforeEach(() => {
        fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({});
        warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        document.body.innerHTML =
            '<div id="canvas"><svg><rect class="panning-background"></rect><g></g></svg></div>';
        // (jsdom has no layout, so no getBBox; the saved image's viewBox needs one)
        document.querySelector('#canvas svg').getBBox = () => ({ x: 0, y: 0, width: 10, height: 10 });
        globalThis.editor = {
            isAwaitingFirstLoad: () => false,
            getGraph: () => ({ toJSON: () => ({ people: [] }) }),
            getView: () => ({ withoutPatterns: (f) => f(), withoutGenerationNumbering: (f) => f() })
        };
    });

    afterEach(() => {
        vi.restoreAllMocks();
        delete globalThis.editor;
        document.body.innerHTML = '';
    });

    it('with no backend and no patientDataUrl, saves nothing and says why, once', () => {
        const engine = new SaveLoadEngine({});
        engine.save('');
        engine.save('');
        engine.save('');
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(warned).toHaveBeenCalledTimes(1);
        expect(warned).toHaveBeenCalledWith(expect.stringContaining('no backend and no patientDataUrl'));
    });

    it('with no backend but a patientDataUrl, POSTs to it', () => {
        new SaveLoadEngine({}).save('http://example.org/pedigree');
        expect(fetchSpy).toHaveBeenCalledWith('http://example.org/pedigree', expect.objectContaining({ method: 'POST' }));
    });

    it('with a backend, calls its save even without a patientDataUrl', () => {
        const save = vi.fn();
        new SaveLoadEngine({ save, load: vi.fn() }).save('');
        expect(save).toHaveBeenCalledTimes(1);
        expect(save.mock.calls[0][0]).toMatchObject({ patientDataUrl: '', jsonData: { people: [] } });
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('with a save that is not a function and no patientDataUrl, saves nothing', () => {
        new SaveLoadEngine({ save: 'not a function', load: vi.fn() }).save('');
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(warned).toHaveBeenCalledWith(expect.stringContaining('no backend and no patientDataUrl'));
    });
});

// A load that brings nothing offers the template chooser - but only on an empty canvas of the
// current editor: choosing a template replaces what is there (#158).
describe('SaveLoadEngine.load that brings nothing', () => {
    let fetchSpy;

    beforeEach(() => {
        TemplateSelector.mockClear();
        vi.spyOn(console, 'log').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        delete globalThis.editor;
    });

    // A backend whose load fails later, when the test says.
    function failingBackend() {
        const backend = { fail: null };
        backend.load = (args) => { backend.fail = args.onFailure; };
        return backend;
    }

    it("a backend's failure on an empty canvas offers the template chooser", () => {
        const backend = failingBackend();
        const engine = new SaveLoadEngine(backend);
        globalThis.editor = editorFor(engine, 0);
        engine.load('');
        backend.fail();
        expect(TemplateSelector).toHaveBeenCalledWith(true);
    });

    it("a backend's failure once the canvas has a pedigree offers nothing", () => {
        const backend = failingBackend();
        const engine = new SaveLoadEngine(backend);
        globalThis.editor = editorFor(engine, 0);
        engine.load('');
        globalThis.editor = editorFor(engine, 2);
        backend.fail();
        expect(TemplateSelector).not.toHaveBeenCalled();
    });

    it("a backend's failure once the editor has been replaced offers nothing", () => {
        const backend = failingBackend();
        const engine = new SaveLoadEngine(backend);
        globalThis.editor = editorFor(engine, 0);
        engine.load('');
        globalThis.editor = editorFor(new SaveLoadEngine({}), 0);
        backend.fail();
        expect(TemplateSelector).not.toHaveBeenCalled();
    });

    it('the default load, failing on an empty canvas, offers the template chooser', async () => {
        fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
        const engine = new SaveLoadEngine({});
        globalThis.editor = editorFor(engine, 0);
        engine.load('http://example.org/pedigree');
        await settle();
        expect(fetchSpy).toHaveBeenCalled();
        expect(TemplateSelector).toHaveBeenCalledWith(true);
    });

    it('the default load, failing once the canvas has a pedigree, offers nothing', async () => {
        fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
        const engine = new SaveLoadEngine({});
        globalThis.editor = editorFor(engine, 0);
        engine.load('http://example.org/pedigree');
        globalThis.editor = editorFor(engine, 2);
        await settle();
        expect(fetchSpy).toHaveBeenCalled();
        expect(TemplateSelector).not.toHaveBeenCalled();
    });

    it('the default load logs an error showing the template chooser, not left unhandled', async () => {
        vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        TemplateSelector.mockImplementationOnce(() => { throw new Error('no modal'); });
        const engine = new SaveLoadEngine({});
        globalThis.editor = editorFor(engine, 0);
        engine.load('http://example.org/pedigree');
        await settle();
        expect(logged).toHaveBeenCalledWith('Showing the template chooser failed', expect.any(Error));
    });

    // The default load's REST response: the pedigree as the text of <property name="data">.
    const restResponse = (data) => ({ text: () => Promise.resolve(`<doc><property name="data"><value>${data}</value></property></doc>`) });

    // An editor for `engine` whose canvas a failed draw clears to a lone placeholder (as the real
    // createGraphFromSerializedData does, returning false).
    function editorDrawing(engine, draws) {
        let nodes = 0;
        engine.createGraphFromSerializedData = vi.fn(() => { nodes = 1; return draws; });
        return {
            getSaveLoadEngine: () => engine,
            _graphIsEmpty: () => nodes === 0,
            getGraph: () => ({ toJSON: () => ({ nodes }) }),
            getVersionUpdater: () => ({ updateToCurrentVersion: (d) => d })
        };
    }

    it('the default load offers the template chooser after stored data that fails to draw, over the placeholder', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(restResponse('BROKEN'));
        const engine = new SaveLoadEngine({});
        globalThis.editor = editorDrawing(engine, false);
        engine.load('http://example.org/pedigree');
        await settle();
        expect(engine.createGraphFromSerializedData).toHaveBeenCalledWith('BROKEN');
        expect(TemplateSelector).toHaveBeenCalledWith(true);
    });

    it('the default load offers the template chooser after stored data whose drawing throws', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(restResponse('BROKEN'));
        const engine = new SaveLoadEngine({});
        globalThis.editor = editorDrawing(engine, false);
        // (part drawn, then the version updater throws)
        globalThis.editor.getVersionUpdater = () => ({ updateToCurrentVersion: () => {
            engine.createGraphFromSerializedData();
            throw new Error('unreadable version');
        } });
        engine.load('http://example.org/pedigree');
        await settle();
        expect(TemplateSelector).toHaveBeenCalledWith(true);
    });

    it('the default load offers nothing after stored data that draws', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(restResponse('GOOD'));
        const engine = new SaveLoadEngine({});
        globalThis.editor = editorDrawing(engine, true);
        engine.load('http://example.org/pedigree');
        await settle();
        expect(engine.createGraphFromSerializedData).toHaveBeenCalledWith('GOOD');
        expect(TemplateSelector).not.toHaveBeenCalled();
    });
});

describe('SaveLoadEngine.canSave', () => {
    it('is true with a patientDataUrl or a host save, false with neither', () => {
        expect(new SaveLoadEngine({}).canSave('')).toBe(false);
        expect(new SaveLoadEngine({}).canSave('http://example.org/pedigree')).toBe(true);
        expect(new SaveLoadEngine({ save: vi.fn(), load: vi.fn() }).canSave('')).toBe(true);
        expect(new SaveLoadEngine({ save: 'not a function' }).canSave('')).toBe(false);
    });
});

// After a stored pedigree that couldn't be drawn, an automatic save holds off while the canvas still
// holds just what the failure left - compared, so a change undone back to it is no change (#169).
describe('SaveLoadEngine.unchangedSinceFailedLoad', () => {
    let canvas;

    beforeEach(() => {
        canvas = { people: ['placeholder'] };
        globalThis.editor = { getGraph: () => ({ toJSON: () => canvas }) };
    });

    afterEach(() => {
        delete globalThis.editor;
    });

    it('is false until a load fails', () => {
        expect(new SaveLoadEngine({}).unchangedSinceFailedLoad()).toBe(false);
    });

    it('holds while the canvas is what the failed load left, then not once it changes', () => {
        const engine = new SaveLoadEngine({});
        engine.holdAfterFailedLoad();
        expect(engine.unchangedSinceFailedLoad()).toBe(true);
        canvas = { people: ['placeholder'] }; // (the same content, a new object: an undo or redo with nowhere to go)
        expect(engine.unchangedSinceFailedLoad()).toBe(true);
        canvas = { people: ['Mine'] };
        expect(engine.unchangedSinceFailedLoad()).toBe(false);
        // (and stays released: the user's pedigree, even if they later undo back to the placeholder)
        canvas = { people: ['placeholder'] };
        expect(engine.unchangedSinceFailedLoad()).toBe(false);
    });

    // #175: a Clear of what a failed load left, or a host linking that placeholder, isn't the
    // user's work - the hold stays, over the canvas it made too.
    it('keepHoldThrough holds the saves a change sets off, and the canvas it makes', () => {
        const engine = new SaveLoadEngine({});
        engine.holdAfterFailedLoad();
        const heldDuring = [];
        engine.keepHoldThrough(() => {
            canvas = { people: ['cleared placeholder'] };
            heldDuring.push(engine.unchangedSinceFailedLoad());
        });
        expect(heldDuring).toEqual([true]);
        expect(engine.unchangedSinceFailedLoad()).toBe(true);
        engine.keepHoldThrough(() => { canvas = { people: ['linked placeholder'] }; });
        // (an undo or redo between them is no change either)
        canvas = { people: ['placeholder'] };
        expect(engine.unchangedSinceFailedLoad()).toBe(true);
        canvas = { people: ['cleared placeholder'] };
        expect(engine.unchangedSinceFailedLoad()).toBe(true);
        // the user's own change ends it, as before
        canvas = { people: ['Mine'] };
        expect(engine.unchangedSinceFailedLoad()).toBe(false);
        canvas = { people: ['linked placeholder'] };
        expect(engine.unchangedSinceFailedLoad()).toBe(false);
    });

    it('keepHoldThrough without a hold (or once released) just runs the change', () => {
        const engine = new SaveLoadEngine({});
        const heldDuring = [];
        engine.keepHoldThrough(() => { heldDuring.push(engine.unchangedSinceFailedLoad()); });
        expect(heldDuring).toEqual([false]);

        engine.holdAfterFailedLoad();
        canvas = { people: ['Mine'] };
        engine.keepHoldThrough(() => {
            canvas = { people: ['cleared placeholder'] };
            heldDuring.push(engine.unchangedSinceFailedLoad());
        });
        expect(heldDuring).toEqual([false, false]);
        expect(engine.unchangedSinceFailedLoad()).toBe(false);
    });

    it("keepHoldThrough doesn't hold a canvas a change left when it threw, and nests", () => {
        const engine = new SaveLoadEngine({});
        engine.holdAfterFailedLoad();
        expect(() => engine.keepHoldThrough(() => { canvas = { people: ['half cleared'] }; throw new Error('draw'); })).toThrow('draw');
        expect(engine._keepingHold).toBe(false);
        expect(engine.unchangedSinceFailedLoad()).toBe(false);

        const nested = new SaveLoadEngine({});
        canvas = { people: ['placeholder'] };
        nested.holdAfterFailedLoad();
        const heldAfterInner = [];
        nested.keepHoldThrough(() => {
            nested.keepHoldThrough(() => {});
            canvas = { people: ['cleared placeholder'] };
            heldAfterInner.push(nested.unchangedSinceFailedLoad());
        });
        expect(heldAfterInner).toEqual([true]);
    });

    it("keepHoldThrough doesn't hold the user's canvas during a failed draw's own clear", () => {
        const engine = new SaveLoadEngine({});
        engine.holdAfterFailedLoad();
        canvas = { people: ['Mine'] }; // (changed, though nothing has compared it yet)
        engine._clearingAfterFailedLoad = true;
        engine.keepHoldThrough(() => { canvas = { people: ['cleared placeholder'] }; });
        engine._clearingAfterFailedLoad = false;
        expect(engine.unchangedSinceFailedLoad()).toBe(false);
    });

    // An editor whose graph can't read anything (fromJSON throws), for createGraphFromSerializedData.
    function editorThatCantDraw(engine) {
        globalThis.alert = vi.fn();
        globalThis.editor = {
            getSaveLoadEngine: () => engine,
            getGraph: () => ({ fromJSON: () => { throw new Error('unreadable'); }, toJSON: () => ({ people: [] }) }),
            getVersionUpdater: () => ({ updateToCurrentVersion: (d) => d })
        };
    }

    it('holds after a stored pedigree fails to draw, not after an undo or a template does', () => {
        const engine = new SaveLoadEngine({});
        editorThatCantDraw(engine);
        // (an undo's reload, a chosen template: createGraphFromSerializedData on its own)
        expect(engine.createGraphFromSerializedData('{}', true)).toBe(false);
        expect(engine.unchangedSinceFailedLoad()).toBe(false);
        // (a stored pedigree: through _displayData, every backend load's onSuccess)
        expect(engine._displayData('{}')).toBe(false);
        expect(engine.unchangedSinceFailedLoad()).toBe(true);
        delete globalThis.alert;
    });
});

