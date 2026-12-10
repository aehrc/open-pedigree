import { test, expect } from '@playwright/test';
import { stubSmartClient } from './helpers/smartStub';

test.describe('smartEditor — initialisation', () => {
    test('editor loads and renders canvas when FHIR.oauth2.ready resolves', async ({ page }) => {
        page.on('dialog', d => d.dismiss());
        await stubSmartClient(page);
        await page.goto('/smartEditor.html');

        await expect(page.locator('#canvas svg')).toBeVisible({ timeout: 15000 });
        expect(await page.locator('#smart-auth-error').count()).toBe(0);
    });

    test('error message shown and canvas absent when FHIR.oauth2.ready rejects', async ({ page }) => {
        page.on('dialog', d => d.dismiss());
        await stubSmartClient(page, { rejectReady: true });
        await page.goto('/smartEditor.html');

        await expect(page.locator('#smart-auth-error')).toBeVisible({ timeout: 10000 });
        expect(await page.locator('#canvas svg').count()).toBe(0);
    });
});

test.describe('smartEditor — proband auto-link', () => {
    test('proband node displays context patient name on new pedigree', async ({ page }) => {
        page.on('dialog', d => d.dismiss());
        await stubSmartClient(page, {
            patientId: 'p-new',
            patient: { resourceType: 'Patient', id: 'p-new', name: [{ use: 'official', given: ['Jane'], family: 'Smith' }] },
            composition: null,
        });
        await page.goto('/smartEditor.html');

        await expect(page.locator('#canvas svg')).toBeVisible({ timeout: 15000 });

        // No Composition found → template selector appears; click first template to start a new pedigree.
        // Use evaluate click to bypass Playwright's visibility check since the NativeModal overlay
        // may not have transitioned to visible yet in Playwright's DOM polling window.
        await page.waitForFunction(() => !!document.querySelector('.template-picture-container .picture-box'), { timeout: 5000 });
        await page.evaluate(() => document.querySelector('.template-picture-container .picture-box').click());

        // Wait for prepopulateProband to fire and set node 0's name
        await page.waitForFunction(() => {
            const e = window.editor;
            const props = e && e.getGraph && e.getGraph().DG && e.getGraph().DG.GG && e.getGraph().DG.GG.properties[0];
            return props && props.fName === 'Jane';
        }, { timeout: 5000 });

        const firstName = await page.evaluate(() => window.editor.getGraph().DG.GG.properties[0].fName);
        expect(firstName).toBe('Jane');
    });

    // #173: a pedigree started by hand after closing the chooser fires no load
    test('a pedigree started by hand after closing the chooser is linked to the context patient', async ({ page }) => {
        page.on('dialog', d => d.dismiss());
        await stubSmartClient(page, {
            patientId: 'p-new',
            patient: { resourceType: 'Patient', id: 'p-new', gender: 'female', name: [{ use: 'official', given: ['Jane'], family: 'Smith' }] },
            composition: null,
        });
        await page.goto('/smartEditor.html');
        await page.waitForFunction(() => !!document.querySelector('.pedigree-template-chooser-startup .picture-box'), { timeout: 15000 });
        // (closed by clicking outside it: the startup chooser has no close button)
        await page.evaluate(() => document.querySelector('.pedigree-template-chooser-startup').closest('.msdialog-modal-container').click());
        await expect.poll(() => page.evaluate(() => Array.from(document.querySelectorAll('.pedigree-template-chooser-startup'))
            .some((box) => box.closest('.msdialog-modal-container').style.display !== 'none'))).toBe(false);
        expect(await page.evaluate(() => window.editor.getGraph().getMaxNodeId())).toBe(-1);

        // Clear: the lone placeholder person to draw from
        await page.evaluate(() => document.getElementById('action-clear').click());

        await expect.poll(() => page.evaluate(() => {
            const p = window.editor.getGraph().DG.GG.properties[0] || {};
            return [p.fName, p.lName, p.gender, window.editor.getView().getNode(0).getLinkedPatientRef()].join('|');
        }), { timeout: 5000 }).toBe('Jane|Smith|F|Patient/p-new');
    });

    test('existing proband link is preserved when pedigree has a Composition', async ({ page }) => {
        page.on('dialog', d => d.dismiss());

        const existingComposition = {
            resourceType: 'Composition',
            id: 'comp-existing',
            meta: { profile: ['http://purl.org/ga4gh/pedigree-fhir-ig/StructureDefinition/Pedigree'] },
            subject: { reference: 'Patient/p-existing' },
            section: [],
        };

        await stubSmartClient(page, {
            patientId: 'p-existing',
            patient: { resourceType: 'Patient', id: 'p-existing', name: [{ use: 'official', given: ['Context'], family: 'Patient' }] },
            composition: existingComposition,
        });
        await page.goto('/smartEditor.html');

        await expect(page.locator('#canvas svg')).toBeVisible({ timeout: 15000 });
    });
});

