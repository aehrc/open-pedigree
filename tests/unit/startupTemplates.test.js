import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('pedigree/view/templateSelector', () => ({ default: vi.fn() }));

import TemplateSelector from 'pedigree/view/templateSelector';
import { offerStartupTemplates, startupChooserShowing } from 'pedigree/view/startupTemplates';

// The startup template chooser is offered only for the current editor, not over a pedigree (unless
// asked to, after a failed load), and never on top of a chooser already showing (#163).
describe('offerStartupTemplates', () => {
    const engine = {};
    let nodes;

    beforeEach(() => {
        TemplateSelector.mockClear();
        nodes = 0;
        globalThis.editor = { getSaveLoadEngine: () => engine, _graphIsEmpty: () => nodes === 0 };
    });

    afterEach(() => {
        delete globalThis.editor;
        document.body.innerHTML = '';
    });

    // A template chooser in the DOM as NativeModal builds it: showing or hidden, startup or the
    // Templates button's.
    function chooser(showing, startup = true) {
        document.body.innerHTML =
            `<div class="msdialog-modal-container" style="display: ${showing ? '' : 'none'}">` +
            `<div class="msdialog-box pedigree-template-chooser${startup ? ' pedigree-template-chooser-startup' : ''}"></div></div>`;
    }

    it('offers it on an empty canvas of the current editor', () => {
        offerStartupTemplates(engine);
        expect(TemplateSelector).toHaveBeenCalledWith(true);
    });

    it('not for an editor that has been replaced', () => {
        offerStartupTemplates({});
        expect(TemplateSelector).not.toHaveBeenCalled();
    });

    it('not over a pedigree, unless asked to', () => {
        nodes = 1;
        offerStartupTemplates(engine);
        expect(TemplateSelector).not.toHaveBeenCalled();
        offerStartupTemplates(engine, true);
        expect(TemplateSelector).toHaveBeenCalledTimes(1);
    });

    it('not for a replaced editor even when asked to over a pedigree', () => {
        offerStartupTemplates({}, true);
        expect(TemplateSelector).not.toHaveBeenCalled();
    });

    it('not on top of a chooser already showing; a hidden one does not count', () => {
        chooser(true);
        expect(startupChooserShowing()).toBe(true);
        offerStartupTemplates(engine);
        offerStartupTemplates(engine, true);
        expect(TemplateSelector).not.toHaveBeenCalled();

        chooser(false);
        expect(startupChooserShowing()).toBe(false);
        offerStartupTemplates(engine);
        expect(TemplateSelector).toHaveBeenCalledTimes(1);
    });

    it("not held back by the Templates button's chooser, which closes with Esc", () => {
        chooser(true, false);
        expect(startupChooserShowing()).toBe(false);
        offerStartupTemplates(engine);
        expect(TemplateSelector).toHaveBeenCalledTimes(1);
    });

    it('not without an editor', () => {
        delete globalThis.editor;
        offerStartupTemplates(engine);
        expect(TemplateSelector).not.toHaveBeenCalled();
    });
});
