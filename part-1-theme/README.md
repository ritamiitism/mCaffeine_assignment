# Part 1 — Shopify Theme & Frontend: Reusable Multipurpose Listing Section

A modular Shopify Online Store 2.0 section (`multipurpose-listing`) that lets merchants display **Products**, **Collections**, **Blog articles**, or **Pages** in a responsive horizontal slider or multi-column grid—with zero external JavaScript dependencies and full multi-instance isolation.

---

## 1. File Structure

```text
part-1-theme/
├── assets/
│   ├── section-multipurpose-listing.css   # Section-scoped styles, responsive grid/slider & scroll snap
│   └── section-multipurpose-listing.js    # <multipurpose-listing> Custom Element (instance-scoped)
├── config/
│   ├── settings_data.json                 # Minimal OS 2.0 theme settings data
│   └── settings_schema.json               # Theme info schema
├── layout/
│   └── theme.liquid                       # Minimal OS 2.0 layout wrapper
├── locales/
│   └── en.default.json                    # Accessible labels & UI strings
├── sections/
│   └── multipurpose-listing.liquid        # Main section, dynamic Liquid data binding & schema
├── snippets/
│   └── multipurpose-listing-card.liquid   # Unified card renderer for all 4 content types
├── templates/
│   ├── index.json                         # Homepage demo with 4 simultaneous section instances
│   ├── product.json                       # Product template demo using Dynamic Sources
│   ├── collection.json                    # Collection template demo using Dynamic Sources
│   └── page.listing-demo.json             # Page template reuse example
└── README.md                              # Architecture, Admin metafields, testing & limitations
```

> **Note:** To drop this section into an existing OS 2.0 theme (such as **Dawn**), copy `sections/multipurpose-listing.liquid`, `snippets/multipurpose-listing-card.liquid`, `assets/section-multipurpose-listing.css`, `assets/section-multipurpose-listing.js`, and merge the `sections.multipurpose_listing` keys from `locales/en.default.json` into your theme's `locales/en.default.json`.

---

## 2. Architecture & Design Decisions

### 2.1 Dynamic Content Sourcing (`sections/multipurpose-listing.liquid`)
Merchants choose a `content_type` (`products`, `collections`, `articles`, or `pages`) in the Shopify Theme Editor:

- **Products**: Uses `product_list` if populated; otherwise falls back to `product_collection.products`. Displays product image, title, current price (`From ...` when `price_varies`), compare-at price (`<s>` when `compare_at_price > price`), optional `Sold out` or metafield badge, and product URL.
- **Collections**: Uses `collection_list`. Displays `collection.featured_image` (which Shopify automatically resolves from `collection.image` or the first product image), title, optional truncated description, optional collection metafield tagline, and collection URL.
- **Blog articles**: Uses `blog.articles`. Displays `article.image`, semantic `<time datetime="...">` published date, article title, truncated `excerpt_or_content`, and article URL.
- **Pages**: Uses repeatable `page_item` blocks (allowing per-page `image_picker`, title, and excerpt overrides) with an optional `page_menu` (`link_list`) fallback that filters `link.type == 'page_link'`.
  - *Why blocks + metafields for Pages?* Unlike collections or blogs, Shopify Liquid does not provide a global `pages` collection picker in section schema, and native `page` objects do not have a built-in `featured_image` property. Supporting `block.settings.custom_image` alongside `page.metafields.custom.featured_image.value` gives merchants two clean ways to display page imagery while falling back gracefully when no image is set.

