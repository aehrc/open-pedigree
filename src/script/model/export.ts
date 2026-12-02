import { PDFDocument, registerStdFonts } from 'pdfkit';
import { toBlob } from 'pdfkit/output';
import Helvetica from 'pdfkit/standard-fonts/Helvetica';
import HelveticaBold from 'pdfkit/standard-fonts/HelveticaBold';
import HelveticaOblique from 'pdfkit/standard-fonts/HelveticaOblique';
import HelveticaBoldOblique from 'pdfkit/standard-fonts/HelveticaBoldOblique';
import TimesRoman from 'pdfkit/standard-fonts/TimesRoman';
import TimesBold from 'pdfkit/standard-fonts/TimesBold';
import TimesItalic from 'pdfkit/standard-fonts/TimesItalic';
import TimesBoldItalic from 'pdfkit/standard-fonts/TimesBoldItalic';
import Courier from 'pdfkit/standard-fonts/Courier';
import CourierBold from 'pdfkit/standard-fonts/CourierBold';
import CourierOblique from 'pdfkit/standard-fonts/CourierOblique';
import CourierBoldOblique from 'pdfkit/standard-fonts/CourierBoldOblique';
import SVGtoPDF from 'svg-to-pdfkit';
import { saveAs } from 'file-saver';
import { pngSize, fitsCanvas, withDensity } from 'pedigree/model/pngDensity';
import GA4GHFHIRConverter from 'pedigree/GA4GHFHIRConverter';
import BaseGraph, { PLACEHOLDER_ID_PREFIX, isPlaceholderProperties } from 'pedigree/model/baseGraph';
import { generationNumbers } from 'pedigree/model/generationNumbers';

// pdfkit's browser build has no standard-font metrics until they're registered. The PDF export's
// legend uses Helvetica, and svg-to-pdfkit maps the drawing's text onto these twelve.
registerStdFonts(Helvetica, HelveticaBold, HelveticaOblique, HelveticaBoldOblique,
  TimesRoman, TimesBold, TimesItalic, TimesBoldItalic,
  Courier, CourierBold, CourierOblique, CourierBoldOblique);

var PedigreeExport = function () {
};

PedigreeExport.prototype = {
};

//===============================================================================================

/*
 *  PED format:
 *  (from http://pngu.mgh.harvard.edu/~purcell/plink/data.shtml#ped)
 *   Family ID
 *   Individual ID
 *   Paternal ID
 *   Maternal ID
 *   Sex (1=male; 2=female; other=unknown)
 *   Phenotype
 *
 *   Phenotype, by default, should be coded as:
 *      -9 missing
 *       0 missing
 *       1 unaffected
 *       2 affected
 */
PedigreeExport.exportAsPED = function(pedigree, idGenerationPreference) {
  var output = '';

  var familyID = 'OPENPED';

  var idToPedId = PedigreeExport.createNewIDs(pedigree, idGenerationPreference);

  for (var i = 0; i <= pedigree.GG.getMaxRealVertexId(); i++) {
    if (!pedigree.GG.isPerson(i)) {
      continue;
    }

    output += familyID + ' ' + idToPedId[i] + ' ';

    // mother & father
    var parents = pedigree.GG.getParents(i);
    if (parents.length > 0) {
      var father = parents[0];
      var mother = parents[1];

      if ( pedigree.GG.properties[parents[0]]['gender'] == 'F' ||
                pedigree.GG.properties[parents[1]]['gender'] == 'M' ) {
        father = parents[1];
        mother = parents[0];
      }
      output += idToPedId[father] + ' ' + idToPedId[mother] + ' ';
    } else {
      output += '0 0 ';
    }

    var sex = 3;
    if (pedigree.GG.properties[i]['gender'] == 'M') {
      sex = 1;
    } else if (pedigree.GG.properties[i]['gender'] == 'F') {
      sex = 2;
    }
    output += (sex + ' ');

    var status = -9; //missing
    if (pedigree.GG.properties[i].hasOwnProperty('carrierStatus')) {
      if (pedigree.GG.properties[i]['carrierStatus'] == 'affected' ||
               pedigree.GG.properties[i]['carrierStatus'] == 'carrier'  ||
               pedigree.GG.properties[i]['carrierStatus'] == 'presymptomatic') {
        status = 2;
      } else {
        status = 1;
      }
    }
    output += status + '\n';
  }

  return output;
};

