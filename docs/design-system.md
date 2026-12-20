# Design system: colours

Every colour in the app's interface comes from one file:
[`apps/desktop/renderer/tokens.css`](../apps/desktop/renderer/tokens.css).
Other CSS files use only the names it defines. `npm run check` fails if a CSS file adds a raw
colour (`#hex`, `rgb()`, `hsl()`).

## The palette

- **Greys** (`--gray-0` to `--gray-32`): one neutral ramp, darkest to lightest, with no warm or cool
  tint. Layers sit a few steps apart, so panels, fields and menus read as layers.
- **Roles** (use these in new CSS):

  | name | use |
  |---|---|
  | `--color-bg` | window and timeline well |
  | `--color-raised` | raised surface on the window |
  | `--color-panel` | panels and top bar |
  | `--color-menu` | menus and popovers |
  | `--color-field` | inputs, selects, buttons on panels |
  | `--color-hover` | solid hover on fields |
  | `--color-border` | borders |
  | `--color-border-strong` | borders that must stand out |
  | `--color-text` / `--color-text-2` / `--color-text-3` / `--color-text-off` | main, secondary, tertiary and disabled text |

- **Accent**: `--accent`, the coral from the NamiCut logo (`#ef6461`). Use it for the main action, selection and focus.
  Keep it rare so it still means "here".
- **Status**: `--success`, `--warning`, `--orange`, `--info`, `--violet`.
- **See-through**: `--white-aN` and `--black-aN` (N = opacity in %), for hovers, lines and shadows.
- **States**: `--fill-hover`, `--fill-pressed`, `--fill-selected` (coral tint) and `--border-selected`.

Tints of the accent and status colours are mixed from the base colour, for example
`color-mix(in oklab, var(--accent) 40%, var(--gray-2))`. Change the base colour and every tint follows.

## Changing the look

- New accent: change `--accent`.
- Lighter or darker app: change the `--gray-N` values. Keep them in order, darkest to lightest.
- New status colour: change `--success`, `--warning`, `--orange`, `--info` or `--violet`.

Check the result in the running app on Home, the editor, Page, Publish, Record and Settings before
shipping.

## Kept as they are

These keep their own colours and are listed in `scripts/ui-colors-baseline.json`:

- Timeline lane colours.
- Platform logo colours (YouTube, Instagram, Facebook, LinkedIn and others).
- A few one-off shades.

Colours that end up in the video (captions, graphics, style packs, wallpapers) are not in this file.

If a change really needs a new raw colour, add it to `tokens.css` as a name. Only for a lane, a logo
or a one-off, run `node scripts/check-ui.mjs --update` and explain why in the commit.
