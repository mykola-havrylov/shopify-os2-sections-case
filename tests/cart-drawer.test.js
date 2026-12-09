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
globalThis.window = { location: { pathname: '/products/tea-cup', assign: mock.fn() } };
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
