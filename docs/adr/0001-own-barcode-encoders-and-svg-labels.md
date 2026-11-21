# ADR 0001: Our own barcode encoders, drawn as SVG on true-size HTML pages

**Date:** 2026-11-20
**Status:** Accepted

## Context

Sparrowtag prints barcode labels on Avery-style sheets and thermal rolls. Labels have to scan, land inside the die-cut label, and print sharp on cheap inkjets and 203 dpi thermal printers. Flockton apps have no runtime dependencies where they can avoid them, cost nothing and work offline.

## Options considered

1. **A barcode library (JsBarcode, bwip-js).** Pros: many symbologies, well tested. Cons: a runtime dependency for three symbologies; bwip-js is large; both draw to canvas or their own SVG, which we'd still have to fit to our label boxes.
2. **Our own encoders (Code 128 B/C, UPC-A, EAN-13) returning a row of modules, drawn as one SVG path stretched to the label.** Pros: about 200 lines, no dependency, vector output (sharp at any printer resolution), one drawing path for preview, print and PDF. Cons: we own the correctness.
3. **Raster labels (canvas at 300 dpi, like Thankfinch).** Pros: exact pixels. Cons: blurry or uneven bars on 203 dpi thermal printers after resampling; large print jobs.

## Decision

Option 2. Correctness is covered by checking every encoder with ZXing, a real barcode reader (a test-only dependency), and the smoke test photographs each rendered label at 300 dpi and scans it.

Pages are laid out in CSS inches from the published Avery measurements (sheets.js), printed with an `@page` rule at the sheet's size, and the label's text scales with container query units. A per-printer nudge (inches) fixes small feed offsets.

## Consequences

- Positive: no runtime dependencies; vector barcodes; the preview is the printout.
- Negative: only three symbologies. QR codes and GS1-128 would need more encoders.
- Follow-up: a real print on an inkjet and a thermal printer, scanned with a phone, before telling users the sheet measurements are exact.
