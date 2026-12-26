# Quality

Results of the checks run on the theme. The shopper visit, Lighthouse and axe-core ran on the published theme. The other
browser checks ran against a development preview of the theme (`shopify theme dev`) in headless Chrome with an empty cart
at the start of each run; performance numbers from that preview are not production results and are not listed here.

## Shopper visit

One scripted visit, with taps and clicks sent as browser input and pauses between the steps: home → collection → product → "Add to cart" → "+" in
the open drawer. Chrome 159 (headless) on the published theme, 24 December 2026: 8 mobile and 5 desktop visits, all
completed without a JavaScript error. Each visit starts in a newly started browser with an empty cache; the next pages
use the cache and Shopify's prefetching, as they do for a shopper. Third-party cookies are allowed.

- Mobile: 412×823 touch screen, 4× CPU slowdown, 9 Mbit/s with 85 ms latency.
- Desktop: 1440×900, no throttling.

75th percentile, the value Core Web Vitals are assessed at ("good" is LCP up to 2.5 s, INP up to 200 ms and CLS up to 0.1):

| Page         | Form factor | LCP    | INP   | CLS   |
| ------------ | ----------- | ------ | ----- | ----- |
| Home (first) | Mobile      | 1.15 s | 40 ms | 0     |
| Collection   | Mobile      | 0.35 s | 40 ms | 0     |
| Product      | Mobile      | 0.33 s | 32 ms | 0     |
| Home (first) | Desktop     | 0.26 s | 24 ms | 0.001 |
| Collection   | Desktop     | 0.18 s | 24 ms | 0     |
| Product      | Desktop     | 0.19 s | 16 ms | 0     |

| Action, 75th percentile (slowest)      | Mobile          | Desktop         |
| -------------------------------------- | --------------- | --------------- |
| "Add to cart" until the drawer is open | 0.64 s (0.70 s) | 0.56 s (0.60 s) |
| "+" until the cart count changes       | 0.67 s (1.23 s) | 0.57 s (0.60 s) |

This is emulation from one location, not data from real shoppers or a real phone. The network emulation does not slow
down opening the connection, so the first page on mobile is somewhat slower in practice.

## Lighthouse

A stress test: every page is loaded alone with an empty cache on a much slower network. Lighthouse 13.4.1 in headless
Chrome 159 on the published theme, 24 December 2026, third-party cookies blocked as in an incognito window (mobile:
simulated slow 4G and 4× CPU slowdown; desktop: default desktop settings). Ranges cover all runs: 12 for home on mobile, 2
for every other row.

| Page                  | Form factor | Performance | Accessibility | Best practices | SEO | LCP       | CLS     | TBT       |
| --------------------- | ----------- | ----------- | ------------- | -------------- | --- | --------- | ------- | --------- |
| Home                  | Mobile      | 78–95       | 100           | 96             | 100 | 2.3–4.6 s | 0–0.07¹ | 10–60 ms¹ |
| Collection (Mugs)     | Mobile      | 96          | 100           | 96             | 100 | 2.2 s     | 0       | 50 ms     |
| Product (tea cup)     | Mobile      | 95–96       | 100           | 96             | 100 | 2.2–2.4 s | 0       | 50 ms     |
| Home                  | Desktop     | 97–99       | 100           | 96             | 100 | 1.0 s     | 0.001   | 0 ms      |
| Collection (Mugs)     | Desktop     | 99–100      | 100           | 96             | 100 | 0.6–0.8 s | 0       | 0 ms      |
| Product (cereal bowl) | Desktop     | 100         | 100           | 96             | 100 | 0.6 s     | 0       | 0 ms      |

¹ All categories, CLS and TBT come from 7 of the 12 runs; the other 5 recorded performance and LCP only. CLS was above 0
in one run, when the hero text moved.

- Best practices is 96 because the theme has no favicon and the browser's request for `/favicon.ico` returns 404.
- With third-party cookies allowed, best practices is 73: Shopify's account component loads `shop.app`, which sets one.

## Static checks

