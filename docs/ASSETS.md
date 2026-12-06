# Asset attribution

The interface uses self-hosted fonts and original CSS artwork. No commercial movie artwork, provider marks, or subscription-provider video is bundled.

## Fonts

- **Instrument Serif** — Instrument Serif Project Authors, [upstream](https://github.com/Instrument/instrument-serif), SIL Open Font License 1.1.
- **DM Sans** — DM Sans Project Authors, [upstream](https://github.com/googlefonts/dm-fonts), SIL Open Font License 1.1.

Both packages are installed through `@fontsource` and emitted as local assets. Their copyright notices and OFL license texts are included under `public/licenses/`.

## Sample video

- **Flower sample** — [MDN interactive-examples](https://github.com/mdn/interactive-examples/tree/main/live-examples/media/cc0-videos), served from `https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4`.
- The upstream project publishes this sample in its `cc0-videos` collection under the [CC0 dedication](https://github.com/mdn/interactive-examples/blob/main/LICENSE).
- The video is fetched directly by each browser; WatchBuddy does not proxy or store it.

## Icons

- UI icons come from [Lucide](https://lucide.dev/) via `lucide-react` and are distributed under the ISC license; see the installed package's `LICENSE`.

Review upstream sources and package license files whenever an asset is replaced or dependencies are upgraded.