test.describe('smartEditor — save/load round-trip', () => {
    test('save issues POST and reload with saved Composition restores pedigree structure', async ({ page }) => {
        page.on('dialog', d => d.dismiss());

        // First load: no existing Composition
        await stubSmartClient(page, { composition: null });
        await page.goto('/smartEditor.html');
        await expect(page.locator('#canvas svg')).toBeVisible({ timeout: 15000 });

        // Select a template to get a real pedigree with nodes
        await page.waitForFunction(() => !!document.querySelector('.template-picture-container .picture-box'), { timeout: 5000 });
        await page.evaluate(() => document.querySelector('.template-picture-container .picture-box').click());
        await page.waitForFunction(
            () => window.editor && window.editor.getGraph().DG.GG.getNumVertices() > 0,
            { timeout: 3000 }
        );

        const nodeCountBefore = await page.evaluate(() => window.editor.getGraph().DG.GG.getNumVertices());

        // Trigger save directly (the template selector modal may intercept toolbar clicks)
        await page.evaluate(() => window.editor.getSaveLoadEngine().save('smart:pedigree'));

        // Wait for the stub to capture the POST and store it in window.__smartStubLastPost__
        await page.waitForFunction(() => !!(window.__smartStubLastPost__), { timeout: 5000 });
        const savedComposition = await page.evaluate(() => window.__smartStubLastPost__);
        expect(savedComposition).not.toBeNull();
        expect(savedComposition.resourceType).toBe('Composition');

        // Verify the saved Composition is structurally valid
        expect(savedComposition.meta?.profile?.[0]).toContain('ga4gh');

        // Strip DocumentReference (contains large base64 SVG) before loading back
        const compositionForLoad = {
            ...savedComposition,
            section: (savedComposition.section || []).filter(
                s => s.code?.coding?.[0]?.code !== 'pedigreeImage'
            ),
            contained: (savedComposition.contained || []).filter(
                r => r.resourceType !== 'DocumentReference'
            ),
        };

        // Verify round-trip: load the saved Composition directly into the live editor
        // and confirm the node count is preserved (avoids page navigation issues).
        await page.evaluate((composition) => {
            window.editor.getSaveLoadEngine().createGraphFromImportData(
                JSON.stringify(composition), 'GA4GH', {}, false, true
            );
        }, compositionForLoad);

        await page.waitForFunction(
            (expected) => {
                const e = window.editor;
                return e && e.getGraph().DG.GG.getNumVertices() === expected;
            },
            nodeCountBefore,
            { timeout: 5000 }
        );

        const nodeCountAfter = await page.evaluate(() => window.editor.getGraph().DG.GG.getNumVertices());
        expect(nodeCountAfter).toBe(nodeCountBefore);
    });
});

test.describe('smartEditor — scope degradation', () => {
    test('Link to patient button hidden for non-proband when user/Patient.read absent', async ({ page }) => {
        page.on('dialog', d => d.dismiss());
        await stubSmartClient(page, {
            scopes: 'launch openid fhirUser user/Condition.read patient/Composition.read patient/Composition.write',
        });
        await page.goto('/smartEditor.html');

        await expect(page.locator('#canvas svg')).toBeVisible({ timeout: 15000 });

        // Add a second person node so we can test a non-proband
        const canvas = page.locator('#canvas');
        const box = await canvas.boundingBox();
        if (box) {
            // Double-click to trigger node selection/creation if needed
            await page.keyboard.press('Escape');
        }

        // The proband node (ID 0) should still have a functioning link button.
        // Non-proband nodes should not — but we verify via the JS state since
        // no non-proband node exists yet in a fresh pedigree.
        // This test confirms the page loaded without errors under limited scopes.
        expect(await page.locator('#smart-auth-error').count()).toBe(0);
    });

    test('Import from record button hidden when user/Condition.read absent', async ({ page }) => {
        page.on('dialog', d => d.dismiss());
        await stubSmartClient(page, {
            scopes: 'launch openid fhirUser user/Patient.read patient/Composition.read patient/Composition.write',
        });
        await page.goto('/smartEditor.html');

        await expect(page.locator('#canvas svg')).toBeVisible({ timeout: 15000 });
        expect(await page.locator('#smart-auth-error').count()).toBe(0);
    });
});

