-- A row's current state is its row with the latest day, then the latest updated_at.
-- IMPORTANT: argMax skips NULL values, so it would keep a value the latest row cleared. LIMIT 1 BY keeps the whole row.
SELECT
    user_id,
    email,
    agency,
    agency_name,
    agency_category,
    is_internal,
    is_verified,
    signup_at,
    updated_at,
    last_login_at,
    deleted_at
FROM amazons3.plumber_prod_silver.dim_user
ORDER BY user_id, day DESC, updated_at DESC
LIMIT 1 BY user_id
