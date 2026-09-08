# Global benchmarks — the numbers behind the dashboard

Every default rate and benchmark in the Work & Savings Dashboard comes from a
published source listed here. Nothing is invented. Where sources disagree the
range is shown and the dashboard's default sits mid-range, editable in Settings.

Compiled 2026-09-08.

---

## 1. Power BI — how long a report "should" take

| Measure | Global benchmark | Source |
|---|---|---|
| Simple dashboard, clean data, build + style | **3–5 hours** | [Objective IT](https://objectiveit.com/blog/faq-item/how-much-time-does-it-take-to-create-a-power-bi-dashboard/) |
| Data understanding + cleaning | **1–7 days** (8–56 h) depending on data quality | [Go Analytics](https://goanalyticsbi.com/how-long-to-create-a-power-bi-report/) |
| Complex multi-source report with transformations and advanced DAX | Substantially longer; projects range from overnight to **2+ quarters** | [Go Analytics](https://goanalyticsbi.com/how-long-to-create-a-power-bi-report/) |

**Dashboard defaults** (`benchmarkHours` per Power BI item):

- Simple report — **8 h** (5 h build + light prep)
- Standard report — **24 h** (mid of build + typical prep)
- Complex report — **60 h** (multi-source, heavy modelling)

### What Power BI is worth once built

| Measure | Benchmark | Source |
|---|---|---|
| Time saved per BI user per year through self-service | **125 hours** | [Forrester TEI of Microsoft Power BI](https://info.microsoft.com/ww-landing-TEI-of-microsoft-power-BI.html?LCID=EN-US) (63 companies) |
| 3-year ROI | **366%** | Forrester TEI, as above |
| Operating income increase | **+2.5%** | Forrester TEI, as above |
| Time-to-market for new products | **18 months → 10 months** | Forrester TEI, as above |
| Comparable BI platform ROI (Tableau) | **127%** | [Forrester / Tableau](https://www.tableau.com/forrester-roi-report-info-mgmt-1A) |

The **125 hours per user per year** figure is the single most useful benchmark
for this dashboard: it is the published global answer to "what does one
well-built self-service report give back?"

---

## 2. Manual reporting — the cost you are removing

| Measure | Benchmark | Source |
|---|---|---|
| Analyst time on reports that dashboards should automate | **> 20 hours/week** | [SR Analytics](https://sranalytics.io/blog/business-intelligence-dashboards/) |
| Agency time on client report preparation | **12–15 hours/week** (Databox State of Agency Reporting, 2024) | [US Tech Automations](https://ustechautomations.com/resources/blog/automate-digital-agencies-save-12-hours-per-week-2026) |
| SMB time saved by automated performance dashboards | **12+ hours/week** | [US Tech Automations](https://ustechautomations.com/resources/blog/small-business-performance-dashboard-automation-roi) |
| 3-year benefit of dashboard automation, 25-person SMB | **$387,000** (60% from faster decisions, 40% direct labour) | [US Tech Automations, 2026 analysis](https://ustechautomations.com/resources/blog/small-business-performance-dashboard-automation-roi) |
| Decision-cycle speed-up with AI-enhanced BI | **27% faster** | Forrester, cited as above |

> **Note on the $387k figure.** 60% of it is *opportunity cost* — value from
> better decisions made sooner. That is real but not auditable from your side.
> This dashboard deliberately counts **only the 40% direct labour saving** in
> its headline number, so what you show your manager is the defensible part.

---

## 3. Android app development

| Measure | Global benchmark | Source |
|---|---|---|
| Well-scoped Android app | **$30,000 – $150,000** | [Topflight Apps](https://topflightapps.com/ideas/app-development-costs/) |
| Full realistic range | **$20,000 – $300,000+** | [Appinventiv](https://appinventiv.com/guide/mobile-app-development-cost/) |
| Simple / utility app (minimal backend) | **$30,000 – $60,000**, 2–4 months | [Riseup Labs](https://riseuplabs.com/android-app-development-cost/) |
| Startup MVP | **$30,000 – $80,000** | [Topflight Apps](https://topflightapps.com/ideas/app-development-costs/) |
| Mid-market product | **$80,000 – $180,000** | [Topflight Apps](https://topflightapps.com/ideas/app-development-costs/) |
| One payment-processor integration | **+50 hours**, $1,500–$7,500 | [Topflight Apps](https://topflightapps.com/ideas/app-development-costs/) |

**Dashboard defaults** (`outsourceQuote` per Android item):

- Simple utility app — **$35,000**
- Standard business app — **$60,000**
- Complex app (backend, payments, offline sync) — **$120,000**

---

## 4. Developer rates by region — the benchmark spread

| Region | Agency / contract rate | Source |
|---|---|---|
| US & Canada | **$100 – $200/hr** | [Topflight Apps](https://topflightapps.com/ideas/app-development-costs/) |
| Western Europe | **$80 – $150/hr** | as above |
| Eastern Europe & Asia | **$30 – $70/hr** | as above |

> "The same app scope can cost two to three times more depending on the region
> you hire from." — this is the core of the global benchmark comparison. Work
> delivered in Thailand at Thai cost, valued at global rates, is where the
> largest measured gap appears.

### Thailand — your internal cost basis

| Measure | Figure | Source |
|---|---|---|
| Software Developer, Thailand, average | **฿519,231 / year** (≈ ฿43,270/mo) | [PayScale](https://www.payscale.com/research/TH/Job=Software_Developer/Salary) |
| Software Developer, Thailand, common band | **฿30,000 – ฿50,000 / month** | [JobsDB](https://th.jobsdb.com/career-advice/role/software-developer/salary) |
| Software Developer, Bangkok, average | **฿1,185,019 / year** (≈ ฿98,750/mo) | [ERI SalaryExpert](https://www.erieri.com/salary/job/software-developer/thailand/bangkok) |

**Deriving the default internal hourly cost.** Take the PayScale national
average, add a 1.4× employer burden (social security, bonus, equipment,
overhead), divide by ~170 productive hours/month:

```
฿43,270/mo × 1.4 ÷ 170 h  ≈  ฿356/hr
```

Bangkok-senior on the same formula reaches ≈ ฿813/hr. The dashboard defaults to
**฿400/hr**, mid-band and conservative, and it is editable.

### Exchange rate

**32.87 THB = 1 USD** (7 September 2026; the rate ranged 32.86–33.37 that week).
Source: [Trading Economics](https://tradingeconomics.com/thailand/currency).
Editable in Settings — update it when you present.

---

## 5. Default rate card shipped in the dashboard

| Setting | Default | Basis |
|---|---|---|
| Internal cost | **฿400/hr** | PayScale TH average + 1.4 burden ÷ 170 h |
| Internal cost (USD view) | **$45/hr** | Same figure, converted and rounded |
| Outsourced / agency (TH) | **฿1,200/hr** | Asia band $30–70/hr at 32.87 |
| Outsourced / agency (global) | **$120/hr** | Mid of US $100–200 and W. Europe $80–150 |
| FX | **32.87 THB/USD** | Trading Economics, 2026-09-07 |

---

## 6. How the two savings models are calculated

The dashboard counts the two models you selected, and keeps them **separate** so
they can never double-count each other.

### Model A — recurring time saved (the compounding one)

```
annualHoursSaved = (manualHoursPerRun × runsPerYear) − upkeepHoursPerYear
annualMoneySaved = annualHoursSaved × internalHourlyRate
```

A report that took someone 4 h every week and now runs itself:
`(4 × 52) − 2 = 206 h/yr` → at ฿400/hr = **฿82,400/yr, every year**.

This is the model Forrester's 125 h/user/yr measures. It is the number that
grows without you doing anything more.

### Model B — outsourcing cost avoided (the one-off one)

```
avoided = outsourceQuote − (yourHours × internalHourlyRate)
```

An Android app quoted at $35,000 that you built in 180 h at ฿400/hr:
`$35,000 − ฿72,000 (≈$2,190)` = **≈$32,810 avoided**.

Counted **once**, in the year delivered — never repeated annually. Model A
carries the recurring value; Model B carries the build value.

### Benchmark position (reported, not added to savings)

```
deltaVsBenchmark = benchmarkHours − yourHours
speedRatio       = benchmarkHours ÷ yourHours
```

Shown as "you build X% faster than the global benchmark". It is a **performance
statement, not money**, and is deliberately excluded from the savings total —
adding it would double-count Model B.
