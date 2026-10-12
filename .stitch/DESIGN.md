# DESIGN.md — HRMS Roy Legal Dashboard Redesign

## Display name
HRMS Roy Legal — Workforce Dashboard

## Intent
A calm, data-dense workspace for HR admins and employees. Scannable at a glance, clear hierarchy, no decorative noise. Replaces the current indigo-on-slate utility look with a more deliberate system.

## Color
- Primary (seed): #3B5BDB — actions, active nav, key figures
- Secondary: #0F766E — positive / active / on-track states
- Tertiary: #B45309 — warnings, pending items, notice periods
- Error: #BE123C — failures, overdue, rejected
- Neutral: #64748B (text-muted), #0F172A (text-strong), #F8FAFC (surface-subtle)
- Light background: #FFFFFF surface, #F8FAFC page
- Dark background: #0B1120 page, #111827 surface, #1F2937 border

## Typography
- Headline font: Inter
- Body font: Inter
- Label font: Inter
- Scale: display-lg 28px/36px 700 · headline-md 20px/28px 600 · body-md 14px/20px 400 · label-sm 12px/16px 500, tabular numerals for all counts and money

## Shape
- Roundness: ROUND_EIGHT (8px cards, 6px inputs, pill only for status chips)

## Spacing
- Base unit 4px; card padding 20px; grid gap 16px; section gap 24px

## Layout
- Top row: four KPI tiles (Total, Active, Probation/Notice, Pending approvals)
- Second row: Employees by department (bar list) + Recent joiners
- Third row: Pending approvals queue + Recent activity + Notifications
- Employee view: today's punch card first, then leave balances, then holidays
- Responsive: 1 column under 640px, 2 columns at md, 4 KPI columns at lg

## Components
- KPI tile: label-sm muted, value display-lg, delta line in secondary/error
- Panel: surface card with 1px border, headline-md title, optional right-aligned action link
- Status chip: pill, tinted background matching the state color
- Bars: 6px height, primary fill on subtle track

## Motion
- Minimal: 150ms opacity/transform on hover; no page-load animation
