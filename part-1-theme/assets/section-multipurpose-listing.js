/**
 * Instance-scoped horizontal listing slider web component.
 * Uses only descendant queries within `this` so multiple sections on the
 * same page never share state or bind duplicate global listeners.
 */
if (!customElements.get('multipurpose-listing')) {
  class MultipurposeListing extends HTMLElement {
    constructor() {
      super();
      this._abortController = null;
      this._resizeObserver = null;
      this._scrollRafId = null;
    }

    connectedCallback() {
      this._abortController?.abort();
      this._abortController = new AbortController();
      const { signal } = this._abortController;

      if (this.dataset.liveSync === 'true' && this.dataset.backendUrl) {
        this.syncWithBackend(signal);
      }

      if (this.dataset.slider !== 'true') return;

      this.track = this.querySelector('[data-mpl-track]');
      this.prevBtn = this.querySelector('[data-mpl-prev]');
      this.nextBtn = this.querySelector('[data-mpl-next]');
      this.controls = this.querySelector('[data-mpl-controls]');

      if (!this.track) return;

      if (this.prevBtn) {
        this.prevBtn.addEventListener('click', () => this.scrollByDirection(-1), { signal });
      }

      if (this.nextBtn) {
        this.nextBtn.addEventListener('click', () => this.scrollByDirection(1), { signal });
      }

      this.track.addEventListener(
        'scroll',
        () => {
          if (this._scrollRafId !== null) return;
          this._scrollRafId = window.requestAnimationFrame(() => {
            this._scrollRafId = null;
            this.updateControlsState();
          });
        },
        { passive: true, signal }
      );

      this.track.addEventListener('keydown', (event) => this.handleKeyDown(event), { signal });

      // Theme Editor support: scroll the selected block card into view.
      this.addEventListener(
        'shopify:block:select',
        (event) => {
          const targetItem = event.target?.closest('[data-mpl-item]');
          if (targetItem && this.track.contains(targetItem)) {
            targetItem.scrollIntoView({
              behavior: this.prefersReducedMotion() ? 'auto' : 'smooth',
              block: 'nearest',
              inline: 'start',
            });
          }
        },
        { signal }
      );

      if (typeof ResizeObserver !== 'undefined') {
        this._resizeObserver?.disconnect();
        this._resizeObserver = new ResizeObserver(() => this.updateControlsState());
        this._resizeObserver.observe(this.track);
      } else {
        window.addEventListener('resize', () => this.updateControlsState(), {
          passive: true,
          signal,
        });
      }

      this.updateControlsState();
    }

    disconnectedCallback() {
      this._abortController?.abort();
      this._abortController = null;
      this._resizeObserver?.disconnect();
      this._resizeObserver = null;
      if (this._scrollRafId !== null) {
        window.cancelAnimationFrame(this._scrollRafId);
        this._scrollRafId = null;
      }
    }

    prefersReducedMotion() {
      return (
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      );
    }

    getScrollStep() {
      const firstItem = this.track.querySelector('[data-mpl-item]');
      if (!firstItem) {
        return Math.max(240, Math.floor(this.track.clientWidth * 0.8));
      }

      const styles = window.getComputedStyle(this.track);
      const gap = parseFloat(styles.columnGap || styles.gap || '0') || 0;
      const itemStep = firstItem.getBoundingClientRect().width + gap;

      if (itemStep <= 0) {
        return Math.max(240, Math.floor(this.track.clientWidth * 0.8));
      }

      const visibleCount = Math.max(1, Math.floor((this.track.clientWidth + gap) / itemStep));
      return visibleCount * itemStep;
    }

    scrollByDirection(direction) {
      if (!this.track) return;
      const step = this.getScrollStep() * direction;
      const behavior = this.prefersReducedMotion() ? 'auto' : 'smooth';
      this.track.scrollBy({ left: step, behavior });
    }

    handleKeyDown(event) {
      if (event.target !== this.track) return;

      const behavior = this.prefersReducedMotion() ? 'auto' : 'smooth';

      switch (event.key) {
        case 'ArrowRight':
          event.preventDefault();
          this.scrollByDirection(1);
          break;
        case 'ArrowLeft':
          event.preventDefault();
          this.scrollByDirection(-1);
          break;
        case 'Home':
          event.preventDefault();
          this.track.scrollTo({ left: 0, behavior });
          break;
        case 'End':
          event.preventDefault();
          this.track.scrollTo({ left: this.track.scrollWidth, behavior });
          break;
        default:
          break;
      }
    }

    updateControlsState() {
      if (!this.track) return;

      const tolerance = 2;
      const maxScrollLeft = Math.max(0, this.track.scrollWidth - this.track.clientWidth);
      const hasOverflow = maxScrollLeft > tolerance;

      if (this.controls) {
        this.controls.hidden = !hasOverflow;
      }

      const atStart = !hasOverflow || this.track.scrollLeft <= tolerance;
      const atEnd = !hasOverflow || this.track.scrollLeft >= maxScrollLeft - tolerance;

      if (this.prevBtn) {
        this.prevBtn.disabled = atStart;
        this.prevBtn.setAttribute('aria-disabled', String(atStart));
      }

      if (this.nextBtn) {
        this.nextBtn.disabled = atEnd;
        this.nextBtn.setAttribute('aria-disabled', String(atEnd));
      }
    }

    async syncWithBackend(signal) {
      const cards = Array.from(
        this.querySelectorAll('.mpl-card--product[data-product-handle]')
      );
      if (cards.length === 0) return;

      const handles = [
        ...new Set(cards.map((card) => card.dataset.productHandle).filter(Boolean)),
      ];
      if (handles.length === 0) return;

      try {
        const endpoint = new URL(this.dataset.backendUrl, window.location.origin);
        endpoint.searchParams.set('handles', handles.join(','));

        const response = await fetch(endpoint.toString(), {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal,
        });

        if (!response.ok) return;
        const payload = await response.json();
        const items = Array.isArray(payload?.data) ? payload.data : [];
        if (items.length === 0) return;

        const byHandle = new Map(items.map((item) => [item.handle, item]));
        const currencyCode = this.dataset.currencyCode || 'USD';
        const showLiveStock = this.dataset.showLiveStock === 'true';

        cards.forEach((card) => {
          const live = byHandle.get(card.dataset.productHandle);
          if (!live) return;

          this.updateCardPrice(card, live, currencyCode);
          this.updateCardBadge(card, live, showLiveStock);
        });
      } catch (err) {
        // Fail silently: Liquid SSR card values stay intact if backend is offline or aborted
        if (err?.name !== 'AbortError') {
          return;
        }
      }
    }

    formatMoney(amount, currencyCode) {
      const numeric = Number(amount);
      if (Number.isNaN(numeric)) return String(amount);
      try {
        return new Intl.NumberFormat(document.documentElement.lang || undefined, {
          style: 'currency',
          currency: currencyCode,
        }).format(numeric);
      } catch {
        return `${currencyCode} ${numeric.toFixed(2)}`;
      }
    }

    updateCardPrice(card, live, currencyCode) {
      const priceContainer = card.querySelector('[data-mpl-price]');
      if (!priceContainer || !live.price) return;

      const priceNum = Number(live.price);
      const compareNum = live.compareAtPrice !== null ? Number(live.compareAtPrice) : NaN;
      const onSale = !Number.isNaN(compareNum) && compareNum > priceNum;

      const frag = document.createDocumentFragment();
      const currentSpan = document.createElement('span');
      currentSpan.className = onSale
        ? 'mpl-card__price-current mpl-card__price-current--sale'
        : 'mpl-card__price-current';
      currentSpan.textContent = this.formatMoney(live.price, currencyCode);
      frag.appendChild(currentSpan);

      if (onSale) {
        const compareEl = document.createElement('s');
        compareEl.className = 'mpl-card__price-compare';
        compareEl.textContent = this.formatMoney(live.compareAtPrice, currencyCode);
        frag.appendChild(compareEl);
      }

      priceContainer.replaceChildren(frag);
    }

    updateCardBadge(card, live, showLiveStock) {
      const badgeEl = card.querySelector('[data-mpl-badge]');
      if (!badgeEl) return;

      if (live.availableForSale === false) {
        badgeEl.textContent = 'Sold out';
        badgeEl.classList.add('mpl-card__badge--muted');
        badgeEl.hidden = false;
        return;
      }

      if (showLiveStock && typeof live.totalInventory === 'number') {
        badgeEl.textContent = `${live.totalInventory} in stock`;
        badgeEl.classList.remove('mpl-card__badge--muted');
        badgeEl.hidden = false;
        return;
      }

      if (badgeEl.classList.contains('mpl-card__badge--muted')) {
        badgeEl.textContent = '';
        badgeEl.classList.remove('mpl-card__badge--muted');
        badgeEl.hidden = true;
      }
    }
  }

  customElements.define('multipurpose-listing', MultipurposeListing);
}
