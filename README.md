# ApexFlow — Trading Risk & Psychology Tracker + Future Calculator

A modern, dark-mode-first fintech trading risk, psychology, and compounding projection dashboard built with **React + Vite + TypeScript + Tailwind CSS + Recharts + Framer Motion**.

## Features

1. **📅 Daily Trading & Psychology Tracker**
   - **Pre-Session Checklist:** 3 animated SVG toggle checkboxes (Economic Calendar, London 1–4 AM EST / NY 8–11 AM EST Windows, Calm Mental State) with a live Readiness bar (`0/3` to `3/3`) and warning/ready banners.
   - **Global Account & Risk Guardrails:** Editable Account Size (`$25,000`), Max Risk % (`1.0%`), Auto-calculated Max Risk $ (`$250`), and Max Trades/Day (`3`).
   - **Trade Execution Log Table:** Auto-synced `Risk %` and `Risk $`, horizontal shake + pulsing `"Risk cap violated"` badge when exceeded, interactive 1–5 star ratings for Setup Quality and Discipline, Mistake Check chips (`FOMO`, `Revenge Trade`, `Overleveraged`, `Moved Stop Loss`, `Broke Rules`, `Early Exit`, `Late Entry`, `None`), 3-trade daily limit blocker, and rolling daily P&L / R-multiple counters.
   - **Daily Review & Discipline Audit:** Auto-suggested Q1–Q3 Yes/No toggles with manual override, Primary Emotion/Mindset chips, Key Lesson textarea with gradient focus border, and morphing Save button.
   - **Circular Daily Discipline Score Gauge (0–100):** Color-coded ring (`Red 0–49`, `Amber 50–79`, `Emerald 80–100`) with 90+ sparkle indicator.

2. **📊 History & Analytics Dashboard (`OVERVIEW` · `TIME & DAY` · `PATTERNS`)**
   - **Overview:** Monthly Calendar Heatmap, Cumulative Equity Curve, Most Frequent Mistakes bar chart, Primary Emotions donut chart, Rules vs Results comparison, and Discipline Streak counter.
   - **Time & Day Heatmap:** Weekday (Mon–Sun) × Hour (from optional `HH:MM` trade Entry time) and Weekday × Session fallback grid with `Net R`, `Net $`, `Win rate`, and `Trades` views, Best 3 / Worst 3 time slots (3+ trades), low-sample markers, and tap-to-inspect date popovers.
   - **Pattern Finder (Rules-Based, Offline):** Auto-detects habits across weekdays, hours/sessions, trade order, same-day after-loss/after-win behavior, mistake costs, feelings, instruments, risk sizing, over-trading days, and losing streaks. Stays locked below 30 trades and requires at least 5 trades per compared bucket with explicit confidence labels (`low`, `medium`, `good`).

3. **🎯 Demo Mode & Analytics View Filtering (Settings → `TRADING MODE`)**
   - Switch between **LIVE** and **DEMO** active modes while keeping old traded days immutable.
   - Manage separate **Demo Account** profiles (`$10k` / `1%` default in memory) independently of Live and Backtest accounts.
   - Filter **HISTORY**, **WEEK**, **FUTURE**, **TIME & DAY**, **PATTERNS**, and **BACKTEST COMPARE** via **Analytics view** (`Follow active mode`, `Live only`, `Demo only`, or `Live + Demo`).
   - Built-in **Reclassify existing days** tool in Settings to move a date range between Live and Demo without altering trades, charts, scores, or snapshots.

4. **🧮 Future Account Growth Calculator & Monte Carlo Simulator**
   - Interactive sliders for Starting Balance, Risk %, Win Rate %, R:R Ratio, Trades/Day, Days/Week, Compounding ON/OFF, Monthly Cashflow, and Commissions.
   - **`Use my real stats`** button pulling your actual Win Rate and R:R from the currently selected analytics view.
   - Outputs: Projected Ending Balance, Expectancy (`R` and `$`), Max Drawdown, Risk of Ruin, Longest Losing Streak, Milestone Calculator (`How long to reach $X?`), Best/Expected/Worst-Case Growth Curve, **1,000-Run Monte Carlo Simulation** (`P10`, `P50`, `P90`), and Monthly Breakdown Table.

## Supabase Setup Note

- **No new SQL, tables, or RLS policies are required** for Demo Mode, Trade Entry Time, Time & Day Heatmap, or Pattern Finder — all new fields are stored inside the existing `public.settings.data` and `public.days.data` JSONB columns and remain backward-compatible with older saved rows (missing `day.mode` defaults to `"live"`).

## Setup Instructions

```bash
npm install
npm run dev
```
