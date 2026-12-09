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
All default demo artwork (Swiss typographic grid, color chart, geometric poster) is procedurally generated client-side in code and dedicated to the public domain (CC0 1.0). No third-party photographic prints, brand marks, or unverified artwork assets are stored in this repository.
