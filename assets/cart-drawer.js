/*
 * Cart drawer: opens the drawer dialog and runs cart changes through the Cart API with bundled section rendering.
 * Each line change is announced to apps with Shopify's standard cart events; without their library the cart still works.
 */

const SECTIONS = ['cart-drawer', 'cart-icon-bubble', 'cart-live-region-text'];
const TIMEOUT = 15000;
const NOTE_DELAY = 500;

const parse = (html) => new DOMParser().parseFromString(html, 'text/html');

class CartError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }

  get isNetwork() {
    return this.status === 0;
  }

  get isDeclined() {
    return this.status >= 400 && this.status < 500 && this.status !== 429;
  }
}

class CartDrawer extends HTMLElement {
  connectedCallback() {
    this.dialog = this.querySelector('dialog');
    this.liveRegion = this.querySelector('[data-cart-live-region]');
    this.message = this.querySelector('[data-cart-message]');
    this.messageText = this.querySelector('[data-cart-message-text]');
    this.retryButton = this.querySelector('[data-cart-retry]');

    this.standardEvents = import('@shopify/standard-events').catch(() => null);
    this.queue = Promise.resolve();
    this.pending = new Map();
    this.flushing = null;
    this.retry = null;
    this.noteTimer = null;
    this.noteEdited = false;
    this.recommendations = new Map();
    this.pressedOnBackdrop = false;
    this.confirm({ regions: [...this.querySelectorAll('[data-cart-region]')], bubble: this.bubble });

    this.addEventListener('pointerdown', this.onPointerDown);
    this.addEventListener('click', this.onClick);
    this.addEventListener('change', this.onChange);
    this.addEventListener('input', this.onInput);
    this.addEventListener('submit', this.onSubmit);
    document.addEventListener('click', this.onDocumentClick);
  }

  disconnectedCallback() {
    this.removeEventListener('pointerdown', this.onPointerDown);
    this.removeEventListener('click', this.onClick);
    this.removeEventListener('change', this.onChange);
    this.removeEventListener('input', this.onInput);
    this.removeEventListener('submit', this.onSubmit);
    document.removeEventListener('click', this.onDocumentClick);
  }

  get bubble() {
    return document.querySelector('#cart-icon-bubble .cart-icon-bubble');
  }

  get onCartPage() {
    return this.dataset.cartUrl === window.location.pathname;
  }

  open() {
    if (!this.dialog.open) this.dialog.showModal();
    this.loadRecommendations();
  }

  close() {
    this.dialog.close();
  }

  add(item, { context = 'dialog', target = this } = {}) {
    return this.enqueue(async () => {
      const request = this.request(this.dataset.addUrl, item);
      const lines = [{ merchandiseId: item.id, quantity: item.quantity }];
      this.dispatchLinesUpdate(request, { action: 'add', context, lines }, target);
      const data = await request;
      this.clearMessage();
      this.render(data.sections);
      return data;
    });
  }

  update(body) {
    return this.enqueue(async () => {
      const data = await this.request(this.dataset.updateUrl, body);
      this.render(data.sections, { announce: false });
      return data;
    });
  }

  runAction(defaultHandler) {
    return this.enqueue(async () => {
      const result = await defaultHandler();
      await this.refresh();
      return result;
    });
  }