| Check                                     | Result                                                                                                                                                                                                                                                                       |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Theme Check (`npm run theme-check`)       | 65 files, 0 errors, 1 warning: `UnusedDocParam` for the optional `form` parameter of `snippets/quantity-input.liquid`                                                                                                                                                        |
| Prettier (`npm run format:check`)         | All files formatted                                                                                                                                                                                                                                                          |
| ESLint (`npm run lint`)                   | 0 problems                                                                                                                                                                                                                                                                   |
| Unit tests (`npm test`)                   | 104 passed, 0 failed: catalog scripts (CSV, images, Admin API client, product, collection and image sync, store check) and the cart drawer's queue, errors, standard actions and events, limit message and closing; drawer rendering, rollback and focus are checked by hand |
| Hardcoded `cdn.shopify.com` or store URLs | One: Shopify's standard events library in the import map of `layout/theme.liquid`, hosted on the Shopify CDN                                                                                                                                                                 |
| UI text outside `locales/*.json`          | None                                                                                                                                                                                                                                                                         |

## Accessibility (axe-core 4.10.2)

Rules: WCAG 2.0 A/AA, WCAG 2.1 A/AA and best practices, at 1280×800 and 375×812, on the
published theme, 24 December 2026.

| Page                       | Violations | Needs manual review                          |
| -------------------------- | ---------- | -------------------------------------------- |
| Home                       | 0          | Colour contrast of hero text over the image¹ |
| Collection                 | 0          | —                                            |
| Product                    | 0          | —                                            |
| About                      | 0          | —                                            |
| Cart page                  | 0          | —                                            |
| Cart drawer open (home)    | 0          | Colour contrast behind the backdrop²         |
| Cart drawer open (product) | 0          | —                                            |

¹ Measured from screenshots: the paragraph text over the hero overlay averages 5.9:1 on desktop and 6.5:1 on mobile,
and at least 4.5:1 for 90% of the area behind the text.

² The drawer uses the same colour tokens as the rest of the theme; every text pair in every scheme is 4.5:1 or more
([DESIGN.md](../DESIGN.md#contrast)).

## Keyboard

- Home: every link and control is reachable in visual order, from the skip link through the header, hero, collection
  cards, feature banner, FAQ and footer, each with a visible 2px focus ring.
- Product page: glaze options change with the arrow keys and update the price and the `?variant=` URL; quantity and
  "Add to cart" are reachable; the cart drawer opens with focus inside it, keeps focus inside, and Escape returns focus
  to "Add to cart".
- Cart drawer: quantity buttons keep focus after the drawer re-renders; removing a line moves focus to the close
  button.
- Mobile menu (375px): opens from the menu button, keeps focus in the menu and the header while the page behind is
  inert, locks page scrolling, and closes with Escape with focus back on the menu button.
- FAQ: Enter and Space open and close a question; opening one closes the others.

## Without JavaScript

- Product page: the variant is chosen in a native select and "Add to cart" goes to `/cart` with the item.
- Cart page: quantities change with "Update cart", lines are removed with "Remove", Checkout submits the cart form.
- Mobile menu, FAQ and collection pagination work as native `<details>` and links.

## Reduced motion

With `prefers-reduced-motion: reduce`, no element on home, collection, product or About animates or transitions for
longer than 1ms, including the cart drawer slide-in, the FAQ chevron and button hover transitions.

## Images

| Page       | `fetchpriority="high"`          | Above-the-fold images                  |
| ---------- | ------------------------------- | -------------------------------------- |
| Home       | 1: the hero image               | Hero eager; collection and banner lazy |
| Collection | 1: the first product card       | First row eager                        |
| Product    | 1: the selected variant's image | First gallery image eager, others lazy |
| About      | 0                               | Story image eager (second section)     |

No broken images and no horizontal overflow on any page at 375, 768, 1280, 1440 or 2560px wide.

## Console

No errors or warnings from the theme's own assets on any page. The browser logs a 404 for `/favicon.ico`, because the theme
has no favicon. The remaining console entries come from Shopify
platform scripts and the account component.
