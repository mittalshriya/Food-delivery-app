# Design direction: Genie by Twiggy

**Feel:** a confident Indian food brand, not a generic AI chat. Warm, quick, appetising. Light theme only.

**Idea:** the order is a kitchen ticket. Chat on the left, a printed-ticket cart on the right that fills in live and gets "stamped" when confirmed. That ticket is the one signature element; everything else stays quiet.

- **Colour:** cool off-white page `#F6F7F4`, white surfaces, ink `#17201B`, muted `#5C6861`, line `#DDE2DC`. Primary leaf green `#0B6B46`. Accent chilli `#D93A1E`, only for spice, warnings and blocked items. Turmeric `#F2B632` for highlights and status, never as text on white.
- **Type:** Bricolage Grotesque for headings, Instrument Sans for text, a mono face for ticket prices and ids. Self-host through `@fontsource`. Body 16px.
- **Shape:** 4px spacing grid, 10px radius on controls, ticket has a perforated edge. Borders over shadows. No gradients, no glass effects, no emoji as icons.
- **Diet marks:** use the familiar Indian veg / egg / non-veg square-and-dot symbol with a text label. Never colour alone.
- **Tool trace:** one plain-language line per step ("Searched Bengaluru, 7 safe dishes"), expandable to tool name, arguments and time.
- **Confirmation:** the preview is a card with items, address, ETA and total, a primary "Place order" button and a secondary "Change something". Above ₹2,000 the second check looks clearly different and states the amount.
- **Motion:** new ticket rows slide in, stamp on order placed, status steps advance. Under 250ms and off with `prefers-reduced-motion`.
- **Mobile:** chat fills the screen; the ticket is a bottom bar showing count and total that opens as a sheet.
- **Copy:** short, plain, sentence case. Errors say what happened and what to do. No exclamation marks.
- **Access:** WCAG AA contrast, visible focus, full keyboard use, streamed replies announced politely.
