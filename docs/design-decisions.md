# Dashboard design decisions

Read alongside [Display standards](display-standards.md) and [Chart standards](chart-standards.md). Planned decisions here do not imply that the feature is implemented.

## Manual refresh

- Put the refresh button immediately after the page title on pages with refreshable data. Use the same placement on every applicable page and a circular-arrows icon with an accessible name.
- Refresh server-side data from Vast, rather than merely reloading the browser's saved response. Retain the current display while refreshing.
- First implementation: Earnings. Refresh current contract rates, the account report, and today/yesterday's per-machine breakdowns. Spin and disable the control during refresh, coalesce concurrent requests, and apply a shared 60-second cooldown. Prioritise today and yesterday over queued historical backfill.
- A refresh cannot force Vast to publish newer billing data.

## Earnings resolution

- Keep the date range and Source / Machine / GPU grouping independent of resolution.
- Offer Day / Week / Month buckets, summing recorded daily earnings for each series. Use UTC calendar boundaries and Monday-start weeks. Clip buckets to the selected range and identify partial buckets. Year resolution was explicitly excluded.
- Default to stacked bars for additive earnings, with an optional Line view for trends. Do not stack Fleet total on top of its components.
- Keep projected earnings visually separate from recorded amounts and out of recorded totals and averages. Bars use dashed outlines for projected additions; Line view uses a dashed segment from the previous bucket to the projected current bucket. Aggregate only today's projected addition into the current week/month.
- Current earnings collection covers at most 366 UTC dates. Multi-year comparisons would need a separate retention/import design.
