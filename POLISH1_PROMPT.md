HarvestGate polish pass 1. Logo decision: option 1 mark (public/brand/mark-green.png and mark-white.png, transparent PNGs derived from Emmanuel's generated logo). Use mark-green in the header beside lowercase "harvestgate" wordmark, replacing the broken HG letters. Add favicon from the mark if straightforward (app/icon.png). Keep logo-option-1/2 jpgs in repo as brand source.

Fix verified defects from visual check:
- Secondary labels and footer disclaimer too small/muted: raise to readable sizes/contrast.
- Daily demand chart: add day labels and values (at least demand/committed on hover or small labels, axis readable).
- Gate arrival pills cramped: increase size/spacing, wrap cleanly on phone.
- Large empty band above footer on desktop: tighten layout spacing.
- Confirm bottom navigation on phone widths and no horizontal overflow at 390px in CSS.

Run npm run build, commit clearly, report. Do not deploy.
