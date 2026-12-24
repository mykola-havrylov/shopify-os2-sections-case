# AGENTS.md

Rules for changing this theme. They cover what is specific to it and hard to see from a few files. Read
[DESIGN.md](DESIGN.md) before any visual change: it holds the tokens, components, color schemes and rejected patterns.

## Non-negotiables

- **Online Store 2.0 only.** Pages are JSON templates made of sections; content is made of theme blocks in `blocks/`.
  Do not use `{% block %}` or `{% partial %}`: they belong to a Liquid developer preview, not to the stable platform.
- **Everything works without JavaScript.** Forms post to Shopify's routes and `/cart` is a complete page. Scripts only
  improve what Liquid already rendered, so a failed script never blocks a purchase.
- **Liquid is the only source of HTML for prices and cart lines.** Scripts insert HTML that Liquid rendered and never
  build it, so money formats, translations and discounts cannot differ between the page and the script.
- **WCAG 2.1 AA.** Native elements first (`<dialog>`, `<details>`, `<button>`), a visible focus ring, focus kept in
  place after content is replaced, one polite announcement per cart change.
- **No new dependencies.** The theme has no build step, no framework and no jQuery. The only script the theme
  loads from outside its own files is Shopify's standard events library, named in the import map of
  `layout/theme.liquid`.

## Sections and blocks

- A section accepts theme blocks by explicit type, never `@theme`, so the block picker offers only blocks that fit.
  No section defines its own local blocks, because a section cannot mix them with theme blocks.
- `@app` is accepted only by `feature-banner`, the one section laid out to host app content.
- A block that makes sense in one parent only is private: its file name starts with `_` (`_faq-item`,
  `_collection-card`, `_list-item`), and only that parent lists it.
- Reuse `heading`, `text`, `button` and `group` before adding a block. Add a block when merchants must add, remove or
  reorder the element; use a snippet when only the code repeats; use a setting when the element is always there.
- Every block puts `{{ block.shopify_attributes }}` on its outer element; without it the theme editor cannot select
  the block.
- Use `"tag": null` when the block's own element must be the direct child of its parent, as with `<li>` in `list`.
- The setting that names a block has the id `heading`, `title` or `text`: the theme editor shows its value in the
  sidebar, so several blocks of one type stay distinguishable.
- Add a preset only to sections and blocks a merchant may add by hand. Its default content must look finished.
- A content section with nothing to show renders nothing on the storefront, but does render when
  `request.design_mode` is true, so customers see no empty band and merchants can still select it.
- Copy patterns from `hero-banner`, `feature-banner` or `collection-grid`. `404`, `article`, `blog`, `collections`,
  `password` and `search` are basic pages close to Shopify's Skeleton theme and do not follow every rule here.
- `heading` keeps the HTML level and the visual size as separate settings. Never pick a level for its size.

## Files and documentation

- Blocks and snippets start with `{% doc %}`: what the file renders, its `@param` list if it takes parameters, and an
  `@example`. Sections start with `{% comment %}`, scripts and stylesheets with `/* */`.
- That header is the only comment in a file. Explain there what the file is for and why it is unusual, not what each
  line does.
- `templates/*.json`, `sections/*-group.json` and `config/settings_data.json` are also written by the theme editor.
  Keep Shopify's formatting and do not edit them in code while the same change is being made in the editor.

## Styles and tokens

- Tokens that depend on theme settings are in `snippets/css-variables.liquid`; fixed tokens, typography and buttons are
  in `assets/critical.css`; shared components are in `assets/components.css`. Everything else goes in the
  `{% stylesheet %}` of the file that renders it.
- Never hardcode a color. Set `color-{{ section.settings.color_scheme }}` on the section's outer element and use the
  `--color-*` tokens, so each merchant-selected scheme keeps its checked contrast.
- Take spacing from `--space-1` … `--space-7`. A spacing setting is a `select` of these steps, not a pixel `range`, so
  merchants cannot leave the scale.
