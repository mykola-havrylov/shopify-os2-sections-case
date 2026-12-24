# Cart drawer

The cart drawer (`sections/cart-drawer.liquid`, `assets/cart-drawer.js`) shows the cart in a modal dialog and changes
it through the Cart API with bundled section rendering. Every request returns the re-rendered `cart-drawer`,
`cart-icon-bubble` and `cart-live-region-text` sections, so the drawer, the header's cart count and the screen reader
announcement come from one response. The cart page `/cart` works without JavaScript and is the fallback for every
state the drawer cannot handle.

## Contents

- Cart lines with quantity and remove controls, and related products ("You may also like") under them.
- An "Add an order note" field, saved shortly after typing stops.
- Free-shipping progress ("You are $14.00 away from free shipping."), subtotal, a taxes note, Checkout and a link to
  the cart page.
- An empty state with a link to all products.

## How changes are processed

- **One request at a time.** All cart requests go through one promise queue, so the server receives them in the order
  the customer made them.
- **Coalesced quantity changes.** A quantity change records the desired quantity for its line key. While a request is
  running, further clicks only overwrite the desired quantity; when the request finishes, the next one sends the
  latest value. Five quick clicks on "+" therefore end in the quantity the customer sees, never in an intermediate one.
- **Render only the latest state.** A response is rendered only when no other change is waiting. Responses in
  between update the last confirmed snapshot but do not replace the quantity the customer is in the middle of changing.
- **Rollback to the last confirmed state.** On an error the drawer and the cart count return to the last state the
  server confirmed. Only quantity fields and removals are optimistic, and both are restored by that snapshot.

## Changes from apps and agents

