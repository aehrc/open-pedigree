import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('pedigree/model/export', () => ({
    default: {
        exportAsGA4GH: vi.fn().mockReturnValue(
            '{"resourceType":"Bundle","type":"document","entry":[{"fullUrl":"urn:uuid:comp-1","resource":{"resourceType":"Composition","id":"comp-1","section":[],"author":[]}}]}'
        )
    }
}));

vi.mock('pedigree/view/templateSelector', () => ({ default: vi.fn() }));

import TemplateSelector from 'pedigree/view/templateSelector';
import SmartFhirBackend, { bundleToContainedComposition } from 'pedigree/SmartFhirBackend';

const GA4GH_PROFILE = 'http://purl.org/ga4gh/pedigree-fhir-ig/StructureDefinition/Pedigree';

function makeClient(overrides = {}) {
    return {
        patient: { read: vi.fn().mockResolvedValue({ id: 'p1' }) },
        request: vi.fn(),
        state: {},
        ...overrides,
    };
}

function makeArgs(overrides = {}) {
    return {
        setSaveInProgress: vi.fn(),
        svgData: null,
        jsonData: '{}',
        patientDataUrl: '',
        onSuccess: vi.fn(),
        onFailure: vi.fn(),
        ...overrides,
    };
}

describe('SmartFhirBackend.load', () => {
    let sessionStorageData = {};

    beforeEach(() => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(k => sessionStorageData[k] ?? null);
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation((k, v) => { sessionStorageData[k] = v; });
        vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(k => { delete sessionStorageData[k]; });
        sessionStorageData = {};

        global.window = global.window || {};
        global.window.editor = undefined;
    });

    afterEach(() => vi.restoreAllMocks());

    it('calls onFailure when Composition bundle is empty', async () => {
        const client = makeClient({ request: vi.fn().mockResolvedValue({ entry: [] }) });
        const backend = new SmartFhirBackend(client);
        const args = makeArgs();

        backend.load(args);
        await new Promise(r => setTimeout(r, 20));

        expect(args.onFailure).toHaveBeenCalled();
    });

    it('calls onFailure when bundle has no entry property', async () => {
        const client = makeClient({ request: vi.fn().mockResolvedValue({}) });
        const backend = new SmartFhirBackend(client);
        const args = makeArgs();

        backend.load(args);
        await new Promise(r => setTimeout(r, 20));

        expect(args.onFailure).toHaveBeenCalled();
    });

    it('stores Composition ID in sessionStorage when Composition found', async () => {
        const composition = { resourceType: 'Composition', id: 'comp-42' };
        const client = makeClient({ request: vi.fn().mockResolvedValue({ entry: [{ resource: composition }] }) });
        const backend = new SmartFhirBackend(client);
        const args = makeArgs();

        backend.load(args);
        await new Promise(r => setTimeout(r, 20));

        expect(sessionStorageData['smart_composition_p1']).toBe('comp-42');
    });

    // The editor's save/load engine, whose import of the stored Composition succeeds, fails or
    // throws; `nodes` people already on the canvas.
    function editorImporting(imports, nodes = 0) {
        TemplateSelector.mockClear();
        const sle = {
            createGraphFromImportData: vi.fn(() => { if (imports === 'throws') throw new Error('odd Composition'); return imports; }),
            holdAfterFailedLoad: vi.fn()
        };
        global.window.editor = { getSaveLoadEngine: () => sle, _graphIsEmpty: () => nodes === 0 };
        return sle;
    }

    const storedComposition = (client) => makeClient({ request: vi.fn().mockResolvedValue({ entry: [{ resource: { resourceType: 'Composition', id: 'comp-42' } }] }), ...client });

    it("holds automatic saves and offers the templates when the stored Composition can't be imported", async () => {
        const sle = editorImporting(false);
        const args = makeArgs();

        await new SmartFhirBackend(storedComposition()).load(args);

        expect(sle.createGraphFromImportData).toHaveBeenCalledWith(JSON.stringify({ resourceType: 'Composition', id: 'comp-42' }), 'GA4GH', {}, false, true);
        expect(sle.holdAfterFailedLoad).toHaveBeenCalledTimes(1);
        expect(TemplateSelector).toHaveBeenCalledWith(true);
        expect(args.onFailure).not.toHaveBeenCalled();
    });

    it('holds and offers the templates when the import throws part-way, reporting it once', async () => {
        const sle = editorImporting('throws');
        const args = makeArgs();
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

        await new SmartFhirBackend(storedComposition()).load(args);

        expect(sle.holdAfterFailedLoad).toHaveBeenCalledTimes(1);
        expect(TemplateSelector).toHaveBeenCalledTimes(1);
        expect(args.onFailure).not.toHaveBeenCalled();
        expect(logged.mock.calls.filter((c) => String(c[0]).includes('load error'))).toEqual([]);
    });

    it("doesn't hold what the user drew before a stored Composition failed to import", async () => {
        const sle = editorImporting(false, 3);

        await new SmartFhirBackend(storedComposition()).load(makeArgs());

        expect(sle.holdAfterFailedLoad).not.toHaveBeenCalled();
    });

    it('neither holds nor offers templates when the stored Composition imports', async () => {
        const sle = editorImporting(true);
        const args = makeArgs();

        await new SmartFhirBackend(storedComposition()).load(args);

        expect(sle.createGraphFromImportData).toHaveBeenCalled();
        expect(sle.holdAfterFailedLoad).not.toHaveBeenCalled();
        expect(TemplateSelector).not.toHaveBeenCalled();
        expect(args.onFailure).not.toHaveBeenCalled();
    });

    it('returns a Promise settled once the load is done, so the editor keeps its cover up until then', async () => {
        let answer;
        const client = makeClient({ request: vi.fn(() => new Promise((resolve) => { answer = resolve; })) });
        const sle = editorImporting(true);

        let settled = false;
        const loading = new SmartFhirBackend(client).load(makeArgs()).then(() => { settled = true; });
        await new Promise(r => setTimeout(r, 20));
        expect(settled).toBe(false);

        answer({ entry: [{ resource: { resourceType: 'Composition', id: 'comp-42' } }] });
        await loading;
        expect(settled).toBe(true);
        expect(sle.createGraphFromImportData).toHaveBeenCalled();
    });

    it("doesn't call onFailure again when offering the templates itself fails", async () => {
        const client = makeClient({ request: vi.fn().mockResolvedValue({ entry: [] }) });
        const args = makeArgs({ onFailure: vi.fn(() => { throw new Error('chooser failed'); }) });
        vi.spyOn(console, 'error').mockImplementation(() => {});

        await new SmartFhirBackend(client).load(args);

        expect(args.onFailure).toHaveBeenCalledTimes(1);
    });

    it('offers the templates through onFailure with no editor to draw in', async () => {
        global.window.editor = undefined;
        const args = makeArgs();

        await new SmartFhirBackend(storedComposition()).load(args);

        expect(args.onFailure).toHaveBeenCalledTimes(1);
    });

    it('calls onFailure when client.request rejects', async () => {
        const client = makeClient({ request: vi.fn().mockRejectedValue(new Error('network fail')) });
        const backend = new SmartFhirBackend(client);
        const args = makeArgs();

        backend.load(args);
        await new Promise(r => setTimeout(r, 20));

        expect(args.onFailure).toHaveBeenCalled();
    });
});

