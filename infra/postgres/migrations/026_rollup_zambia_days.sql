-- 026: summaries are cut on Zambia (CAT) days, not UTC days.
-- Forget which days were summarised so the next run rebuilds the last 28 on the Lusaka clock. Each day is
-- replaced whole, and collection only started recently, so nothing is lost.
TRUNCATE analytics.rollup_runs;