Apps and AI agents change the cart with Shopify's
[`updateCart`](https://shopify.dev/docs/api/storefront-events-and-actions/actions/update-cart) action.
`layout/theme.liquid` configures it to run through `drawer.runAction()`:

1. The action waits in the same queue as the customer's changes, then Shopify writes to the cart.
2. The drawer requests its three sections with the Section Rendering API and replaces its content and the cart count. It
   does not open by itself.
3. The caller gets Shopify's result unchanged: `cart`, `userErrors` and `warnings`.

| Situation                                            | What happens                                                                                            |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| The customer changes a quantity while an action runs | The requests run one after another. The drawer is not redrawn until the customer's change is sent.      |
| The customer's next change fails                     | The drawer returns to the cart as it was after the action, not before it.                               |
| The action returns `userErrors`                      | The drawer shows the actual cart; the caller gets the errors.                                           |
| The action itself fails or is aborted                | The error reaches the caller and the queue continues.                                                   |
| The cart changed, but the sections did not load      | The page reloads, because the drawer no longer matches the cart. Changes that were waiting are dropped. |
| The customer is on `/cart`                           | The page reloads, because the cart page is rendered as a whole.                                         |
| The action changes the order note                    | The note field shows the new note, unless the customer has typed one that is not saved yet.             |

### Standard events

The theme dispatches Shopify's standard events for its own line changes, one per request and not one per click. They
bubble to `document`.

| Change                             | Event                       | `action`           | `context` | Dispatched from |
| ---------------------------------- | --------------------------- | ------------------ | --------- | --------------- |
| "Add to cart" on the product page  | `shopify:cart:lines-update` | `add`              | `product` | `product-form`  |
| "Add" on a related product         | `shopify:cart:lines-update` | `add`              | `dialog`  | `cart-drawer`   |
| Quantity or "Remove" in the drawer | `shopify:cart:lines-update` | `update`, `remove` | `dialog`  | `cart-drawer`   |
| Network error, timeout, 429 or 5xx | `shopify:cart:error` too    | —                  | —         | Same element    |

The event's `promise` resolves with the new `cart`. When Shopify declines the change, it resolves with the current
`cart` and `userErrors`; when the request fails, it rejects. `/cart/add.js` does not return the whole cart, so after an
add the drawer is updated first and the cart for the event is requested after it; if only that request fails, the promise
rejects without an error event. `updateCart` dispatches its own events with the context `standard-action`, and the
drawer adds none.

The events library is imported from Shopify's CDN. If it does not load, the cart works the same without events.

## States

| State                         | What the customer sees                                                                                            |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Empty cart                    | "Your cart is empty." and a "Continue shopping" link to all products.                                             |
| Adding                        | The "Add to cart" button is busy (`aria-busy`); a second click sends nothing.                                     |
| Changing a line               | The line is dimmed (`aria-busy`); Checkout is blocked until the change is confirmed.                              |
| Network error or timeout      | The drawer returns to the last confirmed cart and shows a message with "Try again", which resends the change.     |
| Cart API error (422, 400)     | The drawer returns to the last confirmed cart and shows Shopify's message, such as "Cannot find variant".         |
| Other HTTP error              | The drawer returns to the last confirmed cart and shows a general message.                                        |
| Inventory limit               | The server keeps the available quantity; the drawer shows it and says "Only N are available, so your cart has N." |
| Missing section               | If a response has no HTML for one of the three sections, the browser goes to `/cart`.                             |
| Add error on the product page | The message appears under the add-to-cart form; the drawer stays closed.                                          |

## Reproducing each state

Use Chrome DevTools on the storefront with at least one product in the cart. "Console" steps run in the page's
console; `drawer` is `document.querySelector('cart-drawer')`.

1. **Empty cart.** Remove every line in the drawer.
2. **Adding.** Network → throttling "Slow 4G". On a product page click "Add to cart" twice quickly: the Network panel
   shows one request to `/cart/add.js`.
3. **Changing a line and quick changes.** Network → throttling "Slow 4G". In the drawer click "+" five times quickly:
   the line dims, the requests to `/cart/change.js` run one after another, and the drawer ends at the quantity shown
   after the last click. Clicking Checkout during the change does nothing.
4. **Network error and retry.** Change a quantity with Network → "Offline": the drawer returns to the previous
   quantity and shows "Try again". Switch back to "No throttling" and click "Try again".
5. **Cart API error (422).** Console: `drawer.add({ id: 1, quantity: 1 })` returns "Cannot find variant"; on a product
   page, set the variant field to `1` in Elements and click "Add to cart" to see the message under the form.
6. **Cart API error (400).** Console: `drawer.change('', 1)`; Shopify answers 400 and the drawer shows its message.
7. **Other HTTP error.** Network → right-click a `change.js` request → "Override content", set the status to 404 with
   an HTML body, then change a quantity: the drawer shows the general message.
8. **Inventory limit.** In the admin, track inventory for one variant with a quantity of 2, add it to the cart and set
   the quantity to 5 in the drawer: the line shows 2 and the limit message. The demo catalog does not track inventory,
   so this needs a temporary change in the admin.
9. **Missing section.** Override the content of a `change.js` response and replace the value of `"cart-drawer"` in
   `sections` with `null`; the next change opens `/cart`.

The next steps run in the console of a product page. First define a call that adds the selected variant:

```js
const add = (id = document.querySelector('[name="id"]').value) =>
  Shopify.actions.updateCart({ lines: [{ merchandiseId: id, quantity: 1 }] });
```

10. **Action updates in place.** Open the drawer, focus a "+" button and run `await add()`: the quantity and the count
    change, the drawer stays open and the button keeps focus.
11. **Action during a customer's change.** With a line in the open drawer run
    `add(); document.querySelector('cart-drawer [data-step="up"]').click()`: the requests run one after another,
    and the quantity in the drawer equals the one in `/cart.js`.
12. **Declined action.** Run `await add('1')`: the result has `userErrors`, and the cart does not change.
13. **Sections did not load.** Run the code below: the page reloads and shows the new count.

    ```js
    const original = window.fetch;
    window.fetch = (url, options) =>
      String(url).includes('?sections=') ? Promise.resolve(new Response('', { status: 500 })) : original(url, options);
    add();
    ```

14. **Cart page.** On `/cart` run `Shopify.actions.updateCart` with a variant id: the page reloads with the new line.
15. **Events.** Run the code below, then use the product form and the drawer: each change logs one line, and quick clicks
    on "+" log one line per request.

    ```js
    document.addEventListener('shopify:cart:lines-update', (event) => console.log(event.action, event.context));
    document.addEventListener('shopify:cart:error', (event) => console.log(event.code, event.error));
    ```