describe('SmartFhirBackend.save', () => {
    let sessionStorageData = {};

    beforeEach(() => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(k => sessionStorageData[k] ?? null);
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation((k, v) => { sessionStorageData[k] = v; });
        sessionStorageData = {};

        global.window = global.window || {};
        global.window.editor = {
            getGraph: () => ({ DG: {} }),
        };

    });

    afterEach(() => vi.restoreAllMocks());

    it('POSTs on first save and stores Composition ID', async () => {
        const client = makeClient({
            request: vi.fn()
                .mockResolvedValueOnce({ id: 'p1' })
                .mockResolvedValueOnce({ id: 'new-comp-1' }),
        });
        client.patient.read = vi.fn().mockResolvedValue({ id: 'p1' });
        const backend = new SmartFhirBackend(client);
        const args = makeArgs();

        backend.save(args);
        await new Promise(r => setTimeout(r, 50));

        const requestCall = client.request.mock.calls.find(c => c[0] && c[0].method === 'POST');
        expect(requestCall).toBeTruthy();
        expect(requestCall[0].url).toBe('Composition');
    });

    it('PUTs on subsequent save when Composition ID in sessionStorage', async () => {
        sessionStorageData['smart_composition_p1'] = 'existing-comp-99';

        const client = makeClient({
            request: vi.fn().mockResolvedValue({ id: 'existing-comp-99' }),
        });
        client.patient.read = vi.fn().mockResolvedValue({ id: 'p1' });
        const backend = new SmartFhirBackend(client);
        const args = makeArgs();

        backend.save(args);
        await new Promise(r => setTimeout(r, 50));

        const requestCall = client.request.mock.calls.find(c => c[0] && c[0].method === 'PUT');
        expect(requestCall).toBeTruthy();
        expect(requestCall[0].url).toBe('Composition/existing-comp-99');
    });

    it('shows re-launch message on 401', async () => {
        const err401 = Object.assign(new Error('Unauthorized'), { status: 401 });
        const client = makeClient({
            request: vi.fn().mockRejectedValue(err401),
        });
        client.patient.read = vi.fn().mockResolvedValue({ id: 'p1' });
        const backend = new SmartFhirBackend(client);
        const args = makeArgs();

        backend.save(args);
        await new Promise(r => setTimeout(r, 50));

        const msg = document.getElementById('smart-relaunch-message');
        expect(msg).not.toBeNull();
        msg && msg.remove();
    });
});