  change(key, quantity) {
    this.pending.set(key, quantity);
    this.querySelector(`[data-line-key="${CSS.escape(key)}"]`)?.setAttribute('aria-busy', 'true');
    this.flushing ??= this.enqueue(() => this.drain()).finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  enqueue(task) {
    const run = this.queue.then(task);
    this.queue = run.catch(() => {});
    return run;
  }

  async drain() {
    this.toggleAttribute('data-busy', true);
    let key;
    let quantity;
    try {
      while (this.pending.size) {
        [key, quantity] = this.pending.entries().next().value;
        this.pending.delete(key);
        const request = this.request(this.dataset.changeUrl, { id: key, quantity });
        const action = quantity === 0 ? 'remove' : 'update';
        this.dispatchLinesUpdate(request, { action, context: 'dialog', lines: [{ id: key, quantity }] });
        const data = await request;
        if (this.pending.size) {
          this.confirm(this.parseSections(data.sections));
        } else {
          this.render(data.sections);
          this.reportLimit(key, quantity, data);
        }
      }
    } catch (error) {
      const failed = new Map([[key, quantity], ...this.pending]);
      this.pending.clear();
      this.rollback();
      this.showError(error, () => failed.forEach((value, lineKey) => this.change(lineKey, value)));
    } finally {
      this.toggleAttribute('data-busy', false);
    }
  }

  async request(url, body) {
    let response;
    try {
      response = await fetch(`${url}.js`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ...body, sections: SECTIONS, sections_url: window.location.pathname }),
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch {
      throw new CartError('', 0);
    }

    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new CartError(data?.description || data?.message || '', response.status);

    if (!data.sections || SECTIONS.some((id) => !data.sections[id])) {
      window.location.assign(this.dataset.cartUrl);
      await new Promise(() => {});
    }
    return data;
  }

  async dispatchLinesUpdate(request, payload, target = this) {
    const events = await this.standardEvents;
    if (!events) return;
    const { CartLinesUpdateEvent, CartErrorEvent } = events;
    const promise = this.linesUpdateResult(request, CartLinesUpdateEvent.createCartFromAjaxResponse);
    const event = new CartLinesUpdateEvent({ ...payload, promise });
    event.promise.catch(() => {});
    target.dispatchEvent(event);
    request.catch((error) => {
      if (error.isDeclined) return;
      target.dispatchEvent(new CartErrorEvent({ error: this.errorText(error), code: 'SERVICE_UNAVAILABLE' }));
    });
  }

  async linesUpdateResult(request, createCart) {
    let data;
    let userErrors;
    try {
      data = await request;
    } catch (error) {
      if (!error.isDeclined) throw error;
      userErrors = [{ message: this.errorText(error) }];
    }
    const cart = createCart(data?.token ? data : await this.fetchCart());
    return userErrors ? { cart, userErrors } : { cart };
  }

  async fetchCart() {
    const response = await fetch(`${this.dataset.cartUrl}.js`, { signal: AbortSignal.timeout(TIMEOUT) });
    if (!response.ok) throw new CartError('', response.status);
    return response.json();
  }

  async refresh() {
    const sections = this.onCartPage ? null : await this.fetchSections();
    if (!sections) {
      this.pending.clear();
      window.location.reload();
      return;
    }
    if (this.pending.size) this.confirm(this.parseSections(sections));
    else this.render(sections);
    this.syncNote(sections);
  }

  async fetchSections() {
    try {
      const response = await fetch(`${window.location.pathname}?sections=${SECTIONS}`, {
        signal: AbortSignal.timeout(TIMEOUT),
      });
      const sections = response.ok ? await response.json() : null;
      return sections && SECTIONS.every((id) => sections[id]) ? sections : null;
    } catch {
      return null;
    }
  }

  parseSections(sections) {
    return {
      regions: [...parse(sections['cart-drawer']).querySelectorAll('[data-cart-region]')],
      bubble: parse(sections['cart-icon-bubble']).querySelector('.cart-icon-bubble'),
    };
  }

  confirm({ regions, bubble }) {
    this.confirmed = { regions: regions.map((region) => region.cloneNode(true)), bubble: bubble?.cloneNode(true) };
  }

  render(sections, { announce = true } = {}) {
    const parsed = this.parseSections(sections);
    this.confirm(parsed);
    this.swap(parsed);
    if (announce) this.announce(parse(sections['cart-live-region-text']).body.textContent.trim());
  }

  rollback() {
    this.swap({
      regions: this.confirmed.regions.map((region) => region.cloneNode(true)),
      bubble: this.confirmed.bubble?.cloneNode(true),
    });
  }

  swap({ regions, bubble }) {
    const focus = this.focusState();
    regions.forEach((region) => {
      this.querySelector(`[data-cart-region="${region.dataset.cartRegion}"]`)?.replaceWith(region);
    });
    if (bubble) document.getElementById('cart-icon-bubble')?.replaceChildren(bubble);
    if (this.dialog.open) {
      if (!this.contains(document.activeElement)) this.restoreFocus(focus);
      this.loadRecommendations();
    }
  }

  async loadRecommendations() {
    const container = this.querySelector('[data-cart-recommendations]');
    if (!container || container.dataset.loaded) return;
    container.dataset.loaded = 'true';
    const lines = [...this.querySelectorAll('[data-line-key]')].map((line) => line.dataset.lineKey).join();
    const key = `${container.dataset.url}|${lines}`;
    try {
      if (!this.recommendations.has(key)) {
        const response = await fetch(container.dataset.url, { signal: AbortSignal.timeout(TIMEOUT) });
        if (!response.ok) return;
        this.recommendations.set(key, await response.text());
      }
      const recommendations = parse(this.recommendations.get(key)).querySelector('.cart-recommendations');
      if (recommendations && container.isConnected) container.replaceChildren(recommendations);
    } catch {
      container.replaceChildren();
    }
  }

  saveNote(note) {
    this.update({ note })
      .then(() => {
        this.noteEdited = this.querySelector('[data-cart-note]').value !== note;
      })
      .catch((error) => this.showError(error, () => this.saveNote(note)));
  }

  syncNote(sections) {
    if (this.noteEdited) return;
    const note = parse(sections['cart-drawer']).querySelector('[data-cart-note]');
    if (note) this.querySelector('[data-cart-note]').value = note.value;
  }

  reportLimit(key, requested, data) {
    const quantity = data.items?.find((item) => item.key === key)?.quantity ?? 0;
    if (requested > quantity && quantity > 0) {
      const template = quantity === 1 ? this.dataset.limitedOne : this.dataset.limitedOther;
      this.showMessage(template.replaceAll('{{ count }}', quantity));
    } else {
      this.clearMessage();
    }
  }

  errorText(error) {
    return error.isNetwork ? this.dataset.networkError : error.message || this.dataset.genericError;
  }

  showError(error, retry) {
    this.showMessage(this.errorText(error), error.isNetwork ? retry : null);
  }

  showMessage(text, retry = null) {
    this.retry = retry;
    this.retryButton.hidden = !retry;
    this.message.hidden = false;
    this.messageText.textContent = text;
  }

  clearMessage() {
    this.retry = null;
    this.retryButton.hidden = true;
    this.message.hidden = true;
    this.messageText.textContent = '';
  }

  announce(text) {
    this.liveRegion.textContent = '';
    requestAnimationFrame(() => {
      this.liveRegion.textContent = text;
    });
  }

  focusState() {
    const active = document.activeElement;
    if (!this.contains(active)) return null;
    return { id: active.id, key: active.closest('[data-line-key]')?.dataset.lineKey, step: active.dataset.step };
  }

  restoreFocus(focus) {
    const line = focus?.key && this.querySelector(`[data-line-key="${CSS.escape(focus.key)}"]`);
    const target =
      (line && focus.step && line.querySelector(`[data-step="${focus.step}"]:not(:disabled)`)) ||
      (line && line.querySelector('input')) ||
      (focus?.id && document.getElementById(focus.id)) ||
      this.querySelector('[data-cart-drawer-close]');
    target.focus();
  }

  onDocumentClick = (event) => {
    const link = event.target.closest('a.cart-icon-bubble');
    if (!link || event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (new URL(link.href).pathname === window.location.pathname) return;
    event.preventDefault();
    this.open();
  };

  onPointerDown = (event) => {
    this.pressedOnBackdrop = event.target === this.dialog;
  };

  onClick = (event) => {
    const backdrop = event.target === this.dialog && this.pressedOnBackdrop;
    this.pressedOnBackdrop = false;
    if (backdrop || event.target.closest('[data-cart-drawer-close]')) {
      this.close();
      return;
    }

    if (event.target.closest('[data-cart-retry]')) {
      const retry = this.retry;
      this.clearMessage();
      retry?.();
      return;
    }

    const remove = event.target.closest('[data-cart-remove]');
    if (!remove) return;
    event.preventDefault();
    this.change(remove.closest('[data-line-key]').dataset.lineKey, 0);
  };

  onChange = (event) => {
    const input = event.target.closest('[data-line-key] input[type="number"]');
    if (!input) return;
    const quantity = Math.max(0, Number.parseInt(input.value, 10) || 0);
    this.change(input.closest('[data-line-key]').dataset.lineKey, quantity);
  };

  onInput = (event) => {
    const note = event.target.closest('[data-cart-note]');
    if (!note) return;
    this.noteEdited = true;
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => this.saveNote(note.value), NOTE_DELAY);
  };

  onSubmit = (event) => {
    if (this.hasAttribute('data-busy')) {
      event.preventDefault();
      return;
    }

    const form = event.target.closest('[data-cart-add]');
    if (!form) return;
    event.preventDefault();
    const data = new FormData(form);
    this.add({ id: Number(data.get('id')), quantity: Number(data.get('quantity')) || 1 }).catch((error) =>
      this.showError(error, () => form.requestSubmit()),
    );
  };
}

if (!customElements.get('cart-drawer')) {
  customElements.define('cart-drawer', CartDrawer);
}