PedigreeExport.exportAsPEDX = function(pedigree, idGenerationPreference, pedigreeImagesString) {
  const pedString = PedigreeExport.exportAsPED(pedigree, idGenerationPreference);

  let out = '<openpedigree>\n<ped>\n' + pedString + '</ped>\n';
  if (pedigreeImagesString){
    out = out + '<image>\n' + pedigreeImagesString + '</image>\n';
  }
  out = out + '</openpedigree>';
  return out;
}

/**
 * Export as DADA2 format.
 *
 * The DADA2 questionnaire collects 2 pieces of information about members:
 *   - life status
 *      - Alive
 *      - Deceased
 *      - Unborn
 *      - Stillborn
 *      - Miscarriage
 *      - Aborted
 *      - Adopted
 *   - Affected
 *      - Has DADA2 Symptoms
 *      - Has 1 Gene Change in ADA2
 *      - Has 2 Gene Changes in ADA2
 *      - Has Low ADA2 level
 *      - Has No ADA2 (zero)
 *      - Not Tested
 *      - Don't Know
 *  The format is based on PED, but there is a field for life status and adopted, and the phenotype
 *  mapping includes 0=missing; 1= unaffected; 2=affected; 3=Carrier; 4=Pre-symptomatic;-9=missing
 *
 *  First entry is the proband.
 *
 *  (0) Family ID
 *  (1) Individual ID
 *  (2) Paternal ID
 *  (3) Maternal ID
 *  (4) Sex (1=male; 2=female; other=unknown)
 *  (5) Affected (1= unaffected; 2=affected; 3=Carrier; 4=Pre-symptomatic;other=unaffected)
 *  (6) Life Status (1=Alive; 2=Deceased; 3=Unborn; 4=Stillborn; 5=Miscarriage; 6=Aborted; other/blank=Alive)
 *  (7) Adopted Outs (0=Not Adopted; 1=Adopted Out; other/blank=Not Adopted)
 *
 *  * @param inputText
 */

PedigreeExport.exportAsDADA2 = function(pedigree) {
  const idGenerationPreference = 'newid';
  var output = '';

  var familyID = 'DADA2';

  var idToPedId = PedigreeExport.createNewIDs(pedigree, idGenerationPreference);

  for (var i = 0; i <= pedigree.GG.getMaxRealVertexId(); i++) {
    if (!pedigree.GG.isPerson(i)) {
      continue;
    }

    output += familyID + ' ' + idToPedId[i] + ' ';

    // mother & father
    var parents = pedigree.GG.getParents(i);
    if (parents.length > 0) {
      var father = parents[0];
      var mother = parents[1];

      if ( pedigree.GG.properties[parents[0]]['gender'] == 'F' ||
          pedigree.GG.properties[parents[1]]['gender'] == 'M' ) {
        father = parents[1];
        mother = parents[0];
      }
      output += idToPedId[father] + ' ' + idToPedId[mother] + ' ';
    } else {
      output += '0 0 ';
    }

    var sex = 3;
    if (pedigree.GG.properties[i]['gender'] == 'M') {
      sex = 1;
    } else if (pedigree.GG.properties[i]['gender'] == 'F') {
      sex = 2;
    }
    output += (sex + ' ');

    var status = -9; //missing
    if (pedigree.GG.properties[i].hasOwnProperty('carrierStatus')) {
      //Affected (1= unaffected; 2=affected; 3=Carrier; 4=Pre-symptomatic;other=unaffected)
      if (pedigree.GG.properties[i]['carrierStatus'] == 'affected') {
        status = 2;
      } else if ( pedigree.GG.properties[i]['carrierStatus'] == 'carrier'){
        status = 3;
      } else if (pedigree.GG.properties[i]['carrierStatus'] == 'presymptomatic') {
        status = 4;
      } else {
        status = 1;
      }
    }
    output += status;

    var lifeStatus = 1; //missing
    if (pedigree.GG.properties[i].hasOwnProperty('lifeStatus')) {
      // Life Status (1=Alive; 2=Deceased; 3=Unborn; 4=Stillborn; 5=Miscarriage; 6=Aborted; other/blank=Alive)
      if (pedigree.GG.properties[i]['lifeStatus'] == 'deceased') {
        lifeStatus = 2;
      } else if ( pedigree.GG.properties[i]['lifeStatus'] == 'unborn'){
        lifeStatus = 3;
      } else if (pedigree.GG.properties[i]['lifeStatus'] == 'stillborn') {
        lifeStatus = 4;
      } else if (pedigree.GG.properties[i]['lifeStatus'] == 'miscarriage') {
        lifeStatus = 5;
      } else {
        lifeStatus = 1;
      }
    }
    output += ' ' + lifeStatus;

    // (the format's column is "Adopted Outs": adopted in has no place in it, and a fetus has no adoption)
    if (pedigree.GG.isAdoptedOut(i) && ['unborn', 'stillborn', 'miscarriage', 'aborted'].indexOf(pedigree.GG.properties[i]['lifeStatus']) === -1) {
      output += ' 1';
    }
    output += '\n';

  }

  return output;
};

