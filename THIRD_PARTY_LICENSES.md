# Third-Party Licenses & Asset Provenance

`plinth` is released under the MIT License (`LICENSE`).

## Runtime Dependencies
- `@plinth/physics`: **0** runtime dependencies.
- `@plinth/stage-runtime`: **0** runtime dependencies.

## Bundled Fonts Allowlist
`plinth` ships **0** bundled third-party font files by default. Studio UI and procedural demo sheets rely strictly on system sans-serif stacks and Canvas/SVG vector geometry.

If a verified open-license font file (`*.woff`, `*.woff2`, `*.ttf`, `*.otf`) is added in the future, its repository-relative path MUST be listed in backticks below along with its license name and upstream source; `scripts/check-copyright.mjs` rejects any unlisted font binary.

<!-- Allowlisted font paths (none): -->

## Demo Artwork Provenance
All default demo artwork is original and safe for public redistribution with zero third-party photographic scans, brand marks, or unverified assets:
- Editorial typographic plates in `packages/stage-runtime/src/demo-artwork.ts` are procedurally rendered in code and dedicated to the public domain (CC0 1.0).
- Bundled still-life and architectural plates under `stages/01-hanging-stand/assets/artwork/` (`panel-courtyard.webp`, `panel-stone.webp`) and `stages/02-gallery-triptych/assets/artwork/` (`frame-vessel.webp`, `frame-materials.webp`, `frame-branch.webp`) are clean-room originals generated specifically for `plinth` and released alongside this repository under the MIT License.
