---
id: account-theme
title: Light and dark theme
audience: member
source: apps/frontend/src/theme/ThemeContext.tsx
last_reviewed: 2026-12-25
questions:
  - "How do I switch to dark mode?"
  - "Can I choose light or dark theme?"
  - "Does my theme choice save?"
  - "theme dark light"
  - "switch to dark theme"
  - "theme persists across visits"
---
# Light and dark theme

**Theme** lets you choose between a light theme and a dark theme for the workspace. There is a theme toggle in the header (and in the Mini App welcome screen) that switches between them.

**Your choice is saved.** The selected theme is stored for your browser (`yekis-theme`) and applied using the `data-theme` attribute on the page, so it persists across visits and works in both the web app and the Telegram Mini App.

**Layout stays the same.** Switching themes only changes colors, borders, shadows, and opacity. The size, spacing, and position of every element stay identical in light and dark.

**What cannot be done.** There are no custom themes or accent colors — only light and dark.