PedigreeExport.exportAsDADA2X = function(pedigree, pedigreeImagesString) {
  const dada2String = PedigreeExport.exportAsDADA2(pedigree);

  let out = '<openpedigree>\n<dada2>\n' + dada2String + '</dada2>\n';
  if (pedigreeImagesString){
    out = out + '<image>\n' + pedigreeImagesString + '</image>\n';
  }
  out = out + '</openpedigree>';
  return out;
}
/* ===============================================================================================
 *
 * Creates and returns a JSON in the "GA4GH FHIR JSON" format
 *
 * ===============================================================================================
 */

// (no privacy setting: the strictest - see GA4GHFHIRConverter._exportAsFHIR)
PedigreeExport.exportAsGA4GH = function(pedigree, privacySetting = undefined, fhirPatientReference = null,
  pedigreeImage = null){
  return GA4GHFHIRConverter.exportAsFHIR(pedigree, privacySetting, fhirPatientReference, pedigreeImage);
};

// ===============================================================================================

/**
 * The pedigree as SVG, as the canvas draws it. With a privacy setting other than 'all' ('nopersonal'
 * or 'minimal') it's drawn de-identified first (no names, external IDs or dates; ages as bands;
 * people labelled by generation number; and for 'minimal' no comments - see
 * View.withDeidentifiedRendering), and the canvas is drawn as it was again afterwards.
 */
PedigreeExport.exportAsSVG = function(pedigree, privacySetting = 'all') {
  if (privacySetting === 'all') {
    return canvasAsSVG();
  }
  return editor.getView().withDeidentifiedRendering(privacySetting, canvasAsSVG);
};

// The canvas, serialised as SVG.
function canvasAsSVG() {
  // (a fill redraw still pending - entries just added or removed - is done first)
  var view = editor.getView && editor.getView();
  view && view.flushFillRedraw && view.flushFillRedraw();
  // Plain DOM calls: this was written against Prototype.js ($('canvas'), .down()), which is gone,
  // so every call threw - no SVG export, and no image embedded in a saved pedigree.
  var image = document.getElementById('canvas');
  var background = image.getElementsByClassName('panning-background')[0];
  var backgroundPosition;
  var backgroundParent;
  if (background){
    backgroundPosition = background.nextSibling;
    backgroundParent = background.parentNode;
    backgroundParent.removeChild(background);
  }
  var svgElement: any = image.firstElementChild;
  var bbox = svgElement.getBBox();
  // Serialised as XML (not innerHTML, which writes e.g. a non-breaking space as the HTML-only
  // entity &nbsp; - not valid XML, so the parse below would give an error page, not the image).
  // XMLSerializer writes characters XML 1.0 can't hold (control characters, lone surrogates) as
  // they are; they can't be drawn anyway, so leave them out.
  var pedigreeImage = new XMLSerializer().serializeToString(svgElement)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/xmlns:xlink=".*?"/, '')
    .replace(/width=".*?"/, '')
    .replace(/height=".*?"/, '')
    .replace(/viewBox=".*?"/, 'viewBox="' + bbox.x + ' ' + bbox.y + ' ' + bbox.width + ' ' + bbox.height + '" width="' + bbox.width + '" height="' + bbox.height + '" xmlns:xlink="http://www.w3.org/1999/xlink"');
  var context = window.location.href.replace(/&/g, '&amp;');
  pedigreeImage = pedigreeImage.split(context).join('');

  if (background){
    backgroundParent.insertBefore(background, backgroundPosition);
  }


  const parser = new DOMParser();
  const dom = parser.parseFromString(pedigreeImage, 'application/xml');
  if (dom.getElementsByTagName('parsererror').length > 0) {
    // Never hand back (or embed in a saved pedigree) an XML error page as the image.
    throw new Error('Could not build the pedigree SVG: ' + dom.getElementsByTagName('parsererror')[0].textContent);
  }

  function removeHiddenNodes(domNode) {
    let toRemove = [];
    for (let childNode of domNode.childNodes) {
      if (childNode.style && 'none' === childNode.style.display){
        toRemove.push(childNode);
      }
      else if (childNode.style && '0' == childNode.style.opacity && '0' == childNode.style.fillOpacity){
        toRemove.push(childNode);
      }
      else {
        removeHiddenNodes(childNode);
      }
    }
    for (let childNode of toRemove){
      domNode.removeChild(childNode);
    }
  }
  removeHiddenNodes(dom.getRootNode());

  const serializer = new XMLSerializer();
  return serializer.serializeToString(dom);
}



