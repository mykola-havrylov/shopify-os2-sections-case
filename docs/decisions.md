# Decisions

Each entry records a decision that is in force, the reason for it and what follows from it.

## Foundation

### 1. Skeleton at a pinned commit, not Dawn and not Skeleton `main`

**Decision.** The theme is based on [Shopify/skeleton-theme](https://github.com/Shopify/skeleton-theme) at commit
`a4f32d3` (2026-02-26), copied into the repository without Skeleton's git history.

**Why not Dawn.** Skeleton is the reference theme that Shopify's own tooling starts new themes from
([Create a theme](https://shopify.dev/docs/storefronts/themes/getting-started/create): `shopify theme init` clones
Skeleton). It is minimal, so header, footer, collection, product and cart are written for this project instead of
replacing existing Dawn components. Its licence is the same kind of grant as Dawn's (see
[third-party-assets.md](third-party-assets.md)).

**Why not Skeleton `main`.** From commit `a7a655e` (2026-10-01) Skeleton `main` is block-first: no `sections/` folder,
no JSON templates, `templates/*.liquid` composed with the `{% block %}` tag, and its own contributor guidelines forbid sections,
`{% stylesheet %}` and schema presets. `{% block %}` and `{% partial %}` belong to the Liquid July '26 developer
preview ([changelog](https://shopify.dev/changelog/developer-preview-liquid-block-and-partial-tags),
[developer preview](https://shopify.dev/docs/storefronts/themes/getting-started/developer-preview)); they are not
generally available and need a preview-enabled store. This project is about Online Store 2.0 — sections, JSON
templates, theme blocks and Theme Editor control — so it uses the last Skeleton commit that has them.

**Consequences.**

- `shopify theme init` is not used, because it clones `main`.
- The pinned commit never moves automatically; Skeleton-derived files are listed in
  [third-party-assets.md](third-party-assets.md).
- Liquid preview tags are not used anywhere in the theme.

### 2. Theme Check and CI

- `.theme-check.yml` extends `theme-check:recommended`. The only exception is `JSONMissingBlock`, ignored for
  `templates/page.process.json` ([configuration](https://shopify.dev/docs/storefronts/themes/tools/theme-check/configuration)).
  That template holds an app block, and the check looks for app block types (`shopify://apps/…`) as files in `blocks/`,
  where they never exist. Every other template keeps the check.
- Files the Theme Editor writes — `templates/*.json`, `sections/*-group.json` and `config/settings_data.json` — are in
  `.prettierignore`. An editor save commits them in Shopify's own JSON layout
  ([GitHub integration](https://shopify.dev/docs/storefronts/themes/tools/github)), so formatting them in code would
  only produce a diff on the next save. Theme Check still validates them.
- `npm run theme-check` runs Theme Check from a pinned Shopify CLI (`@shopify/cli@5.2.2`, `--fail-level error`), and
  CI runs the same script, so a local check and the CI job use the same CLI version. `shopify/theme-check-action@v2`
  is not used: it installs the latest CLI on every run, so a new CLI release could change or break the job without any
  change in this repository. Dependabot does not track a version inside an npm script, so the CLI version is raised
  by hand; Dependabot's `npm` updates cover the `devDependencies` only.
- `npm test` runs the unit tests in `tests/` with Node's built-in `node:test`, without extra dependencies, and CI runs
  it after Prettier and ESLint. The catalog scripts take `fetch`, the clock and the delay as parameters, so their tests
  use fakes instead of a store. `assets/cart-drawer.js` is a browser custom element: its test replaces `HTMLElement`,
  `customElements`, `document` and `fetch` with stubs and covers the request queue, error messages, the inventory
  limit message and closing. Rendering, rollback and focus need a real DOM and are checked by hand
  ([cart-drawer.md](cart-drawer.md#reproducing-each-state)).
- `.shopifyignore` excludes extension-less files and common temporary extensions (`*~`, `*.swp`, `*.tmp`, `*.bak`)
  from every Shopify CLI command
  ([Shopify CLI for themes](https://shopify.dev/docs/storefronts/themes/tools/cli#excluding-files-from-shopify-cli)).
  Editors and tools write such files next to the file they change, and `shopify theme dev` would try to upload them.
  Every real theme file has an extension.

### 3. Branches, themes and the theme editor

- Two branches are connected to two themes through Shopify's
  [GitHub integration](https://shopify.dev/docs/storefronts/themes/tools/github): `main` to the published theme and
  `dev` to a draft theme. A save in the theme editor is committed to the connected branch, so neither branch is
  protected.
- Work happens on short branches from `dev`; a release is a pull request from `dev` to `main`. After the published
  theme is edited in the theme editor, `main` is merged back into `dev`.
- In one change a JSON template, a section group or `config/settings_data.json` is edited either in the theme editor
  or in code, never both, so an editor commit and a code commit never touch the same file at the same time.
  `templates/page.process.json` is built only in the theme editor.

## Demo catalog

### 4. No inventory tracking

`data/products.csv` leaves `Inventory tracker` blank, which means inventory isn't tracked
([product CSV reference](https://help.shopify.com/en/manual/products/import-export/using-csv)), and the seed script
writes the same as `inventoryItem.tracked: false`. Every variant stays purchasable, which the cart states in the
storefront rely on.

### 5. Catalog loaded through the Admin API

The demo catalog is created by `scripts/seed-catalog.js` instead of a manual CSV import, so the store can be rebuilt
from the repository in one command and checked with `npm run catalog:verify`.

- Authentication: a Dev Dashboard app with the
  [client credentials grant](https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/client-credentials-grant).
  It works only for stores in the same organization as the app, which is the case for this demo store. The token lives
  in memory only.
- Admin GraphQL API pinned to `2026-07`; the client fails if Shopify serves a different version.
- Products: [`productSet`](https://shopify.dev/docs/api/admin-graphql/2026-07/mutations/productSet) keyed by handle, so a
  repeat run updates instead of duplicating. `files` is not sent, so existing media stays untouched.
- Images: staged uploads, attached to the product, then linked to their variant with
  [`productVariantsBulkUpdate`](https://shopify.dev/docs/api/admin-graphql/2026-07/mutations/productVariantsBulkUpdate)
  once the media is ready ([manage media](https://shopify.dev/docs/apps/build/product-merchandising/products-and-collections/manage-media)).
  Hero images go to Content → Files with `fileCreate`.
- Collections: `collectionCreate` with a conditions source (product type or tag), because the `ruleSet` input is
  deprecated in favour of
  [sources](https://shopify.dev/docs/apps/build/product-merchandising/products-and-collections/use-new-collections-model).
- Menus are created by hand: the app has no `write_online_store_navigation` scope, and two menus are quicker to make in
  the admin.

## Design system

### 6. Design tokens

Global decisions live in theme settings and reach the CSS as custom properties in `snippets/css-variables.liquid`;
values that do not depend on settings live in `assets/critical.css`; component-specific values stay inside each
block's or section's `{% stylesheet %}`. A value becomes a token only when at least two components use it.

- Heading level and heading size are separate settings, so the document outline does not depend on the look.
- Focus ring and reduced motion are not settings: the ring is always visible on keyboard focus, and
  `prefers-reduced-motion` always turns animations off, whatever the "Animations" setting says.

### 7. Color schemes

- A [`color_scheme_group`](https://shopify.dev/docs/storefronts/themes/architecture/settings/input-settings#color_scheme_group)
  with four schemes (Base, Surface, Inverse, Accent). Each scheme becomes a `.color-<id>` class, and the first one also
  applies to `:root`, so a section only adds the class of the scheme it uses.
- Every text and button pair in every scheme meets WCAG 2.1 AA (4.5:1 for text, 3:1 for the button fill and control
  boundaries); the computed table is in [DESIGN.md](../DESIGN.md#contrast). For that reason the secondary text color is
  `#6E655C` (5.1:1 on Base), not the art direction's lighter `#8A7F73` (3.5:1).
- Each scheme has a `surface` color, the background behind images and image placeholders. It is per scheme because the
  Surface scheme's background equals the Base scheme's surface, and a placeholder in its own section's color would be
  invisible.
- The primary button hover is `--color-button-hover`, the button color darkened by 8% with the
  [`color_darken`](https://shopify.dev/docs/api/liquid/filters/color_darken) filter. Mixing the button with the
  foreground color would give no visible hover in Inverse and Accent, where the two are the same color.

### 8. Typography

- Two `font_picker` settings from the
  [Shopify font library](https://shopify.dev/docs/storefronts/themes/architecture/settings/fonts#available-fonts):
  Cormorant (`cormorant_n6`) for headings and Work Sans (`work_sans_n4`) for text, loaded with `font_face` and
  `font-display: swap`; only the body font is preloaded. No external font requests.
- `h0`–`h3` use Cormorant. `h4` (18px, bold) and product card titles use Work Sans: Cormorant's small x-height makes
  text at those sizes look smaller and lighter than the Work Sans next to it (a 16px card title reads no larger than
  the 14px price under it), and a heavier weight such as `cormorant_n7` does not change the x-height.

### 9. Spacing scale

Spacing is a seven-step rem scale (`--space-1` … `--space-7`: 4, 8, 16, 24, 40, 64, 96px) in `assets/critical.css`.
The `group` block's gap and padding and the `rich-text` section's vertical padding are `select` settings of these
steps, not pixel ranges, so every layout follows the same rhythm and a merchant can't pick an off-scale value. The scale
is not a theme setting: changing it would change every component at once, which is a design decision, not a merchant
one. Sections are padded above and below by `--section-padding`: half of the "Section spacing" setting below 750px and the full value from 750px (64px by default), so desktop pages get generous air between sections while phones keep more content on screen. Breakpoints are 750px for layout and 1024px for the header menu.

### 10. Line icons from Lucide

`snippets/icon.liquid` renders the theme's icons as inline SVG, with paths from [Lucide](https://lucide.dev)
`lucide-static` v1.54.0 (ISC; some icons derive from Feather, MIT). One open set gives a consistent stroke for UI icons
and themed feature icons; inline SVG with `currentColor` needs no extra request and follows the color scheme. The stroke
width is 1.5 instead of Lucide's 2, to match the light typography. Licence texts are in
[third-party-assets.md](third-party-assets.md).

## Sections and pages

### 11. `rich-text` utility section and the style guide

- `sections/rich-text.liquid` holds headings, text, buttons and groups in one column, in any color scheme. It serves
  text pages (About) and the style guide and is not one of the showcase sections. It accepts `group`, `heading`,
  `text` and `button` by explicit type.
- A text link with an arrow is a style of the `button` block, not a separate block, because a link and a button share
  every setting.
- The style guide (`templates/page.styleguide.json`) shows product cards, form controls and icons through one private
  block, `_styleguide-specimen`, with no presets: a theme block without presets is not offered in the block picker
  ([theme blocks quick start](https://shopify.dev/docs/storefronts/themes/architecture/blocks/theme-blocks/quick-start)),
  so only the template places it. The block uses `"tag": null`
  ([block schema](https://shopify.dev/docs/storefronts/themes/architecture/blocks/theme-blocks/schema)) so that its own
  element, not Shopify's `shopify-block` wrapper, is the flex item of the section and can stretch to the full width.

### 12. Header and footer

- **Mobile menu on `<details>`.** Below 1024px the main menu is a `<details>` drawer, so it opens and closes without
  JavaScript; at tablet widths the menu items and icons don't fit one line. `assets/header-menu.js` (a `header-menu`
  custom element, loaded as a module) adds closing with Escape and returns focus to the toggle. From 1024px the same
  menu is an inline list. One menu level is rendered; the store's main menu has no nested links.
- **Account.** The header uses the
  [`shopify-account`](https://shopify.dev/docs/storefronts/themes/customer-engagement/account-component) component,
  visible on mobile and desktop. The signed-out avatar is the theme's `account` icon in the component's
  `signed-out-avatar` slot; the component gives its button the accessible name.
- **Cart link for bundled section rendering.** `snippets/cart-icon-bubble.liquid` is rendered by the header inside
  `#cart-icon-bubble` and by `sections/cart-icon-bubble.liquid`. The section is not placed in any template; the
  [Section Rendering API](https://shopify.dev/docs/storefronts/themes/best-practices/performance/use-section-rendering-api)
  renders a static section by its file name, so the Cart API can return `cart-icon-bubble` with every cart change
  while Liquid stays the only source of the markup.
- **Skip link and `<main>`.** The layout starts with a "Skip to content" link to `<main id="MainContent">`.

### 13. Collection page

`sections/main-collection.liquid`: title, product count, description, a 2-column (mobile) / 3- or 4-column grid of
`product-card`, numbered pagination and an empty state. Sorting and filtering are out of scope. The first row of images
loads eagerly and only the first image gets `fetchpriority="high"`, as the likely LCP element on mobile and desktop.

### 14. Product page

- **Variant picker with progressive enhancement.** The variant is a `<select name="id">` that belongs to the product
  form, so the form adds the chosen variant without JavaScript. With JavaScript the options are radio buttons styled as
  named buttons; `assets/variant-picker.js` (`variant-picker` custom element) maps the chosen values to a variant,
  sets the select, and updates price, button state, gallery order and the `?variant=` URL. CSS decides which control
  shows with the `scripting` media feature ([MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/scripting)),
  so nothing jumps after load. The price HTML for each variant comes from `snippets/price.liquid` inside a JSON script,
  so Liquid stays the only source of price markup. Products with only the default variant render a hidden `id` input
  instead of the picker.
- **Quantity.** `snippets/quantity-input.liquid` is a labelled number input that works without JavaScript; the minus
  and plus buttons (`assets/quantity-input.js`) are hidden when scripting is off. The product page and the cart use
  the same snippet.
- **Gallery.** All product media in a 4:5 frame: a vertical stack beside the sticky product info from 750px, a
  horizontal scroll-snap row below. The selected variant's image comes first and is the only `fetchpriority="high"`
  image.
- **Scope.** No dynamic checkout buttons, no tabs and no materials or care block; the catalog has no data for the
  latter.

### 15. Cart page

One form posted to `/cart` ([cart template](https://shopify.dev/docs/storefronts/themes/architecture/templates/cart))
that works without JavaScript and is the fallback for the cart drawer: `updates[<line key>]` quantity fields, the order
note, an Update button (first in the form, so Enter updates) and a Check out button. Remove links use
`item.url_to_remove`. Line and cart-level discounts are listed when present.

### 16. Hero banner

- **Art-directed image.** Desktop and mobile images are separate settings. `snippets/image.liquid` renders them as one
  `<picture>` whose `<source>` below 750px is the mobile image, so the browser downloads only one file; the hero
  frame reserves its size in CSS, so the image causes no layout shift.
- **Height.** "Full screen" (the default) is the window height minus `--header-height`, so the first screen is the
  header plus the hero and nothing else; the hero grows only when its content is taller, as on a landscape phone.
  "Medium" (70% of the window) and "Adapt to image" (`--ratio-hero`: 4:5, 16:9 from 750px) are the alternatives.
- **LCP.** The image gets `loading="eager"` and `fetchpriority="high"` unless the section is not first in its
  template (`section.index > 1`). The comparison is written so that a `nil` index (theme editor, Section Rendering
  API) falls on the eager side
  ([section.index](https://shopify.dev/docs/storefronts/themes/best-practices/performance/use-section-index)).
- **Readable text over an image.** The overlay is the color scheme's background color at the chosen strength (default
  60%), full strength behind the content and fading out towards the opposite side: horizontally when the content sits
  left or right, vertically on mobile and in the centre column, and uniform when the content is centred both ways. Over the light demo images a uniform overlay needs about 55% to give paragraph text 4.5:1, which dulls the whole image; the faded overlay gives the text area 5.9:1 (desktop) and 6.5:1 (mobile) on average, and at least 4.5:1 for 90% of the area behind the text while the products stay bright.
- **Blocks.** `heading`, `text` and `button`, at most six. Buttons sit in one row; headings and text take a full
  line.

### 17. Collection grid

- **Private card block.** `_collection-card` (collection, optional image, optional label) is accepted only by
  `collection-grid`, at most eight per section. The image falls back to the collection image and then to the image of
  the collection's first product, because the demo collections have no images of their own.
- **Label on the image.** A compact chip, sized to its content, whose background is the darker of the color scheme's
  background and text colors (chosen in Liquid with the
  [`color_brightness`](https://shopify.dev/docs/api/liquid/filters/color_brightness) filter) and whose text is the other one. The demo
  product images have a light background close to the Base scheme, so a chip in a light color would have no visible
  edge; a dark chip stands out in every scheme and keeps the scheme's own text contrast (5.3:1 or more). No overlay
  darkens the image, and no border or shadow is added. The label can also sit under the image.
- **Narrow cards.** Each card is a size container; below 14rem the chip tightens and drops the arrow, so the label
  stays inside the image on two-column phones and four-column tablets.
- **Mobile layout.** A two-column grid, or a horizontal row that bleeds to the screen edges. The row uses
  `scroll-snap-type: x proximity` and is a `scroll-row` custom element (`assets/scroll-row.js`, loaded only in
  that mode) that scrolls a keyboard-focused card fully into view, because browsers leave a partly visible focused
  item where it is. The row only scrolls sideways, so a vertical swipe that starts on it scrolls the page.
- **Whole card as one link.** The title link's `::after` covers the card, so each card is one tab stop with the focus
  ring drawn around the whole card.

### 18. Feature banner and feature list

- **Content blocks and apps.** `feature-banner` accepts `heading`, `text`, `button`, `group`, `list` and `@app`, at
  most six. It is the theme's one section that hosts
  [app blocks](https://shopify.dev/docs/storefronts/themes/architecture/blocks/app-blocks); `content_for 'blocks'`
  renders app blocks in the same flow as theme blocks.
- **Feature list as blocks.** `list` renders a `<ul>` and accepts only the private `_list-item` (icon from
  `snippets/icon.liquid`, title, short text). Both blocks use `"tag": null`, so the list item's `<li>` is a direct
  child of the `<ul>` instead of being wrapped in Shopify's `div`. Items are reordered in the editor like any block,
  and a three-item list takes one of the section's six block slots instead of three.
- **Layouts.** "Page width" keeps the image and the content in the page column. "Full width" lays the section on a
  four-track grid built from the same `--content-margin` and `--content-width` as the page column: the image runs
  from the window edge to the middle, and the content sits in the page column's other half. The content is limited to
  `--text-measure` and starts next to the image, so its outer edge follows the text length, not the header edge.
  Below 750px the image is on top.
- **Emphasis in headings.** The heading font's italic face is loaded with `font_modify`, so `<em>` in a heading renders
  in real Cormorant italic, not a slanted regular face.

### 19. Block titles in the theme editor

The setting that names a block uses the id `heading`, `title` or `text`, because the theme editor shows the value of
the first of these ids as the block's title in the sidebar
([block schema](https://shopify.dev/docs/storefronts/themes/architecture/blocks/theme-blocks/schema)). The `button`
block's label is therefore `text`, so several buttons in one section read "Button – Shop all", "Button – New arrivals"
instead of a row of identical "Button" entries.

### 20. FAQ accordion

- **Native disclosure.** Each question is a `<details>` with the question as its `<summary>`, so opening, closing,
  keyboard support and the expanded state for screen readers come from the browser and work without JavaScript.
  `_faq-item` uses `"tag": null`, so the `<details>` is the block's own element.
- **One open at a time.** With the setting on, the items share a `name`; browsers that support exclusive accordions
  close the other items, and the others keep them independent. No script is involved.
- **First question open.** `_faq-item` compares its id with `section.blocks.first.id`. The section accepts only
  `_faq-item` as a dynamic block, and in `section.blocks` theme blocks report their type as `@theme`, so the id is
  the reliable comparison; the static heading is not part of `section.blocks`.
- **Heading as a static block.** The section renders the existing `heading` block with
  `content_for 'block', type: 'heading', id: 'heading'`
  ([static blocks](https://shopify.dev/docs/storefronts/themes/architecture/blocks/theme-blocks/static-blocks)): it can
  be edited or hidden but not removed or duplicated, and `heading` is not in the section's block list, so no second
  heading can be added.

## Cart

### 21. Cart drawer with bundled section rendering

- **One request per change.** Adding, changing and removing go through `/cart/add.js`, `/cart/change.js` and
  `/cart/update.js` with `sections` (`cart-drawer`, `cart-icon-bubble`, `cart-live-region-text`; the limit is
  five) and `sections_url`. The response already carries the re-rendered sections, so no second request is made
  ([bundled section rendering](https://shopify.dev/docs/storefronts/themes/best-practices/performance/use-section-rendering-api)).
- **Liquid is the only source of cart HTML.** `snippets/cart-line.liquid` renders a line for both the cart page and
  the drawer; `assets/cart-drawer.js` swaps the drawer content and the cart icon with the returned HTML and never
  builds markup itself. If a returned section is `null` or a request fails, the browser goes to `/cart`, which
  always shows the server's state.
- **Line keys from the latest render.** `change.js` addresses a line by its key, read from `data-line-key` in the
  markup that the last response rendered; keys change when a line's properties or discounts change, so they are never
  cached.
- **Native modal dialog.** The drawer is a `<dialog>` opened with `showModal()`: the browser makes the rest of the
  page inert, closes it on Escape and returns focus to the element that opened it. The script adds closing on the
  backdrop and the close button, and keeps focus on the same control after the content is swapped.
- **Announcements.** A polite live region inside the dialog is never replaced; its text comes from the
  `cart-live-region-text` section ("2 items in your cart, subtotal …"), so screen readers hear each change once.
- **Without JavaScript.** The drawer never opens, the cart icon is a link to `/cart`, and the product form posts to
  `/cart/add` as before.
- **Two cart layouts from one snippet.** The cart lines switch to the wide layout from 36rem of the list's own width (a
  container query), so the same markup is compact in the 28rem drawer and wide on the cart page.

### 22. Cart changes in one queue

- **Order over speed.** `change.js` sets an absolute quantity, so two requests that reach the server out of order
  leave the wrong quantity in the cart even if the UI ignores the older response. The drawer therefore sends one
  request at a time through a promise queue and coalesces quick quantity changes per line key into the latest desired
  value, instead of discarding stale responses after the fact.
- **Render once per burst.** Responses that arrive while a newer change is waiting only update the last confirmed
  snapshot; the HTML is replaced after the last one, so the quantity the customer is changing never jumps back.
- **Rollback, not guesses.** The only optimistic changes are the quantity field the customer typed into and a
  removal; on any error the drawer restores the last HTML the server confirmed. Network errors offer "Try again" with
  the failed quantities; Cart API errors show Shopify's own localized `description`, which a retry would not change.
- **Inventory limits.** Shopify keeps the available quantity when more is requested; the drawer compares the line's
  quantity in the response with the request and says so. Reproduction steps for every state are in
  [cart-drawer.md](cart-drawer.md).

### 23. Cart drawer content

- **Free-shipping progress.** The theme setting "Free shipping threshold" holds the same minimum as the free shipping
  rate in the store's shipping settings; the drawer shows how much is left and a thin progress bar labelled by that
  text, and the live region repeats it. Liquid cannot convert an amount between currencies, so the bar is shown only
  when the cart's currency is the store currency; it compares the threshold with the cart total after discounts.
- **Order note.** The note field sits between the re-rendered regions, so cart changes never replace it while the
  customer types. It is saved with `update.js` 500ms after typing stops, through the same queue as other changes, and
  it belongs to the checkout form, so a note typed just before Checkout is submitted with it.
- **Recommendations.** Up to three related products come from the
  [Product Recommendations API](https://shopify.dev/docs/api/ajax/reference/product-recommendations) as the
  `cart-recommendations` section, with the first cart line as the reference; products already in the cart are left
  out. They load when the drawer opens and after each change while it is open, and never announce themselves.
- **No discount code field.** Codes are entered at checkout, where Shopify validates them and shows the discounted
  totals; a field in the drawer would duplicate that and is out of scope.
- **Accessibility.** The dialog is named by its heading, modal through `showModal()` (inert background, Escape,
  focus return), and closes on the backdrop; each cart change produces one polite announcement, errors use
  `role="alert"`, and the slide-in animation follows the motion tokens, so reduced motion turns it off.

### 24. Empty sections render nothing

A section without blocks (and, for the hero and the feature banner, without an image) outputs nothing on the
storefront, only the wrapper element that Shopify adds to every section. In the theme editor (`request.design_mode`)
it renders, so the merchant can select it and add blocks. Customers never see an empty coloured band or a
heading with nothing under it.

## Apps and agents

### 25. `updateCart` runs through the drawer's queue

- **Why configure it.** Shopify's default refreshes the cart in place only on themes it recognizes and reloads the page on
  the others ([configure actions](https://shopify.dev/docs/api/storefront-events-and-actions/actions/configure)). This
  theme's drawer is not one of the recognized shapes.
- **`handler`, not `getSectionsToRender()`.** With that method on `cart-drawer`, Shopify's default would take the theme for
  a Dawn-style one, fetch the sections and swap the HTML itself. That swap would run outside the drawer's queue and
  would not update the confirmed snapshot, so a later error would roll the drawer back to a cart from before the action.
  The method is also a pattern the default detects, while `handler` is a documented option.
- **Handler and queue.** The handler calls Shopify's `defaultHandler()` inside the queue, then renders the sections as
  after any other change, and returns the result unchanged.
- **Reload as the fallback.** Any configuration turns off Shopify's own reload, so the theme reloads the page itself when
  the sections do not load, on the cart page, and when the drawer script is not available. Waiting changes are dropped
  before the reload, because the page that sent them is going away.
- **Order note.** The note field is outside the re-rendered regions, so it is synced separately after an action, and never
  over text the customer has not saved.
- **`openCart` is not configured.** The default calls `open()` on `<cart-drawer>`, which is the method this drawer has.
- **Position in the layout.** Only the first `configure()` call on an action takes effect, so the script stands above
  `content_for_header`, before any app code.

### 26. Standard events for the theme's own changes

- **One event per request.** Quick clicks are merged into one request, so an event per click would report changes that
  never reached the cart. The event is dispatched when its request starts, with a promise for the result
  ([dispatch events](https://shopify.dev/docs/api/storefront-events-and-actions/events/dispatch)).
- **Declined is not failed.** A 4xx answer other than 429 means that Shopify declined the change, so the promise
  resolves with `userErrors`. Network errors, timeouts, 429 and 5xx reject it and also dispatch `shopify:cart:error`.
- **Optional library.** The events library is loaded with a dynamic `import()` through an import map. A static import
  would stop the whole cart script if the file did not load.
- **Scope.** Only cart line changes. The cart page's form is a normal page submit, so it dispatches no events.