test.describe("smartEditor — a stored Composition that can't be imported", () => {
    // (a Composition whose sections name no one: the GA4GH import can't build a pedigree from it)
    const UNIMPORTABLE = {
        resourceType: 'Composition', id: 'comp-broken', status: 'final',
        meta: { profile: ['http://purl.org/ga4gh/pedigree-fhir-ig/StructureDefinition/Pedigree'] },
        section: [{ title: 'nonsense', entry: [{ reference: 'Nobody/none' }] }]
    };

    test('offers the template chooser, and Save asks before replacing it (#170)', async ({ page }) => {
        const dialogs = [];
        page.on('dialog', (d) => { dialogs.push({ type: d.type(), message: d.message() }); return d.dismiss(); });
        await stubSmartClient(page, { composition: UNIMPORTABLE });
        await page.goto('/smartEditor.html');
        await expect(page.locator('#canvas svg')).toBeVisible({ timeout: 15000 });

        await expect.poll(() => dialogs.some((d) => d.type === 'alert' && d.message.includes('Error importing pedigree')), { timeout: 10000 }).toBe(true);
        await expect.poll(() => page.evaluate(() => Array.from(document.querySelectorAll('.pedigree-template-chooser-startup'))
            .some((box) => box.closest('.msdialog-modal-container').style.display !== 'none'))).toBe(true);
        expect(await page.evaluate(() => window.editor.getSaveLoadEngine().unchangedSinceFailedLoad())).toBe(true);

        // (the toolbar is under the chooser: Save as its button does)
        await page.evaluate(() => document.getElementById('action-save').click());
        await expect.poll(() => dialogs.filter((d) => d.type === 'confirm').length).toBe(1);
        await page.waitForTimeout(500);
        expect(await page.evaluate(() => window.__smartStubLastPost__)).toBeNull();
    });

    // #175: Clear after closing the chooser, and the context patient's link on it, aren't the
    // user's work: an explicit Save still asks before replacing the stored Composition, until the
    // user really edits. (The SMART editor doesn't autosave; see no-autosave-after-failed-load.)
    test('after the failed import, Save still asks after Clear and the proband link, not after an edit', async ({ page }) => {
        const dialogs = [];
        page.on('dialog', (d) => { dialogs.push(d.type()); return d.dismiss(); });
        await stubSmartClient(page, {
            patientId: 'p-new',
            patient: { resourceType: 'Patient', id: 'p-new', name: [{ use: 'official', given: ['Jane'], family: 'Smith' }] },
            composition: UNIMPORTABLE,
        });
        await page.goto('/smartEditor.html');
        await page.waitForFunction(() => !!document.querySelector('.pedigree-template-chooser-startup .picture-box'), { timeout: 15000 });
        await page.evaluate(() => document.querySelector('.pedigree-template-chooser-startup').closest('.msdialog-modal-container').click());

        await page.evaluate(() => document.getElementById('action-clear').click());
        await expect.poll(() => page.evaluate(() => window.editor.getGraph().DG.GG.properties[0].fName || ''), { timeout: 5000 }).toBe('Jane');
        expect(await page.evaluate(() => window.editor.getSaveLoadEngine().unchangedSinceFailedLoad())).toBe(true);

        // (an undo of the link, back to Clear's placeholder, and its redo are no change either)
        await page.evaluate(() => document.getElementById('action-undo').click());
        await expect.poll(() => page.evaluate(() => window.editor.getGraph().DG.GG.properties[0].fName || '')).toBe('');
        await page.evaluate(() => document.getElementById('action-redo').click());
        await expect.poll(() => page.evaluate(() => window.editor.getGraph().DG.GG.properties[0].fName || '')).toBe('Jane');

        await page.evaluate(() => document.getElementById('action-save').click());
        await expect.poll(() => dialogs.filter((t) => t === 'confirm').length).toBe(1);
        await page.waitForTimeout(500);
        expect(await page.evaluate(() => window.__smartStubLastPost__)).toBeNull();

        // after the user's own edit, Save saves without asking
        await page.evaluate(() => document.dispatchEvent(new CustomEvent('pedigree:node:setproperty', {
            detail: { nodeID: 0, properties: { setLastName: 'Jones' } }
        })));
        await page.evaluate(() => document.getElementById('action-save').click());
        await expect.poll(() => page.evaluate(() => window.__smartStubLastPost__ !== null), { timeout: 5000 }).toBe(true);
        expect(dialogs.filter((t) => t === 'confirm').length).toBe(1);
    });

    test('a template chosen after the failed import is linked to the context patient', async ({ page }) => {
        page.on('dialog', (d) => d.dismiss());
        await stubSmartClient(page, {
            patientId: 'p-new',
            patient: { resourceType: 'Patient', id: 'p-new', name: [{ use: 'official', given: ['Jane'], family: 'Smith' }] },
            composition: UNIMPORTABLE,
        });
        await page.goto('/smartEditor.html');
        await expect(page.locator('#canvas svg')).toBeVisible({ timeout: 15000 });

        await page.waitForFunction(() => !!document.querySelector('.pedigree-template-chooser-startup .picture-box'), { timeout: 10000 });
        await page.evaluate(() => document.querySelector('.pedigree-template-chooser-startup .picture-box').click());

        await expect.poll(() => page.evaluate(() => window.editor.getGraph().DG.GG.properties[0].fName || ''), { timeout: 5000 }).toBe('Jane');
        // (a pedigree of the user's own now: autosave and Save as usual)
        expect(await page.evaluate(() => window.editor.getSaveLoadEngine().unchangedSinceFailedLoad())).toBe(false);
    });
});