describe('SmartFhirBackend.load — 401 handling', () => {
    beforeEach(() => {
        global.window = global.window || {};
        global.window.editor = undefined;
    });

    afterEach(() => vi.restoreAllMocks());

    it('shows re-launch message on 401 during load', async () => {
        const err401 = Object.assign(new Error('Unauthorized'), { status: 401 });
        const client = makeClient({ request: vi.fn().mockRejectedValue(err401) });
        const backend = new SmartFhirBackend(client);
        const args = makeArgs();

        backend.load(args);
        await new Promise(r => setTimeout(r, 20));

        const msg = document.getElementById('smart-relaunch-message');
        expect(msg).not.toBeNull();
        expect(args.onFailure).not.toHaveBeenCalled();
        msg && msg.remove();
    });

    it('calls onFailure (not relaunch) on non-401 load error', async () => {
        const err = new Error('network fail');
        const client = makeClient({ request: vi.fn().mockRejectedValue(err) });
        const backend = new SmartFhirBackend(client);
        const args = makeArgs();

        backend.load(args);
        await new Promise(r => setTimeout(r, 20));

        expect(args.onFailure).toHaveBeenCalled();
        expect(document.getElementById('smart-relaunch-message')).toBeNull();
    });
});

describe('bundleToContainedComposition', () => {
    const PATIENT_ID = 'test-patient';

    const makeBundle = (extra = {}) => ({
        resourceType: 'Bundle',
        type: 'document',
        entry: [
            {
                fullUrl: 'urn:uuid:comp-1',
                resource: {
                    resourceType: 'Composition',
                    id: 'comp-1',
                    section: [
                        { entry: [{ reference: 'urn:uuid:pat-1' }, { reference: 'urn:uuid:fmh-1' }] }
                    ],
                    author: [],
                    subject: {}
                }
            },
            {
                fullUrl: 'urn:uuid:pat-1',
                resource: { resourceType: 'Patient', id: 'ind-proband' }
            },
            {
                fullUrl: 'urn:uuid:fmh-1',
                resource: { resourceType: 'FamilyMemberHistory', id: 'fmh-father' }
            },
            ...(extra.entries || [])
        ]
    });

    it('extracts Composition and wraps other resources as contained', () => {
        const result = bundleToContainedComposition(makeBundle(), PATIENT_ID);
        expect(result.resourceType).toBe('Composition');
        expect(result.contained).toHaveLength(2);
        expect(result.contained.map((r) => r.resourceType).sort()).toEqual(['FamilyMemberHistory', 'Patient']);
    });

    it('rewrites section entry references to #id form', () => {
        const result = bundleToContainedComposition(makeBundle(), PATIENT_ID);
        const refs = result.section[0].entry.map((e) => e.reference);
        expect(refs).toEqual(['#ind-proband', '#fmh-father']);
    });

    it('sets subject and author from patientId', () => {
        const result = bundleToContainedComposition(makeBundle(), PATIENT_ID);
        expect(result.subject).toEqual({ reference: 'Patient/' + PATIENT_ID });
        expect(result.author).toEqual([{ display: 'Open Pedigree' }]);
    });

    it('also rewrites ResourceType/id style references', () => {
        const bundle = makeBundle();
        bundle.entry[0].resource.section[0].entry[0].reference = 'Patient/ind-proband';
        const result = bundleToContainedComposition(bundle, PATIENT_ID);
        expect(result.section[0].entry[0].reference).toBe('#ind-proband');
    });

    it('throws when no Composition entry in bundle', () => {
        const bundle = { resourceType: 'Bundle', entry: [
            { fullUrl: 'urn:uuid:pat-1', resource: { resourceType: 'Patient', id: 'p1' } }
        ]};
        expect(() => bundleToContainedComposition(bundle, PATIENT_ID)).toThrow('No Composition found');
    });

    it('assigns fallback id to resources without an id', () => {
        const bundle = makeBundle();
        delete bundle.entry[1].resource.id;
        const result = bundleToContainedComposition(bundle, PATIENT_ID);
        const patient = result.contained.find((r) => r.resourceType === 'Patient');
        expect(patient.id).toMatch(/^contained-/);
    });
});
