---
inclusion: fileMatch
fileMatchPattern: "src/ui/**/*"
---

# UI rules

Loaded only while editing `src/ui`.

- **Visual language comes from the mainframe era, not from a UI kit.** Punched cards for samples, green-bar fan-fold paper for program output, tombstones for paragraphs, column guides at 7 and 72 in the editor. No generic card grids, purple dark-mode, gradient washes or glow, all-caps eyebrow labels, emoji icons, or one-sided accent stripes.
- **Palette:** soot `#161412`, cast iron `#1f1c19`, bone `#ece3cf` for text, lantern `#f0a43a` for the live path and actions, bruise `#a58ad0` for dead code, blood `#e0745c` for errors, paper `#f4eedc` with green bars `#dbe8cf`.
- **Type:** UnifrakturMaguntia for the title only, Spectral for prose, IBM Plex Mono for code and data names.
- **Accessibility is not optional:** WCAG AA text contrast, 3:1 for graph strokes, visible focus everywhere (clip-path elements draw their ring inside), tabs follow the ARIA tabs pattern with arrow keys, and every animation and smooth scroll stops under `prefers-reduced-motion`.
- **Copy:** plain sentences that say what happens. Errors say what to fix. Buttons name their action.
- **Phones:** all five tabs visible at 390px; panes stack under 900px.