### 2.2 Multi-Instance Safety & Zero Dependencies (`assets/section-multipurpose-listing.js`)
- Implemented as a Web Component (`<multipurpose-listing>`) guarded by `if (!customElements.get('multipurpose-listing'))`.
- Every DOM lookup uses `this.querySelector(...)`—zero `document.querySelector` calls or global variables.
- Event listeners use an `AbortController` (`{ signal }`) created in `connectedCallback()` and aborted in `disconnectedCallback()`, preventing duplicate listeners when Shopify Theme Editor re-renders sections.
- Respects `prefers-reduced-motion: reduce`, recalculates overflow with `ResizeObserver`, and enables/disables Previous & Next buttons (with `aria-disabled`) using a 2 px subpixel tolerance.
- Keyboard operable: focused tracks respond to `ArrowLeft`, `ArrowRight`, `Home`, and `End`; Theme Editor `shopify:block:select` smoothly scrolls the active block into view.

### 2.3 Scoped Styling & Overflow Protection (`assets/section-multipurpose-listing.css`)
- All selectors are prefixed with `.mpl-*`, and merchant settings (colors, gap, column counts, padding) are passed as inline CSS custom properties on the section wrapper.
- `.mpl-section` sets `overflow-x: hidden; overflow-x: clip; max-width: 100%;` and `.mpl-track` uses `overscroll-behavior-x: contain` and `min-width: 0` so mobile horizontal swiping never triggers page-level horizontal overflow.
- In slider mode (`data-slider="true"`), `grid-auto-columns: calc((100% - (var(--mpl-cols) - 1) * var(--mpl-gap)) / var(--mpl-cols))` supports fractional mobile peek layouts (e.g., `1.2` cards) and integer tablet/desktop counts. When the slider is disabled (`data-slider="false"`), CSS Grid switches cleanly to integer columns across mobile, tablet, and desktop.
- Card clickable area uses the Dawn `.mpl-card__link::after { position: absolute; inset: 0; }` overlay pattern so the entire card is clickable without wrapping multi-line metadata inside an `<a>` tag (preserving concise screen-reader announcements).

---

## 3. Shopify Admin & Theme Configuration (Section 1.2)

### 3.1 Metafield Definitions to Create in Shopify Admin
Go to **Shopify Admin → Settings → Custom data** and create the following definitions:

1. **Product Metafield**
   - **Name**: `Highlight badge`
   - **Namespace and key**: `custom.highlight_badge`
   - **Type**: `Single line text`
   - **Example value on a test product**: `"Bestseller"` or `"2% Pure Caffeine"`
   - **Usage**: Automatically rendered as a badge pill on Product cards when `Show custom metafield badge` is enabled, and bindable to any text setting via Dynamic Sources.

2. **Collection Metafield**
   - **Name**: `Collection tagline`
   - **Namespace and key**: `custom.collection_tagline`
   - **Type**: `Single line text`
   - **Example value on a test collection**: `"Energizing Daily Rituals"`
   - **Usage**: Automatically rendered as a badge pill on Collection cards when `Show custom metafield badge` is enabled, and bindable via Dynamic Sources on collection templates.

3. **Page Metafields (Optional, for Page featured images & summaries)**
   - **Name**: `Featured image` | **Namespace and key**: `custom.featured_image` | **Type**: `File` (Images only)
   - **Name**: `Summary` | **Namespace and key**: `custom.summary` | **Type**: `Multi-line text`

### 3.2 Using Dynamic Sources in the Theme Editor
In Shopify OS 2.0 templates (see [templates/product.json](templates/product.json) and [templates/collection.json](templates/collection.json)):
1. Open **Online Store → Themes → Customize**.
2. Navigate to the **Default product** or **Default collection** template.
3. Add or select a **Multipurpose listing** section.
4. Click the **Connect dynamic source** icon (stacked database icon) next to **Eyebrow label**, **Heading**, or **Subheading**, and choose `Highlight badge` (on Product templates) or `Collection tagline` / `Description` (on Collection templates).

### 3.3 Template Availability & Template JSON Structure
- **Availability**: `{% schema %}` defines `"presets": [{ "name": "Multipurpose listing" }]` and `"disabled_on": { "groups": ["header", "footer"] }`. This makes the section addable multiple times across all content templates (`index`, `product`, `collection`, `blog`, `article`, `page`, `search`, etc.) while keeping it out of header/footer template groups.
- **Template JSON referencing**: Each `templates/*.json` file defines a `sections` map where an arbitrary instance key (e.g., `"featured_products_listing"`, `"featured_collections_listing"`) points to `"type": "multipurpose-listing"` with independent `settings` and `blocks`, and an `order` array determining vertical render order.

