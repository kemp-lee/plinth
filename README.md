# plinth

English · [한국어](./README.ko.md)

[![Check & Deploy Pages](https://github.com/kemp-lee/plinth/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/kemp-lee/plinth/actions/workflows/deploy-pages.yml)

**Live Demo:** https://kemp-lee.github.io/plinth/

**plinth** is a free, open-source (MIT) 3D mockup studio that runs right in your browser.  
Drag and drop your own PNG, JPG, or WebP artwork to preview it in realistic concrete gallery lighting with gentle, natural paper motion — then save crisp 4K photos or smooth 60fps demo videos ready to share.

## Highlights

- **Fast and lightweight**: Each mockup scene loads in a fraction of a second and stays well under `2.5 MB`.
- **Zero idle battery drain**: When nothing is moving, the canvas pauses completely (`0%` CPU/GPU) and wakes up the instant you interact.
- **Real-time artwork swap**: Drop images onto individual slots (or upload a batch at once). Back-side pages automatically stay readable instead of mirroring.
- **1-click export & embed**: Save clean `16:9` or `4:5` 4K PNG stills, record a smooth `60fps` WebM demo clip, or copy an `<script>` embed snippet for your portfolio.
- **Accessible by default**: Respects `prefers-reduced-motion` (static mode), supports keyboard controls (`Arrow` keys + `R`), and automatically falls back to a 2D preview if browser graphics are unavailable.

## Included Mockup Stages

| Series | Stage | Status | Size | What's inside |
| --- | --- | --- | --- | --- |
| `01` | **Hanging Stand** | Ready | ~296 KB | Matte-black steel stand with a folded front & back paper sheet (6 panels per side) resting on a paper stack |
| `02` | **Gallery Triptych** | Ready | ~67 KB | Concrete wall with three matte-black frames, soft glass glare, and subtle viewpoint shift |
| `03` | **Softcover Zine** | Coming soon | — | Softcover independent magazine on a concrete plinth |
| `04` | **Pinned Poster** | Coming soon | — | Wall-mounted poster with gentle wind/drag physics and live wall shadows |

## Quick Start

All you need is [Node.js 20+](https://nodejs.org/). You do **not** need Blender to run or use the studio.

```bash
git clone https://github.com/kemp-lee/plinth.git
cd plinth
npm install
npm run dev
```

Open the local address printed in your terminal (usually `http://localhost:4173`) to start using the studio right away.  
Every push to `main` automatically runs `npm run check` and updates the live GitHub Pages demo.

## Using the Studio

1. **Switch mockups**: Pick `01 Hanging Stand` or `02 Gallery Triptych` from the top bar.
2. **Replace artwork**:
   - Click any panel/frame card on the right — or drag and drop your image directly onto it.
   - Use **Batch Upload** to fill multiple slots at once, or **Full Strip** on Stage 01 to slice one tall image across all 6 panels.
   - Choose how your image fits with **Cover**, **Contain**, or **Margin** (adds a clean paper border).
3. **Fine-tune look & motion**:
   - Adjust **Paper Weight** (`60–300 gsm`), **Paper Stock** tint, **Micro-Breeze**, or **Glass Glare**.
   - Switch camera framing at the bottom between **Wide**, **Hero**, and **Detail**.
   - Drag the sheet directly with your mouse/touch, or press **Arrow keys** to gently nudge and **R** to reset.
4. **Export or embed**:
   - Click **Export** in the top-right (or the **Export for X** panel) to download a **4K PNG** (`16:9` / `4:5`) or record a **60fps WebM** demo video.
   - Click **Embed** to copy a ready-to-paste snippet for your own website.

## Folder Overview

| Folder / File | What it does |
| --- | --- |
| `apps/studio/` | The web mockup studio interface you open in your browser |
| `stages/` | Ready-to-use baked mockup scenes (`01-hanging-stand`, `02-gallery-triptych`) and the series registry |
| `packages/physics/` | Zero-dependency paper motion and viewpoint parallax engine |
| `packages/stage-runtime/` | Reusable WebGL2 rendering engine, artwork slot manager, 2D fallback, and stage schema checks |
| `blender/` | Optional headless Blender scene builder for re-rendering lighting or creating new stages |
| `scripts/` | Helper scripts for baking scenes, checking file-size budgets, and running the copyright check |
| `tests/e2e/` | Automated Playwright browser checks covering loading, image swap, idle pause, and exports |
| `PLAN.md` | Full technical design document (architecture, file schemas, physics math, and lighting pipeline) |

## Common Commands

```bash
npm run dev          # Start the local mockup studio
npm run build        # Build all packages and the studio app
npm run check        # Run typecheck, build, unit tests, size budget, and copyright check
npm run test:e2e     # Run automated browser verification with Playwright
npm run check:all    # Run every check including browser verification
```

## Editing 3D Scenes in Blender (Optional)

Pre-rendered stage assets are already included in `stages/`, so Blender is completely optional.  
If you want to tweak the concrete room, lighting, or add a new stage series, install **Blender 5.2+** and run:

```bash
node scripts/bake.mjs --stage 01-hanging-stand
node scripts/bake.mjs --stage 02-gallery-triptych
```

## Original Artwork & License

- **License**: Released under the [MIT License](./LICENSE) — free for personal and commercial projects.
- **Built-in Demo Artwork**: Every default test sheet (editorial grid, color chart, geometric poster) is generated in code and dedicated to the public domain (CC0).
- **Clean-room guarantee**: No third-party brand logos, external print scans, or unverified font files are included (see [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md)). You can verify the entire repository and Git history anytime with `npm run check:copyright`.
