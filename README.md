<img src="build/brand/pigeonslip-icon.svg" alt="Flockton pigeon logo" width="96" height="96">

# Sparrowtag

**Website:** https://sparrowtag.ravenburst.com · **Download:** [Sparrowtag-Portable.exe](https://github.com/matpitts13/sparrowtag/releases/latest/download/Sparrowtag-Portable.exe) (or the [installer](https://github.com/matpitts13/sparrowtag/releases/latest/download/Sparrowtag-Setup.exe))

A free Windows app that prints barcode and SKU labels for your products and storage bins. Part of [Flockton](https://flock-ton.ravenburst.com), free tools for small online sellers.

## Use it

1. **Add your products**, any mix of:
   - **Add item** and type the barcode value (a SKU like `MUG-BLU-12`, or a UPC), name, option and price.
   - **Import file…** (or drop a CSV on the window): a product export from Shopify (Products > Export), Etsy (Settings > Options > Download Data > Listings), eBay (Seller Hub > Listings > Download), or any spreadsheet saved as CSV. Sparrowtag picks the barcode, name, option and price columns when it recognises the headings; otherwise choose them from the lists. It remembers your choice for files like that one.
   - **Paste** rows copied from a spreadsheet (Ctrl+V anywhere outside a text box). With headings, they're used; without, each line is read as *barcode, name, price*.
2. Set **Labels** next to each item for how many to print.
3. **Choose your labels:** Avery 5160, 5161, 5163, 5167 or the same sizes from other brands, A4 L7160 or L7651, or a label-printer roll (2¼ × 1¼ in, 2 × 1 in, 4 × 6 in). For a partly used sheet, set **Start at label** or click a spot in the preview.
4. Click **Print labels** (Ctrl+P), keeping the scale at **100% / Actual size**, or **Save PDF** (Ctrl+S).

**Barcode types.** *Automatic* uses UPC-A or EAN-13 for valid 12- and 13-digit retail numbers and Code 128 for everything else (letters, digits and ordinary symbols, up to 48 characters). Choose UPC-A or EAN-13 to have an 11- or 12-digit number's check digit worked out. A wrong check digit, a character a barcode can't hold, or a number Excel shortened to `1.23E+11` is marked in red and left off the labels. Sparrowtag also warns when a code is too long to scan reliably on the chosen label size.

**Labels a little off?** Open **Line up with the sheet**, print the alignment test on plain paper, hold it over a label sheet against a window, and move everything right or down (in inches; negative moves left or up).

Your product list and settings are kept on this computer for next time; **Clear list** (click twice) empties it.

## Run from source

Needs Node.js 22 or newer.

```
npm install
npm start          # run the app
npm test           # unit tests (barcodes are checked with the ZXing barcode reader)
npm run smoke      # import the samples in test/fixtures, print every sheet to PDF, photograph and scan every label; writes .smoke/
npm run smoke -- products.csv   # try your own file
npm run dist       # build the Windows installer and portable .exe into dist/
```

## Privacy

Everything happens on your computer. The app has no network access, no accounts and no analytics.

## License

MIT. Font: IBM Plex Sans (SIL Open Font License). Not affiliated with Avery, Shopify, Etsy or eBay. Avery and its product numbers are trademarks of Avery Products Corporation, used only to name label sizes.