- Liquid is not rendered inside `{% stylesheet %}`. Pass a setting to CSS as a custom property in `style`, as
  `blocks/heading.liquid` does with `--heading-align`.
- Add a token only when at least two components use the value.
- Sections are laid out by the `.shopify-section` grid. `full-bleed` spans the window and keeps the content in the page
  column; `section-spacing` adds the vertical padding. Do not add another page container.
- Breakpoints are 750px for layout and 1024px for the header menu. A component that lives in columns of different
  widths uses a container query, as `cart-line` does.
- Use `--motion-duration` and `--motion-easing` for transitions, so the "Animations" setting and reduced motion work.

## Images

- Render product, collection and content images with `snippets/image.liquid`. It sets the ratio, `widths`, `sizes`,
  dimensions and placeholder.
- Only one image per page gets `fetchpriority="high"`: the likely largest one. `hero-banner`, `main-product` and
  `main-collection` already decide this, so leave it empty everywhere else.

## JavaScript

- One feature is one custom element in one file in `assets/`, loaded with `type="module"` by the section or snippet
  that needs it. Do not use `{% javascript %}`.
- Add listeners in `connectedCallback`, remove them in `disconnectedCallback`, and guard the definition with
  `customElements.get()`.
- Scripts find elements by tag, form field or `data-*` attribute, so CSS classes can change freely. The exceptions are
  `.cart-icon-bubble` and `.cart-recommendations`, which `cart-drawer.js` looks for.
- Pass translated text and routes to scripts through `data-*` attributes. Never write either in a script.

## Translations

- Storefront text is in `locales/en.default.json` and is output with the `t` filter. Theme editor text is in
  `locales/en.default.schema.json` and is used as `t:` keys in schemas.
- Text with a count needs `one` and `other` forms.

## Cart

`assets/cart-drawer.js` owns the cart state in the browser.

- **Scripts change cart lines only through the `cart-drawer` element:** `add({ id, quantity })` or
  `change(lineKey, quantity)`. A direct
  `fetch` to the Cart API skips the queue, so requests can finish out of order and leave a wrong quantity. If the
  element is missing, let the form submit normally. `add()` rejects on failure, and the caller shows the message.
- **Any new cart request goes through `enqueue()`.** `change()` also merges quick clicks on one line into the latest
  quantity; do not replace it with one request per click.
- **Read the line key from `data-line-key` when the change happens.** Keys change with discounts and properties, so a
  stored key can point to nothing.
- **The markup is a contract.** After each change the script replaces the `data-cart-region` elements of
  `sections/cart-drawer.liquid`. Content that must survive a change, such as the note field and the live region, stays
  outside them.
- **Each change re-renders three sections:** `cart-drawer`, `cart-icon-bubble` and `cart-live-region-text`. A
  request can carry at most five. If one comes back empty, the browser opens `/cart`.
- **Errors restore the last cart the server confirmed.** Do not guess the state after a failure.

### Standard actions and events

- Apps and agents change the cart with `Shopify.actions.updateCart`. `layout/theme.liquid` configures it to run through
  the drawer's queue and refresh the drawer in place. That script stays above `content_for_header`, because only the
  first `configure()` call takes effect.
- `openCart` is not configured: Shopify's default already opens this drawer.
- The drawer dispatches `shopify:cart:lines-update` once for each line request it sends, and also `shopify:cart:error`
  when the network or the server fails. A change that Shopify declines is not an error event: the promise resolves with
  `userErrors`. Do not dispatch either event from other code, or apps count the change twice.
- Do not dispatch events for `updateCart`: the action does it itself.
- The events library is optional. If it does not load, the cart must work the same, without events.

## Do not add

- Countdown timers, live-visitor counters, stock pressure, invented reviews, pop-ups or auto-playing carousels. The
  full list is in [DESIGN.md](DESIGN.md#rejected-patterns).
- A second cart drawer, cart count or cart script.
- Settings for the focus ring, reduced motion or the spacing scale. They are design decisions, not merchant choices.
