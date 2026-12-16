-- One row per live user, for a PostHog warehouse person-property source keyed by user_id.
-- PostHog skips nulls rather than clearing a property, so every column here is never null.
SELECT
    user_id,
    -- A removed mapping leaves agency null, which PostHog would skip and keep the old agency.
    coalesce(agency, 'unclassified') AS agency,
    agency_category,
    -- PostHog writes a boolean column as 1 or 0, so booleans go out as text that filters read as true or false.
    if(coalesce(is_internal, false), 'true', 'false') AS is_internal,
    formatDateTime(signup_day, '%Y-%m') AS signup_month,
    if(first_owned_real_day IS NOT NULL, 'true', 'false') AS activated,
    lifecycle_stage
FROM plumber_user_funnel