### 3.4 Handling Unavailable, Unpublished, or Non-Renderable Content
- **Unpublished / Deleted resources**: In Liquid, unpublished products, collections, blogs, or pages resolve to `blank` (or are omitted from storefront collections/menus). Loops explicitly guard with `if item == blank or item.title == blank -> continue` so no broken cards or empty slots appear.
- **Out-of-stock products**: Products with `product.available == false` remain visible with a `Sold out` badge instead of silently disappearing (merchants can also exclude out-of-stock items via automated collection conditions if preferred).
- **Missing optional fields & images**: Missing `compare_at_price`, missing collection descriptions, missing article excerpts, or missing page images are omitted without leaving empty layout gaps; missing card images render a clean inline SVG placeholder inside a fixed aspect-ratio box.
- **Empty section state**: When `rendered_count == 0` on the live storefront (`not request.design_mode`), the `<section>` and its CSS/JS assets are not output at all. Inside the Theme Editor (`request.design_mode`), skeleton cards and an instructional prompt guide the merchant to select a content source.

### 3.5 Image Optimization, Performance & Maintainability
- **Responsive image delivery**: Cards use Shopify's `image_url: width: 960` paired with `image_tag` generating `widths: '240, 360, 480, 640, 800, 960'` and a calculated `sizes` attribute derived directly from the section's `desktop_columns`, `tablet_columns`, and `mobile_card_width` settings.
- **Lazy loading & CLS prevention**: `loading: 'lazy'` and `decoding: 'async'` defer off-screen image decoding, while `image_tag` outputs explicit `width`/`height` attributes and `.mpl-card__media` enforces `aspect-ratio` to eliminate layout shifts.
- **Storefront performance**: Assets are loaded conditionally only when the section renders content, CSS uses native scroll-snap without JS layout thrashing, and JS uses `requestAnimationFrame` scroll throttling and `AbortController` cleanup.
- **Maintainability**: Presentational card logic is isolated in `snippets/multipurpose-listing-card.liquid`, data fetching lives in `sections/multipurpose-listing.liquid`, and styling/behavior live in dedicated scoped asset files.

---

## 4. Testing & Known Limitations

### How to Test with Shopify CLI
1. Install [Shopify CLI](https://shopify.dev/docs/api/shopify-cli) and authenticate to a development store.
2. Preview locally:
   ```bash
   shopify theme dev --path part-1-theme --store <your-dev-store>.myshopify.com
   ```
3. Run Shopify's theme linter:
   ```bash
   shopify theme check --path part-1-theme
   ```
4. In the Theme Editor:
   - Add multiple `Multipurpose listing` sections to a single page (one each for Products, Collections, Blog articles, and Pages) and verify Prev/Next controls work independently.
   - Resize between desktop (`>= 990px`), tablet (`750px–989px`), and mobile (`< 750px`), testing touch swipe and confirming `document.documentElement.scrollWidth <= window.innerWidth`.
   - Test keyboard navigation (`Tab` to track, `ArrowLeft`/`ArrowRight`/`Home`/`End`, and `Tab` to Prev/Next buttons).

### Known Limitations
- **Shopify Pages lack native featured images**: Liquid's `page` object does not expose a native image property; images for Page cards rely on either `page_item` block `image_picker` overrides or the `custom.featured_image` metafield.
- **Collection list picker cap**: Shopify's `collection_list` schema setting supports up to 50 collections per section (further capped by `max_items`, max 24).
- **Dynamic Sources scope**: Dynamic sources in Theme Editor settings bind to the current template's primary resource (e.g., `product` on `product.json`, `collection` on `collection.json`), not arbitrary unrelated resources on the homepage.
