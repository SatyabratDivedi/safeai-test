# TradePilot chart review

Adapted the [Stageshow chart-scrub example](https://github.com/benjitaylor/skills/tree/main/stageshow/examples/chart-scrub) for a live dashboard. The headline reads the nearest close while the marker follows the line. Candlestick mode snaps to each interval and adds open, high, low and close. Leaving the plot or pressing Escape restores the latest reading.

## Browser checks

- Inspected the dark dashboard in Chrome at widths of 320, 390, 768, 905 and 1390 CSS pixels. The phone menu now stacks links, technical indicators switch by symbol, and each trade criterion expands in place.
- Switched markets, chart type and time range. Verified Home and the right arrow move the reading. Checked the activity filter, section links, sign-in dialog and unavailable feed.
- Used simulated account data to inspect open positions, settings and Mainnet confirmation. Trading submissions were blocked.

The component responds to real user input and has no scripted loop for the Stageshow film gate. Reduced motion disables digit and dialog animations through CSS. Live order execution, real credential submission and other browser engines were outside this review.
