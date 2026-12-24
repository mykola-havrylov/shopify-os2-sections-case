// Queue, error and close logic of assets/cart-drawer.js with stubbed browser globals.
// Rendering, rollback and focus work on a real DOM and are replaced with stubs here.
import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';

class FakeElement {
  constructor() {
    this.attributes = new Set();
    this.elements = {};
  }
  querySelector(selector) {
    return this.elements[selector] ?? null;
  }
  querySelectorAll() {
    return [];
  }
  addEventListener() {}
  removeEventListener() {}
  toggleAttribute(name, force) {
    if (force) this.attributes.add(name);
    else this.attributes.delete(name);
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  contains() {
    return false;
  }
}

let CartDrawer;
globalThis.HTMLElement = FakeElement;
globalThis.customElements = {
  get: () => undefined,
  define: (name, element) => {
    CartDrawer = element;
  },
};
globalThis.CSS = { escape: (value) => value };
globalThis.requestAnimationFrame = (callback) => callback();
globalThis.document = {
  addEventListener() {},
  removeEventListener() {},
  querySelector: () => null,
  getElementById: () => null,
  activeElement: null,
};
globalThis.window = { location: { pathname: '/products/tea-cup', assign: mock.fn(), reload: mock.fn() } };
globalThis.DOMParser = class {
  parseFromString() {
    return { querySelector: () => ({ value: 'Note from the server' }) };
  }
};
await import('../assets/cart-drawer.js');

const SECTIONS = { 'cart-drawer': '<div></div>', 'cart-icon-bubble': '<a></a>', 'cart-live-region-text': 'Updated' };

const json = (status, body) => new Response(JSON.stringify(body), { status });
const cart = (items = []) => json(200, { items, sections: SECTIONS });

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** Fetch whose first response waits for `first.resolve()`; later requests answer at once. */
function holdFirstRequest() {
  const first = deferred();
  let count = 0;
  globalThis.fetch = mock.fn(() => {
    count += 1;
    return count === 1 ? first.promise : cart();
  });
  return first;
}

/** Matches `closest()` for the given selectors only. */
const target = (...selectors) => ({ closest: (selector) => (selectors.includes(selector) ? {} : null) });

function createDrawer() {
  const drawer = new CartDrawer();
  drawer.dataset = {
    addUrl: '/cart/add',
    changeUrl: '/cart/change',
    updateUrl: '/cart/update',
    cartUrl: '/cart',
    networkError: 'Network error',
    genericError: 'Something went wrong',
    limitedOne: 'Only {{ count }} item can be added',
    limitedOther: 'Only {{ count }} items can be added',
  };
  drawer.elements = {
    dialog: { open: true, close: mock.fn(), closest: () => null },
    '[data-cart-live-region]': { textContent: '' },
    '[data-cart-message]': { hidden: true },
    '[data-cart-message-text]': { textContent: '' },
    '[data-cart-retry]': { hidden: true },
    '[data-cart-note]': { value: '' },
  };
  drawer.connectedCallback();
  drawer.render = mock.fn();
  drawer.confirm = mock.fn();
  drawer.rollback = mock.fn();
  drawer.parseSections = (sections) => sections;
  return drawer;
}

const requests = () =>
  globalThis.fetch.mock.calls.map(({ arguments: [url, init] }) => ({ url, body: JSON.parse(init.body) }));

beforeEach(() => {
  globalThis.fetch = mock.fn(async () => cart());
  globalThis.window.location.assign.mock.resetCalls();
  globalThis.window.location.reload.mock.resetCalls();
  globalThis.window.location.pathname = '/products/tea-cup';
});

describe('cart changes', () => {
  it('sends one request with the last quantity for quick changes to one line', async () => {
    const drawer = createDrawer();
    drawer.change('line-1', 1);
    drawer.change('line-1', 2);
    await drawer.change('line-1', 3);

    assert.deepEqual(
      requests().map(({ body }) => [body.id, body.quantity]),
      [['line-1', 3]],
    );
    assert.equal(drawer.render.mock.callCount(), 1);
  });

  it('sends the latest quantity after the running request and renders only the final response', async () => {
    const first = holdFirstRequest();
    const drawer = createDrawer();

    const flushing = drawer.change('line-1', 1);
    await flush();
    drawer.change('line-1', 2);
    drawer.change('line-1', 3);
    first.resolve(cart());
    await flushing;

    assert.deepEqual(
      requests().map(({ body }) => body.quantity),
      [1, 3],
    );
    assert.equal(drawer.confirm.mock.callCount(), 1);
    assert.equal(drawer.render.mock.callCount(), 1);
  });

  it('marks the drawer busy while changes run', async () => {
    const first = holdFirstRequest();
    const drawer = createDrawer();
    const flushing = drawer.change('line-1', 2);
    await flush();
    assert.equal(drawer.hasAttribute('data-busy'), true);
    first.resolve(cart());
    await flushing;
    assert.equal(drawer.hasAttribute('data-busy'), false);
  });

  it('runs add and change requests one after another', async () => {
    const first = holdFirstRequest();
    const drawer = createDrawer();

    const added = drawer.add({ id: 1, quantity: 1 });
    const changed = drawer.change('line-1', 0);
    await flush();
    assert.equal(globalThis.fetch.mock.callCount(), 1);

    first.resolve(cart());
    await Promise.all([added, changed]);
    assert.deepEqual(
      requests().map(({ url }) => url),
      ['/cart/add.js', '/cart/change.js'],
    );
  });

  it('asks for the drawer sections rendered for the current page', async () => {
    await createDrawer().change('line-1', 2);
    const [{ body }] = requests();
    assert.deepEqual(body.sections, Object.keys(SECTIONS));
    assert.equal(body.sections_url, '/products/tea-cup');
  });
});

describe('cart errors', () => {
  it('rolls back and offers a retry with the failed quantities after a network error', async () => {
    globalThis.fetch = mock.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const drawer = createDrawer();
    await drawer.change('line-1', 4);

    assert.equal(drawer.rollback.mock.callCount(), 1);
    assert.equal(drawer.messageText.textContent, 'Network error');
    assert.equal(drawer.retryButton.hidden, false);

    globalThis.fetch = mock.fn(async () => cart());
    drawer.onClick({ target: target('[data-cart-retry]') });
    await drawer.flushing;

    assert.deepEqual(
      requests().map(({ body }) => [body.id, body.quantity]),
      [['line-1', 4]],
    );
    assert.equal(drawer.message.hidden, true);
  });

  it('shows the Cart API description without a retry for a 422', async () => {
    globalThis.fetch = mock.fn(async () => json(422, { description: 'All 2 tea cups are in your cart.' }));
    const drawer = createDrawer();
    await drawer.change('line-1', 3);

    assert.equal(drawer.rollback.mock.callCount(), 1);
    assert.equal(drawer.messageText.textContent, 'All 2 tea cups are in your cart.');
    assert.equal(drawer.retryButton.hidden, true);
  });

  it('shows the generic error when an error response has no JSON body', async () => {
    globalThis.fetch = mock.fn(async () => new Response('Bad gateway', { status: 502 }));
    const drawer = createDrawer();
    await drawer.change('line-1', 3);
    assert.equal(drawer.messageText.textContent, 'Something went wrong');
  });

  it('goes to the cart page when the response is missing a section', async () => {
    globalThis.fetch = mock.fn(async () => json(200, { sections: { 'cart-drawer': '<div></div>' } }));
    const drawer = createDrawer();
    drawer.request('/cart/change', { id: 'line-1', quantity: 1 });
    await flush();

    assert.deepEqual(globalThis.window.location.assign.mock.calls[0].arguments, ['/cart']);
  });
});

describe('standard actions', () => {
  const result = { cart: { totalQuantity: 1 }, userErrors: [{ message: 'Sold out' }] };
  const sectionsResponse = () => json(200, SECTIONS);
  const reloads = () => globalThis.window.location.reload.mock.callCount();

  it('renders the sections of the current page and returns the untouched result', async () => {
    globalThis.fetch = mock.fn(async () => sectionsResponse());
    const drawer = createDrawer();

    assert.equal(await drawer.runAction(async () => result), result);
    assert.equal(
      globalThis.fetch.mock.calls[0].arguments[0],
      '/products/tea-cup?sections=cart-drawer,cart-icon-bubble,cart-live-region-text',
    );
    assert.deepEqual(drawer.render.mock.calls[0].arguments, [SECTIONS]);
    assert.equal(reloads(), 0);
  });

  it('waits for the running request and holds later ones until the sections arrive', async () => {
    const log = [];
    const first = deferred();
    globalThis.fetch = mock.fn(async (url) => {
      log.push(url.split('?')[0]);
      if (url === '/cart/add.js') return first.promise;
      return url.includes('?sections=') ? sectionsResponse() : cart();
    });
    const drawer = createDrawer();

    const added = drawer.add({ id: 1, quantity: 1 });
    const action = drawer.runAction(async () => log.push('action'));
    const changed = drawer.change('line-1', 2);
    await flush();
    assert.deepEqual(log, ['/cart/add.js']);

    first.resolve(cart());
    await Promise.all([added, action, changed]);
    assert.deepEqual(log, ['/cart/add.js', 'action', '/products/tea-cup', '/cart/change.js']);
  });

  it('keeps a waiting quantity on screen and rolls a failed change back to the cart after the action', async () => {
    const region = { cloneNode: () => region };
    globalThis.fetch = mock.fn(async (url) =>
      url.includes('?sections=') ? sectionsResponse() : json(422, { description: 'Sold out' }),
    );
    const drawer = createDrawer();
    delete drawer.confirm;
    delete drawer.rollback;
    drawer.parseSections = () => ({ regions: [region] });
    drawer.swap = mock.fn();

    const action = deferred();
    const running = drawer.runAction(() => action.promise);
    await flush();
    const changed = drawer.change('line-1', 5);
    action.resolve(result);
    await running;
    assert.equal(drawer.render.mock.callCount(), 0);
    assert.equal(drawer.swap.mock.callCount(), 0);

    await changed;
    assert.equal(drawer.swap.mock.callCount(), 1);
    assert.equal(drawer.swap.mock.calls[0].arguments[0].regions[0], region);
    assert.equal(drawer.messageText.textContent, 'Sold out');
  });

  it('passes a failed action to the caller and keeps the queue running', async () => {
    const drawer = createDrawer();
    const error = new Error('Aborted');
    await assert.rejects(
      drawer.runAction(async () => {
        throw error;
      }),
      error,
    );
    assert.equal(globalThis.fetch.mock.callCount(), 0);

    await drawer.change('line-1', 2);
    assert.equal(drawer.render.mock.callCount(), 1);
  });

  it('reloads the page and still returns the result when the sections cannot be loaded', async () => {
    const failures = [
      async () => {
        throw new TypeError('Failed to fetch');
      },
      async () => json(500, {}),
      async () => json(200, { ...SECTIONS, 'cart-drawer': null }),
    ];
    for (const [index, failure] of failures.entries()) {
      globalThis.fetch = mock.fn(failure);
      const drawer = createDrawer();
      assert.equal(await drawer.runAction(async () => result), result);
      assert.equal(reloads(), index + 1);
      assert.equal(drawer.render.mock.callCount(), 0);
    }
  });

  it('reloads the cart page, where the cart is also in the main content', async () => {
    globalThis.window.location.pathname = '/cart';
    const drawer = createDrawer();
    assert.equal(await drawer.runAction(async () => result), result);
    assert.equal(reloads(), 1);
    assert.equal(globalThis.fetch.mock.callCount(), 0);
  });

  it('shows a note set by the action unless the customer has an unsaved one', async () => {
    globalThis.fetch = mock.fn(async () => sectionsResponse());
    const drawer = createDrawer();
    const note = drawer.elements['[data-cart-note]'];
    await drawer.runAction(async () => result);
    assert.equal(note.value, 'Note from the server');

    note.value = 'Typed by the customer';
    drawer.onInput({ target: { closest: () => note } });
    clearTimeout(drawer.noteTimer);
    await drawer.runAction(async () => result);
    assert.equal(note.value, 'Typed by the customer');

    globalThis.fetch = mock.fn(async () => cart());
    drawer.saveNote(note.value);
    await flush();
    globalThis.fetch = mock.fn(async () => sectionsResponse());
    await drawer.runAction(async () => result);
    assert.equal(note.value, 'Note from the server');
  });
});

describe('standard events', () => {
  class CartLinesUpdateEvent {
    static createCartFromAjaxResponse = ({ token, item_count: totalQuantity }) => ({ id: token, totalQuantity });
    type = 'shopify:cart:lines-update';
    constructor(payload) {
      Object.assign(this, payload);
    }
  }
  class CartErrorEvent {
    type = 'shopify:cart:error';
    constructor(payload) {
      Object.assign(this, payload);
    }
  }
  const fullCart = (count) => json(200, { token: 'cart-1', item_count: count, items: [], sections: SECTIONS });

  function createTrackedDrawer() {
    const drawer = createDrawer();
    drawer.standardEvents = Promise.resolve({ CartLinesUpdateEvent, CartErrorEvent });
    drawer.dispatchEvent = mock.fn();
    return drawer;
  }
  const dispatched = (target) => target.dispatchEvent.mock.calls.map(({ arguments: [event] }) => event);

  it('dispatches one add event from the product form and reads the cart after rendering', async () => {
    const drawer = createTrackedDrawer();
    const form = { dispatchEvent: mock.fn() };
    let rendersBeforeCart;
    globalThis.fetch = mock.fn(async (url) => {
      if (url === '/cart/add.js') return cart();
      rendersBeforeCart = drawer.render.mock.callCount();
      return fullCart(3);
    });

    await drawer.add({ id: 11, quantity: 2 }, { context: 'product', target: form });
    const [event, ...rest] = dispatched(form);
    assert.equal(rest.length, 0);
    assert.equal(dispatched(drawer).length, 0);
    assert.deepEqual(
      [event.action, event.context, event.lines],
      ['add', 'product', [{ merchandiseId: 11, quantity: 2 }]],
    );
    assert.deepEqual(await event.promise, { cart: { id: 'cart-1', totalQuantity: 3 } });
    assert.equal(globalThis.fetch.mock.calls[1].arguments[0], '/cart.js');
    assert.equal(rendersBeforeCart, 1);
  });

  it('dispatches one event per request for quick changes and uses the cart from the response', async () => {
    const first = deferred();
    const responses = [first.promise, fullCart(3)];
    globalThis.fetch = mock.fn(() => responses.shift());
    const drawer = createTrackedDrawer();

    const flushing = drawer.change('line-1', 1);
    await flush();
    drawer.change('line-1', 2);
    drawer.change('line-1', 3);
    first.resolve(fullCart(1));
    await flushing;

    const events = dispatched(drawer);
    assert.deepEqual(
      events.map(({ action, context, lines }) => [action, context, lines]),
      [
        ['update', 'dialog', [{ id: 'line-1', quantity: 1 }]],
        ['update', 'dialog', [{ id: 'line-1', quantity: 3 }]],
      ],
    );
    assert.deepEqual(await events[1].promise, { cart: { id: 'cart-1', totalQuantity: 3 } });
    assert.equal(globalThis.fetch.mock.callCount(), 2);
  });

  it('reports a quantity of zero as a removal', async () => {
    globalThis.fetch = mock.fn(async () => fullCart(0));
    const drawer = createTrackedDrawer();
    await drawer.change('line-1', 0);
    assert.deepEqual(
      dispatched(drawer).map(({ action }) => action),
      ['remove'],
    );
  });

  it('resolves with the current cart and userErrors when the cart declines the change', async () => {
    globalThis.fetch = mock.fn(async (url) =>
      url === '/cart.js' ? fullCart(2) : json(422, { description: 'All 2 tea cups are in your cart.' }),
    );
    const drawer = createTrackedDrawer();
    await drawer.change('line-1', 3);

    const events = dispatched(drawer);
    assert.equal(events.length, 1);
    assert.deepEqual(await events[0].promise, {
      cart: { id: 'cart-1', totalQuantity: 2 },
      userErrors: [{ message: 'All 2 tea cups are in your cart.' }],
    });
  });

  it('rejects and dispatches a cart error when the request fails', async () => {
    const failures = [
      [
        async () => {
          throw new TypeError('Failed to fetch');
        },
        'Network error',
      ],
      [async () => new Response('Bad gateway', { status: 502 }), 'Something went wrong'],
    ];
    for (const [failure, message] of failures) {
      globalThis.fetch = mock.fn(failure);
      const drawer = createTrackedDrawer();
      await drawer.change('line-1', 3);
      await flush();

      const [update, error, ...rest] = dispatched(drawer);
      assert.equal(rest.length, 0);
      await assert.rejects(update.promise);
      assert.deepEqual([error.type, error.error, error.code], ['shopify:cart:error', message, 'SERVICE_UNAVAILABLE']);
    }
  });

  it('leaves the events of a standard action to Shopify', async () => {
    globalThis.fetch = mock.fn(async () => json(200, SECTIONS));
    const drawer = createTrackedDrawer();
    await drawer.runAction(async () => ({}));
    await flush();
    assert.equal(dispatched(drawer).length, 0);
  });

  it('changes the cart without events or extra requests when the library is missing', async () => {
    const drawer = createDrawer();
    drawer.dispatchEvent = mock.fn();
    await drawer.add({ id: 1, quantity: 1 });
    await flush();
    assert.equal(await drawer.standardEvents, null);
    assert.equal(drawer.render.mock.callCount(), 1);
    assert.equal(dispatched(drawer).length, 0);
    assert.equal(globalThis.fetch.mock.callCount(), 1);
  });
});

describe('reportLimit', () => {
  const data = (quantity) => ({ items: [{ key: 'line-1', quantity }] });

  it('explains when the cart holds fewer items than requested', () => {
    const drawer = createDrawer();
    drawer.reportLimit('line-1', 5, data(2));
    assert.equal(drawer.messageText.textContent, 'Only 2 items can be added');
    drawer.reportLimit('line-1', 5, data(1));
    assert.equal(drawer.messageText.textContent, 'Only 1 item can be added');
    assert.equal(drawer.retryButton.hidden, true);
  });

  it('clears the message when the requested quantity was applied or the line was removed', () => {
    const drawer = createDrawer();
    drawer.showMessage('Old message');
    drawer.reportLimit('line-1', 2, data(2));
    assert.equal(drawer.message.hidden, true);

    drawer.showMessage('Old message');
    drawer.reportLimit('line-1', 3, { items: [] });
    assert.equal(drawer.message.hidden, true);
  });
});

describe('closing', () => {
  it('closes on a click that starts and ends on the backdrop', () => {
    const drawer = createDrawer();
    drawer.onPointerDown({ target: drawer.dialog });
    drawer.onClick({ target: drawer.dialog });
    assert.equal(drawer.dialog.close.mock.callCount(), 1);
  });

  it('stays open when a press inside the panel ends on the backdrop', () => {
    const drawer = createDrawer();
    drawer.onPointerDown({ target: target() });
    drawer.onClick({ target: drawer.dialog });
    assert.equal(drawer.dialog.close.mock.callCount(), 0);
  });

  it('needs a new press on the backdrop for each close', () => {
    const drawer = createDrawer();
    drawer.onPointerDown({ target: drawer.dialog });
    drawer.onClick({ target: drawer.dialog });
    drawer.onClick({ target: drawer.dialog });
    assert.equal(drawer.dialog.close.mock.callCount(), 1);
  });

  it('always closes from the close button, including keyboard clicks without a pointer press', () => {
    const drawer = createDrawer();
    drawer.onClick({ target: target('[data-cart-drawer-close]') });
    drawer.onPointerDown({ target: target('[data-cart-drawer-close]') });
    drawer.onClick({ target: target('[data-cart-drawer-close]') });
    assert.equal(drawer.dialog.close.mock.callCount(), 2);
  });
});