/**
 * The pedigree as a PNG at `dpi` (pedigree-patterns-and-png-export): the drawing SVG export gives
 * (privacy setting included), on white, rasterised at its size at 96 px per inch scaled by
 * dpi / 96, with the resolution recorded in the file. Resolves to the PNG; rejects when the drawing
 * is too large to rasterise at that resolution (suggesting a lower one) or can't be drawn.
 */
(PedigreeExport as any).exportAsPNG = function(pedigree, privacySetting = 'all', dpi = 300): Promise<Blob> {
  const svg = (PedigreeExport as any).exportAsSVG(pedigree, privacySetting);
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
  const width = parseFloat(root.getAttribute('width'));
  const height = parseFloat(root.getAttribute('height'));
  if (!(width > 0) || !(height > 0)) {
    return Promise.reject(new Error('The pedigree drawing has no size to draw (is it empty?).'));
  }
  const size = pngSize(width, height, dpi);
  const tooLarge = () => new Error('The pedigree is too large to draw as a ' + dpi + ' DPI PNG ('
    + size.width + ' x ' + size.height + ' pixels): choose a lower resolution.');
  if (!fitsCanvas(size)) {
    return Promise.reject(tooLarge());
  }
  return new Promise((resolve, reject) => {
    const failed = (err: any) => reject(new Error('The pedigree drawing could not be turned into a PNG: ' + ((err && err.message) || err)));
    const image = new Image();
    image.onerror = () => reject(new Error('The pedigree drawing could not be read as an image.'));
    image.onload = () => {
      // (anything thrown here, e.g. a canvas the browser won't read back, must still settle the export)
      try {
        draw();
      } catch (err) {
        failed(err);
      }
    };
    const draw = () => {
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext('2d');
      if (!context) {
        reject(tooLarge());
        return;
      }
      context.fillStyle = '#FFFFFF';
      context.fillRect(0, 0, size.width, size.height);
      context.drawImage(image, 0, 0, size.width, size.height);
      // (the callbacks run later, outside the catch in onload: each settles the export itself)
      canvas.toBlob((blob) => {
        try {
          if (!blob) {
            reject(tooLarge());
            return;
          }
          blob.arrayBuffer().then((buffer) => {
            try {
              resolve(new Blob([withDensity(new Uint8Array(buffer), dpi).buffer as ArrayBuffer], { type: 'image/png' }));
            } catch (err) {
              failed(err);
            }
          }, failed);
        } catch (err) {
          failed(err);
        }
      }, 'image/png');
    };
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
};

PedigreeExport.exportAsPDF = function(pedigree, privacySetting = 'all', pageSize = 'A4', layout = 'landscape', legendPos = 'TopRight'){
  var pedigreeImage = PedigreeExport.exportAsSVG(pedigree, privacySetting);

  let legend = [];
  let itemCount = 0;
  let container = document.getElementById('legend-container');
  let rgbRegex =/^rgb\(([0-9]+), ?([0-9]+), ?([0-9]+)\)$/;
  for (let c of container.childNodes){
    if (c.tagName !== 'DIV'){
      continue;
    }
    if (c.style && c.style.display === 'none'){
      continue;
    }

    let h2Array = c.getElementsByTagName('H2');
    let legendSection = {
      heading: '',
      items: []
    };
    legend.push(legendSection);
    let colour = null;
    let name = null;
    let cases = null;

    if (h2Array){
      legendSection.heading = h2Array[0].textContent;
    }
    for (let li of c.getElementsByTagName('li')){
      let colourArray = li.getElementsByClassName('disorder-color');
      // (with the Patterns toggle on, the swatch is its entry's pattern: drawn the same in the PDF)
      let pattern = (colourArray && colourArray[0] && colourArray[0].dataset.fillPattern !== undefined)
        ? parseInt(colourArray[0].dataset.fillPattern, 10) : undefined;
      if (colourArray){
        colour = colourArray[0].style.backgroundColor;
        if (colour.startsWith('#')){
          // already hex
        } else if (colour.startsWith('rgb(')){
          // rgb
          let colourSplit = rgbRegex.exec(colour);
          if (colourSplit != null){
            colour = '#' + parseInt(colourSplit[1]).toString(16) + parseInt(colourSplit[2]).toString(16) + parseInt(colourSplit[3]).toString(16);
          }
        }
      }
      let nameArray = li.getElementsByClassName('disorder-name');
      if (nameArray){
        name = nameArray[0].textContent;
      }
      let casesArray = li.getElementsByClassName('disorder-cases');
      if (casesArray){
        cases = casesArray[0].textContent;
      }

      legendSection.items.push({colour: colour, pattern: pattern, name: name, cases: cases});
      itemCount++;
    }
  }


  let compress = false;
  let doc = new PDFDocument({compress: compress, size: pageSize, layout: layout});

  // (before anything is drawn, so it collects all of the output; a failure while pdfkit writes
  // the document arrives here, after exportSelector's try/catch has gone, so say so here)
  toBlob(doc).then((blob) => saveAs(blob, 'open-pedigree.pdf'), (err) => {
    console.log('Error exporting the pedigree image', err);
    alert('The pedigree image could not be exported: ' + ((err && err.message) || err));
  });
  let headingCount = legend.length;

  // work out max width for text
  let maxWidth = 0;
  doc.save();
  for (let cat of legend){
    doc.fontSize(14);
    const hw = doc.widthOfString(cat.heading);
    if (hw > maxWidth){
      maxWidth = hw;
    }
    for (let item of cat.items) {
      doc.fontSize(10);
      const w = doc.widthOfString(item.name + ' (' + item.cases + ')');
      if (w > maxWidth) {
        maxWidth = w;
      }
    }
  }
  doc.restore();

  let lineOffset = 14;
  let catOffset = 2;
  let legendHeight = (lineOffset * (headingCount+itemCount)) + (headingCount*catOffset) + 10;
  let xOffset = 5;
  let yOffset = doc.page.height - legendHeight;
  let pedigreeXOffset = 5;
  let pedigreeYOffset = legendHeight;
  let pedigreeWidth = doc.page.width - 10;
  let pedigreeHeight = Math.max(doc.page.height - legendHeight, doc.page.height * 0.6);

  if (legendPos === 'TopLeft') {
    // easy one.
    xOffset = 5;
    yOffset = 5;
    pedigreeYOffset = legendHeight;
  } else if (legendPos === 'BottomLeft') {
    xOffset = 5;
    yOffset = doc.page.height - legendHeight;
    pedigreeYOffset = 5;
  } else if (legendPos === 'BottomRight') {
    xOffset = doc.page.width - (20 + maxWidth) ;
    yOffset = doc.page.height - legendHeight;
    pedigreeYOffset = 5;
  } else {
    // 'TopRight' default
    xOffset = doc.page.width - (20 + maxWidth) ;
    yOffset = 5;
    pedigreeYOffset = legendHeight;
  }


  for (let cat of legend){
    doc.save();
    doc.fontSize(14);
    doc.text(cat.heading, xOffset, yOffset, {lineBreak: false});
    yOffset += lineOffset;
    for (let item of cat.items){
      // console.log(item);
      doc.save();
      if (item.pattern !== undefined) {
        SVGtoPDF(doc, editor.getView().getFillPatternRegistry().swatchSVG(item.pattern, 8), xOffset, yOffset, { width: 8, height: 8 });
      } else {
        doc.rect(xOffset, yOffset, 8, 8).fill(item.colour, 1);
      }
      doc.restore();
      doc.fontSize(10);
      doc.text(item.name + ' (' + item.cases + ')', xOffset + 10, yOffset, {lineBreak: false});
      yOffset += lineOffset;
    }
    yOffset += catOffset;
    doc.restore();
  }

  let options = {
    warningCallback: (str)=>console.error(str),
    useCSS: false,
    assumePt: false,
    preserveAspectRatio: 'xMidYMid meet',
    // use at least 60% of height for image, this may overwrite the legend.
    height: pedigreeHeight,
    width: pedigreeWidth
  };

  SVGtoPDF(doc, pedigreeImage, pedigreeXOffset, pedigreeYOffset, options);
  doc.end();
  // doc.write('open-pedigree.pdf');
  return doc;
};


// ===============================================================================================

// TODO: convert internal properties to match public names and rename this to "supportedProperties"
PedigreeExport.internalToJSONPropertyMapping = {
  'proband':       'proband',
  'fName':         'firstName',
  'lName':         'lastName',
  'comments':      'comments',
  'twinGroup':     'twinGroup',
  'monozygotic':   'monozygotic',
  'isAdopted':     'adoptedIn',
  'evaluated':     'evaluated',
  'dob':           'birthDate',
  'dod':           'deathDate',
  'gestationAge':  'gestationAge',
  'lifeStatus':    'lifeStatus',
  'disorders':     'disorders',
  'ethnicities':   'ethnicities',
  'carrierStatus': 'carrierStatus',
  'externalID':    'externalId',
  'gender':        'sex',
  'numPersons':    'numPersons',
  'hpoTerms':      'hpoTerms',
  'candidateGenes':'candidateGenes',
  'lostContact':   'lostContact'
};

/*
 * Converts property name from external JSON format to internal - also helps to
 * support aliases for some terms and weed out unsupported terms.
 */
PedigreeExport.convertProperty = function(internalPropertyName, value) {

  if (!PedigreeExport.internalToJSONPropertyMapping.hasOwnProperty(internalPropertyName)) {
    return null;
  }

  var externalPropertyName = PedigreeExport.internalToJSONPropertyMapping[internalPropertyName];

  if (externalPropertyName == 'sex') {
    if (value == 'M') {
      value = 'male';
    } else if (value == 'F') {
      value = 'female';
    } else {
      value = 'unknown';
    }
  }

  return {'propertyName': externalPropertyName, 'value': value };
};

PedigreeExport.createNewIDs = function(pedigree, idGenerationPreference, maxLength) {
  var idToNewId = {};
  var usedIDs   = {};

  var nextUnusedID = 1;
  var nextPlaceholder = 1;
  // ('generation': each person's generation number, II-3, unique by construction)
  var generations = (idGenerationPreference == 'generation') ? generationNumbers(pedigree) : null;

  for (var i = 0; i <= pedigree.GG.getMaxRealVertexId(); i++) {
    if (!pedigree.GG.isPerson(i)) {
      continue;
    }

    // The hidden only child of a couple with no children (DynamicPositionedGraph.isPlaceholder):
    // formats that record only parents (PED, DADA2) can't hold such a couple, so it's written as a
    // row with a reserved ID, which PedigreeImport reads back as a placeholder.
    if (isPlaceholderProperties(pedigree.GG.type[i], pedigree.GG.properties[i])) {
      var placeholderID = PLACEHOLDER_ID_PREFIX + nextPlaceholder++;
      while (usedIDs.hasOwnProperty(placeholderID)) {
        placeholderID = PLACEHOLDER_ID_PREFIX + nextPlaceholder++;
      }
      idToNewId[i] = placeholderID;
      usedIDs[placeholderID] = true;
      continue;
    }

    var id: any = nextUnusedID++;
    if (generations && generations[i]) {
      nextUnusedID--;
      id = generations[i].label;
    } else if (idGenerationPreference == 'external' && pedigree.GG.properties[i].hasOwnProperty('externalID')) {
      nextUnusedID--;
      id = pedigree.GG.properties[i]['externalID'].replace(/\s/g, '_');
    } else if (idGenerationPreference == 'name' && pedigree.GG.properties[i].hasOwnProperty('fName')) {
      nextUnusedID--;
      id = pedigree.GG.properties[i]['fName'].replace(/\s/g, '_');
    }
    if (maxLength && id.length > maxLength) {
      id = id.substring(0, maxLength);
    }
    // (an ordinary person never gets a placeholder's reserved ID, which reads back as a placeholder)
    if (typeof id === 'string' && id.startsWith(PLACEHOLDER_ID_PREFIX)) {
      id = '_' + id;
    }
    while ( usedIDs.hasOwnProperty(id) ) {
      if (!maxLength || id.length < maxLength) {
        id = '_' + id;
      } else {
        id = nextUnusedID++;
      }
    }

    idToNewId[i] = id;
    usedIDs[id]  = true;
  }

  return idToNewId;
};

export default PedigreeExport;
